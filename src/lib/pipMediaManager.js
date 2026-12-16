/**
 * lib/pipMediaManager.js
 * Centralizes per-PIP runtime media elements (Image, Animated GIF/WebP, Video,
 * and AI background-removal cutouts), visibility checks, and cleanup helpers.
 */
import { disposeAnimatedImage } from './animatedImage.js';
import { disposeCutoutBitmap } from './aiBgRemover.js';

export const DEFAULT_PIP_CONFIG = {
  enabled: true,
  mediaType: 'image',          // 'image' | 'video'
  mediaLoop: true,
  bgRemoveEnabled: false,
  bgRemoveMode: 'auto',        // 'auto' | 'object' | 'person'
  bgRemoveThreshold: 0.5,
  bgRemoveSoftness: 2,
  x: 50,
  y: 50,
  size: 200,
  shape: 'rectangle',          // 'rectangle' | 'square' | 'circle'
  borderRadius: 12,
  borderEnabled: true,
  fullEnabled: false,
  spinEnabled: false,
  spinSpeed: 1.0,
  floatEnabled: false,
  floatSpeed: 1.0,
  scaleEnabled: false,
  scaleMode: 'beat',           // 'beat' | 'audio' | 'heartbeat' | 'pulse'
  scaleIntensity: 8,
  scaleSpeed: 1.0,
  scaleSensitivity: 1.0,
  startTime: 0,
  endTime: 0,
  fadeIn: 0.5,
  fadeOut: 0.5,
};

export function createNewPipConfig(id = Date.now().toString()) {
  return { id, ...DEFAULT_PIP_CONFIG };
}

export function revokeBlobUrlSafe(url) {
  if (url && typeof url === 'string' && url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore revoke errors
    }
  }
}

export function isPipVisibleAtTime(pip, curTime) {
  if (!pip || !pip.enabled) return false;
  const startTime = pip.startTime || 0;
  const endTime = pip.endTime || 0;
  if (startTime > 0 && curTime < startTime) return false;
  if (endTime > 0 && curTime > endTime) return false;
  return true;
}

export function getPipLocalTime(pip, curTime) {
  const startTime = pip?.startTime || 0;
  return Math.max(0, (curTime || 0) - startTime);
}

/**
 * Returns (or lazily initializes) the runtime media container for a given pipId.
 */
export function ensurePipMediaEntry(mediaRefs, pipId) {
  if (!mediaRefs.pipMedia) {
    mediaRefs.pipMedia = { current: {} };
  }
  const map = mediaRefs.pipMedia.current;
  if (!map[pipId]) {
    const bump = () => {
      if (mediaRefs.mediaVersion) mediaRefs.mediaVersion.current++;
    };
    const img = new Image();
    img.addEventListener('load', bump);
    const vid = Object.assign(document.createElement('video'), {
      muted: true,
      loop: true,
      playsInline: true,
      preload: 'auto',
    });
    vid.addEventListener('loadeddata', bump);
    vid.addEventListener('seeked', bump);

    map[pipId] = {
      image: img,
      imageFile: null,
      animated: null,
      video: vid,
      videoFile: null,
      loadToken: 0,
      cutoutImage: null,
      cutoutGif: null,
      cutoutVideo: null,
      videoMaskCanvas: null,
      lastVideoMaskSig: '',
      cutoutMeta: { imageKey: '', gifKey: '', videoKey: '' },
    };

    // Keep legacy pipImages map pointing to the same HTMLImageElement for compatibility
    if (mediaRefs.pipImages?.current) {
      mediaRefs.pipImages.current[`pip_image_${pipId}`] = img;
    }
  }
  return map[pipId];
}

export function bumpMediaVersion(mediaRefs) {
  if (mediaRefs?.mediaVersion) {
    mediaRefs.mediaVersion.current++;
  }
}

export function clearPipEntryMedia(mediaRefs, pipId) {
  const entry = mediaRefs?.pipMedia?.current?.[pipId];
  if (!entry) return;
  entry.loadToken++;
  entry.imageFile = null;
  if (entry.image) {
    revokeBlobUrlSafe(entry.image.src);
    entry.image.src = '';
  }
  disposeAnimatedImage(entry.animated);
  entry.animated = null;
  entry.videoFile = null;
  if (entry.video) {
    revokeBlobUrlSafe(entry.video.src);
    entry.video.pause();
    entry.video.removeAttribute('src');
    entry.video.load();
  }
  bumpMediaVersion(mediaRefs);
}

export function clearPipMediaCutoutsInEntry(entry, scope = 'all') {
  if (!entry) return;
  if (scope === 'all' || scope === 'image') {
    disposeCutoutBitmap(entry.cutoutImage);
    entry.cutoutImage = null;
    disposeAnimatedImage(entry.cutoutGif);
    entry.cutoutGif = null;
    entry.cutoutMeta.imageKey = '';
    entry.cutoutMeta.gifKey = '';
  }
  if (scope === 'all' || scope === 'video') {
    disposeAnimatedImage(entry.cutoutVideo);
    entry.cutoutVideo = null;
    if (entry.videoMaskCanvas) {
      entry.videoMaskCanvas.width = 0;
      entry.videoMaskCanvas.height = 0;
    }
    entry.lastVideoMaskSig = '';
    entry.cutoutMeta.videoKey = '';
  }
}

export function disposePipMediaEntry(mediaRefs, pipId) {
  const map = mediaRefs?.pipMedia?.current;
  const entry = map?.[pipId];
  if (entry) {
    entry.loadToken++;
    clearPipMediaCutoutsInEntry(entry, 'all');
    if (entry.image) {
      revokeBlobUrlSafe(entry.image.src);
      entry.image.src = '';
    }
    entry.imageFile = null;
    disposeAnimatedImage(entry.animated);
    entry.animated = null;
    if (entry.video) {
      revokeBlobUrlSafe(entry.video.src);
      entry.video.pause();
      entry.video.removeAttribute('src');
      entry.video.load();
    }
    entry.videoFile = null;
    delete map[pipId];
  }
  if (mediaRefs?.pipImages?.current) {
    delete mediaRefs.pipImages.current[`pip_image_${pipId}`];
  }
  if (mediaRefs?.mediaVersion) {
    mediaRefs.mediaVersion.current++;
  }
}

export function disposeAllPipMediaEntries(mediaRefs) {
  const map = mediaRefs?.pipMedia?.current;
  if (!map) return;
  for (const pipId of Object.keys(map)) {
    disposePipMediaEntry(mediaRefs, pipId);
  }
}

export function pauseAllPipVideos(mediaRefs) {
  const map = mediaRefs?.pipMedia?.current;
  if (!map) return;
  for (const entry of Object.values(map)) {
    if (entry?.video && !entry.video.paused) {
      entry.video.pause();
    }
  }
}
