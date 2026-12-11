/**
 * App.jsx
 * Root component — wires all hooks, refs, and components together.
 * Handles global keyboard events, audio timeupdate, and the mark-timing flow.
 */
import { useRef, useEffect, useCallback } from 'react';

import useAppStore from './store/useAppStore';
import { useAudio } from './hooks/useAudio';
import { useCanvas } from './hooks/useCanvas';
import { useExport } from './hooks/useExport';
import { useMainBgRemoval } from './hooks/useMainBgRemoval';
import { buildLyricsFromRaw, findFirstUnsyncedIndex } from './lib/lyricsParser';
import { loadFileFromIDB, getAllKeysFromIDB } from './lib/idb';
import { resetScrollY } from './lib/canvasRenderer';
import { isPotentiallyAnimatedImage, decodeAnimatedImage, disposeAnimatedImage } from './lib/animatedImage';

import Header from './components/Header';
import LeftSidebar from './components/LeftSidebar';
import RightSidebar from './components/RightSidebar';
import PreviewCanvas from './components/Preview/PreviewCanvas';
import PlaybackControls from './components/Preview/PlaybackControls';
import ExportModal from './components/modals/ExportModal';
import { ToastContainer, showToast } from './components/ui/Toast';

export default function App() {
  // ── Refs ───────────────────────────────────────────────────────────────────
  const audioRef = useRef(null);
  const canvasRef = useRef(null);
  const playbackControlsRef = useRef(null);

  // Media element refs (passed into canvas renderer)
  const mediaRefs = {
    bgImage: useRef(new Image()),
    bgAnimated: useRef(null),
    bgVideo: useRef(Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true, preload: 'auto' })),
    bgVideoFile: useRef(null),
    bgLoadToken: useRef(0),
    bgMediaType: useRef(useAppStore.getState().bgMediaType || 'default'),
    mainImage: useRef(new Image()),
    mainImageFile: useRef(null),
    mainAnimated: useRef(null),
    mainVideo: useRef(Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true, preload: 'auto' })),
    mainVideoFile: useRef(null),
    mainLoadToken: useRef(0),
    mainMediaType: useRef(useAppStore.getState().mainMediaType || 'default'),
    mainCutoutImage: useRef(null),
    mainCutoutGif: useRef(null),
    mainCutoutVideo: useRef(null),
    mainVideoMaskCanvas: useRef(null),
    mainCutoutMeta: useRef({ imageKey: '', gifKey: '', videoKey: '' }),
    pipImages: useRef({}),
  };

  // ── Store ──────────────────────────────────────────────────────────────────
  const lyrics = useAppStore((s) => s.lyrics);
  const markKeys = useAppStore((s) => s.markKeys);
  const syncCursorIndex = useAppStore((s) => s.syncCursorIndex);
  const resetToDefaults = useAppStore((s) => s.resetToDefaults);
  const updateLyrics = useAppStore((s) => s.updateLyrics);
  const setSyncCursor = useAppStore((s) => s.setSyncCursor);
  const set = useAppStore((s) => s.set);

  // ── Hooks ──────────────────────────────────────────────────────────────────
  const {
    audioCtxRef, gainRef, speakerGainRef, audioDestRef,
    initAudioContext, updateGainAndFades, loadAudioFile,
    getAudioData,
  } = useAudio(audioRef);

  const { updateCanvasSize, startRenderLoop, stopRenderLoop } = useCanvas(canvasRef, audioRef, mediaRefs, getAudioData);

  const {
    showModal, exportStep,
    exportPhase, exportDesc, exportProgress, exportStatusText, downloadUrl, downloadFilename,
    openExportModal, startExport, cancelExport, closeModal,
  } = useExport(canvasRef, audioRef, mediaRefs, speakerGainRef, audioCtxRef);

  const bgRemoval = useMainBgRemoval(mediaRefs);

  // ── Boot: restore lyrics from saved state ─────────────────────────────────
  useEffect(() => {
    const st = useAppStore.getState();
    if (st.rawLyrics && st.lyrics.length === 0) {
      const lyr = buildLyricsFromRaw(st.rawLyrics, st.timings, []);
      updateLyrics(lyr);
      setSyncCursor(findFirstUnsyncedIndex(lyr));
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Boot: restore media from IndexedDB ────────────────────────────────────
  useEffect(() => {
    const restoreMedia = async () => {
      try {
        const st = useAppStore.getState();
        const setMediaInfo = st.setMediaInfo;

        const audioFile = await loadFileFromIDB('audio');
        if (audioFile) {
          loadAudioFile(audioFile);
          setMediaInfo({ audio: audioFile.name });
        }

        const bgImg = await loadFileFromIDB('bg_image');
        if (bgImg) {
          mediaRefs.bgImage.current.src = URL.createObjectURL(bgImg);
          setMediaInfo({ bgImage: bgImg.name, bgIsAnimated: false });
          if (isPotentiallyAnimatedImage(bgImg)) {
            const token = ++mediaRefs.bgLoadToken.current;
            decodeAnimatedImage(bgImg).then((decoded) => {
              if (token !== mediaRefs.bgLoadToken.current) {
                disposeAnimatedImage(decoded);
                return;
              }
              if (decoded?.isAnimated) {
                disposeAnimatedImage(mediaRefs.bgAnimated.current);
                mediaRefs.bgAnimated.current = decoded;
                setMediaInfo({
                  bgImage: `${bgImg.name} (GIF động • ${decoded.frameCount} frames • ${decoded.totalDuration.toFixed(1)}s)`,
                  bgIsAnimated: true,
                });
              }
            }).catch(() => {});
          }
        }

        const bgVid = await loadFileFromIDB('bg_video');
        if (bgVid) {
          const v = mediaRefs.bgVideo.current;
          mediaRefs.bgVideoFile.current = bgVid;
          v.loop = st.bgMediaLoop !== false;
          v.src = URL.createObjectURL(bgVid);
          v.addEventListener('loadedmetadata', () => {
            const durText = Number.isFinite(v.duration) && v.duration > 0 ? ` (${v.duration.toFixed(1)}s)` : '';
            setMediaInfo({ bgVideo: `${bgVid.name}${durText}`, hasBgVideo: true });
            try { v.currentTime = 0; } catch { /* ignore */ }
          }, { once: true });
          v.load();
          setMediaInfo({ bgVideo: bgVid.name, hasBgVideo: true });
        }

        const mainImg = await loadFileFromIDB('main_image');
        let mainGifRestorePromise = null;
        if (mainImg) {
          mediaRefs.mainImageFile.current = mainImg;
          mediaRefs.mainImage.current.src = URL.createObjectURL(mainImg);
          setMediaInfo({ mainImage: mainImg.name, mainIsAnimated: false });
          if (isPotentiallyAnimatedImage(mainImg)) {
            const token = ++mediaRefs.mainLoadToken.current;
            mainGifRestorePromise = decodeAnimatedImage(mainImg).then((decoded) => {
              if (token !== mediaRefs.mainLoadToken.current) {
                disposeAnimatedImage(decoded);
                return;
              }
              if (decoded?.isAnimated) {
                disposeAnimatedImage(mediaRefs.mainAnimated.current);
                mediaRefs.mainAnimated.current = decoded;
                setMediaInfo({
                  mainImage: `${mainImg.name} (GIF động • ${decoded.frameCount} frames • ${decoded.totalDuration.toFixed(1)}s)`,
                  mainIsAnimated: true,
                });
              }
            }).catch(() => {});
          }
        }

        const mainVid = await loadFileFromIDB('main_video');
        if (mainVid) {
          const v = mediaRefs.mainVideo.current;
          mediaRefs.mainVideoFile.current = mainVid;
          v.loop = st.mainMediaLoop !== false;
          v.src = URL.createObjectURL(mainVid);
          v.addEventListener('loadedmetadata', () => {
            const durText = Number.isFinite(v.duration) && v.duration > 0 ? ` (${v.duration.toFixed(1)}s)` : '';
            setMediaInfo({ mainVideo: `${mainVid.name}${durText}`, hasMainVideo: true });
            try { v.currentTime = 0; } catch { /* ignore */ }
          }, { once: true });
          v.load();
          setMediaInfo({ mainVideo: mainVid.name, hasMainVideo: true });
        }

        // Resolve active media types cleanly (respecting saved selection & migrating legacy sessions)
        let resolvedBgType = st.bgMediaType || 'default';
        if (resolvedBgType === 'video' && !bgVid) resolvedBgType = bgImg ? 'image' : 'default';
        else if (resolvedBgType === 'image' && !bgImg) resolvedBgType = bgVid ? 'video' : 'default';
        else if (resolvedBgType === 'default') {
          if (bgVid) resolvedBgType = 'video';
          else if (bgImg) resolvedBgType = 'image';
        }

        let resolvedMainType = st.mainMediaType || 'default';
        if (resolvedMainType === 'video' && !mainVid) resolvedMainType = mainImg ? 'image' : 'default';
        else if (resolvedMainType === 'image' && !mainImg) resolvedMainType = mainVid ? 'video' : 'default';
        else if (resolvedMainType === 'default') {
          if (mainVid) resolvedMainType = 'video';
          else if (mainImg) resolvedMainType = 'image';
        }

        mediaRefs.bgMediaType.current = resolvedBgType;
        mediaRefs.mainMediaType.current = resolvedMainType;
        if (resolvedBgType !== st.bgMediaType || resolvedMainType !== st.mainMediaType) {
          st.set({ bgMediaType: resolvedBgType, mainMediaType: resolvedMainType });
        }

        // If AI background removal was persisted ON, wait for any GIF decode then resume cleanly
        if (st.mainBgRemoveEnabled && (resolvedMainType === 'image' || resolvedMainType === 'video')) {
          if (mainGifRestorePromise) await mainGifRestorePromise;
          bgRemoval.runMainBgRemoval({ overrideMediaType: resolvedMainType });
        }

        const keys = await getAllKeysFromIDB();
        const pipKeys = keys.filter(k => k.startsWith('pip_image_'));
        for (const k of pipKeys) {
          const pipImg = await loadFileFromIDB(k);
          if (pipImg) {
            const img = new Image();
            img.src = URL.createObjectURL(pipImg);
            mediaRefs.pipImages.current[k] = img;
          }
        }
      } catch (e) {
        console.warn('IDB restore failed:', e);
      }
    };
    restoreMedia();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Start render loop once ────────────────────────────────────────────────
  useEffect(() => {
    startRenderLoop(
      () => audioRef.current?.duration || 60,
      () => updateGainAndFades(),
    );
    return () => stopRenderLoop();
  }, [startRenderLoop, stopRenderLoop, updateGainAndFades]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Audio timeupdate → playback controls ─────────────────────────────────
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onTimeUpdate = () => {
      // Forward to PlaybackControls static handler
      PlaybackControls._handleTimeUpdate?.();

      const st = useAppStore.getState();
      const offset = (st.previewOffset || 0) / 1000;
      const audioStart = parseFloat(st.audioStart) || 0;
      const audioEndRaw = st.audioEnd;
      const dur = audio.duration || 60;
      const end = (!audioEndRaw || audioEndRaw === 'auto' || isNaN(parseFloat(audioEndRaw))) ? dur : parseFloat(audioEndRaw);

      const t = audio.currentTime + offset;

      // ── Enforce trim start boundary ──────────────────────────────────────
      if (t < audioStart) {
        audio.currentTime = audioStart - offset;
        return;
      }

      // ── Enforce trim end boundary ────────────────────────────────────────
      if (t >= end) {
        audio.pause();
        audio.currentTime = audioStart - offset;
        PlaybackControls._setIsPlaying?.(false);
        if (mediaRefs.bgVideo.current) mediaRefs.bgVideo.current.pause();
        if (mediaRefs.mainVideo.current) mediaRefs.mainVideo.current.pause();
      }

      // Highlight active timing row
      const timingRows = document.querySelectorAll('.timing-row-new');
      let activePlayIdx = -1;
      st.lyrics.forEach((l, i) => {
        const timeVal = l.time;
        if (timeVal !== null && timeVal !== undefined && !(i > 0 && timeVal === 0) && t >= timeVal) activePlayIdx = i;
      });
      timingRows.forEach((row, i) => {
        if (i === activePlayIdx) { row.classList.add('playing'); }
        else { row.classList.remove('playing'); }
      });
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    // Also update display when audio metadata loads (so trim duration shows correctly)
    audio.addEventListener('loadedmetadata', onTimeUpdate);
    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onTimeUpdate);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Mark timing ───────────────────────────────────────────────────────────
  const markCurrentTiming = useCallback(() => {
    initAudioContext();
    const audio = audioRef.current;
    if (!audio || lyrics.length === 0) return;
    
    const st = useAppStore.getState();
    const offset = (st.previewOffset || 0) / 1000;
    const cur = audio.currentTime + offset;
    const idx = st.syncCursorIndex;
    const updated = [...st.lyrics];
    
    if (st.syncMode === 'karaoke') {
      if (st.karaokeCursorState === 'start') {
        updated[idx] = { ...updated[idx], time: cur, endTime: null };
        updateLyrics(updated);
        set({ karaokeCursorState: 'end' });
        showToast(`✓ Bắt đầu dòng ${idx + 1} tại ${cur.toFixed(2)}s`, 'success', 1000);
      } else {
        updated[idx] = { ...updated[idx], endTime: cur };
        updateLyrics(updated);
        set({ karaokeCursorState: 'start' });
        if (idx < updated.length - 1) setSyncCursor(idx + 1);
        showToast(`✓ Kết thúc dòng ${idx + 1} tại ${cur.toFixed(2)}s`, 'success', 1000);
      }
    } else {
      updated[idx] = { ...updated[idx], time: cur };
      updateLyrics(updated);
      if (idx < updated.length - 1) setSyncCursor(idx + 1);
      showToast(`✓ Đánh dấu tại ${cur.toFixed(2)}s`, 'success', 1500);
    }
  }, [initAudioContext, audioRef, lyrics.length, updateLyrics, setSyncCursor, set]);

  // ── Global keyboard handler ───────────────────────────────────────────────
  useEffect(() => {
    const onKeyDown = (e) => {
      // Don't intercept while typing in inputs
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const st = useAppStore.getState();
      const key = e.code; // e.g. "Space", "Enter", "KeyA"

      if (st.markKeys.includes(key) || st.markKeys.includes(e.key)) {
        e.preventDefault();
        markCurrentTiming();
        return;
      }

      // Space fallback for play/pause when not a mark key
      if (e.key === ' ' && !st.markKeys.includes('Space')) {
        e.preventDefault();
        const audio = audioRef.current;
        if (!audio) return;
        initAudioContext();
        if (audio.paused) {
          const start = parseFloat(st.audioStart) || 0;
          const offset = (st.previewOffset || 0) / 1000;
          const t = audio.currentTime + offset;
          if (t < start) audio.currentTime = start - offset;
          audio.play();
          PlaybackControls._setIsPlaying?.(true);
          if ((st.bgMediaType || mediaRefs.bgMediaType.current) === 'video' && mediaRefs.bgVideo.current?.src) {
            mediaRefs.bgVideo.current.play().catch(() => {});
          }
          if ((st.mainMediaType || mediaRefs.mainMediaType.current) === 'video' && mediaRefs.mainVideo.current?.src) {
            mediaRefs.mainVideo.current.play().catch(() => {});
          }
        } else {
          audio.pause();
          PlaybackControls._setIsPlaying?.(false);
          if (mediaRefs.bgVideo.current) mediaRefs.bgVideo.current.pause();
          if (mediaRefs.mainVideo.current) mediaRefs.mainVideo.current.pause();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [markCurrentTiming, initAudioContext, audioRef]);

  // ── Reset ─────────────────────────────────────────────────────────────────
  const handleReset = () => {
    if (!window.confirm('Cài lại toàn bộ thông số mặc định? Dữ liệu hiện tại sẽ bị xóa.')) return;
    bgRemoval.clearMainCutouts('all');
    resetToDefaults();
    mediaRefs.bgMediaType.current = 'default';
    mediaRefs.mainMediaType.current = 'default';
    if (mediaRefs.bgVideo.current) mediaRefs.bgVideo.current.pause();
    if (mediaRefs.mainVideo.current) mediaRefs.mainVideo.current.pause();
    updateCanvasSize();
    showToast('Đã cài lại mặc định.', 'info');
  };

  // ── Export (stop render loop first) ──────────────────────────────────────
  const handleExport = useCallback(async () => {
    stopRenderLoop();
    await startExport();
    startRenderLoop(
      () => audioRef.current?.duration || 60,
      () => updateGainAndFades(),
    );
  }, [stopRenderLoop, startExport, startRenderLoop, audioRef, updateGainAndFades]);

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="app-container">
      <Header onReset={handleReset} onExport={openExportModal} />

      <main className="app-workspace">
        <LeftSidebar mediaRefs={mediaRefs} loadAudioFile={loadAudioFile} bgRemoval={bgRemoval} />

        <section className="workspace-center">
          <PreviewCanvas canvasRef={canvasRef} />
          <PlaybackControls
            ref={playbackControlsRef}
            audioRef={audioRef}
            initAudioContext={initAudioContext}
            onMarkTiming={markCurrentTiming}
            mediaRefs={mediaRefs}
          />
        </section>

        <RightSidebar audioRef={audioRef} initAudioContext={initAudioContext} />
      </main>

      {/* Hidden audio element */}
      <audio ref={audioRef} id="audio-player" style={{ display: 'none' }} />

      <ExportModal
        show={showModal}
        step={exportStep}
        phase={exportPhase}
        desc={exportDesc}
        progress={exportProgress}
        statusText={exportStatusText}
        downloadUrl={downloadUrl}
        downloadFilename={downloadFilename}
        onStartExport={handleExport}
        onCancel={cancelExport}
        onClose={closeModal}
      />

      <ToastContainer />
    </div>
  );
}
