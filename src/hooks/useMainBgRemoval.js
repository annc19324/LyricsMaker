/**
 * hooks/useMainBgRemoval.js
 * Coordinates client-side AI background removal lifecycle for Main Media
 * (static Image, animated GIF/WebP, and Video) at the App root so processing
 * survives sidebar tab switches cleanly.
 */
import { useRef, useCallback } from 'react';
import useAppStore from '../store/useAppStore';
import { showToast } from '../components/ui/Toast';
import { disposeAnimatedImage } from '../lib/animatedImage';
import { clearPipMediaCutoutsInEntry, bumpMediaVersion } from '../lib/pipMediaManager';
import {
  resolveEffectiveAiMode,
  initMediaPipeSegmenter,
  removeStaticImageBackground,
  removeAnimatedImageBackground,
  removeVideoBackgroundWithObjectAI,
  disposeCutoutBitmap,
  isMediaPipeReady,
} from '../lib/aiBgRemover';

export function useMainBgRemoval(mediaRefs) {
  const abortRef = useRef(null);
  const pipAbortMapRef = useRef(new Map());

  const cancelMainBgRemoval = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    useAppStore.getState().setBgRemoveState({
      status: 'idle',
      progress: 0,
      message: 'Đã hủy tách nền AI.',
      error: '',
    });
  }, []);

  const clearMainCutouts = useCallback((scope = 'all') => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }

    const meta = mediaRefs.mainCutoutMeta.current;
    const stateUpdate = { status: 'idle', progress: 0, message: '', error: '' };

    if (scope === 'all' || scope === 'image') {
      disposeCutoutBitmap(mediaRefs.mainCutoutImage.current);
      mediaRefs.mainCutoutImage.current = null;
      disposeAnimatedImage(mediaRefs.mainCutoutGif.current);
      mediaRefs.mainCutoutGif.current = null;
      meta.imageKey = '';
      meta.gifKey = '';
      stateUpdate.hasImageCutout = false;
      stateUpdate.hasGifCutout = false;
    }

    if (scope === 'all' || scope === 'video') {
      disposeAnimatedImage(mediaRefs.mainCutoutVideo.current);
      mediaRefs.mainCutoutVideo.current = null;
      if (mediaRefs.mainVideoMaskCanvas.current) {
        mediaRefs.mainVideoMaskCanvas.current.width = 0;
        mediaRefs.mainVideoMaskCanvas.current.height = 0;
      }
      meta.videoKey = '';
      stateUpdate.hasVideoCutout = false;
    }

    useAppStore.getState().setBgRemoveState(stateUpdate);
  }, [mediaRefs]);

  const runMainBgRemoval = useCallback(async ({
    force = false,
    allowHeavyVideo = false,
    overrideMode,
    overrideMediaType,
  } = {}) => {
    const st = useAppStore.getState();
    const setBgRemoveState = st.setBgRemoveState;
    const mediaType = overrideMediaType || st.mainMediaType || mediaRefs.mainMediaType.current;
    const mode = overrideMode || st.mainBgRemoveMode || 'auto';
    const threshold = st.mainBgRemoveThreshold ?? 0.5;
    const softness = st.mainBgRemoveSoftness ?? 2;

    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;

    const onProgress = (progress, message) => {
      if (signal.aborted) return;
      setBgRemoveState({
        status: progress < 25 ? 'loading' : 'processing',
        progress,
        message,
        error: '',
      });
    };

    try {
      // ── Case 1: Video ───────────────────────────────────────────────────────
      if (mediaType === 'video') {
        const videoFile = mediaRefs.mainVideoFile.current;
        const videoEl = mediaRefs.mainVideo.current;
        if (!videoFile && !videoEl?.src) {
          setBgRemoveState({
            status: 'idle',
            progress: 0,
            message: 'Hãy tải Video chính để bắt đầu tách nền AI.',
            error: '',
          });
          return;
        }

        const effectiveMode = resolveEffectiveAiMode(mode, 'video');

        if (effectiveMode === 'person') {
          if (!isMediaPipeReady()) {
            setBgRemoveState({
              status: 'loading',
              progress: 10,
              message: 'Đang tải model AI tách người real-time...',
              error: '',
            });
            await initMediaPipeSegmenter(onProgress);
          }
          if (signal.aborted) return;
          setBgRemoveState({
            status: 'ready',
            progress: 100,
            mpReady: true,
            message: 'AI tách người real-time đang hoạt động (Video & Xuất MP4).',
            error: '',
          });
          return;
        }

        // effectiveMode === 'object' for Video (pre-process frame sequence)
        const key = `${videoFile?.name || 'video'}|${videoFile?.size || 0}|object`;
        if (!force && mediaRefs.mainCutoutVideo.current?.isAnimated && mediaRefs.mainCutoutMeta.current.videoKey === key) {
          setBgRemoveState({
            status: 'ready',
            progress: 100,
            hasVideoCutout: true,
            message: `Đã dùng bản tách nền sẵn (${mediaRefs.mainCutoutVideo.current.frameCount} frames).`,
            error: '',
          });
          return;
        }

        if (!allowHeavyVideo) {
          setBgRemoveState({
            status: 'idle',
            progress: 0,
            hasVideoCutout: Boolean(mediaRefs.mainCutoutVideo.current?.isAnimated),
            message: 'Bấm "Bắt đầu tách nền Video" để AI tách mọi vật thể từng frame.',
            error: '',
          });
          return;
        }

        if (!videoFile) {
          throw new Error('Không tìm thấy file video gốc để tách nền từng frame.');
        }

        setBgRemoveState({
          status: 'loading',
          progress: 2,
          message: 'Đang chuẩn bị AI tách nền Video...',
          error: '',
        });
        const cutoutAnim = await removeVideoBackgroundWithObjectAI(videoFile, { onProgress, signal });
        if (signal.aborted) {
          disposeAnimatedImage(cutoutAnim);
          return;
        }

        disposeAnimatedImage(mediaRefs.mainCutoutVideo.current);
        mediaRefs.mainCutoutVideo.current = cutoutAnim;
        mediaRefs.mainCutoutMeta.current.videoKey = key;
        setBgRemoveState({
          status: 'ready',
          progress: 100,
          hasVideoCutout: true,
          message: `Tách nền Video hoàn tất (${cutoutAnim.frameCount} frames • tự lặp mượt 60fps).`,
          error: '',
        });
        showToast('Đã tách nền AI cho Video chính thành công!', 'success', 3000);
        return;
      }

      // ── Case 2: Animated GIF / WebP ─────────────────────────────────────────
      if (mediaType === 'image' && mediaRefs.mainAnimated.current?.isAnimated) {
        const anim = mediaRefs.mainAnimated.current;
        const imgFile = mediaRefs.mainImageFile.current;
        const effectiveMode = resolveEffectiveAiMode(mode, 'gif');
        const key = `${imgFile?.name || 'gif'}|${imgFile?.size || 0}|${effectiveMode}|${effectiveMode === 'person' ? `${threshold}|${softness}` : ''}`;

        if (!force && mediaRefs.mainCutoutGif.current?.isAnimated && mediaRefs.mainCutoutMeta.current.gifKey === key) {
          setBgRemoveState({
            status: 'ready',
            progress: 100,
            hasGifCutout: true,
            message: `Đã tách nền GIF (${mediaRefs.mainCutoutGif.current.frameCount} frames).`,
            error: '',
          });
          return;
        }

        setBgRemoveState({
          status: 'loading',
          progress: 2,
          message: `Đang tách nền GIF động (${anim.frameCount} frames)...`,
          error: '',
        });

        const cutoutGif = await removeAnimatedImageBackground(anim, {
          mode: effectiveMode,
          threshold,
          softness,
          onProgress,
          signal,
        });
        if (signal.aborted) {
          disposeAnimatedImage(cutoutGif);
          return;
        }

        disposeAnimatedImage(mediaRefs.mainCutoutGif.current);
        mediaRefs.mainCutoutGif.current = cutoutGif;
        mediaRefs.mainCutoutMeta.current.gifKey = key;
        setBgRemoveState({
          status: 'ready',
          progress: 100,
          hasGifCutout: true,
          mpReady: isMediaPipeReady(),
          message: `Tách nền GIF hoàn tất (${cutoutGif.frameCount} frames • tự lặp theo nhạc).`,
          error: '',
        });
        showToast('Đã tách nền AI cho ảnh GIF động thành công!', 'success', 3000);
        return;
      }

      // ── Case 3: Static Image ────────────────────────────────────────────────
      if (mediaType === 'image') {
        const imgFile = mediaRefs.mainImageFile.current;
        const imgEl = mediaRefs.mainImage.current;
        if (!imgFile && !imgEl?.src) {
          setBgRemoveState({
            status: 'idle',
            progress: 0,
            message: 'Hãy tải Ảnh hoặc GIF chính để bắt đầu tách nền AI.',
            error: '',
          });
          return;
        }

        const effectiveMode = resolveEffectiveAiMode(mode, 'image');
        const key = `${imgFile?.name || 'img'}|${imgFile?.size || 0}|${effectiveMode}|${effectiveMode === 'person' ? `${threshold}|${softness}` : ''}`;

        if (!force && mediaRefs.mainCutoutImage.current && mediaRefs.mainCutoutMeta.current.imageKey === key) {
          setBgRemoveState({
            status: 'ready',
            progress: 100,
            hasImageCutout: true,
            message: 'Đã tách nền Ảnh chính bằng AI.',
            error: '',
          });
          return;
        }

        setBgRemoveState({
          status: 'loading',
          progress: 5,
          message: 'Đang chạy AI tách nền ảnh...',
          error: '',
        });

        const result = await removeStaticImageBackground(imgFile || imgEl, {
          mode: effectiveMode,
          threshold,
          softness,
          onProgress,
          signal,
        });
        if (signal.aborted) {
          disposeCutoutBitmap(result?.bitmap);
          return;
        }

        disposeCutoutBitmap(mediaRefs.mainCutoutImage.current);
        mediaRefs.mainCutoutImage.current = result.bitmap;
        mediaRefs.mainCutoutMeta.current.imageKey = key;
        setBgRemoveState({
          status: 'ready',
          progress: 100,
          hasImageCutout: true,
          mpReady: isMediaPipeReady(),
          message: 'Tách nền Ảnh chính hoàn tất!',
          error: '',
        });
        showToast('Đã tách nền AI cho ảnh chính thành công!', 'success', 2800);
        return;
      }

      // ── Case 4: Default / None ──────────────────────────────────────────────
      setBgRemoveState({
        status: 'idle',
        progress: 0,
        message: 'Hãy tải Ảnh, GIF hoặc Video chính để dùng tách nền AI.',
        error: '',
      });
    } catch (err) {
      if (err?.name === 'AbortError' || signal.aborted) {
        return;
      }
      console.error('[useMainBgRemoval]', err);
      const errMsg = err?.message || String(err);
      setBgRemoveState({
        status: 'error',
        progress: 0,
        message: '',
        error: errMsg,
      });
      showToast(`Tách nền AI thất bại: ${errMsg}`, 'error', 5000);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [mediaRefs]);

  // ── Per-PIP AI Background Removal (Image, Animated GIF/WebP, Video) ────────
  const cancelPipBgRemoval = useCallback((pipId) => {
    const ctrl = pipAbortMapRef.current.get(pipId);
    if (ctrl) {
      ctrl.abort();
      pipAbortMapRef.current.delete(pipId);
    }
    useAppStore.getState().setPipBgRemoveState(pipId, {
      status: 'idle',
      progress: 0,
      message: 'Đã hủy tách nền AI cho PIP.',
      error: '',
    });
  }, []);

  const clearPipCutouts = useCallback((pipId, scope = 'all') => {
    const ctrl = pipAbortMapRef.current.get(pipId);
    if (ctrl) {
      ctrl.abort();
      pipAbortMapRef.current.delete(pipId);
    }
    const entry = mediaRefs.pipMedia?.current?.[pipId];
    clearPipMediaCutoutsInEntry(entry, scope);

    const stateUpdate = { status: 'idle', progress: 0, message: '', error: '' };
    if (scope === 'all' || scope === 'image') {
      stateUpdate.hasImageCutout = false;
      stateUpdate.hasGifCutout = false;
    }
    if (scope === 'all' || scope === 'video') {
      stateUpdate.hasVideoCutout = false;
    }
    useAppStore.getState().setPipBgRemoveState(pipId, stateUpdate);
    bumpMediaVersion(mediaRefs);
  }, [mediaRefs]);

  const clearAllPipCutouts = useCallback(() => {
    for (const ctrl of pipAbortMapRef.current.values()) {
      ctrl.abort();
    }
    pipAbortMapRef.current.clear();
    const map = mediaRefs.pipMedia?.current;
    if (map) {
      for (const entry of Object.values(map)) {
        clearPipMediaCutoutsInEntry(entry, 'all');
      }
    }
  }, [mediaRefs]);

  const runPipBgRemoval = useCallback(async (pipId, {
    force = false,
    allowHeavyVideo = false,
    overrideMode,
    overrideMediaType,
  } = {}) => {
    const st = useAppStore.getState();
    const pip = st.pips.find((p) => p.id === pipId);
    if (!pip) return;
    const setPipBgState = (partial) => useAppStore.getState().setPipBgRemoveState(pipId, partial);
    const entry = mediaRefs.pipMedia?.current?.[pipId];

    const mediaType = overrideMediaType || pip.mediaType || 'image';
    const mode = overrideMode || pip.bgRemoveMode || 'auto';
    const threshold = pip.bgRemoveThreshold ?? 0.5;
    const softness = pip.bgRemoveSoftness ?? 2;

    const prevCtrl = pipAbortMapRef.current.get(pipId);
    if (prevCtrl) prevCtrl.abort();
    const controller = new AbortController();
    pipAbortMapRef.current.set(pipId, controller);
    const { signal } = controller;

    const onProgress = (progress, message) => {
      if (signal.aborted) return;
      setPipBgState({
        status: progress < 25 ? 'loading' : 'processing',
        progress,
        message,
        error: '',
      });
    };

    try {
      // ── Case 1: PIP Video ──────────────────────────────────────────────────
      if (mediaType === 'video') {
        const videoFile = entry?.videoFile || null;
        const videoEl = entry?.video || null;
        if (!videoFile && !videoEl?.src) {
          setPipBgState({
            status: 'idle',
            progress: 0,
            message: 'Hãy tải Video PIP để bắt đầu tách nền AI.',
            error: '',
          });
          return;
        }

        const effectiveMode = resolveEffectiveAiMode(mode, 'video');
        if (effectiveMode === 'person') {
          if (!isMediaPipeReady()) {
            setPipBgState({
              status: 'loading',
              progress: 10,
              message: 'Đang tải model AI tách người real-time...',
              error: '',
            });
            await initMediaPipeSegmenter(onProgress);
          }
          if (signal.aborted) return;
          bumpMediaVersion(mediaRefs);
          setPipBgState({
            status: 'ready',
            progress: 100,
            mpReady: true,
            message: 'AI tách người real-time đang hoạt động (PIP Video & MP4).',
            error: '',
          });
          return;
        }

        // effectiveMode === 'object' for Video
        const key = `${videoFile?.name || 'pip_video'}|${videoFile?.size || 0}|object`;
        if (!force && entry?.cutoutVideo?.isAnimated && entry.cutoutMeta.videoKey === key) {
          setPipBgState({
            status: 'ready',
            progress: 100,
            hasVideoCutout: true,
            message: `Đã dùng bản tách nền sẵn (${entry.cutoutVideo.frameCount} frames).`,
            error: '',
          });
          return;
        }

        if (!allowHeavyVideo) {
          setPipBgState({
            status: 'idle',
            progress: 0,
            hasVideoCutout: Boolean(entry?.cutoutVideo?.isAnimated),
            message: 'Bấm "Bắt đầu tách nền Video" để AI tách mọi vật thể từng frame.',
            error: '',
          });
          return;
        }

        if (!videoFile) {
          throw new Error('Không tìm thấy file video PIP gốc để tách nền từng frame.');
        }

        setPipBgState({
          status: 'loading',
          progress: 2,
          message: 'Đang chuẩn bị AI tách nền Video PIP...',
          error: '',
        });
        const cutoutAnim = await removeVideoBackgroundWithObjectAI(videoFile, { onProgress, signal });
        if (signal.aborted) {
          disposeAnimatedImage(cutoutAnim);
          return;
        }

        disposeAnimatedImage(entry.cutoutVideo);
        entry.cutoutVideo = cutoutAnim;
        entry.cutoutMeta.videoKey = key;
        bumpMediaVersion(mediaRefs);
        setPipBgState({
          status: 'ready',
          progress: 100,
          hasVideoCutout: true,
          message: `Tách nền Video PIP hoàn tất (${cutoutAnim.frameCount} frames • tự lặp mượt).`,
          error: '',
        });
        showToast('Đã tách nền AI cho Video PIP thành công!', 'success', 2800);
        return;
      }

      // ── Case 2: PIP Animated GIF / WebP ───────────────────────────────────
      if (mediaType === 'image' && entry?.animated?.isAnimated) {
        const anim = entry.animated;
        const imgFile = entry.imageFile;
        const effectiveMode = resolveEffectiveAiMode(mode, 'gif');
        const key = `${imgFile?.name || 'pip_gif'}|${imgFile?.size || 0}|${effectiveMode}|${effectiveMode === 'person' ? `${threshold}|${softness}` : ''}`;

        if (!force && entry.cutoutGif?.isAnimated && entry.cutoutMeta.gifKey === key) {
          setPipBgState({
            status: 'ready',
            progress: 100,
            hasGifCutout: true,
            message: `Đã tách nền GIF PIP (${entry.cutoutGif.frameCount} frames).`,
            error: '',
          });
          return;
        }

        setPipBgState({
          status: 'loading',
          progress: 2,
          message: `Đang tách nền GIF động PIP (${anim.frameCount} frames)...`,
          error: '',
        });

        const cutoutGif = await removeAnimatedImageBackground(anim, {
          mode: effectiveMode,
          threshold,
          softness,
          onProgress,
          signal,
        });
        if (signal.aborted) {
          disposeAnimatedImage(cutoutGif);
          return;
        }

        disposeAnimatedImage(entry.cutoutGif);
        entry.cutoutGif = cutoutGif;
        entry.cutoutMeta.gifKey = key;
        bumpMediaVersion(mediaRefs);
        setPipBgState({
          status: 'ready',
          progress: 100,
          hasGifCutout: true,
          mpReady: isMediaPipeReady(),
          message: `Tách nền GIF PIP hoàn tất (${cutoutGif.frameCount} frames).`,
          error: '',
        });
        showToast('Đã tách nền AI cho ảnh GIF PIP thành công!', 'success', 2800);
        return;
      }

      // ── Case 3: PIP Static Image ──────────────────────────────────────────
      const imgFile = entry?.imageFile || null;
      const imgEl = entry?.image || null;
      if (!imgFile && !imgEl?.src) {
        setPipBgState({
          status: 'idle',
          progress: 0,
          message: 'Hãy tải Ảnh hoặc GIF PIP để bắt đầu tách nền AI.',
          error: '',
        });
        return;
      }

      const effectiveMode = resolveEffectiveAiMode(mode, 'image');
      const key = `${imgFile?.name || 'pip_img'}|${imgFile?.size || 0}|${effectiveMode}|${effectiveMode === 'person' ? `${threshold}|${softness}` : ''}`;

      if (!force && entry.cutoutImage && entry.cutoutMeta.imageKey === key) {
        setPipBgState({
          status: 'ready',
          progress: 100,
          hasImageCutout: true,
          message: 'Đã tách nền Ảnh PIP bằng AI.',
          error: '',
        });
        return;
      }

      setPipBgState({
        status: 'loading',
        progress: 5,
        message: 'Đang chạy AI tách nền ảnh PIP...',
        error: '',
      });

      const result = await removeStaticImageBackground(imgFile || imgEl, {
        mode: effectiveMode,
        threshold,
        softness,
        onProgress,
        signal,
      });
      if (signal.aborted) {
        disposeCutoutBitmap(result?.bitmap);
        return;
      }

      disposeCutoutBitmap(entry.cutoutImage);
      entry.cutoutImage = result.bitmap;
      entry.cutoutMeta.imageKey = key;
      bumpMediaVersion(mediaRefs);
      setPipBgState({
        status: 'ready',
        progress: 100,
        hasImageCutout: true,
        mpReady: isMediaPipeReady(),
        message: 'Tách nền Ảnh PIP hoàn tất!',
        error: '',
      });
      showToast('Đã tách nền AI cho ảnh PIP thành công!', 'success', 2600);
    } catch (err) {
      if (err?.name === 'AbortError' || signal.aborted) {
        return;
      }
      console.error('[useMainBgRemoval:PIP]', err);
      const errMsg = err?.message || String(err);
      setPipBgState({
        status: 'error',
        progress: 0,
        message: '',
        error: errMsg,
      });
      showToast(`Tách nền AI PIP thất bại: ${errMsg}`, 'error', 5000);
    } finally {
      if (pipAbortMapRef.current.get(pipId) === controller) {
        pipAbortMapRef.current.delete(pipId);
      }
    }
  }, [mediaRefs]);

  return {
    runMainBgRemoval,
    cancelMainBgRemoval,
    clearMainCutouts,
    runPipBgRemoval,
    cancelPipBgRemoval,
    clearPipCutouts,
    clearAllPipCutouts,
  };
}
