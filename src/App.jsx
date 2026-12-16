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
import {
  ensurePipMediaEntry,
  disposeAllPipMediaEntries,
  pauseAllPipVideos,
} from './lib/pipMediaManager';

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

  // Stable media element refs container (initialized ONCE — never recreated on re-render!)
  const mediaRefsBox = useRef(null);
  if (!mediaRefsBox.current) {
    const st = useAppStore.getState();
    const bgImg = new Image();
    const mainImg = new Image();
    const bgVid = Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true, preload: 'auto' });
    const mainVid = Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true, preload: 'auto' });
    const mediaVersionRef = { current: 0 };
    const bumpMediaRev = () => { mediaVersionRef.current++; };
    bgImg.addEventListener('load', bumpMediaRev);
    mainImg.addEventListener('load', bumpMediaRev);
    bgVid.addEventListener('loadeddata', bumpMediaRev);
    bgVid.addEventListener('seeked', bumpMediaRev);
    mainVid.addEventListener('loadeddata', bumpMediaRev);
    mainVid.addEventListener('seeked', bumpMediaRev);

    mediaRefsBox.current = {
      mediaVersion: mediaVersionRef,
      bgImage: { current: bgImg },
      bgAnimated: { current: null },
      bgVideo: { current: bgVid },
      bgVideoFile: { current: null },
      bgLoadToken: { current: 0 },
      bgMediaType: { current: st.bgMediaType || 'default' },
      mainImage: { current: mainImg },
      mainImageFile: { current: null },
      mainAnimated: { current: null },
      mainVideo: { current: mainVid },
      mainVideoFile: { current: null },
      mainLoadToken: { current: 0 },
      mainMediaType: { current: st.mainMediaType || 'default' },
      mainCutoutImage: { current: null },
      mainCutoutGif: { current: null },
      mainCutoutVideo: { current: null },
      mainVideoMaskCanvas: { current: null },
      mainCutoutMeta: { current: { imageKey: '', gifKey: '', videoKey: '' } },
      pipImages: { current: {} },
      pipMedia: { current: {} },
    };
  }
  const mediaRefs = mediaRefsBox.current;

  // ── Store actions (subscribe ONLY to stable actions, never fast-changing arrays!) ──
  const resetToDefaults = useAppStore((s) => s.resetToDefaults);
  const updateLyrics = useAppStore((s) => s.updateLyrics);
  const setSyncCursor = useAppStore((s) => s.setSyncCursor);
  const markTimingAt = useAppStore((s) => s.markTimingAt);
  const stepBackWordSync = useAppStore((s) => s.stepBackWordSync);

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
      const lyr = buildLyricsFromRaw(st.rawLyrics, st.timings, st.endTimings, [], st.wordTimings, st.wordScales);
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

        // Restore PIP images (including animated GIF/WebP) and PIP videos from IndexedDB
        const keys = await getAllKeysFromIDB();
        const pipImageKeys = keys.filter((k) => k.startsWith('pip_image_'));
        const pipVideoKeys = keys.filter((k) => k.startsWith('pip_video_'));
        const pipGifPromises = {};

        for (const k of pipImageKeys) {
          const pipId = k.replace('pip_image_', '');
          const pipFile = await loadFileFromIDB(k);
          if (pipFile) {
            const entry = ensurePipMediaEntry(mediaRefs, pipId);
            entry.imageFile = pipFile;
            entry.image.src = URL.createObjectURL(pipFile);
            st.setPipMediaInfo(pipId, { imageName: pipFile.name, isAnimated: false });
            if (isPotentiallyAnimatedImage(pipFile)) {
              const token = ++entry.loadToken;
              pipGifPromises[pipId] = decodeAnimatedImage(pipFile).then((decoded) => {
                if (token !== entry.loadToken) {
                  disposeAnimatedImage(decoded);
                  return;
                }
                if (decoded?.isAnimated) {
                  disposeAnimatedImage(entry.animated);
                  entry.animated = decoded;
                  if (mediaRefs.mediaVersion) mediaRefs.mediaVersion.current++;
                  useAppStore.getState().setPipMediaInfo(pipId, {
                    imageName: `${pipFile.name} (GIF động • ${decoded.frameCount} frames • ${decoded.totalDuration.toFixed(1)}s)`,
                    isAnimated: true,
                  });
                }
              }).catch(() => {});
            }
          }
        }

        for (const k of pipVideoKeys) {
          const pipId = k.replace('pip_video_', '');
          const pipVid = await loadFileFromIDB(k);
          if (pipVid) {
            const entry = ensurePipMediaEntry(mediaRefs, pipId);
            const pipCfg = (useAppStore.getState().pips || []).find((p) => p.id === pipId);
            entry.videoFile = pipVid;
            entry.video.loop = pipCfg?.mediaLoop !== false;
            entry.video.src = URL.createObjectURL(pipVid);
            entry.video.addEventListener('loadedmetadata', () => {
              const durText = Number.isFinite(entry.video.duration) && entry.video.duration > 0
                ? ` (${entry.video.duration.toFixed(1)}s)`
                : '';
              useAppStore.getState().setPipMediaInfo(pipId, {
                videoName: `${pipVid.name}${durText}`,
                hasVideo: true,
              });
              try { entry.video.currentTime = 0; } catch { /* ignore */ }
            }, { once: true });
            entry.video.load();
            st.setPipMediaInfo(pipId, { videoName: pipVid.name, hasVideo: true });
          }
        }

        // Resume AI background removal for any persisted PIP that has bgRemoveEnabled
        const currentPips = useAppStore.getState().pips || [];
        for (const pip of currentPips) {
          if (pip.bgRemoveEnabled) {
            if (pipGifPromises[pip.id]) await pipGifPromises[pip.id];
            bgRemoval.runPipBgRemoval(pip.id);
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

    let lastActivePlayIdx = -1;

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
        pauseAllPipVideos(mediaRefs);
      }

      // Highlight active timing row in O(1) — only touch DOM when active index actually changes
      let activePlayIdx = -1;
      for (let i = 0; i < st.lyrics.length; i++) {
        const timeVal = st.lyrics[i].time;
        if (timeVal !== null && timeVal !== undefined && !(i > 0 && timeVal === 0) && t >= timeVal) activePlayIdx = i;
      }
      if (activePlayIdx !== lastActivePlayIdx) {
        const container = document.getElementById('timings-list-container');
        if (container) {
          if (lastActivePlayIdx >= 0) {
            container.querySelector(`.timing-row-new[data-index="${lastActivePlayIdx}"]`)?.classList.remove('playing');
          }
          if (activePlayIdx >= 0) {
            container.querySelector(`.timing-row-new[data-index="${activePlayIdx}"]`)?.classList.add('playing');
          }
        }
        lastActivePlayIdx = activePlayIdx;
      }
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    // Also update display when audio metadata loads (so trim duration shows correctly)
    audio.addEventListener('loadedmetadata', onTimeUpdate);
    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onTimeUpdate);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Mark timing (atomic single store update, zero App root re-render) ────
  const markCurrentTiming = useCallback(() => {
    initAudioContext();
    const audio = audioRef.current;
    if (!audio) return;

    const st = useAppStore.getState();
    if (st.lyrics.length === 0) return;
    const offset = (st.previewOffset || 0) / 1000;
    const cur = Math.max(0, audio.currentTime + offset);
    const result = markTimingAt(cur);
    if (result?.message) {
      showToast(result.message, 'success', result.duration);
    }
  }, [initAudioContext, audioRef, markTimingAt]);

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

      // Backspace in Word-Sync mode steps back 1 word for quick re-tapping
      if (key === 'Backspace' && st.syncMode === 'word') {
        e.preventDefault();
        const prev = stepBackWordSync();
        if (prev?.wordText) {
          showToast(`↩ Lùi về từ "${prev.wordText}" (câu ${prev.lineIdx + 1})`, 'info', 900);
        }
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
          pauseAllPipVideos(mediaRefs);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [markCurrentTiming, stepBackWordSync, initAudioContext, audioRef]);

  // ── Reset ─────────────────────────────────────────────────────────────────
  const handleReset = () => {
    if (!window.confirm('Cài lại toàn bộ thông số mặc định? Dữ liệu hiện tại sẽ bị xóa.')) return;
    bgRemoval.clearMainCutouts('all');
    bgRemoval.clearAllPipCutouts();
    disposeAllPipMediaEntries(mediaRefs);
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
