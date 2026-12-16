/**
 * components/LeftSidebar/PipCard.jsx
 * Full-featured PIP card with feature parity to Main Media:
 * - Image, Animated GIF/WebP, and Video upload with auto-looping
 * - Client-side AI Background Removal (Auto / Object / Person + threshold/softness)
 * - Shape, border toggle, full uncropped toggle, size (20..1200px), X/Y
 * - Spin + speed, Floating + speed, Scale / Beat / Audio / Heartbeat / Pulse
 * - Display timing (startTime, endTime, fadeIn, fadeOut)
 */
import { useState } from 'react';
import useAppStore from '../../store/useAppStore';
import FileUploadZone from '../ui/FileUploadZone';
import SliderRow from '../ui/SliderRow';
import ToggleRow from '../ui/ToggleRow';
import { showToast } from '../ui/Toast';
import { saveFileToIDB, removeFileFromIDB } from '../../lib/idb';
import { isPotentiallyAnimatedImage, decodeAnimatedImage, disposeAnimatedImage } from '../../lib/animatedImage';
import { resolveEffectiveAiMode, estimateVideoObjectFrames } from '../../lib/aiBgRemover';
import {
  ensurePipMediaEntry,
  revokeBlobUrlSafe,
  bumpMediaVersion,
  clearPipEntryMedia,
} from '../../lib/pipMediaManager';

const EMPTY_PIP_INFO = {
  imageName: 'Chưa có ảnh/GIF',
  videoName: 'Chưa có video PIP',
  hasVideo: false,
  isAnimated: false,
};

const EMPTY_BG_STATE = {
  status: 'idle',
  progress: 0,
  message: '',
  hasImageCutout: false,
  hasGifCutout: false,
  hasVideoCutout: false,
  mpReady: false,
  error: '',
};

export default function PipCard({ pip, index, mediaRefs, loadAudioFile, bgRemoval, onRemove }) {
  const [collapsed, setCollapsed] = useState(false);

  const updatePip = useAppStore((s) => s.updatePip);
  const setPipMediaInfo = useAppStore((s) => s.setPipMediaInfo);
  const setMediaInfo = useAppStore((s) => s.setMediaInfo);
  const info = useAppStore((s) => s.pipMediaInfo[pip.id]) || EMPTY_PIP_INFO;
  const bgState = useAppStore((s) => s.pipBgRemoveStates[pip.id]) || EMPTY_BG_STATE;

  const pipTab = pip.mediaType === 'video' ? 'video' : 'image';
  const currentKind = pipTab === 'video' ? 'video' : (info.isAnimated ? 'gif' : 'image');
  const effectiveAiMode = resolveEffectiveAiMode(pip.bgRemoveMode || 'auto', currentKind);
  const isBgBusy = bgState.status === 'loading' || bgState.status === 'processing';

  const patch = (partial) => updatePip(pip.id, partial);

  const handlePipVideo = (file) => {
    if (file.type?.startsWith('image/')) {
      handlePipImage(file);
      return;
    }

    bgRemoval?.clearPipCutouts(pip.id, 'video');
    const entry = ensurePipMediaEntry(mediaRefs, pip.id);
    const v = entry.video;
    const oldSrc = v.src;
    v.pause();
    const url = URL.createObjectURL(file);
    entry.videoFile = file;
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.loop = pip.mediaLoop !== false;
    v.src = url;
    revokeBlobUrlSafe(oldSrc);

    v.addEventListener('loadedmetadata', () => {
      const durText = Number.isFinite(v.duration) && v.duration > 0 ? ` (${v.duration.toFixed(1)}s)` : '';
      setPipMediaInfo(pip.id, { videoName: `${file.name}${durText}`, hasVideo: true });
      try { v.currentTime = 0; } catch { /* ignore */ }
    }, { once: true });
    v.load();

    patch({ mediaType: 'video', enabled: true });
    setPipMediaInfo(pip.id, { videoName: file.name, hasVideo: true });
    saveFileToIDB(`pip_video_${pip.id}`, file).catch(() => {});
    bumpMediaVersion(mediaRefs);
    showToast(`Đã tải video cho PIP #${index + 1}! Sẽ tự động lặp nếu ngắn hơn thời gian hiện.`, 'success', 3000);

    const latestPip = useAppStore.getState().pips.find((p) => p.id === pip.id);
    if (latestPip?.bgRemoveEnabled) {
      bgRemoval?.runPipBgRemoval(pip.id, { overrideMediaType: 'video' });
    }
  };

  const handlePipImage = (file) => {
    if (file.type?.startsWith('video/')) {
      handlePipVideo(file);
      return;
    }

    bgRemoval?.clearPipCutouts(pip.id, 'image');
    const entry = ensurePipMediaEntry(mediaRefs, pip.id);
    const oldSrc = entry.image.src;
    const url = URL.createObjectURL(file);
    entry.imageFile = file;
    entry.image.src = url;
    revokeBlobUrlSafe(oldSrc);

    disposeAnimatedImage(entry.animated);
    entry.animated = null;
    if (entry.video && !entry.video.paused) entry.video.pause();

    patch({ mediaType: 'image', enabled: true });
    setPipMediaInfo(pip.id, { imageName: file.name, isAnimated: false });
    saveFileToIDB(`pip_image_${pip.id}`, file).catch(() => {});
    bumpMediaVersion(mediaRefs);

    const token = ++entry.loadToken;
    if (isPotentiallyAnimatedImage(file)) {
      setPipMediaInfo(pip.id, { imageName: `${file.name} (Đang đọc GIF động...)` });
      decodeAnimatedImage(file)
        .then((decoded) => {
          if (token !== entry.loadToken) {
            disposeAnimatedImage(decoded);
            return;
          }
          if (decoded?.isAnimated) {
            disposeAnimatedImage(entry.animated);
            entry.animated = decoded;
            bumpMediaVersion(mediaRefs);
            setPipMediaInfo(pip.id, {
              imageName: `${file.name} (GIF động • ${decoded.frameCount} frames • ${decoded.totalDuration.toFixed(1)}s)`,
              isAnimated: true,
            });
            showToast(`Đã tải GIF động cho PIP #${index + 1} (${decoded.frameCount} frames).`, 'success', 2800);
          } else {
            setPipMediaInfo(pip.id, { imageName: file.name, isAnimated: false });
          }
          const latestPip = useAppStore.getState().pips.find((p) => p.id === pip.id);
          if (latestPip?.bgRemoveEnabled) {
            bgRemoval?.runPipBgRemoval(pip.id, { force: true, overrideMediaType: 'image' });
          }
        })
        .catch(() => {
          if (token === entry.loadToken) {
            setPipMediaInfo(pip.id, { imageName: file.name, isAnimated: false });
            const latestPip = useAppStore.getState().pips.find((p) => p.id === pip.id);
            if (latestPip?.bgRemoveEnabled) {
              bgRemoval?.runPipBgRemoval(pip.id, { force: true, overrideMediaType: 'image' });
            }
          }
        });
    } else {
      const latestPip = useAppStore.getState().pips.find((p) => p.id === pip.id);
      if (latestPip?.bgRemoveEnabled) {
        bgRemoval?.runPipBgRemoval(pip.id, { force: true, overrideMediaType: 'image' });
      }
    }
  };

  const switchPipTab = (nextType) => {
    patch({ mediaType: nextType });
    const entry = mediaRefs.pipMedia?.current?.[pip.id];
    if (nextType !== 'video' && entry?.video && !entry.video.paused) {
      entry.video.pause();
    }
    if (pip.bgRemoveEnabled) {
      bgRemoval?.runPipBgRemoval(pip.id, { overrideMediaType: nextType });
    }
  };

  const handleClearPipMedia = () => {
    bgRemoval?.clearPipCutouts(pip.id, 'all');
    clearPipEntryMedia(mediaRefs, pip.id);
    setPipMediaInfo(pip.id, {
      imageName: 'Chưa có ảnh/GIF',
      videoName: 'Chưa có video PIP',
      hasVideo: false,
      isAnimated: false,
    });
    removeFileFromIDB(`pip_image_${pip.id}`).catch(() => {});
    removeFileFromIDB(`pip_video_${pip.id}`).catch(() => {});
  };

  const handleUsePipVideoAudio = () => {
    const file = mediaRefs.pipMedia?.current?.[pip.id]?.videoFile;
    if (!file) return;
    setMediaInfo({ audio: `Nhạc từ video PIP #${index + 1}: ${file.name}` });
    loadAudioFile(file);
    saveFileToIDB('audio', file).catch(() => {});
    showToast(`Đã lấy âm thanh từ video PIP #${index + 1} làm nhạc.`, 'info', 2500);
  };

  const handleToggleBgRemove = (enabled) => {
    patch({ bgRemoveEnabled: enabled });
    if (enabled) {
      bgRemoval?.runPipBgRemoval(pip.id);
    } else {
      bgRemoval?.cancelPipBgRemoval(pip.id);
    }
  };

  const handleChangeBgRemoveMode = (nextMode) => {
    patch({ bgRemoveMode: nextMode });
    if (pip.bgRemoveEnabled) {
      bgRemoval?.runPipBgRemoval(pip.id, { overrideMode: nextMode });
    }
  };

  const handleOptimizeCutout = () => {
    patch({
      fullEnabled: true,
      borderEnabled: false,
      spinEnabled: false,
    });
    showToast(`Đã tối ưu tách nền cho PIP #${index + 1} (hiện đầy đủ, bỏ viền & quay).`, 'info', 2500);
  };

  const videoDur = mediaRefs.pipMedia?.current?.[pip.id]?.video?.duration || 0;

  return (
    <div
      style={{
        border: '1px solid var(--border-color, var(--color-border))',
        borderRadius: '8px',
        padding: '12px',
        marginTop: '14px',
        position: 'relative',
      }}
    >
      <h4
        style={{
          margin: collapsed ? '0' : '0 0 10px 0',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '6px',
        }}
      >
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          style={{
            background: 'none',
            border: 'none',
            color: '#fff',
            fontWeight: 600,
            fontSize: '13px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: 0,
          }}
        >
          <i className={`fa-solid fa-chevron-${collapsed ? 'right' : 'down'}`} style={{ fontSize: '11px', opacity: 0.8 }}></i>
          <span>PIP #{index + 1}</span>
          <span
            style={{
              fontSize: '10px',
              padding: '1px 6px',
              borderRadius: '999px',
              background: pip.enabled ? 'rgba(99, 102, 241, 0.25)' : 'rgba(255,255,255,0.08)',
              color: pip.enabled ? '#a5b4fc' : 'var(--text-muted)',
              fontWeight: 500,
            }}
          >
            {pipTab === 'video' ? 'Video' : (info.isAnimated ? 'GIF' : 'Ảnh')}
          </span>
        </button>

        <button
          type="button"
          className="btn btn-small btn-secondary"
          style={{ color: '#ff4d4f' }}
          title={`Xóa PIP #${index + 1}`}
          onClick={() => onRemove(pip.id)}
        >
          <i className="fa-solid fa-trash"></i>
        </button>
      </h4>

      {!collapsed && (
        <>
          {/* Media Type Selector: Image/GIF | Video */}
          <div className="media-type-selector">
            <button
              type="button"
              className={`toggle-media-type${pipTab === 'image' ? ' active' : ''}`}
              onClick={() => switchPipTab('image')}
            >
              Ảnh / GIF
            </button>
            <button
              type="button"
              className={`toggle-media-type${pipTab === 'video' ? ' active' : ''}`}
              onClick={() => switchPipTab('video')}
            >
              Video
            </button>
          </div>

          {pipTab === 'image' ? (
            <FileUploadZone
              id={`upload-pip-image-${pip.id}`}
              accept="image/*,.gif,.webp"
              icon="fa-image"
              label="Chọn Ảnh hoặc GIF động cho PIP"
              fileInfo={info.imageName}
              onFile={handlePipImage}
            />
          ) : (
            <FileUploadZone
              id={`upload-pip-video-${pip.id}`}
              accept="video/*"
              icon="fa-video"
              label="Chọn Video PIP (MP4, WebM...)"
              fileInfo={info.videoName}
              onFile={handlePipVideo}
            />
          )}

          {(pipTab === 'video' || info.isAnimated) && (
            <div style={{ marginTop: '8px' }}>
              <ToggleRow
                id={`toggle-pip-loop-${pip.id}`}
                label="Lặp lại video/GIF PIP khi hết"
                checked={pip.mediaLoop !== false}
                onChange={(c) => patch({ mediaLoop: c })}
              />
            </div>
          )}

          {pipTab === 'video' && info.hasVideo && (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ width: '100%', marginTop: '8px', fontSize: '12px' }}
              onClick={handleUsePipVideoAudio}
            >
              <i className="fa-solid fa-volume-high"></i> Dùng âm thanh từ video PIP
            </button>
          )}

          <button
            type="button"
            className="btn btn-secondary"
            style={{ width: '100%', marginTop: '8px', fontSize: '12px' }}
            onClick={handleClearPipMedia}
          >
            <i className="fa-solid fa-eraser"></i> Xóa ảnh/video PIP
          </button>

          {/* AI Background Removal for PIP */}
          <div
            style={{
              marginTop: '10px',
              padding: '9px 10px',
              borderRadius: '8px',
              border: '1px solid var(--color-border, rgba(255,255,255,0.1))',
              background: 'rgba(255, 46, 147, 0.05)',
            }}
          >
            <ToggleRow
              id={`toggle-pip-bg-remove-${pip.id}`}
              label="Xóa nền tự động bằng AI"
              checked={pip.bgRemoveEnabled === true}
              onChange={handleToggleBgRemove}
            />

            {pip.bgRemoveEnabled && (
              <div style={{ marginTop: '8px' }}>
                <div className="form-group" style={{ marginBottom: '8px' }}>
                  <label htmlFor={`select-pip-bg-mode-${pip.id}`}>Chế độ AI tách nền</label>
                  <select
                    id={`select-pip-bg-mode-${pip.id}`}
                    value={pip.bgRemoveMode || 'auto'}
                    onChange={(e) => handleChangeBgRemoveMode(e.target.value)}
                    disabled={isBgBusy}
                  >
                    <option value="auto">Tự động (Ảnh/GIF: Mọi vật thể • Video: Tách người nhanh)</option>
                    <option value="object">AI Mọi vật thể — Sắc nét (Người, Anime, Vật thể)</option>
                    <option value="person">AI Tách người — Siêu nhanh Real-time (MediaPipe)</option>
                  </select>
                </div>

                {effectiveAiMode === 'person' && (
                  <div style={{ marginTop: '6px' }}>
                    <SliderRow
                      id={`slider-pip-bg-thresh-${pip.id}`}
                      label="Độ chặt tách nền"
                      min={0.2}
                      max={0.85}
                      step={0.05}
                      value={pip.bgRemoveThreshold ?? 0.5}
                      displayValue={`${Math.round((pip.bgRemoveThreshold ?? 0.5) * 100)}%`}
                      onChange={(val) => patch({ bgRemoveThreshold: val })}
                    />
                    <SliderRow
                      id={`slider-pip-bg-soft-${pip.id}`}
                      label="Làm mềm viền AI"
                      min={0}
                      max={10}
                      step={0.5}
                      value={pip.bgRemoveSoftness ?? 2}
                      displayValue={`${pip.bgRemoveSoftness ?? 2}`}
                      onChange={(val) => patch({ bgRemoveSoftness: val })}
                    />
                    {pipTab !== 'video' && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ width: '100%', marginTop: '4px', fontSize: '12px' }}
                        disabled={isBgBusy}
                        onClick={() => bgRemoval?.runPipBgRemoval(pip.id, { force: true })}
                      >
                        <i className="fa-solid fa-sliders"></i> Áp dụng tinh chỉnh viền
                      </button>
                    )}
                  </div>
                )}

                {isBgBusy && (
                  <div style={{ marginTop: '8px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', marginBottom: '4px' }}>
                      <span style={{ color: 'var(--color-primary)' }}>
                        <i className="fa-solid fa-circle-notch fa-spin"></i> {bgState.message || 'Đang xử lý AI...'}
                      </span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        style={{ padding: '2px 8px', fontSize: '11px' }}
                        onClick={() => bgRemoval?.cancelPipBgRemoval(pip.id)}
                      >
                        Hủy
                      </button>
                    </div>
                    <div style={{ height: '6px', background: 'rgba(255,255,255,0.1)', borderRadius: '999px', overflow: 'hidden' }}>
                      <div
                        style={{
                          height: '100%',
                          width: `${Math.max(5, bgState.progress || 0)}%`,
                          background: 'var(--color-primary, #ff2e93)',
                          transition: 'width 0.2s ease',
                        }}
                      />
                    </div>
                  </div>
                )}

                {!isBgBusy && pipTab === 'video' && effectiveAiMode === 'object' && info.hasVideo && (
                  <div style={{ marginTop: '8px' }}>
                    {(() => {
                      const est = estimateVideoObjectFrames(videoDur);
                      return (
                        <>
                          <small style={{ color: 'var(--text-muted)', fontSize: '11px', display: 'block', marginBottom: '6px' }}>
                            {videoDur > 0
                              ? `Tách sẵn ~${est.frameCount} frames (${est.fps}fps) cho clip ${videoDur.toFixed(1)}s rồi tự lặp mượt.`
                              : 'Tách từng frame cho video ngắn (anime, nhân vật, vật thể).'}
                          </small>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ width: '100%', fontSize: '12px' }}
                            onClick={() => bgRemoval?.runPipBgRemoval(pip.id, { force: true, allowHeavyVideo: true })}
                          >
                            <i className="fa-solid fa-wand-magic-sparkles"></i>{' '}
                            {bgState.hasVideoCutout ? 'Tách nền lại Video PIP (AI Mọi vật thể)' : 'Bắt đầu tách nền Video PIP (AI Mọi vật thể)'}
                          </button>
                        </>
                      );
                    })()}
                  </div>
                )}

                {!isBgBusy && bgState.status === 'ready' && bgState.message && (
                  <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                    <small style={{ color: '#10b981', fontSize: '11px' }}>
                      <i className="fa-solid fa-check-circle"></i> {bgState.message}
                    </small>
                    {!(pipTab === 'video' && effectiveAiMode === 'object') && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        style={{ padding: '2px 8px', fontSize: '11px', flexShrink: 0 }}
                        onClick={() => bgRemoval?.runPipBgRemoval(pip.id, { force: true })}
                      >
                        Tách lại
                      </button>
                    )}
                  </div>
                )}

                {!isBgBusy && bgState.status === 'idle' && bgState.message && (
                  <small style={{ color: 'var(--text-muted)', fontSize: '11px', display: 'block', marginTop: '6px' }}>
                    {bgState.message}
                  </small>
                )}

                {!isBgBusy && bgState.status === 'error' && (
                  <div style={{ marginTop: '8px' }}>
                    <small style={{ color: '#ff4d4f', fontSize: '11px', display: 'block', marginBottom: '6px' }}>
                      <i className="fa-solid fa-triangle-exclamation"></i> {bgState.error || 'Lỗi tách nền AI'}
                    </small>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ width: '100%', fontSize: '12px' }}
                      onClick={() => bgRemoval?.runPipBgRemoval(pip.id, { force: true, allowHeavyVideo: pipTab === 'video' && effectiveAiMode === 'object' })}
                    >
                      <i className="fa-solid fa-rotate-right"></i> Thử lại tách nền AI
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ width: '100%', marginTop: '8px', fontSize: '12px' }}
                  onClick={handleOptimizeCutout}
                >
                  <i className="fa-solid fa-sparkles"></i> Tối ưu hiển thị tách nền (bỏ viền &amp; quay)
                </button>
              </div>
            )}
          </div>

          <div style={{ marginTop: '12px' }}>
            <ToggleRow
              id={`toggle-pip-${pip.id}`}
              label="Bật hiển thị PIP"
              checked={pip.enabled === true}
              onChange={(c) => patch({ enabled: c })}
            />
          </div>

          {pip.enabled && (
            <>
              {/* Layout & Shape */}
              <div className="form-grid mt-2">
                <SliderRow
                  id={`slider-pip-x-${pip.id}`}
                  label="Vị trí X"
                  min={0}
                  max={100}
                  step={0.1}
                  value={pip.x ?? 80}
                  displayValue={`${pip.x ?? 80}%`}
                  onChange={(val) => patch({ x: val })}
                />
                <SliderRow
                  id={`slider-pip-y-${pip.id}`}
                  label="Vị trí Y"
                  min={0}
                  max={100}
                  step={0.1}
                  value={pip.y ?? 80}
                  displayValue={`${pip.y ?? 80}%`}
                  onChange={(val) => patch({ y: val })}
                />
              </div>

              <SliderRow
                id={`slider-pip-size-${pip.id}`}
                label="Kích thước"
                min={20}
                max={1200}
                step={5}
                value={pip.size ?? 200}
                displayValue={`${pip.size ?? 200}px`}
                onChange={(val) => patch({ size: val })}
              />

              <div className="form-group">
                <label>Hình dáng (Cắt ảnh)</label>
                <select
                  value={pip.shape || 'rectangle'}
                  onChange={(e) => patch({ shape: e.target.value })}
                >
                  <option value="rectangle">Chữ nhật (Mặc định)</option>
                  <option value="square">Hình vuông 1:1</option>
                  <option value="circle">Hình tròn</option>
                </select>
              </div>

              {pip.shape !== 'circle' && !pip.fullEnabled && (
                <SliderRow
                  id={`slider-pip-radius-${pip.id}`}
                  label="Độ bo góc"
                  min={0}
                  max={100}
                  value={pip.borderRadius ?? 12}
                  displayValue={`${pip.borderRadius ?? 12}px`}
                  onChange={(val) => patch({ borderRadius: val })}
                />
              )}

              <ToggleRow
                id={`toggle-pip-border-${pip.id}`}
                label="Hiển thị viền (Border)"
                checked={pip.borderEnabled !== false}
                onChange={(c) => patch({ borderEnabled: c })}
              />
              <ToggleRow
                id={`toggle-pip-full-${pip.id}`}
                label="Hiện đầy đủ ảnh/video (không cắt)"
                checked={pip.fullEnabled === true}
                onChange={(c) => patch({ fullEnabled: c })}
              />

              {/* Motion & Beat / Pulse Effects (Same as Main Media!) */}
              <div
                style={{
                  marginTop: '12px',
                  padding: '9px 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--color-border, rgba(255,255,255,0.1))',
                  background: 'rgba(99, 102, 241, 0.05)',
                }}
              >
                <div style={{ fontSize: '12px', fontWeight: 600, color: '#fff', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <i className="fa-solid fa-circle-nodes" style={{ color: 'var(--color-accent)' }}></i>
                  Hiệu Ứng PIP (Giống Ảnh Chính)
                </div>

                <ToggleRow
                  id={`toggle-pip-spin-${pip.id}`}
                  label="Quay ảnh/video PIP"
                  checked={pip.spinEnabled === true}
                  onChange={(c) => patch({ spinEnabled: c })}
                />
                {pip.spinEnabled && (
                  <SliderRow
                    id={`slider-pip-spin-speed-${pip.id}`}
                    label="Tốc độ quay"
                    min={0.1}
                    max={10}
                    step={0.1}
                    value={pip.spinSpeed ?? 1.0}
                    displayValue={`${pip.spinSpeed ?? 1.0}x`}
                    onChange={(val) => patch({ spinSpeed: val })}
                  />
                )}

                <ToggleRow
                  id={`toggle-pip-float-${pip.id}`}
                  label="Hiệu ứng trôi nổi (Floating)"
                  checked={pip.floatEnabled === true}
                  onChange={(c) => patch({ floatEnabled: c })}
                />
                {pip.floatEnabled && (
                  <SliderRow
                    id={`slider-pip-float-speed-${pip.id}`}
                    label="Tốc độ trôi nổi"
                    min={0.1}
                    max={5}
                    step={0.1}
                    value={pip.floatSpeed ?? 1.0}
                    displayValue={`${pip.floatSpeed ?? 1.0}x`}
                    onChange={(val) => patch({ floatSpeed: val })}
                  />
                )}

                <ToggleRow
                  id={`toggle-pip-scale-${pip.id}`}
                  label="Phóng to - thu nhỏ / Nhịp tim"
                  checked={pip.scaleEnabled === true}
                  onChange={(c) => patch({ scaleEnabled: c })}
                />
                {pip.scaleEnabled && (
                  <>
                    <div className="form-group" style={{ marginTop: '6px' }}>
                      <label>Kiểu hiệu ứng phóng to</label>
                      <select
                        value={pip.scaleMode || 'beat'}
                        onChange={(e) => patch({ scaleMode: e.target.value })}
                      >
                        <option value="beat">Beat Sync Zoom (Theo nhịp beat)</option>
                        <option value="audio">Audio Reactive Scale (Theo âm lượng)</option>
                        <option value="heartbeat">Heartbeat Effect (Nhịp tim đập)</option>
                        <option value="pulse">Pulse Effect (Phóng to - thu nhỏ đều)</option>
                      </select>
                    </div>
                    <SliderRow
                      id={`slider-pip-scale-intensity-${pip.id}`}
                      label="Mức độ phóng to (Zoom)"
                      min={1}
                      max={30}
                      step={1}
                      value={pip.scaleIntensity ?? 8}
                      displayValue={`+${pip.scaleIntensity ?? 8}%`}
                      onChange={(val) => patch({ scaleIntensity: val })}
                    />
                    {(pip.scaleMode === 'heartbeat' || pip.scaleMode === 'pulse') && (
                      <SliderRow
                        id={`slider-pip-scale-speed-${pip.id}`}
                        label="Tốc độ nhịp đập"
                        min={0.2}
                        max={3}
                        step={0.1}
                        value={pip.scaleSpeed ?? 1.0}
                        displayValue={`${pip.scaleSpeed ?? 1.0}x`}
                        onChange={(val) => patch({ scaleSpeed: val })}
                      />
                    )}
                    {(pip.scaleMode === 'beat' || pip.scaleMode === 'audio' || !pip.scaleMode) && (
                      <SliderRow
                        id={`slider-pip-scale-sens-${pip.id}`}
                        label="Độ nhạy bắt nhạc (Sensitivity)"
                        min={0.2}
                        max={2.5}
                        step={0.1}
                        value={pip.scaleSensitivity ?? 1.0}
                        displayValue={`${pip.scaleSensitivity ?? 1.0}x`}
                        onChange={(val) => patch({ scaleSensitivity: val })}
                      />
                    )}
                  </>
                )}
              </div>

              {/* Display Timing */}
              <h4 style={{ marginTop: '14px', color: 'var(--color-primary)', fontSize: '13px' }}>Thời gian hiển thị</h4>
              <div className="form-grid">
                <div className="form-group">
                  <label>Bắt đầu (s)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={pip.startTime ?? 0}
                    onChange={(e) => patch({ startTime: parseFloat(e.target.value) || 0 })}
                  />
                </div>
                <div className="form-group">
                  <label>Kết thúc (s) - 0 là luôn hiện</label>
                  <input
                    type="number"
                    step="0.5"
                    value={pip.endTime ?? 0}
                    onChange={(e) => patch({ endTime: parseFloat(e.target.value) || 0 })}
                  />
                </div>
              </div>

              <div className="form-grid">
                <SliderRow
                  id={`slider-pip-fadein-${pip.id}`}
                  label="Hiện dần (s)"
                  min={0}
                  max={5}
                  step={0.1}
                  value={pip.fadeIn ?? 0.5}
                  displayValue={`${pip.fadeIn ?? 0.5}s`}
                  onChange={(val) => patch({ fadeIn: val })}
                />
                <SliderRow
                  id={`slider-pip-fadeout-${pip.id}`}
                  label="Mờ dần (s)"
                  min={0}
                  max={5}
                  step={0.1}
                  value={pip.fadeOut ?? 0.5}
                  displayValue={`${pip.fadeOut ?? 0.5}s`}
                  onChange={(val) => patch({ fadeOut: val })}
                />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
