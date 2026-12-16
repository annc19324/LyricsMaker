/**
 * hooks/useExport.js
 * High-quality video export: dedicated Full HD / 2K offscreen canvas +
 * WebCodecs (H.264 High Profile VBR VideoEncoder + AAC 192kbps AudioEncoder) + mp4-muxer.
 *
 * Required global (index.html script tag):
 *   /js/ffmpeg/mp4-muxer.js  → window.Mp4Muxer
 */
import { useRef, useCallback, useState } from 'react';
import useAppStore from '../store/useAppStore';
import { renderFrame, resetScrollY } from '../lib/canvasRenderer';
import { ensureVideoReady, seekVideoForExport } from '../lib/videoSync';
import { resolveEffectiveAiMode, initMediaPipeSegmenter, segmentFrameWithMediaPipe } from '../lib/aiBgRemover';
import { isPipVisibleAtTime, getPipLocalTime } from '../lib/pipMediaManager';
import { showToast } from '../components/ui/Toast';

/**
 * Computes exact export pixel dimensions, logical layout coordinates, FPS, and
 * target H.264 bitrate independent of browser zoom or display DPI.
 */
export function getExportProfile(activeRatio = '16:9', resolution = '1080p', fps = 60, quality = 'high') {
  let logicalW = 1280;
  let logicalH = 720;
  if (activeRatio === '9:16') { logicalW = 720; logicalH = 1280; }
  else if (activeRatio === '1:1') { logicalW = 720; logicalH = 720; }

  const scaleMap = { '720p': 1, '1080p': 1.5, '1440p': 2 };
  const scale = scaleMap[resolution] || 1.5;

  const width = Math.floor((logicalW * scale) / 2) * 2;
  const height = Math.floor((logicalH * scale) / 2) * 2;
  const safeFps = fps === 30 ? 30 : 60;

  const baseBitrates = {
    '720p': { 30: 10_000_000, 60: 14_000_000 },
    '1080p': { 30: 18_000_000, 60: 26_000_000 },
    '1440p': { 30: 28_000_000, 60: 40_000_000 },
  };
  const qualityMult = quality === 'ultra' ? 1.4 : quality === 'standard' ? 0.65 : 1.0;
  const baseBps = baseBitrates[resolution]?.[safeFps] || 18_000_000;
  const bitrate = Math.round(baseBps * qualityMult);

  return {
    logicalW,
    logicalH,
    width,
    height,
    fps: safeFps,
    bitrate,
    bitrateMbps: Math.round(bitrate / 1_000_000),
    audioBitrate: 192_000,
  };
}

/**
 * Selects the sharpest supported H.264 VideoEncoder configuration (preferring High Profile
 * with quality latency mode & variable bitrate for crisp text and smooth gradients).
 */
async function selectBestVideoConfig(width, height, fps, bitrate) {
  const isHighRes = Math.max(width, height) > 1920;
  const codecCandidates = isHighRes
    ? ['avc1.640033', 'avc1.640032', 'avc1.4d0033', 'avc1.4d0032', 'avc1.4d002a']
    : ['avc1.640032', 'avc1.64002a', 'avc1.4d0032', 'avc1.4d002a'];

  const attempts = [];
  for (const codec of codecCandidates) {
    attempts.push({
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      bitrateMode: 'variable',
      latencyMode: 'quality',
      hardwareAcceleration: 'prefer-hardware',
    });
    attempts.push({
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      hardwareAcceleration: 'prefer-hardware',
    });
  }
  // Software fallbacks if hardware encoder doesn't support chosen level/resolution
  for (const codec of codecCandidates) {
    attempts.push({
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      bitrateMode: 'variable',
      latencyMode: 'quality',
      hardwareAcceleration: 'prefer-software',
    });
    attempts.push({
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      hardwareAcceleration: 'prefer-software',
    });
  }

  for (const cfg of attempts) {
    try {
      const support = await VideoEncoder.isConfigSupported(cfg);
      if (support?.supported) return cfg;
    } catch {
      // try next candidate
    }
  }
  throw new Error(`Trình duyệt không hỗ trợ xuất H.264 ở độ phân giải ${width}x${height} @ ${fps}fps. Hãy thử giảm xuống 1080p hoặc 30 FPS.`);
}

export function useExport(canvasRef, audioRef, mediaRefs, speakerGainRef, audioCtxRef) {
  const [isExporting, setIsExporting] = useState(false);
  const [exportPhase, setExportPhase] = useState('');
  const [exportDesc, setExportDesc] = useState('');
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatusText, setExportStatusText] = useState('');
  const [downloadUrl, setDownloadUrl] = useState(null);
  const [downloadFilename, setDownloadFilename] = useState('video.mp4');
  const [showModal, setShowModal] = useState(false);
  const [exportStep, setExportStep] = useState('config'); // 'config' | 'running' | 'done'
  const cancelRef = useRef(false);
  const prevDownloadUrlRef = useRef(null);

  const openExportModal = useCallback(() => {
    if (isExporting) return;
    setExportStep('config');
    setShowModal(true);
  }, [isExporting]);

  const startExport = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;

    const state = useAppStore.getState();

    if (typeof VideoEncoder === 'undefined') {
      showToast('Trình duyệt không hỗ trợ WebCodecs (VideoEncoder). Hãy dùng Chrome/Edge mới nhất!', 'error', 5000);
      return;
    }
    if (typeof AudioEncoder === 'undefined') {
      showToast('Trình duyệt không hỗ trợ AudioEncoder. Hãy dùng Chrome/Edge mới nhất!', 'error', 5000);
      return;
    }
    if (!window.Mp4Muxer) {
      showToast('mp4-muxer chưa được tải. Kiểm tra /js/ffmpeg/mp4-muxer.js', 'error', 5000);
      return;
    }

    const profile = getExportProfile(
      state.activeRatio,
      state.exportResolution || '1080p',
      state.exportFps || 60,
      state.exportQuality || 'high'
    );

    cancelRef.current = false;
    setIsExporting(true);
    setShowModal(true);
    setExportStep('running');
    if (prevDownloadUrlRef.current) {
      URL.revokeObjectURL(prevDownloadUrlRef.current);
      prevDownloadUrlRef.current = null;
    }
    setDownloadUrl(null);
    setExportPhase('🎵 Đang chuẩn bị phông chữ & âm thanh...');
    setExportDesc(`Xuất ${profile.width}×${profile.height} • ${profile.fps} FPS • H.264 High Profile (~${profile.bitrateMbps} Mbps)`);
    setExportProgress(0);
    setExportStatusText('');

    audio.pause();

    // Mute speakers during export
    if (speakerGainRef.current && audioCtxRef.current) {
      speakerGainRef.current.gain.setValueAtTime(0, audioCtxRef.current.currentTime);
    }

    const trimStart = parseFloat(state.audioStart) || 0;
    const trimEndRaw = state.audioEnd;
    const dur = audio.duration || 60;
    const trimEnd = (!trimEndRaw || trimEndRaw === 'auto' || isNaN(parseFloat(trimEndRaw))) ? dur : parseFloat(trimEndRaw);
    const totalDuration = Math.max(0.1, trimEnd - trimStart);
    const fps = profile.fps;
    const totalFrames = Math.max(1, Math.floor(totalDuration * fps));

    let videoEncoder = null;
    let audioEncoder = null;

    try {
      // Ensure web fonts are fully loaded before Frame 0 so text renders with the exact crisp font
      if (document.fonts?.ready) {
        await document.fonts.ready;
      }

      // ── Step 1: Decode audio ─────────────────────────────────────────────
      let audioBuffer = null;
      try {
        const audioResp = await fetch(audio.src);
        if (!audioResp.ok) throw new Error(`HTTP ${audioResp.status}`);
        const arrayBuf = await audioResp.arrayBuffer();
        const offlineCtx = new (window.AudioContext || window.webkitAudioContext)();
        try {
          audioBuffer = await offlineCtx.decodeAudioData(arrayBuf);
        } finally {
          offlineCtx.close().catch(() => {});
        }
      } catch (e) {
        console.warn('[Export] Audio decode failed, exporting silent video:', e);
        showToast('Không thể đọc file âm thanh — xuất video không có tiếng.', 'warning', 4000);
      }

      const sampleRate = audioBuffer?.sampleRate ?? 44100;
      const numChannels = audioBuffer?.numberOfChannels ?? 2;

      // ── Step 2: Dedicated high-resolution offscreen export canvas ────────
      setExportPhase(`⏺ Đang render video ${profile.width}×${profile.height} @ ${fps}fps...`);
      const exportWidth = profile.width;
      const exportHeight = profile.height;

      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = exportWidth;
      exportCanvas.height = exportHeight;
      exportCanvas.dataset.logicalWidth = profile.logicalW;
      exportCanvas.dataset.logicalHeight = profile.logicalH;
      const ctx2d = exportCanvas.getContext('2d', { alpha: false });

      const muxerOptions = {
        target: new window.Mp4Muxer.ArrayBufferTarget(),
        video: { codec: 'avc', width: exportWidth, height: exportHeight },
        fastStart: 'in-memory',
      };
      if (audioBuffer) {
        muxerOptions.audio = {
          codec: 'aac',
          numberOfChannels: numChannels,
          sampleRate,
        };
      }
      const muxer = new window.Mp4Muxer.Muxer(muxerOptions);

      // ── Step 3: VideoEncoder (High Profile VBR quality mode) ─────────────
      let encoderError = null;
      videoEncoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (e) => {
          console.error('[VideoEncoder]', e);
          encoderError = e;
        },
      });

      const videoCfg = await selectBestVideoConfig(exportWidth, exportHeight, fps, profile.bitrate);
      videoEncoder.configure(videoCfg);

      // ── Step 4: AudioEncoder (AAC-LC 192 kbps) ───────────────────────────
      if (audioBuffer) {
        audioEncoder = new AudioEncoder({
          output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
          error: (e) => {
            console.error('[AudioEncoder]', e);
            encoderError = e;
          },
        });
        audioEncoder.configure({
          codec: 'mp4a.40.2', // AAC-LC
          numberOfChannels: numChannels,
          sampleRate,
          bitrate: profile.audioBitrate,
        });
      }

      // ── Step 5: Render video frames ──────────────────────────────────────
      const visuals = state.visuals[state.activeRatio];
      const meta = { songTitle: state.songTitle, songArtist: state.songArtist, songChannel: state.songChannel };
      const bgMediaType = state.bgMediaType || mediaRefs.bgMediaType.current;
      const mainMediaType = state.mainMediaType || mediaRefs.mainMediaType.current;
      const bgMediaLoop = state.bgMediaLoop !== false;
      const mainMediaLoop = state.mainMediaLoop !== false;
      const mainBgRemoveEnabled = state.mainBgRemoveEnabled === true;
      const mainVideoEffectiveMode = resolveEffectiveAiMode(state.mainBgRemoveMode, 'video');
      const usePreprocessedVideoCutout =
        mainMediaType === 'video' &&
        mainBgRemoveEnabled &&
        mainVideoEffectiveMode === 'object' &&
        Boolean(mediaRefs.mainCutoutVideo?.current?.isAnimated);
      const useRealtimeVideoPersonAI =
        mainMediaType === 'video' &&
        mainBgRemoveEnabled &&
        mainVideoEffectiveMode === 'person' &&
        Boolean(mediaRefs.mainVideo.current?.src);

      // Inspect PIP videos & PIP real-time MediaPipe needs before frame loop
      const pipEntriesMap = mediaRefs.pipMedia?.current || {};
      const enabledPips = (state.pips || []).filter((p) => p.enabled);
      const pipExportInfos = enabledPips.map((pip) => {
        const entry = pipEntriesMap[pip.id] || null;
        const pType = pip.mediaType || 'image';
        const pBgRemove = pip.bgRemoveEnabled === true;
        const pVidEffMode = resolveEffectiveAiMode(pip.bgRemoveMode, 'video');
        const usePreprocessedPipCutout =
          pType === 'video' &&
          pBgRemove &&
          pVidEffMode === 'object' &&
          Boolean(entry?.cutoutVideo?.isAnimated);
        const useRealtimePipPersonAI =
          pType === 'video' &&
          pBgRemove &&
          pVidEffMode === 'person' &&
          Boolean(entry?.video?.src);
        return {
          pip,
          entry,
          pType,
          pBgRemove,
          pVidEffMode,
          usePreprocessedPipCutout,
          useRealtimePipPersonAI,
          maskCanvas: null,
        };
      });

      const needsAnyRealtimePersonAI =
        useRealtimeVideoPersonAI || pipExportInfos.some((info) => info.useRealtimePipPersonAI);

      let exportMaskCanvas = null;
      if (needsAnyRealtimePersonAI) {
        setExportDesc('Đang chuẩn bị model AI tách nền cho video...');
        await initMediaPipeSegmenter();
        if (useRealtimeVideoPersonAI) {
          exportMaskCanvas = document.createElement('canvas');
        }
        for (const info of pipExportInfos) {
          if (info.useRealtimePipPersonAI) {
            info.maskCanvas = document.createElement('canvas');
          }
        }
        setExportDesc(`Đang render ${exportWidth}×${exportHeight} (${fps} FPS) kèm AI tách nền...`);
      }

      const pipExportMediaMap = {};
      for (const info of pipExportInfos) {
        if (!info.entry) continue;
        pipExportMediaMap[info.pip.id] = {
          image: info.entry.image,
          animated: info.entry.animated || null,
          video: info.entry.video,
          bgRemove: info.pBgRemove ? {
            enabled: true,
            effectiveMode: info.pVidEffMode,
            cutoutImage: info.entry.cutoutImage || null,
            cutoutGif: info.entry.cutoutGif || null,
            cutoutVideo: info.entry.cutoutVideo || null,
            videoMaskCanvas: info.maskCanvas,
          } : null,
        };
      }

      const media = {
        bgImage: mediaRefs.bgImage.current,
        bgAnimated: mediaRefs.bgAnimated?.current || null,
        bgVideo: mediaRefs.bgVideo.current,
        bgMediaType,
        bgMediaLoop,
        mainImage: mediaRefs.mainImage.current,
        mainAnimated: mediaRefs.mainAnimated?.current || null,
        mainVideo: mediaRefs.mainVideo.current,
        mainMediaType,
        mainMediaLoop,
        mainBgRemove: mainBgRemoveEnabled ? {
          enabled: true,
          effectiveMode: mainVideoEffectiveMode,
          cutoutImage: mediaRefs.mainCutoutImage?.current || null,
          cutoutGif: mediaRefs.mainCutoutGif?.current || null,
          cutoutVideo: mediaRefs.mainCutoutVideo?.current || null,
          videoMaskCanvas: exportMaskCanvas,
        } : null,
        pipImages: mediaRefs.pipImages.current,
        pipMedia: pipExportMediaMap,
      };

      // Pause active videos and ensure metadata is loaded before frame-by-frame seek
      const readyPromises = [];
      if (bgMediaType === 'video' && media.bgVideo?.src) {
        media.bgVideo.pause();
        readyPromises.push(ensureVideoReady(media.bgVideo));
      }
      if (mainMediaType === 'video' && media.mainVideo?.src && !usePreprocessedVideoCutout) {
        media.mainVideo.pause();
        readyPromises.push(ensureVideoReady(media.mainVideo));
      }
      for (const info of pipExportInfos) {
        if (info.pType === 'video' && info.entry?.video?.src && !info.usePreprocessedPipCutout) {
          info.entry.video.pause();
          readyPromises.push(ensureVideoReady(info.entry.video));
        }
      }
      if (readyPromises.length > 0) {
        await Promise.all(readyPromises);
      }

      const volumeFactor = parseFloat(state.volume) / 100;
      const fadeIn = parseFloat(state.fadeIn) || 0;
      const fadeOut = parseFloat(state.fadeOut) || 0;

      resetScrollY();

      let audioSampleOffset = 0;
      const aacFrameSize = 1024;

      let syncOffsetSamples = 0;
      if (audioBuffer && audio.duration) {
        const diff = audio.duration - audioBuffer.duration;
        if (diff > 0.05) {
          syncOffsetSamples = Math.floor(diff * sampleRate);
        }
      }

      const audioStartOffset = audioBuffer ? Math.floor(trimStart * sampleRate) - syncOffsetSamples : 0;
      const totalAudioSamples = Math.floor(totalDuration * sampleRate);

      // Pre-compute audio levels (Beat & Volume) per frame (FPS-normalized decay)
      const precomputedAudioLevels = [];
      if (audioBuffer) {
        const chData = audioBuffer.getChannelData(0);
        const windowSize = 1024;
        let smoothBeat = 0;
        let smoothVol = 0;
        let bassHistory = 0.15;
        const dtScale = 30 / fps; // keep identical beat feel at 30fps and 60fps
        const beatDecay = Math.pow(0.92, dtScale);
        const beatAttack = 1 - Math.pow(1 - 0.35, dtScale);
        const volAlpha = 1 - Math.pow(1 - 0.15, dtScale);
        const bassAlpha = 1 - Math.pow(1 - 0.05, dtScale);

        for (let frame = 0; frame < totalFrames; frame++) {
          const t = Math.max(0, trimStart + frame / fps + (state.exportOffset || 0) / 1000);
          const sampleIdx = Math.floor(t * sampleRate);

          const start = Math.max(0, sampleIdx - windowSize);
          const end = Math.min(chData.length, sampleIdx + windowSize);
          const count = end - start;

          let sumSq = 0;
          let bassSq = 0;
          let lp = 0;
          if (count > 0) {
            for (let i = start; i < end; i++) {
              const s = chData[i];
              sumSq += s * s;
              lp += 0.05 * (s - lp);
              bassSq += lp * lp;
            }
          }

          const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
          const bassRms = count > 0 ? Math.sqrt(bassSq / count) : 0;
          const rawBass = Math.min(1.0, bassRms * 3.8);

          bassHistory = bassHistory * (1 - bassAlpha) + rawBass * bassAlpha;
          const diff = Math.max(0, rawBass - bassHistory * 0.85);
          const targetBeat = Math.min(1.0, Math.pow(diff * 2.2, 1.2));

          if (targetBeat > smoothBeat) {
            smoothBeat += (targetBeat - smoothBeat) * beatAttack;
          } else {
            smoothBeat *= beatDecay;
          }
          smoothVol = smoothVol * (1 - volAlpha) + Math.min(1.0, rms * 3.0) * volAlpha;

          precomputedAudioLevels.push({
            beat: smoothBeat,
            volume: smoothVol,
          });
        }
      }

      for (let frame = 0; frame < totalFrames; frame++) {
        if (cancelRef.current) break;
        if (encoderError) throw encoderError;

        const t = Math.max(0, trimStart + frame / fps + (state.exportOffset || 0) / 1000);

        const seekTasks = [];
        if (media.bgMediaType === 'video' && media.bgVideo?.src) {
          seekTasks.push(seekVideoForExport(media.bgVideo, t, media.bgMediaLoop));
        }
        if (media.mainMediaType === 'video' && media.mainVideo?.src && !usePreprocessedVideoCutout) {
          seekTasks.push(seekVideoForExport(media.mainVideo, t, media.mainMediaLoop));
        }
        for (const info of pipExportInfos) {
          if (
            info.pType === 'video' &&
            info.entry?.video?.src &&
            !info.usePreprocessedPipCutout &&
            isPipVisibleAtTime(info.pip, t)
          ) {
            const pipLocalT = getPipLocalTime(info.pip, t);
            seekTasks.push(seekVideoForExport(info.entry.video, pipLocalT, info.pip.mediaLoop !== false));
          }
        }
        if (seekTasks.length > 0) {
          await Promise.all(seekTasks);
        }

        if (useRealtimeVideoPersonAI && exportMaskCanvas && media.mainVideo?.readyState >= 2) {
          segmentFrameWithMediaPipe(media.mainVideo, exportMaskCanvas, {
            threshold: state.mainBgRemoveThreshold ?? 0.5,
            softness: state.mainBgRemoveSoftness ?? 2,
          });
        }
        for (const info of pipExportInfos) {
          if (
            info.useRealtimePipPersonAI &&
            info.maskCanvas &&
            info.entry?.video?.readyState >= 2 &&
            isPipVisibleAtTime(info.pip, t)
          ) {
            segmentFrameWithMediaPipe(info.entry.video, info.maskCanvas, {
              threshold: info.pip.bgRemoveThreshold ?? 0.5,
              softness: info.pip.bgRemoveSoftness ?? 2,
            });
          }
        }

        const currentAudioLevel = precomputedAudioLevels[frame] || { beat: 0, volume: 0 };
        renderFrame(
          ctx2d,
          exportCanvas,
          t,
          visuals,
          meta,
          state.lyrics,
          media,
          state.highlightRules,
          audio.duration || 60,
          state.pips,
          currentAudioLevel
        );

        const videoFrame = new VideoFrame(exportCanvas, {
          timestamp: Math.round((frame / fps) * 1_000_000),
          duration: Math.round(1_000_000 / fps),
        });

        if (videoEncoder.state === 'closed') {
          videoFrame.close();
          throw new Error('VideoEncoder bị đóng đột ngột. Vui lòng thử giảm độ phân giải/FPS hoặc dùng Chrome/Edge bản mới nhất!');
        }
        while (videoEncoder.encodeQueueSize >= 5) {
          await new Promise((r) => setTimeout(r, 5));
        }

        videoEncoder.encode(videoFrame, { keyFrame: frame % (fps * 2) === 0 });
        videoFrame.close();

        // ── Encode audio chunks interleaved with video ──
        if (audioEncoder && audioBuffer) {
          const targetAudioTime = (frame + 1) / fps;
          const targetSampleOffset = Math.min(totalAudioSamples, Math.floor(targetAudioTime * sampleRate));

          while (audioSampleOffset < targetSampleOffset || (frame === totalFrames - 1 && audioSampleOffset < totalAudioSamples)) {
            if (cancelRef.current) break;

            const remaining = totalAudioSamples - audioSampleOffset;
            const chunkSize = Math.min(aacFrameSize, remaining);

            if (chunkSize < aacFrameSize && frame < totalFrames - 1) {
              break;
            }

            const currentSampleIndex = audioStartOffset + audioSampleOffset;
            const planeData = new Float32Array(chunkSize * numChannels);

            for (let ch = 0; ch < numChannels; ch++) {
              const src = audioBuffer.getChannelData(ch);
              const planeOffset = ch * chunkSize;
              for (let s = 0; s < chunkSize; s++) {
                let sample = 0;
                const actualIndex = currentSampleIndex + s;
                if (actualIndex >= 0 && actualIndex < src.length) {
                  sample = src[actualIndex];
                }

                sample *= volumeFactor;

                const elapsed = (audioSampleOffset + s) / sampleRate;
                if (fadeIn > 0 && elapsed < fadeIn) {
                  sample *= Math.max(0, elapsed / fadeIn);
                }
                if (fadeOut > 0 && elapsed > totalDuration - fadeOut) {
                  sample *= Math.max(0, (totalDuration - elapsed) / fadeOut);
                }

                planeData[planeOffset + s] = sample;
              }
            }

            const audioData = new AudioData({
              format: 'f32-planar',
              sampleRate,
              numberOfFrames: chunkSize,
              numberOfChannels: numChannels,
              timestamp: Math.round((audioSampleOffset / sampleRate) * 1_000_000),
              data: planeData,
            });

            if (audioEncoder.state === 'closed') {
              audioData.close();
              throw new Error('AudioEncoder bị đóng đột ngột!');
            }
            while (audioEncoder.encodeQueueSize >= 10) {
              await new Promise((r) => setTimeout(r, 5));
            }

            audioEncoder.encode(audioData);
            audioData.close();

            audioSampleOffset += chunkSize;
          }
        }

        if (frame % Math.max(10, Math.floor(fps / 2)) === 0) {
          const pct = Math.round((frame / totalFrames) * 90);
          setExportProgress(pct);
          setExportStatusText(`Đang render: ${frame}/${totalFrames} frames (${pct}%)`);
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      if (cancelRef.current) {
        setIsExporting(false);
        setShowModal(false);
        return;
      }

      // ── Step 6: Flush & finalise ─────────────────────────────────────────
      setExportPhase('✅ Đang hoàn thiện file MP4...');
      setExportDesc(`Ghép video ${exportWidth}×${exportHeight} (${fps} FPS) và âm thanh AAC 192 kbps.`);
      setExportProgress(93);
      setExportStatusText('Đang flush encoders...');

      await videoEncoder.flush();
      if (audioEncoder) await audioEncoder.flush();
      muxer.finalize();

      const outputBuf = muxer.target.buffer;
      const blob = new Blob([outputBuf], { type: 'video/mp4' });
      const url = URL.createObjectURL(blob);
      const safeName = `${(state.songTitle || 'video').replace(/[<>:"/\\|?*]+/g, '_')}_${state.exportResolution || '1080p'}.mp4`;

      prevDownloadUrlRef.current = url;
      setDownloadUrl(url);
      setDownloadFilename(safeName);
      setExportProgress(100);
      setExportStatusText(`Hoàn tất (${(blob.size / (1024 * 1024)).toFixed(1)} MB)!`);
      setExportStep('done');
      showToast(`Xuất video MP4 ${exportWidth}×${exportHeight} thành công! 🎉`, 'success', 4000);

      // Auto trigger download
      const a = document.createElement('a');
      a.href = url;
      a.download = safeName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
      console.error('[Export Error]', err);
      showToast('Xuất video thất bại: ' + (err?.message || String(err)), 'error', 6000);
      setShowModal(false);
    } finally {
      try { if (videoEncoder && videoEncoder.state !== 'closed') videoEncoder.close(); } catch { /* ignore */ }
      try { if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close(); } catch { /* ignore */ }
      setIsExporting(false);
      if (speakerGainRef.current && audioCtxRef.current) {
        speakerGainRef.current.gain.setValueAtTime(1, audioCtxRef.current.currentTime);
      }
    }
  }, [audioRef, mediaRefs, speakerGainRef, audioCtxRef]);

  const cancelExport = useCallback(() => {
    cancelRef.current = true;
    setIsExporting(false);
    setShowModal(false);
    showToast('Đã hủy xuất video.', 'info');
  }, []);

  const closeModal = useCallback(() => {
    if (isExporting) return;
    setShowModal(false);
  }, [isExporting]);

  return {
    isExporting,
    showModal,
    exportStep,
    exportDone: exportStep === 'done',
    exportPhase,
    exportDesc,
    exportProgress,
    exportStatusText,
    downloadUrl,
    downloadFilename,
    openExportModal,
    startExport,
    cancelExport,
    closeModal,
  };
}
