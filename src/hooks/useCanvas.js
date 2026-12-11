/**
 * hooks/useCanvas.js
 * Manages canvas sizing and the requestAnimationFrame render loop.
 */
import { useEffect, useRef, useCallback } from 'react';
import useAppStore from '../store/useAppStore';
import { renderFrame, initFogParticles, initFireflyParticles, resetScrollY } from '../lib/canvasRenderer';
import { syncVideoForPreview } from '../lib/videoSync';
import { resolveEffectiveAiMode, isMediaPipeReady, segmentFrameWithMediaPipe } from '../lib/aiBgRemover';

export function useCanvas(canvasRef, audioRef, mediaRefs, getAudioData) {
  const rafRef = useRef(null);

  const activeRatio = useAppStore((s) => s.activeRatio);
  const previewZoom = useAppStore((s) => s.previewZoom);
  const highlightRules = useAppStore((s) => s.highlightRules);
  const songTitle = useAppStore((s) => s.songTitle);
  const songArtist = useAppStore((s) => s.songArtist);
  const songChannel = useAppStore((s) => s.songChannel);

  // Init particles once
  useEffect(() => { 
    initFogParticles();
    initFireflyParticles();
  }, []);

  // Canvas resolution + preview box size (supersampled to at least 1080p for crisp text on 100%/125% displays)
  const updateCanvasSize = useCallback(() => {
    const canvas = canvasRef.current;
    const box = document.getElementById('aspect-ratio-box');
    if (!canvas || !box) return;

    const rawDpr = window.devicePixelRatio || 1;
    // Use at least 1.5x (true 1920x1080 / 1080x1920 / 1080x1080) and cap at 2x (2K) for crisp 60fps preview
    const renderScale = Math.min(Math.max(rawDpr, 1.5), 2);
    let logicalW = 1280;
    let logicalH = 720;
    if (activeRatio === '16:9') { logicalW = 1280; logicalH = 720; box.style.aspectRatio = '16/9'; }
    else if (activeRatio === '9:16') { logicalW = 720; logicalH = 1280; box.style.aspectRatio = '9/16'; }
    else { logicalW = 720; logicalH = 720; box.style.aspectRatio = '1/1'; }

    canvas.width = Math.round(logicalW * renderScale);
    canvas.height = Math.round(logicalH * renderScale);
    canvas.dataset.logicalWidth = logicalW;
    canvas.dataset.logicalHeight = logicalH;

    const parent = box.parentElement;
    if (!parent) return;
    const pw = parent.clientWidth;
    const ph = parent.clientHeight;
    const [wr, hr] = activeRatio.split(':').map(Number);
    const ratio = wr / hr;
    let bw = pw, bh = ph;
    if (pw / ph > ratio) bw = ph * ratio;
    else bh = pw / ratio;
    const zoom = (previewZoom || 100) / 100;
    box.style.width = `${bw * zoom}px`;
    box.style.height = `${bh * zoom}px`;
  }, [canvasRef, activeRatio, previewZoom]);

  useEffect(() => {
    updateCanvasSize();
    resetScrollY();
    window.addEventListener('resize', updateCanvasSize);
    return () => window.removeEventListener('resize', updateCanvasSize);
  }, [updateCanvasSize]);

  // Render loop
  const startRenderLoop = useCallback((getAudioDuration, getUpdateGain) => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);

    // FPS counter state
    let fpsFrameCount = 0;
    let fpsLastTime = performance.now();
    let currentFps = 60;
    let lastVideoMaskSig = '';

    const tick = (rafTimestamp) => {
      // ── FPS tracking ───────────────────────────────────────────────────────
      fpsFrameCount++;
      if (rafTimestamp - fpsLastTime >= 1000) {
        currentFps = fpsFrameCount;
        fpsFrameCount = 0;
        fpsLastTime = rafTimestamp;
      }

      const canvas = canvasRef.current;
      const audio = audioRef.current;
      if (canvas && audio) {
        const ctx2d = canvas.getContext('2d');
        const state = useAppStore.getState();
        const visuals = state.visuals[state.activeRatio];

        // ── Source of truth: audio.currentTime (adjusted by previewOffset) ──────
        const curTime = Math.max(0, audio.currentTime + (state.previewOffset || 0) / 1000);
        const isAudioPlaying = !audio.paused && !audio.ended;
        const bgMediaType = state.bgMediaType || mediaRefs.bgMediaType.current;
        const mainMediaType = state.mainMediaType || mediaRefs.mainMediaType.current;
        const bgLoop = state.bgMediaLoop !== false;
        const mainLoop = state.mainMediaLoop !== false;

        // Sync background video (with automatic looping & play/pause alignment)
        if (bgMediaType === 'video' && mediaRefs.bgVideo.current?.src) {
          syncVideoForPreview(mediaRefs.bgVideo.current, curTime, isAudioPlaying, bgLoop);
        } else if (mediaRefs.bgVideo.current && !mediaRefs.bgVideo.current.paused) {
          mediaRefs.bgVideo.current.pause();
        }

        // Sync main video (with automatic looping & play/pause alignment)
        const mainBgRemoveEnabled = state.mainBgRemoveEnabled === true;
        const mainVideoEffectiveMode = resolveEffectiveAiMode(state.mainBgRemoveMode, 'video');
        const usePreprocessedVideoCutout =
          mainMediaType === 'video' &&
          mainBgRemoveEnabled &&
          mainVideoEffectiveMode === 'object' &&
          Boolean(mediaRefs.mainCutoutVideo?.current?.isAnimated);

        if (mainMediaType === 'video' && mediaRefs.mainVideo.current?.src && !usePreprocessedVideoCutout) {
          syncVideoForPreview(mediaRefs.mainVideo.current, curTime, isAudioPlaying, mainLoop);
        } else if (mediaRefs.mainVideo.current && !mediaRefs.mainVideo.current.paused) {
          mediaRefs.mainVideo.current.pause();
        }

        // Real-time MediaPipe segmentation on active Main Video frame (cached per frame+params)
        let activeVideoMaskCanvas = null;
        if (
          mainMediaType === 'video' &&
          mainBgRemoveEnabled &&
          mainVideoEffectiveMode === 'person' &&
          mediaRefs.mainVideo.current?.src &&
          mediaRefs.mainVideo.current.readyState >= 2 &&
          isMediaPipeReady()
        ) {
          const vid = mediaRefs.mainVideo.current;
          const thresh = state.mainBgRemoveThreshold ?? 0.5;
          const soft = state.mainBgRemoveSoftness ?? 2;
          const sig = `${vid.src}|${vid.currentTime.toFixed(3)}|${thresh}|${soft}`;
          if (!mediaRefs.mainVideoMaskCanvas.current) {
            mediaRefs.mainVideoMaskCanvas.current = document.createElement('canvas');
          }
          if (sig !== lastVideoMaskSig || mediaRefs.mainVideoMaskCanvas.current.width === 0) {
            const segmented = segmentFrameWithMediaPipe(vid, mediaRefs.mainVideoMaskCanvas.current, {
              threshold: thresh,
              softness: soft,
            });
            if (segmented) {
              lastVideoMaskSig = sig;
            }
          }
          if (mediaRefs.mainVideoMaskCanvas.current.width > 0) {
            activeVideoMaskCanvas = mediaRefs.mainVideoMaskCanvas.current;
          }
        } else {
          lastVideoMaskSig = '';
        }

        const audioLevel = getAudioData ? getAudioData() : { beat: 0, volume: 0 };

        renderFrame(
          ctx2d, canvas,
          curTime,
          visuals,
          { songTitle: state.songTitle, songArtist: state.songArtist, songChannel: state.songChannel },
          state.lyrics,
          {
            bgImage: mediaRefs.bgImage.current,
            bgAnimated: mediaRefs.bgAnimated?.current || null,
            bgVideo: mediaRefs.bgVideo.current,
            bgMediaType,
            bgMediaLoop: bgLoop,
            mainImage: mediaRefs.mainImage.current,
            mainAnimated: mediaRefs.mainAnimated?.current || null,
            mainVideo: mediaRefs.mainVideo.current,
            mainMediaType,
            mainMediaLoop: mainLoop,
            mainBgRemove: mainBgRemoveEnabled ? {
              enabled: true,
              effectiveMode: mainVideoEffectiveMode,
              cutoutImage: mediaRefs.mainCutoutImage?.current || null,
              cutoutGif: mediaRefs.mainCutoutGif?.current || null,
              cutoutVideo: mediaRefs.mainCutoutVideo?.current || null,
              videoMaskCanvas: activeVideoMaskCanvas,
            } : null,
            pipImages: mediaRefs.pipImages.current,
          },
          state.highlightRules,
          getAudioDuration(),
          state.pips,
          audioLevel
        );

        // ── Debug overlay (visible in preview only, not in export) ──────────
        if (state.debugMode) {
          // Find active lyric index (same logic as canvasRenderer)
          let activeIdx = 0;
          state.lyrics.forEach((l, i) => {
            const t = l.time;
            if (t !== null && t !== undefined && !(i > 0 && t === 0) && curTime >= t) activeIdx = i;
          });
          const activeLyric = state.lyrics[activeIdx]?.text?.slice(0, 30) ?? '—';

          ctx2d.save();
          ctx2d.fillStyle = 'rgba(0,0,0,0.7)';
          ctx2d.fillRect(0, 0, 420, 90);
          ctx2d.fillStyle = '#00ff88';
          ctx2d.font = 'bold 20px monospace';
          ctx2d.textAlign = 'left';
          ctx2d.textBaseline = 'top';
          ctx2d.fillText(`⏱ audio.currentTime: ${curTime.toFixed(3)}s`, 10, 8);
          ctx2d.fillText(`🎵 activeIdx: ${activeIdx} | ${activeLyric}`, 10, 33);
          ctx2d.fillStyle = currentFps < 30 ? '#ff4444' : '#00ff88';
          ctx2d.fillText(`📊 FPS: ${currentFps} ${currentFps < 30 ? '⚠ THẤP' : '✓'}`, 10, 58);
          ctx2d.restore();
        }

        if (getUpdateGain) getUpdateGain();
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    tick(performance.now());
  }, [canvasRef, audioRef, mediaRefs, getAudioData]);

  const stopRenderLoop = useCallback(() => {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
  }, []);

  return { updateCanvasSize, startRenderLoop, stopRenderLoop, rafRef };
}
