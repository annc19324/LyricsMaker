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

  return { runMainBgRemoval, cancelMainBgRemoval, clearMainCutouts };
}
