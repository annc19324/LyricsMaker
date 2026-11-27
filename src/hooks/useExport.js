/**
 * hooks/useExport.js
 * Video export: WebCodecs (VideoEncoder + AudioEncoder) + mp4-muxer.
 * No FFmpeg dependency — audio is decoded via Web Audio API and encoded
 * with AudioEncoder, then muxed together with mp4-muxer in one pass.
 *
 * Required global (index.html script tag):
 *   /js/ffmpeg/mp4-muxer.js  → window.Mp4Muxer
 */
import { useRef, useCallback, useState } from 'react';
import useAppStore from '../store/useAppStore';
import { renderFrame, resetScrollY } from '../lib/canvasRenderer';
import { ensureVideoReady, seekVideoForExport } from '../lib/videoSync';
import { resolveEffectiveAiMode, initMediaPipeSegmenter, segmentFrameWithMediaPipe } from '../lib/aiBgRemover';
import { showToast } from '../components/ui/Toast';

export function useExport(canvasRef, audioRef, mediaRefs, speakerGainRef, audioCtxRef) {
  const [isExporting, setIsExporting] = useState(false);
  const [exportPhase, setExportPhase] = useState('');
  const [exportDesc, setExportDesc] = useState('');
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatusText, setExportStatusText] = useState('');
  const [downloadUrl, setDownloadUrl] = useState(null);
  const [showModal, setShowModal] = useState(false);
  const [exportDone, setExportDone] = useState(false);
  const cancelRef = useRef(false);

  const startExport = useCallback(async () => {
    const canvas = canvasRef.current;
    const audio = audioRef.current;
    if (!canvas || !audio) return;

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

    cancelRef.current = false;
    setIsExporting(true);
    setShowModal(true);
    setExportDone(false);
    setDownloadUrl(null);
    setExportPhase('🎵 Đang giải mã âm thanh...');
    setExportDesc('Đọc file âm thanh và chuẩn bị encoder.');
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
    const totalDuration = trimEnd - trimStart;
    const fps = 30;
    const totalFrames = Math.max(1, Math.floor(totalDuration * fps));

    try {
      // ── Step 1: Decode audio ─────────────────────────────────────────────
      let audioBuffer = null;
      try {
        const audioResp = await fetch(audio.src);
        if (!audioResp.ok) throw new Error(`HTTP ${audioResp.status}`);
        const arrayBuf = await audioResp.arrayBuffer();
        const offlineCtx = new (window.AudioContext || window.webkitAudioContext)();
        audioBuffer = await offlineCtx.decodeAudioData(arrayBuf);
      } catch (e) {
        console.warn('[Export] Audio decode failed, exporting silent video:', e);
        showToast('Không thể đọc file âm thanh — xuất video không có tiếng.', 'warning', 4000);
      }

      const sampleRate = audioBuffer?.sampleRate ?? 44100;
      const numChannels = audioBuffer?.numberOfChannels ?? 2;

      // ── Step 2: Set up Mp4Muxer ──────────────────────────────────────────
      setExportPhase('⏺ Đang render video...');
      const exportWidth = Math.floor(canvas.width / 2) * 2;
      const exportHeight = Math.floor(canvas.height / 2) * 2;

      const muxerOptions = {
        target: new Mp4Muxer.ArrayBufferTarget(),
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
      const muxer = new Mp4Muxer.Muxer(muxerOptions);

      // ── Step 3: VideoEncoder ─────────────────────────────────────────────
      const videoEncoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (e) => console.error('[VideoEncoder]', e),
      });

      const videoCfg = {
        codec: 'avc1.4d002a',
        width: exportWidth,
        height: exportHeight,
        bitrate: 12_000_000,
        framerate: fps,
        hardwareAcceleration: 'prefer-hardware',
      };
      const videoSupport = await VideoEncoder.isConfigSupported(videoCfg);
      if (!videoSupport.supported) videoCfg.hardwareAcceleration = 'prefer-software';
      videoEncoder.configure(videoCfg);

      // ── Step 4: AudioEncoder ─────────────────────────────────────────────
      let audioEncoder = null;
      if (audioBuffer) {
        audioEncoder = new AudioEncoder({
          output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
          error: (e) => console.error('[AudioEncoder]', e),
        });
        audioEncoder.configure({
          codec: 'mp4a.40.2', // AAC-LC
          numberOfChannels: numChannels,
          sampleRate,
          bitrate: 128_000,
        });
      }

      // ── Step 5: Render video frames ──────────────────────────────────────
      const ctx2d = canvas.getContext('2d');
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

      if (useRealtimeVideoPersonAI) {
        setExportDesc('Đang chuẩn bị model AI tách nền cho video...');
        await initMediaPipeSegmenter();
        if (!mediaRefs.mainVideoMaskCanvas.current) {
          mediaRefs.mainVideoMaskCanvas.current = document.createElement('canvas');
        }
        setExportDesc('Đang render từng frame và tách nền AI...');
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
          videoMaskCanvas: useRealtimeVideoPersonAI ? mediaRefs.mainVideoMaskCanvas.current : null,
        } : null,
        pipImages: mediaRefs.pipImages.current,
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
      if (readyPromises.length > 0) {
        await Promise.all(readyPromises);
      }

      const volumeFactor = parseFloat(state.volume) / 100;
      const fadeIn = parseFloat(state.fadeIn) || 0;
      const fadeOut = parseFloat(state.fadeOut) || 0;

      // Reset scroll state so export starts from clean position (same as after seek in preview)
      resetScrollY();

      let audioSampleOffset = 0;
      const aacFrameSize = 1024;
      
      // Calculate audio sync offset if audioBuffer is shorter than the actual media duration.
      // This perfectly compensates for decodeAudioData stripping MP4/WEBM edit-list padding (silence).
      let syncOffsetSamples = 0;
      if (audioBuffer && audio.duration) {
        const diff = audio.duration - audioBuffer.duration;
        if (diff > 0.05) {
          syncOffsetSamples = Math.floor(diff * sampleRate);
          console.log(`[Export] Detected decodeAudioData offset: ${diff.toFixed(3)}s. Applying sync padding.`);
        }
      }

      const audioStartOffset = audioBuffer ? Math.floor(trimStart * sampleRate) - syncOffsetSamples : 0;
      const totalAudioSamples = Math.floor(totalDuration * sampleRate);

      // Pre-compute audio levels (Beat & Volume) per frame for audio-reactive zoom
      const precomputedAudioLevels = [];
      if (audioBuffer) {
        const chData = audioBuffer.getChannelData(0);
        const windowSize = 1024;
        let smoothBeat = 0;
        let smoothVol = 0;
        let bassHistory = 0.15;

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

          bassHistory = bassHistory * 0.95 + rawBass * 0.05;
          const diff = Math.max(0, rawBass - bassHistory * 0.85);
          const targetBeat = Math.min(1.0, Math.pow(diff * 2.2, 1.2));

          if (targetBeat > smoothBeat) {
            smoothBeat += (targetBeat - smoothBeat) * 0.35;
          } else {
            smoothBeat *= 0.92;
          }
          smoothVol = smoothVol * 0.85 + Math.min(1.0, rms * 3.0) * 0.15;

          precomputedAudioLevels.push({
            beat: smoothBeat,
            volume: smoothVol,
          });
        }
      }

      for (let frame = 0; frame < totalFrames; frame++) {
        if (cancelRef.current) break;

        const t = Math.max(0, trimStart + frame / fps + (state.exportOffset || 0) / 1000);

        // Sync video times to render timestamp 't' (looping seamlessly if shorter than audio)
        const seekTasks = [];
        if (media.bgMediaType === 'video' && media.bgVideo?.src) {
          seekTasks.push(seekVideoForExport(media.bgVideo, t, media.bgMediaLoop));
        }
        if (media.mainMediaType === 'video' && media.mainVideo?.src && !usePreprocessedVideoCutout) {
          seekTasks.push(seekVideoForExport(media.mainVideo, t, media.mainMediaLoop));
        }
        if (seekTasks.length > 0) {
          await Promise.all(seekTasks);
        }

        // Apply per-frame real-time MediaPipe AI cutout for exported video frames
        if (useRealtimeVideoPersonAI && media.mainVideo?.readyState >= 2) {
          segmentFrameWithMediaPipe(media.mainVideo, mediaRefs.mainVideoMaskCanvas.current, {
            threshold: state.mainBgRemoveThreshold ?? 0.5,
            softness: state.mainBgRemoveSoftness ?? 2,
          });
        }

        // Draw frame with audio-reactive level
        const currentAudioLevel = precomputedAudioLevels[frame] || { beat: 0, volume: 0 };
        renderFrame(ctx2d, canvas, t, visuals, meta, state.lyrics, media, state.highlightRules, audio.duration || 60, state.pips, currentAudioLevel);

        // Encode video frame
        const videoFrame = new VideoFrame(canvas, {
          timestamp: Math.round((frame / fps) * 1_000_000),
          duration: Math.round(1_000_000 / fps),
        });

        if (videoEncoder.state === 'closed') {
          videoFrame.close();
          throw new Error('VideoEncoder bị đóng đột ngột. Vui lòng thử khởi động lại trình duyệt hoặc dùng Chrome/Edge bản mới nhất!');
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

            // Wait for full AAC frame unless it's the very last chunk of the file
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

                // Apply volume
                sample *= volumeFactor;

                // Fade in/out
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

        if (frame % 15 === 0) {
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
      setExportDesc('Ghép video và âm thanh vào một file MP4.');
      setExportProgress(93);
      setExportStatusText('Đang flush encoders...');

      await videoEncoder.flush();
      if (audioEncoder) await audioEncoder.flush();
      muxer.finalize();

      const outputBuf = muxer.target.buffer;
      const blob = new Blob([outputBuf], { type: 'video/mp4' });
      const url = URL.createObjectURL(blob);

      setDownloadUrl(url);
      setExportProgress(100);
      setExportStatusText('Hoàn tất!');
      setExportDone(true);
      showToast('Xuất video MP4 thành công! 🎉', 'success', 4000);

      // Auto trigger download!
      const a = document.createElement('a');
      a.href = url;
      a.download = `${state.songTitle || 'video'}.mp4`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

    } catch (err) {
      console.error('[Export Error]', err);
      showToast('Xuất video thất bại: ' + (err?.message || String(err)), 'error', 6000);
      setShowModal(false);
    } finally {
      setIsExporting(false);
      // Restore speaker gain
      if (speakerGainRef.current && audioCtxRef.current) {
        speakerGainRef.current.gain.setValueAtTime(1, audioCtxRef.current.currentTime);
      }
    }
  }, [canvasRef, audioRef, mediaRefs, speakerGainRef, audioCtxRef]);

  const cancelExport = useCallback(() => {
    cancelRef.current = true;
    setIsExporting(false);
    setShowModal(false);
    showToast('Đã hủy xuất video.', 'info');
  }, []);

  const closeModal = useCallback(() => { setShowModal(false); }, []);

  return {
    isExporting, showModal, exportDone,
    exportPhase, exportDesc, exportProgress, exportStatusText, downloadUrl,
    startExport, cancelExport, closeModal,
  };
}
