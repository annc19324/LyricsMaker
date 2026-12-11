/**
 * components/LeftSidebar/TabMedia.jsx
 * Song info + audio + background + main media (image / animated GIF / video) upload.
 */
import { useState, useEffect } from 'react';
import useAppStore from '../../store/useAppStore';
import FileUploadZone from '../ui/FileUploadZone';
import SliderRow from '../ui/SliderRow';
import ToggleRow from '../ui/ToggleRow';
import { showToast } from '../ui/Toast';
import { saveFileToIDB, loadFileFromIDB, removeFileFromIDB, getAllKeysFromIDB } from '../../lib/idb';
import { isPotentiallyAnimatedImage, decodeAnimatedImage, disposeAnimatedImage } from '../../lib/animatedImage';
import { resolveEffectiveAiMode, estimateVideoObjectFrames } from '../../lib/aiBgRemover';

function revokeBlobUrl(url) {
  if (url && typeof url === 'string' && url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore revoke errors
    }
  }
}

export default function TabMedia({ mediaRefs, loadAudioFile, bgRemoval }) {
  const songTitle = useAppStore((s) => s.songTitle);
  const songArtist = useAppStore((s) => s.songArtist);
  const songChannel = useAppStore((s) => s.songChannel);
  const audioStart = useAppStore((s) => s.audioStart);
  const audioEnd = useAppStore((s) => s.audioEnd);
  const fadeIn = useAppStore((s) => s.fadeIn);
  const fadeOut = useAppStore((s) => s.fadeOut);
  const previewOffset = useAppStore((s) => s.previewOffset);
  const exportOffset = useAppStore((s) => s.exportOffset);
  const bgMediaType = useAppStore((s) => s.bgMediaType);
  const mainMediaType = useAppStore((s) => s.mainMediaType);
  const bgMediaLoop = useAppStore((s) => s.bgMediaLoop);
  const mainMediaLoop = useAppStore((s) => s.mainMediaLoop);
  const mainBgRemoveEnabled = useAppStore((s) => s.mainBgRemoveEnabled);
  const mainBgRemoveMode = useAppStore((s) => s.mainBgRemoveMode);
  const mainBgRemoveThreshold = useAppStore((s) => s.mainBgRemoveThreshold);
  const mainBgRemoveSoftness = useAppStore((s) => s.mainBgRemoveSoftness);
  const bgRemoveState = useAppStore((s) => s.bgRemoveState);
  const mediaInfo = useAppStore((s) => s.mediaInfo);
  const setMediaInfo = useAppStore((s) => s.setMediaInfo);
  const setVisuals = useAppStore((s) => s.setVisuals);
  const set = useAppStore((s) => s.set);

  const [pipNames, setPipNames] = useState({});

  const pips = useAppStore((s) => s.pips);
  const addPip = useAppStore((s) => s.addPip);
  const updatePip = useAppStore((s) => s.updatePip);
  const removePip = useAppStore((s) => s.removePip);

  const bgTab = bgMediaType === 'video' ? 'video' : 'image';
  const mainTab = mainMediaType === 'video' ? 'video' : 'image';
  const currentMainKind = mainTab === 'video' ? 'video' : (mediaInfo.mainIsAnimated ? 'gif' : 'image');
  const effectiveAiMode = resolveEffectiveAiMode(mainBgRemoveMode, currentMainKind);
  const isBgRemoveBusy = bgRemoveState.status === 'loading' || bgRemoveState.status === 'processing';

  // Load PIP filenames from IndexedDB on mount
  useEffect(() => {
    const restorePipLabels = async () => {
      try {
        const keys = await getAllKeysFromIDB();
        const pipKeys = keys.filter((k) => k.startsWith('pip_image_'));
        const newPipNames = {};
        for (const k of pipKeys) {
          const pipImg = await loadFileFromIDB(k);
          if (pipImg) {
            newPipNames[k.replace('pip_image_', '')] = pipImg.name;
          }
        }
        setPipNames(newPipNames);
      } catch (e) {
        console.warn('TabMedia PIP label restore failed:', e);
      }
    };
    restorePipLabels();
  }, []);

  const handleAudio = (file) => {
    setMediaInfo({ audio: file.name });
    loadAudioFile(file);
    saveFileToIDB('audio', file).catch(() => {});
  };

  const handleBgImage = (file) => {
    if (file.type?.startsWith('video/')) {
      handleBgVideo(file);
      return;
    }

    const oldSrc = mediaRefs.bgImage.current.src;
    const url = URL.createObjectURL(file);
    mediaRefs.bgImage.current.src = url;
    revokeBlobUrl(oldSrc);

    disposeAnimatedImage(mediaRefs.bgAnimated.current);
    mediaRefs.bgAnimated.current = null;
    if (mediaRefs.bgVideo.current) mediaRefs.bgVideo.current.pause();

    mediaRefs.bgMediaType.current = 'image';
    set({ bgMediaType: 'image' });
    setMediaInfo({ bgImage: file.name, bgIsAnimated: false });
    saveFileToIDB('bg_image', file).catch(() => {});

    const token = ++mediaRefs.bgLoadToken.current;
    if (isPotentiallyAnimatedImage(file)) {
      setMediaInfo({ bgImage: `${file.name} (Đang đọc GIF động...)` });
      decodeAnimatedImage(file)
        .then((decoded) => {
          if (token !== mediaRefs.bgLoadToken.current) {
            disposeAnimatedImage(decoded);
            return;
          }
          if (decoded?.isAnimated) {
            disposeAnimatedImage(mediaRefs.bgAnimated.current);
            mediaRefs.bgAnimated.current = decoded;
            setMediaInfo({
              bgImage: `${file.name} (GIF động • ${decoded.frameCount} frames • ${decoded.totalDuration.toFixed(1)}s)`,
              bgIsAnimated: true,
            });
            showToast(`Đã tải GIF động làm nền (${decoded.frameCount} frames, ${decoded.totalDuration.toFixed(1)}s).`, 'success', 3000);
          } else {
            setMediaInfo({ bgImage: file.name, bgIsAnimated: false });
          }
        })
        .catch(() => {
          if (token === mediaRefs.bgLoadToken.current) {
            setMediaInfo({ bgImage: file.name, bgIsAnimated: false });
          }
        });
    }
  };

  const handleBgVideo = (file) => {
    if (file.type?.startsWith('image/')) {
      handleBgImage(file);
      return;
    }

    const v = mediaRefs.bgVideo.current;
    const oldSrc = v.src;
    v.pause();
    const url = URL.createObjectURL(file);
    mediaRefs.bgVideoFile.current = file;
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.loop = bgMediaLoop !== false;
    v.src = url;
    revokeBlobUrl(oldSrc);

    v.addEventListener('loadedmetadata', () => {
      const durText = Number.isFinite(v.duration) && v.duration > 0 ? ` (${v.duration.toFixed(1)}s)` : '';
      setMediaInfo({ bgVideo: `${file.name}${durText}`, hasBgVideo: true });
      try { v.currentTime = 0; } catch { /* ignore */ }
    }, { once: true });
    v.load();

    mediaRefs.bgMediaType.current = 'video';
    set({ bgMediaType: 'video' });
    setMediaInfo({ bgVideo: file.name, hasBgVideo: true });
    saveFileToIDB('bg_video', file).catch(() => {});
    showToast('Đã tải video nền! Sẽ tự động lặp lại nếu ngắn hơn nhạc.', 'success', 3000);
  };

  const handleMainImage = (file) => {
    if (file.type?.startsWith('video/')) {
      handleMainVideo(file);
      return;
    }

    bgRemoval?.clearMainCutouts('image');

    const oldSrc = mediaRefs.mainImage.current.src;
    const url = URL.createObjectURL(file);
    mediaRefs.mainImageFile.current = file;
    mediaRefs.mainImage.current.src = url;
    revokeBlobUrl(oldSrc);

    disposeAnimatedImage(mediaRefs.mainAnimated.current);
    mediaRefs.mainAnimated.current = null;
    if (mediaRefs.mainVideo.current) mediaRefs.mainVideo.current.pause();

    mediaRefs.mainMediaType.current = 'image';
    set({ mainMediaType: 'image' });
    setMediaInfo({ mainImage: file.name, mainIsAnimated: false });
    saveFileToIDB('main_image', file).catch(() => {});

    const token = ++mediaRefs.mainLoadToken.current;
    if (isPotentiallyAnimatedImage(file)) {
      setMediaInfo({ mainImage: `${file.name} (Đang đọc GIF động...)` });
      decodeAnimatedImage(file)
        .then((decoded) => {
          if (token !== mediaRefs.mainLoadToken.current) {
            disposeAnimatedImage(decoded);
            return;
          }
          if (decoded?.isAnimated) {
            disposeAnimatedImage(mediaRefs.mainAnimated.current);
            mediaRefs.mainAnimated.current = decoded;
            setMediaInfo({
              mainImage: `${file.name} (GIF động • ${decoded.frameCount} frames • ${decoded.totalDuration.toFixed(1)}s)`,
              mainIsAnimated: true,
            });
            showToast(
              `Đã tải GIF động (${decoded.frameCount} frames, ${decoded.totalDuration.toFixed(1)}s) — tự động lặp theo nhạc!`,
              'success',
              3200
            );
          } else {
            setMediaInfo({ mainImage: file.name, mainIsAnimated: false });
          }
          if (useAppStore.getState().mainBgRemoveEnabled) {
            bgRemoval?.runMainBgRemoval({ force: true, overrideMediaType: 'image' });
          }
        })
        .catch(() => {
          if (token === mediaRefs.mainLoadToken.current) {
            setMediaInfo({ mainImage: file.name, mainIsAnimated: false });
            if (useAppStore.getState().mainBgRemoveEnabled) {
              bgRemoval?.runMainBgRemoval({ force: true, overrideMediaType: 'image' });
            }
          }
        });
    } else if (useAppStore.getState().mainBgRemoveEnabled) {
      bgRemoval?.runMainBgRemoval({ force: true, overrideMediaType: 'image' });
    }
  };

  const handleMainVideo = (file) => {
    if (file.type?.startsWith('image/')) {
      handleMainImage(file);
      return;
    }

    bgRemoval?.clearMainCutouts('video');

    const v = mediaRefs.mainVideo.current;
    const oldSrc = v.src;
    v.pause();
    const url = URL.createObjectURL(file);
    mediaRefs.mainVideoFile.current = file;
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.loop = mainMediaLoop !== false;
    v.src = url;
    revokeBlobUrl(oldSrc);

    v.addEventListener('loadedmetadata', () => {
      const durText = Number.isFinite(v.duration) && v.duration > 0 ? ` (${v.duration.toFixed(1)}s)` : '';
      setMediaInfo({ mainVideo: `${file.name}${durText}`, hasMainVideo: true });
      try { v.currentTime = 0; } catch { /* ignore */ }
    }, { once: true });
    v.load();

    mediaRefs.mainMediaType.current = 'video';
    set({ mainMediaType: 'video' });
    setMediaInfo({ mainVideo: file.name, hasMainVideo: true });
    saveFileToIDB('main_video', file).catch(() => {});
    showToast('Đã tải video chính! Nếu video ngắn hơn nhạc sẽ tự động lặp lại.', 'success', 3200);

    if (useAppStore.getState().mainBgRemoveEnabled) {
      bgRemoval?.runMainBgRemoval({ overrideMediaType: 'video' });
    }
  };

  const handleUseBgVideoAudio = () => {
    const file = mediaRefs.bgVideoFile.current;
    if (!file) return;
    setMediaInfo({ audio: `Nhạc từ video nền: ${file.name}` });
    loadAudioFile(file);
    saveFileToIDB('audio', file).catch(() => {});
    showToast('Đã lấy âm thanh từ video nền làm nhạc.', 'info', 2500);
  };

  const handleUseMainVideoAudio = () => {
    const file = mediaRefs.mainVideoFile.current;
    if (!file) return;
    setMediaInfo({ audio: `Nhạc từ video chính: ${file.name}` });
    loadAudioFile(file);
    saveFileToIDB('audio', file).catch(() => {});
    showToast('Đã lấy âm thanh từ video chính làm nhạc.', 'info', 2500);
  };

  const handleClearAudio = () => {
    setMediaInfo({ audio: 'Không dùng nhạc (Im lặng)' });
    loadAudioFile(null, 'none');
    removeFileFromIDB('audio').catch(() => {});
  };

  const handleResetAudio = () => {
    setMediaInfo({ audio: 'Đang dùng nhạc demo mặc định' });
    loadAudioFile(null, 'default');
    removeFileFromIDB('audio').catch(() => {});
  };

  const handleClearBg = () => {
    mediaRefs.bgLoadToken.current++;
    revokeBlobUrl(mediaRefs.bgImage.current.src);
    mediaRefs.bgImage.current.src = '';
    disposeAnimatedImage(mediaRefs.bgAnimated.current);
    mediaRefs.bgAnimated.current = null;
    mediaRefs.bgVideoFile.current = null;

    const v = mediaRefs.bgVideo.current;
    revokeBlobUrl(v.src);
    v.pause();
    v.removeAttribute('src');
    v.load();

    mediaRefs.bgMediaType.current = 'none';
    set({ bgMediaType: 'none' });
    setMediaInfo({
      bgImage: 'Không dùng ảnh/GIF/video nền',
      bgVideo: 'Không dùng ảnh/GIF/video nền',
      hasBgVideo: false,
      bgIsAnimated: false,
    });
    removeFileFromIDB('bg_image').catch(() => {});
    removeFileFromIDB('bg_video').catch(() => {});
  };

  const handleResetBg = () => {
    mediaRefs.bgLoadToken.current++;
    revokeBlobUrl(mediaRefs.bgImage.current.src);
    mediaRefs.bgImage.current.src = '';
    disposeAnimatedImage(mediaRefs.bgAnimated.current);
    mediaRefs.bgAnimated.current = null;
    mediaRefs.bgVideoFile.current = null;

    const v = mediaRefs.bgVideo.current;
    revokeBlobUrl(v.src);
    v.pause();
    v.removeAttribute('src');
    v.load();

    mediaRefs.bgMediaType.current = 'default';
    set({ bgMediaType: 'default' });
    setMediaInfo({
      bgImage: 'Mặc định: Gradient tối',
      bgVideo: 'Chưa có video nền',
      hasBgVideo: false,
      bgIsAnimated: false,
    });
    removeFileFromIDB('bg_image').catch(() => {});
    removeFileFromIDB('bg_video').catch(() => {});
  };

  const handleClearMain = () => {
    mediaRefs.mainLoadToken.current++;
    bgRemoval?.clearMainCutouts('all');
    mediaRefs.mainImageFile.current = null;
    revokeBlobUrl(mediaRefs.mainImage.current.src);
    mediaRefs.mainImage.current.src = '';
    disposeAnimatedImage(mediaRefs.mainAnimated.current);
    mediaRefs.mainAnimated.current = null;
    mediaRefs.mainVideoFile.current = null;

    const v = mediaRefs.mainVideo.current;
    revokeBlobUrl(v.src);
    v.pause();
    v.removeAttribute('src');
    v.load();

    mediaRefs.mainMediaType.current = 'none';
    set({ mainMediaType: 'none' });
    setMediaInfo({
      mainImage: 'Không dùng ảnh/GIF/video chính',
      mainVideo: 'Không dùng ảnh/GIF/video chính',
      hasMainVideo: false,
      mainIsAnimated: false,
    });
    removeFileFromIDB('main_image').catch(() => {});
    removeFileFromIDB('main_video').catch(() => {});
  };

  const handleResetMain = () => {
    mediaRefs.mainLoadToken.current++;
    bgRemoval?.clearMainCutouts('all');
    mediaRefs.mainImageFile.current = null;
    revokeBlobUrl(mediaRefs.mainImage.current.src);
    mediaRefs.mainImage.current.src = '';
    disposeAnimatedImage(mediaRefs.mainAnimated.current);
    mediaRefs.mainAnimated.current = null;
    mediaRefs.mainVideoFile.current = null;

    const v = mediaRefs.mainVideo.current;
    revokeBlobUrl(v.src);
    v.pause();
    v.removeAttribute('src');
    v.load();

    mediaRefs.mainMediaType.current = 'default';
    set({ mainMediaType: 'default' });
    setMediaInfo({
      mainImage: 'Mặc định: Đĩa Vinyl',
      mainVideo: 'Chưa có video chính',
      hasMainVideo: false,
      mainIsAnimated: false,
    });
    removeFileFromIDB('main_image').catch(() => {});
    removeFileFromIDB('main_video').catch(() => {});
  };

  const switchBgTab = (type) => {
    mediaRefs.bgMediaType.current = type;
    set({ bgMediaType: type });
    if (type !== 'video' && mediaRefs.bgVideo.current) {
      mediaRefs.bgVideo.current.pause();
    }
  };

  const switchMainTab = (type) => {
    mediaRefs.mainMediaType.current = type;
    set({ mainMediaType: type });
    if (type !== 'video' && mediaRefs.mainVideo.current) {
      mediaRefs.mainVideo.current.pause();
    }
    if (useAppStore.getState().mainBgRemoveEnabled) {
      bgRemoval?.runMainBgRemoval({ overrideMediaType: type });
    }
  };

  const handleToggleMainBgRemove = (enabled) => {
    set({ mainBgRemoveEnabled: enabled });
    if (enabled) {
      bgRemoval?.runMainBgRemoval();
    } else {
      bgRemoval?.cancelMainBgRemoval();
    }
  };

  const handleChangeMainBgRemoveMode = (nextMode) => {
    set({ mainBgRemoveMode: nextMode });
    if (useAppStore.getState().mainBgRemoveEnabled) {
      bgRemoval?.runMainBgRemoval({ overrideMode: nextMode });
    }
  };

  const handleOptimizeCutoutDisplay = () => {
    setVisuals({
      mainFullEnabled: true,
      mainBorderEnabled: false,
      spinEnabled: false,
    });
    showToast('Đã tối ưu hiển thị tách nền (hiện đầy đủ, tắt viền & quay).', 'info', 2600);
  };

  const handlePipImage = (file, pipId) => {
    setPipNames((prev) => ({ ...prev, [pipId]: file.name }));
    const url = URL.createObjectURL(file);
    if (mediaRefs && mediaRefs.pipImages) {
      if (!mediaRefs.pipImages.current[`pip_image_${pipId}`]) {
        const img = new Image();
        img.onload = () => { if (mediaRefs.mediaVersion) mediaRefs.mediaVersion.current++; };
        mediaRefs.pipImages.current[`pip_image_${pipId}`] = img;
      }
      mediaRefs.pipImages.current[`pip_image_${pipId}`].src = url;
    }
    saveFileToIDB(`pip_image_${pipId}`, file).catch(() => {});
    updatePip(pipId, { enabled: true });
  };

  const handleRemovePip = (pipId) => {
    removePip(pipId);
    removeFileFromIDB(`pip_image_${pipId}`).catch(() => {});
    setPipNames((prev) => { const n = { ...prev }; delete n[pipId]; return n; });
    if (mediaRefs && mediaRefs.pipImages) {
      delete mediaRefs.pipImages.current[`pip_image_${pipId}`];
    }
  };

  const handleAddPip = () => {
    const id = Date.now().toString();
    addPip({
      id, enabled: true, x: 50, y: 50, size: 200, shape: 'rectangle',
      borderRadius: 12, startTime: 0, endTime: 0, fadeIn: 0.5, fadeOut: 0.5
    });
  };

  return (
    <>
      {/* Song Information */}
      <div className="panel-section">
        <h3><i className="fa-solid fa-info-circle"></i> Thông Tin Bài Hát</h3>
        <div className="form-group">
          <label htmlFor="input-song-title">Tên Bài Hát</label>
          <input type="text" id="input-song-title" placeholder="Nhập tên bài hát..."
            value={songTitle} onChange={(e) => set({ songTitle: e.target.value })} />
        </div>
        <div className="form-group">
          <label htmlFor="input-song-artist">Ca sĩ / Rapper</label>
          <input type="text" id="input-song-artist" placeholder="Nhập tên ca sĩ/rapper..."
            value={songArtist} onChange={(e) => set({ songArtist: e.target.value })} />
        </div>
        <div className="form-group">
          <label htmlFor="input-song-channel">Tên Kênh</label>
          <input type="text" id="input-song-channel" placeholder="Nhập tên kênh YouTube/TikTok..."
            value={songChannel} onChange={(e) => set({ songChannel: e.target.value })} />
        </div>
      </div>

      {/* Audio Upload */}
      <div className="panel-section">
        <h3><i className="fa-solid fa-file-audio"></i> Nhạc Nền (Sound)</h3>
        <FileUploadZone id="upload-audio-zone" accept="audio/*,video/*" icon="fa-cloud-arrow-up"
          label="Kéo thả hoặc click để chọn File Nhạc/Video" fileInfo={mediaInfo.audio} onFile={handleAudio} />
        <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
          <button className="btn btn-secondary" style={{ flex: 1 }} onClick={handleClearAudio}>
            <i className="fa-solid fa-trash"></i> Xóa
          </button>
          <button className="btn btn-secondary" style={{ flex: 1 }} onClick={handleResetAudio}>
            <i className="fa-solid fa-rotate-left"></i> Mặc định
          </button>
        </div>
        <div className="form-grid mt-3">
          <div className="form-group">
            <label htmlFor="input-audio-start">Bắt đầu (s)</label>
            <input type="text" id="input-audio-start" value={audioStart} placeholder="0"
              onChange={(e) => set({ audioStart: e.target.value })} />
          </div>
          <div className="form-group">
            <label htmlFor="input-audio-end">Kết thúc (s)</label>
            <input type="text" id="input-audio-end" value={audioEnd} placeholder="Tự động (hết nhạc)"
              onChange={(e) => set({ audioEnd: e.target.value })} />
          </div>
        </div>
        <div className="form-grid">
          <div className="form-group">
            <label htmlFor="input-fade-in">Fade In (s)</label>
            <input type="number" id="input-fade-in" min="0" max="10" step="0.5" value={fadeIn}
              onChange={(e) => set({ fadeIn: parseFloat(e.target.value) || 0 })} />
          </div>
          <div className="form-group">
            <label htmlFor="input-fade-out">Fade Out (s)</label>
            <input type="number" id="input-fade-out" min="0" max="10" step="0.5" value={fadeOut}
              onChange={(e) => set({ fadeOut: parseFloat(e.target.value) || 0 })} />
          </div>
        </div>
      </div>

      {/* Background Media */}
      <div className="panel-section">
        <h3><i className="fa-solid fa-image"></i> Ảnh / GIF / Video Nền (Background)</h3>
        <div className="media-type-selector">
          <button className={`toggle-media-type${bgTab === 'image' ? ' active' : ''}`}
            onClick={() => switchBgTab('image')}>Ảnh / GIF</button>
          <button className={`toggle-media-type${bgTab === 'video' ? ' active' : ''}`}
            onClick={() => switchBgTab('video')}>Video</button>
        </div>
        {bgTab === 'image' ? (
          <FileUploadZone id="upload-bg-image-zone" accept="image/*,.gif,.webp" icon="fa-image"
            label="Chọn Ảnh hoặc GIF động làm nền" fileInfo={mediaInfo.bgImage} onFile={handleBgImage} />
        ) : (
          <FileUploadZone id="upload-bg-video-zone" accept="video/*" icon="fa-video"
            label="Chọn Video Nền (MP4, WebM...)" fileInfo={mediaInfo.bgVideo} onFile={handleBgVideo} />
        )}
        {(bgTab === 'video' || mediaInfo.bgIsAnimated) && (
          <div style={{ marginTop: '10px' }}>
            <ToggleRow
              id="toggle-bg-media-loop"
              label="Lặp lại video/GIF nền khi hết"
              checked={bgMediaLoop !== false}
              onChange={(c) => set({ bgMediaLoop: c })}
            />
          </div>
        )}
        {bgTab === 'video' && mediaInfo.hasBgVideo && (
          <button className="btn btn-secondary" style={{ width: '100%', marginTop: '8px' }} onClick={handleUseBgVideoAudio}>
            <i className="fa-solid fa-volume-high"></i> Dùng âm thanh từ video nền
          </button>
        )}
        <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
          <button className="btn btn-secondary" style={{ flex: 1 }} onClick={handleClearBg}>
            <i className="fa-solid fa-trash"></i> Xóa nền
          </button>
          <button className="btn btn-secondary" style={{ flex: 1 }} onClick={handleResetBg}>
            <i className="fa-solid fa-rotate-left"></i> Mặc định
          </button>
        </div>
      </div>

      {/* Main Media */}
      <div className="panel-section">
        <h3><i className="fa-solid fa-compact-disc"></i> Ảnh / GIF / Video Chính (Main Media)</h3>
        <div className="media-type-selector">
          <button className={`toggle-media-type${mainTab === 'image' ? ' active' : ''}`}
            onClick={() => switchMainTab('image')}>Ảnh / GIF</button>
          <button className={`toggle-media-type${mainTab === 'video' ? ' active' : ''}`}
            onClick={() => switchMainTab('video')}>Video</button>
        </div>
        {mainTab === 'image' ? (
          <FileUploadZone id="upload-main-image-zone" accept="image/*,.gif,.webp" icon="fa-image"
            label="Chọn Ảnh hoặc GIF động" fileInfo={mediaInfo.mainImage} onFile={handleMainImage} />
        ) : (
          <FileUploadZone id="upload-main-video-zone" accept="video/*" icon="fa-video"
            label="Chọn Video Chính (MP4, WebM...)" fileInfo={mediaInfo.mainVideo} onFile={handleMainVideo} />
        )}
        <div style={{ marginTop: '10px' }}>
          <ToggleRow
            id="toggle-main-media-loop"
            label="Lặp lại video/GIF khi hết"
            checked={mainMediaLoop !== false}
            onChange={(c) => set({ mainMediaLoop: c })}
          />
          <small style={{ color: 'var(--text-muted)', fontSize: '11px', display: 'block', marginTop: '2px' }}>
            Nếu video/GIF ngắn hơn nhạc sẽ tự động lặp lại cho đến hết bài (cả xem trước &amp; xuất MP4).
          </small>
        </div>

        {/* AI Background Removal for Main Media */}
        <div
          style={{
            marginTop: '12px',
            padding: '10px 12px',
            borderRadius: '8px',
            border: '1px solid var(--color-border, rgba(255,255,255,0.1))',
            background: 'rgba(255, 46, 147, 0.05)',
          }}
        >
          <ToggleRow
            id="toggle-main-bg-remove"
            label="Xóa nền tự động bằng AI"
            checked={mainBgRemoveEnabled === true}
            onChange={handleToggleMainBgRemove}
          />

          {mainBgRemoveEnabled && (
            <div style={{ marginTop: '10px' }}>
              <div className="form-group" style={{ marginBottom: '8px' }}>
                <label htmlFor="select-main-bg-remove-mode">Chế độ AI tách nền</label>
                <select
                  id="select-main-bg-remove-mode"
                  value={mainBgRemoveMode || 'auto'}
                  onChange={(e) => handleChangeMainBgRemoveMode(e.target.value)}
                  disabled={isBgRemoveBusy}
                >
                  <option value="auto">Tự động (Ảnh/GIF: Mọi vật thể • Video: Tách người nhanh)</option>
                  <option value="object">AI Mọi vật thể — Sắc nét (Người, Anime, Vật thể)</option>
                  <option value="person">AI Tách người — Siêu nhanh Real-time (MediaPipe)</option>
                </select>
              </div>

              {effectiveAiMode === 'person' && (
                <div style={{ marginTop: '6px' }}>
                  <SliderRow
                    id="slider-bg-remove-threshold"
                    label="Độ chặt tách nền"
                    min={0.2}
                    max={0.85}
                    step={0.05}
                    value={mainBgRemoveThreshold ?? 0.5}
                    displayValue={`${Math.round((mainBgRemoveThreshold ?? 0.5) * 100)}%`}
                    onChange={(val) => set({ mainBgRemoveThreshold: val })}
                  />
                  <SliderRow
                    id="slider-bg-remove-softness"
                    label="Làm mềm viền AI"
                    min={0}
                    max={10}
                    step={0.5}
                    value={mainBgRemoveSoftness ?? 2}
                    displayValue={`${mainBgRemoveSoftness ?? 2}`}
                    onChange={(val) => set({ mainBgRemoveSoftness: val })}
                  />
                  {mainTab !== 'video' && (
                    <button
                      className="btn btn-secondary"
                      style={{ width: '100%', marginTop: '4px', fontSize: '12px' }}
                      disabled={isBgRemoveBusy}
                      onClick={() => bgRemoval?.runMainBgRemoval({ force: true })}
                    >
                      <i className="fa-solid fa-sliders"></i> Áp dụng tinh chỉnh viền
                    </button>
                  )}
                </div>
              )}

              {/* Progress Bar while AI is loading or segmenting */}
              {isBgRemoveBusy && (
                <div style={{ marginTop: '8px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', marginBottom: '4px' }}>
                    <span style={{ color: 'var(--color-primary)' }}>
                      <i className="fa-solid fa-circle-notch fa-spin"></i> {bgRemoveState.message || 'Đang xử lý AI...'}
                    </span>
                    <button
                      className="btn btn-secondary btn-small"
                      style={{ padding: '2px 8px', fontSize: '11px' }}
                      onClick={() => bgRemoval?.cancelMainBgRemoval()}
                    >
                      Hủy
                    </button>
                  </div>
                  <div style={{ height: '6px', background: 'rgba(255,255,255,0.1)', borderRadius: '999px', overflow: 'hidden' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${Math.max(5, bgRemoveState.progress || 0)}%`,
                        background: 'var(--color-primary, #ff2e93)',
                        transition: 'width 0.2s ease',
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Explicit trigger for Object-AI Video frame-by-frame processing */}
              {!isBgRemoveBusy && mainTab === 'video' && effectiveAiMode === 'object' && mediaInfo.hasMainVideo && (
                <div style={{ marginTop: '8px' }}>
                  {(() => {
                    const dur = mediaRefs.mainVideo.current?.duration || 0;
                    const est = estimateVideoObjectFrames(dur);
                    return (
                      <>
                        <small style={{ color: 'var(--text-muted)', fontSize: '11px', display: 'block', marginBottom: '6px' }}>
                          {dur > 0
                            ? `Tách sẵn ~${est.frameCount} frames (${est.fps}fps) cho clip ${dur.toFixed(1)}s — hợp video anime/vật thể ngắn rồi lặp mượt 60fps.`
                            : 'Tách từng frame cho video ngắn (anime, nhân vật, vật thể) rồi tự lặp mượt.'}
                        </small>
                        <button
                          id="btn-start-video-object-bg-remove"
                          className="btn btn-primary"
                          style={{ width: '100%', fontSize: '12px' }}
                          onClick={() => bgRemoval?.runMainBgRemoval({ force: true, allowHeavyVideo: true })}
                        >
                          <i className="fa-solid fa-wand-magic-sparkles"></i>{' '}
                          {bgRemoveState.hasVideoCutout ? 'Tách nền lại Video (AI Mọi vật thể)' : 'Bắt đầu tách nền Video (AI Mọi vật thể)'}
                        </button>
                      </>
                    );
                  })()}
                </div>
              )}

              {/* Ready / Idle / Error status */}
              {!isBgRemoveBusy && bgRemoveState.status === 'ready' && bgRemoveState.message && (
                <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                  <small style={{ color: '#10b981', fontSize: '11px' }}>
                    <i className="fa-solid fa-check-circle"></i> {bgRemoveState.message}
                  </small>
                  {!(mainTab === 'video' && effectiveAiMode === 'object') && (
                    <button
                      className="btn btn-secondary btn-small"
                      style={{ padding: '2px 8px', fontSize: '11px', flexShrink: 0 }}
                      onClick={() => bgRemoval?.runMainBgRemoval({ force: true })}
                    >
                      Tách lại
                    </button>
                  )}
                </div>
              )}

              {!isBgRemoveBusy && bgRemoveState.status === 'idle' && bgRemoveState.message && (
                <small style={{ color: 'var(--text-muted)', fontSize: '11px', display: 'block', marginTop: '6px' }}>
                  {bgRemoveState.message}
                </small>
              )}

              {!isBgRemoveBusy && bgRemoveState.status === 'error' && (
                <div style={{ marginTop: '8px' }}>
                  <small style={{ color: '#ff4d4f', fontSize: '11px', display: 'block', marginBottom: '6px' }}>
                    <i className="fa-solid fa-triangle-exclamation"></i> {bgRemoveState.error || 'Lỗi tách nền AI'}
                  </small>
                  <button
                    className="btn btn-secondary"
                    style={{ width: '100%', fontSize: '12px' }}
                    onClick={() => bgRemoval?.runMainBgRemoval({ force: true, allowHeavyVideo: mainTab === 'video' && effectiveAiMode === 'object' })}
                  >
                    <i className="fa-solid fa-rotate-right"></i> Thử lại tách nền AI
                  </button>
                </div>
              )}

              <button
                id="btn-optimize-cutout-layout"
                className="btn btn-secondary"
                style={{ width: '100%', marginTop: '8px', fontSize: '12px' }}
                title="Bật Hiện đầy đủ, tắt viền và tắt quay để nhân vật tách nền hiển thị tự nhiên"
                onClick={handleOptimizeCutoutDisplay}
              >
                <i className="fa-solid fa-sparkles"></i> Tối ưu hiển thị tách nền (bỏ viền &amp; quay)
              </button>
            </div>
          )}
        </div>
        {mainTab === 'video' && mediaInfo.hasMainVideo && (
          <button className="btn btn-secondary" style={{ width: '100%', marginTop: '8px' }} onClick={handleUseMainVideoAudio}>
            <i className="fa-solid fa-volume-high"></i> Dùng âm thanh từ video chính
          </button>
        )}
        <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
          <button className="btn btn-secondary" style={{ flex: 1 }} onClick={handleClearMain}>
            <i className="fa-solid fa-trash"></i> Xóa ảnh/video chính
          </button>
          <button className="btn btn-secondary" style={{ flex: 1 }} onClick={handleResetMain}>
            <i className="fa-solid fa-rotate-left"></i> Mặc định
          </button>
        </div>
      </div>

      {/* PIP Media */}
      <div className="panel-section">
        <h3>
          <i className="fa-solid fa-clone"></i> Ảnh Thu Nhỏ (PIP)
          <button className="btn btn-primary btn-small" style={{ float: 'right', padding: '2px 8px', fontSize: '12px' }} onClick={handleAddPip}>
            <i className="fa-solid fa-plus"></i> Thêm PIP
          </button>
        </h3>

        {pips.map((pip, index) => (
          <div key={pip.id} style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '12px', marginTop: '15px', position: 'relative' }}>
            <h4 style={{ margin: '0 0 10px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>PIP #{index + 1}</span>
              <button className="btn btn-small btn-secondary" style={{ color: '#ff4d4f' }} onClick={() => handleRemovePip(pip.id)}>
                <i className="fa-solid fa-trash"></i>
              </button>
            </h4>

            <FileUploadZone id={`upload-pip-${pip.id}`} accept="image/*" icon="fa-image"
              label="Chọn Ảnh PIP" fileInfo={pipNames[pip.id] || 'Chưa có ảnh'} onFile={(file) => handlePipImage(file, pip.id)} />

            <div style={{ marginTop: '15px' }}>
              <ToggleRow id={`toggle-pip-${pip.id}`} label="Bật hiển thị PIP"
                checked={pip.enabled === true} onChange={(c) => updatePip(pip.id, { enabled: c })} />
            </div>

            {pip.enabled && (
              <>
                <div className="form-grid mt-2">
                  <SliderRow id={`slider-pip-x-${pip.id}`} label="Vị trí X" min={0} max={100} step={0.1}
                    value={pip.x ?? 80} displayValue={`${pip.x ?? 80}%`}
                    onChange={(val) => updatePip(pip.id, { x: val })} />
                  <SliderRow id={`slider-pip-y-${pip.id}`} label="Vị trí Y" min={0} max={100} step={0.1}
                    value={pip.y ?? 80} displayValue={`${pip.y ?? 80}%`}
                    onChange={(val) => updatePip(pip.id, { y: val })} />
                </div>

                <SliderRow id={`slider-pip-size-${pip.id}`} label="Kích thước" min={20} max={800} step={5}
                  value={pip.size ?? 200} displayValue={`${pip.size ?? 200}px`}
                  onChange={(val) => updatePip(pip.id, { size: val })} />

                <div className="form-group">
                  <label>Hình dáng (Cắt ảnh)</label>
                  <select
                    value={pip.shape || 'rectangle'}
                    onChange={(e) => updatePip(pip.id, { shape: e.target.value })}
                  >
                    <option value="rectangle">Chữ nhật (Mặc định)</option>
                    <option value="square">Hình vuông 1:1</option>
                    <option value="circle">Hình tròn</option>
                  </select>
                </div>

                {pip.shape !== 'circle' && (
                  <SliderRow id={`slider-pip-radius-${pip.id}`} label="Độ bo góc" min={0} max={100}
                    value={pip.borderRadius ?? 12} displayValue={`${pip.borderRadius ?? 12}px`}
                    onChange={(val) => updatePip(pip.id, { borderRadius: val })} />
                )}

                <h4 style={{ marginTop: '15px', color: 'var(--color-primary)', fontSize: '13px' }}>Thời gian hiển thị</h4>
                <div className="form-grid">
                  <div className="form-group">
                    <label>Bắt đầu (s)</label>
                    <input type="number" step="0.5" value={pip.startTime ?? 0}
                      onChange={(e) => updatePip(pip.id, { startTime: parseFloat(e.target.value) || 0 })} />
                  </div>
                  <div className="form-group">
                    <label>Kết thúc (s) - 0 là luôn hiện</label>
                    <input type="number" step="0.5" value={pip.endTime ?? 0}
                      onChange={(e) => updatePip(pip.id, { endTime: parseFloat(e.target.value) || 0 })} />
                  </div>
                </div>

                <div className="form-grid">
                  <SliderRow id={`slider-pip-fadein-${pip.id}`} label="Hiện dần (s)" min={0} max={5} step={0.1}
                    value={pip.fadeIn ?? 0.5} displayValue={`${pip.fadeIn ?? 0.5}s`}
                    onChange={(val) => updatePip(pip.id, { fadeIn: val })} />
                  <SliderRow id={`slider-pip-fadeout-${pip.id}`} label="Mờ dần (s)" min={0} max={5} step={0.1}
                    value={pip.fadeOut ?? 0.5} displayValue={`${pip.fadeOut ?? 0.5}s`}
                    onChange={(val) => updatePip(pip.id, { fadeOut: val })} />
                </div>
              </>
            )}
          </div>
        ))}

        {pips.length === 0 && (
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', textAlign: 'center', marginTop: '15px' }}>
            Chưa có PIP nào. Bấm &quot;Thêm PIP&quot; để tạo.
          </p>
        )}
      </div>

      {/* Time Offset Controls */}
      <div className="panel-section">
        <h3><i className="fa-solid fa-clock-rotate-left"></i> Độ lệch thời gian (Offset)</h3>
        <div className="form-grid">
          <div className="form-group">
            <label htmlFor="input-preview-offset">Bản xem web (ms)</label>
            <input type="number" id="input-preview-offset" step="50" value={previewOffset}
              onChange={(e) => set({ previewOffset: parseInt(e.target.value) || 0 })} />
            <small style={{ color: 'var(--text-muted)', fontSize: '11px', display: 'block', marginTop: '4px' }}>
              VD: +500 dịch chuyển chữ/hình lên sớm hơn 0.5s.
            </small>
          </div>
          <div className="form-group">
            <label htmlFor="input-export-offset">Video xuất ra (ms)</label>
            <input type="number" id="input-export-offset" step="50" value={exportOffset}
              onChange={(e) => set({ exportOffset: parseInt(e.target.value) || 0 })} />
            <small style={{ color: 'var(--text-muted)', fontSize: '11px', display: 'block', marginTop: '4px' }}>
              Thường để bằng 0 trừ khi video xuất bị lệch tiếng.
            </small>
          </div>
        </div>
      </div>
    </>
  );
}
