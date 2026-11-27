/**
 * lib/aiBgRemover.js
 * Client-side AI background removal engine for Main Media (Images, Animated GIFs, Videos).
 *
 * Supports two lazy-loaded browser AI engines:
 * 1. 'object' (@imgly/background-removal, ISNet quint8 ONNX):
 *    High-precision segmentation for ANY subject (people, anime, pets, objects).
 *    Used for images, animated GIFs, and optional frame-sampled short videos.
 * 2. 'person' (@mediapipe/tasks-vision, selfie_segmenter.tflite):
 *    Ultra-fast real-time GPU/WASM person segmentation for live videos, GIFs, and images.
 */

import { disposeAnimatedImage } from './animatedImage.js';
import { ensureVideoReady, seekVideoForExport } from './videoSync.js';

const MEDIAPIPE_WASM_ROOT = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm';
const MEDIAPIPE_MODEL_PATH = '/ai/selfie_segmenter.tflite';

const MAX_VIDEO_FRAME_DIM = 960;
const MAX_OBJECT_VIDEO_DIM = 640;
const MAX_OBJECT_GIF_DIM = 640;
const MAX_OBJECT_VIDEO_FRAMES = 120;

let mpSegmenterPromise = null;
let mpSegmenterInstance = null;
let mpMaskCanvas = null;
let mpMaskCtx = null;

let imglyModulePromise = null;
let imglyPreloaded = false;

/**
 * Resolves the effective AI engine ('object' | 'person') given user mode & media kind.
 * mediaKind: 'image' | 'gif' | 'video'
 */
export function resolveEffectiveAiMode(mode, mediaKind) {
  if (mode === 'object' || mode === 'person') return mode;
  // 'auto': sharp general-object AI for images & GIFs; real-time MediaPipe GPU for videos
  return mediaKind === 'video' ? 'person' : 'object';
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException('Đã hủy tách nền AI.', 'AbortError');
  }
}

function getDrawableSize(source) {
  const w = source?.videoWidth || source?.naturalWidth || source?.width || 0;
  const h = source?.videoHeight || source?.naturalHeight || source?.height || 0;
  return { w, h };
}

function clampDimensions(w, h, maxDim) {
  if (!w || !h) return { w: 0, h: 0 };
  if (Math.max(w, h) <= maxDim) return { w, h };
  const scale = maxDim / Math.max(w, h);
  return {
    w: Math.max(16, Math.round(w * scale)),
    h: Math.max(16, Math.round(h * scale)),
  };
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Không thể chuyển frame sang PNG.'));
    }, 'image/png');
  });
}

// ── MediaPipe Real-time ImageSegmenter ────────────────────────────────────────

/**
 * Lazily initializes and caches the MediaPipe ImageSegmenter (IMAGE mode so every
 * frame is stateless: safe for scrubbing, video looping, and frame-by-frame MP4 export).
 */
export async function initMediaPipeSegmenter(onProgress) {
  if (mpSegmenterInstance) return mpSegmenterInstance;
  if (mpSegmenterPromise) return mpSegmenterPromise;

  mpSegmenterPromise = (async () => {
    try {
      onProgress?.(10, 'Đang tải thư viện MediaPipe AI...');
      const { FilesetResolver, ImageSegmenter } = await import('@mediapipe/tasks-vision');

      onProgress?.(40, 'Đang tải runtime WASM...');
      const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_ROOT);

      onProgress?.(75, 'Đang khởi tạo model tách nền GPU...');
      let segmenter;
      try {
        segmenter = await ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MEDIAPIPE_MODEL_PATH,
            delegate: 'GPU',
          },
          runningMode: 'IMAGE',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
      } catch (gpuErr) {
        console.warn('[aiBgRemover] MediaPipe GPU delegate failed, falling back to CPU:', gpuErr);
        segmenter = await ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MEDIAPIPE_MODEL_PATH,
            delegate: 'CPU',
          },
          runningMode: 'IMAGE',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
      }

      mpSegmenterInstance = segmenter;
      onProgress?.(100, 'AI tách nền sẵn sàng!');
      return segmenter;
    } catch (err) {
      mpSegmenterPromise = null;
      throw err;
    }
  })();

  return mpSegmenterPromise;
}

export function isMediaPipeReady() {
  return Boolean(mpSegmenterInstance);
}

/**
 * Pure mask-to-alpha helper (also exported for unit testing).
 * Converts a Float32Array confidence mask into RGBA alpha bytes using smoothstep
 * around `threshold` with bandwidth controlled by `softness` (0..10).
 */
export function buildAlphaMaskRGBA(floatMask, invertMask, threshold = 0.5, softness = 2) {
  const len = floatMask.length;
  const rgba = new Uint8ClampedArray(len * 4);
  const clampedThresh = Math.max(0.05, Math.min(0.95, threshold));
  const halfBand = Math.max(0.01, Math.min(0.45, (softness / 10) * 0.28 + 0.02));
  const lo = Math.max(0, clampedThresh - halfBand);
  const hi = Math.min(1, clampedThresh + halfBand);
  const invSpan = hi > lo ? 1 / (hi - lo) : 0;

  for (let i = 0; i < len; i++) {
    const raw = floatMask[i];
    const fg = invertMask ? 1 - raw : raw;
    let a;
    if (invSpan > 0) {
      a = (fg - lo) * invSpan;
      if (a <= 0) a = 0;
      else if (a >= 1) a = 1;
      else a = a * a * (3 - 2 * a); // smoothstep
    } else {
      a = fg >= clampedThresh ? 1 : 0;
    }
    const off = i * 4;
    rgba[off] = 255;
    rgba[off + 1] = 255;
    rgba[off + 2] = 255;
    rgba[off + 3] = Math.round(a * 255);
  }
  return rgba;
}

/**
 * Runs MediaPipe segmentation on a single Image / Canvas / ImageBitmap / HTMLVideoElement
 * and composites the transparent foreground directly onto `outCanvas`.
 * Returns `outCanvas` (creating one if omitted), or null if MediaPipe isn't ready yet.
 */
export function segmentFrameWithMediaPipe(source, outCanvas, options = {}) {
  const segmenter = mpSegmenterInstance;
  if (!segmenter || !source) return null;

  const { w: srcW, h: srcH } = getDrawableSize(source);
  if (!srcW || !srcH) return null;

  const maxDim = options.maxDim || MAX_VIDEO_FRAME_DIM;
  const { w: outW, h: outH } = clampDimensions(srcW, srcH, maxDim);

  const targetCanvas = outCanvas || document.createElement('canvas');
  if (targetCanvas.width !== outW || targetCanvas.height !== outH) {
    targetCanvas.width = outW;
    targetCanvas.height = outH;
  }

  const threshold = options.threshold ?? 0.5;
  const softness = options.softness ?? 2;
  let success = false;

  segmenter.segment(source, (result) => {
    const masks = result?.confidenceMasks;
    if (!masks || masks.length === 0) return;

    const labels = (segmenter.getLabels?.() || []).map((l) => String(l).toLowerCase().trim());
    let maskIdx = labels.findIndex((l) => l === 'selfie' || l === 'person' || l === 'foreground');
    let invertMask;
    if (maskIdx !== -1 && maskIdx < masks.length) {
      invertMask = false;
    } else if (masks.length >= 2) {
      maskIdx = 0;
      invertMask = true;
    } else {
      maskIdx = 0;
      invertMask = labels[0] === 'background';
    }

    const mask = masks[maskIdx];
    const maskW = mask.width;
    const maskH = mask.height;
    const floatData = mask.getAsFloat32Array();
    if (!floatData || !maskW || !maskH) return;

    if (!mpMaskCanvas) {
      mpMaskCanvas = document.createElement('canvas');
      mpMaskCtx = mpMaskCanvas.getContext('2d');
    }
    if (mpMaskCanvas.width !== maskW || mpMaskCanvas.height !== maskH) {
      mpMaskCanvas.width = maskW;
      mpMaskCanvas.height = maskH;
    }

    const rgba = buildAlphaMaskRGBA(floatData, invertMask, threshold, softness);
    const imgData = new ImageData(rgba, maskW, maskH);
    mpMaskCtx.putImageData(imgData, 0, 0);

    const ctx = targetCanvas.getContext('2d');
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, outW, outH);
    ctx.drawImage(source, 0, 0, outW, outH);

    ctx.globalCompositeOperation = 'destination-in';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const blurPx = softness > 0 ? Math.min(4, softness * 0.35) : 0;
    if (blurPx > 0) {
      ctx.filter = `blur(${blurPx.toFixed(2)}px)`;
    }
    ctx.drawImage(mpMaskCanvas, 0, 0, outW, outH);
    ctx.filter = 'none';
    ctx.restore();
    success = true;
  });

  return success ? targetCanvas : null;
}

// ── IMG.LY General Object Background Removal (ONNX ISNet quint8) ──────────────

async function getImglyModule() {
  if (!imglyModulePromise) {
    imglyModulePromise = import('@imgly/background-removal');
  }
  return imglyModulePromise;
}

async function ensureImglyReady(onProgress, signal) {
  throwIfAborted(signal);
  const mod = await getImglyModule();
  if (!imglyPreloaded) {
    onProgress?.(2, 'Đang tải model AI tách nền (~40MB lần đầu)...');
    await mod.preload({
      model: 'isnet_quint8',
      progress: (key, current, total) => {
        if (signal?.aborted) return;
        if (total > 0) {
          const pct = Math.min(100, Math.round((current / total) * 100));
          onProgress?.(Math.max(2, Math.round(pct * 0.25)), `Đang tải model AI (${pct}%)...`);
        }
      },
    });
    imglyPreloaded = true;
  }
  throwIfAborted(signal);
  return mod;
}

// ── High-level APIs for Image, Animated GIF, and Video ───────────────────────

/**
 * Removes background from a static image (File/Blob/HTMLImageElement).
 * Returns `{ bitmap: ImageBitmap, blob: Blob, width, height }`.
 */
export async function removeStaticImageBackground(imageSource, options = {}) {
  const { mode = 'object', threshold = 0.5, softness = 2, onProgress, signal } = options;
  throwIfAborted(signal);

  if (mode === 'person') {
    await initMediaPipeSegmenter(onProgress);
    throwIfAborted(signal);

    let drawable = imageSource;
    let tempBitmap = null;
    if (imageSource instanceof Blob) {
      tempBitmap = await createImageBitmap(imageSource);
      drawable = tempBitmap;
    }

    try {
      const canvas = segmentFrameWithMediaPipe(drawable, null, {
        threshold,
        softness,
        maxDim: 1280,
      });
      if (!canvas) throw new Error('MediaPipe không thể tách nền ảnh này.');
      const bitmap = await createImageBitmap(canvas);
      const blob = await canvasToPngBlob(canvas);
      return { bitmap, blob, width: bitmap.width, height: bitmap.height };
    } finally {
      tempBitmap?.close();
    }
  }

  // General-object ONNX AI (@imgly/background-removal)
  const mod = await ensureImglyReady(onProgress, signal);
  onProgress?.(35, 'Đang chạy AI tách nền ảnh...');

  const blob = await mod.removeBackground(imageSource, {
    model: 'isnet_quint8',
    output: { format: 'image/png', quality: 1 },
    progress: (key, current, total) => {
      if (signal?.aborted) return;
      if (total > 0) {
        const pct = Math.min(100, Math.round((current / total) * 100));
        const mapped = key.includes('compute') ? 35 + Math.round(pct * 0.6) : 25 + Math.round(pct * 0.1);
        onProgress?.(Math.min(95, mapped), `Đang tách nền ảnh (${pct}%)...`);
      }
    },
  });

  throwIfAborted(signal);
  const bitmap = await createImageBitmap(blob);
  onProgress?.(100, 'Tách nền ảnh hoàn tất!');
  return { bitmap, blob, width: bitmap.width, height: bitmap.height };
}

/**
 * Removes background from every frame of a decoded AnimatedImage (GIF / WebP).
 * Returns a new AnimatedImage whose frames are transparent ImageBitmaps.
 */
export async function removeAnimatedImageBackground(animated, options = {}) {
  const { mode = 'object', threshold = 0.5, softness = 2, onProgress, signal } = options;
  if (!animated || !animated.frames || animated.frames.length === 0) return null;
  throwIfAborted(signal);

  const total = animated.frames.length;
  const outFrames = [];

  try {
    if (mode === 'person') {
      await initMediaPipeSegmenter((p, msg) => onProgress?.(Math.round(p * 0.2), msg));
      throwIfAborted(signal);

      const workCanvas = document.createElement('canvas');
      for (let i = 0; i < total; i++) {
        throwIfAborted(signal);
        const f = animated.frames[i];
        const segmented = segmentFrameWithMediaPipe(f.bitmap, workCanvas, {
          threshold,
          softness,
          maxDim: MAX_OBJECT_GIF_DIM,
        });
        const bitmap = segmented
          ? await createImageBitmap(segmented)
          : await createImageBitmap(f.bitmap);
        outFrames.push({
          bitmap,
          startTime: f.startTime,
          endTime: f.endTime,
          duration: f.duration,
        });

        const pct = 20 + Math.round(((i + 1) / total) * 80);
        onProgress?.(pct, `Đang tách nền GIF (AI Nhanh): ${i + 1}/${total} frames (${pct}%)`);
        if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
      }
    } else {
      const mod = await ensureImglyReady(onProgress, signal);
      const workCanvas = document.createElement('canvas');
      const workCtx = workCanvas.getContext('2d');

      for (let i = 0; i < total; i++) {
        throwIfAborted(signal);
        const f = animated.frames[i];
        const { w: srcW, h: srcH } = getDrawableSize(f.bitmap);
        const { w: tw, h: th } = clampDimensions(srcW, srcH, MAX_OBJECT_GIF_DIM);
        if (workCanvas.width !== tw || workCanvas.height !== th) {
          workCanvas.width = tw;
          workCanvas.height = th;
        }
        workCtx.clearRect(0, 0, tw, th);
        workCtx.drawImage(f.bitmap, 0, 0, tw, th);
        const frameBlob = await canvasToPngBlob(workCanvas);
        throwIfAborted(signal);

        const outBlob = await mod.removeBackground(frameBlob, {
          model: 'isnet_quint8',
          output: { format: 'image/png', quality: 1 },
        });
        throwIfAborted(signal);

        const bitmap = await createImageBitmap(outBlob);
        outFrames.push({
          bitmap,
          startTime: f.startTime,
          endTime: f.endTime,
          duration: f.duration,
        });

        const pct = 25 + Math.round(((i + 1) / total) * 75);
        onProgress?.(pct, `Đang tách nền GIF (AI Mọi vật thể): ${i + 1}/${total} frames (${pct}%)`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    const first = outFrames[0]?.bitmap;
    return {
      isAnimated: outFrames.length > 1,
      frames: outFrames,
      totalDuration: animated.totalDuration,
      width: first?.width || animated.width,
      height: first?.height || animated.height,
      frameCount: outFrames.length,
    };
  } catch (err) {
    disposeAnimatedImage({ frames: outFrames });
    throw err;
  }
}

/**
 * Estimates the sampled frame count for general-object video background removal.
 */
export function estimateVideoObjectFrames(durationSec) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return { frameCount: 0, fps: 12 };
  const fps = Math.min(15, Math.max(4, Math.floor(MAX_OBJECT_VIDEO_FRAMES / Math.max(0.5, durationSec))));
  const frameCount = Math.max(1, Math.min(MAX_OBJECT_VIDEO_FRAMES, Math.round(durationSec * fps)));
  return { frameCount, fps };
}

/**
 * Pre-processes a video loop with general-object AI (@imgly/background-removal)
 * into a transparent AnimatedImage frame sequence that loops seamlessly at 60fps
 * in both live preview and WebCodecs MP4 export.
 */
export async function removeVideoBackgroundWithObjectAI(videoFile, options = {}) {
  const { onProgress, signal } = options;
  if (!videoFile) throw new Error('Chưa có file video.');
  throwIfAborted(signal);

  const mod = await ensureImglyReady(onProgress, signal);
  throwIfAborted(signal);

  const hiddenVideo = document.createElement('video');
  hiddenVideo.muted = true;
  hiddenVideo.playsInline = true;
  hiddenVideo.preload = 'auto';
  const objUrl = URL.createObjectURL(videoFile);
  const outFrames = [];

  try {
    hiddenVideo.src = objUrl;
    hiddenVideo.load();
    await ensureVideoReady(hiddenVideo, 5000);
    throwIfAborted(signal);

    const dur = hiddenVideo.duration;
    if (!Number.isFinite(dur) || dur <= 0) {
      throw new Error('Không thể đọc thời lượng video.');
    }

    const { frameCount } = estimateVideoObjectFrames(dur);
    const frameDur = dur / frameCount;
    const { w: tw, h: th } = clampDimensions(
      hiddenVideo.videoWidth || 640,
      hiddenVideo.videoHeight || 640,
      MAX_OBJECT_VIDEO_DIM
    );

    const workCanvas = document.createElement('canvas');
    workCanvas.width = tw;
    workCanvas.height = th;
    const workCtx = workCanvas.getContext('2d');

    for (let i = 0; i < frameCount; i++) {
      throwIfAborted(signal);
      const t = Math.min(i * frameDur, Math.max(0, dur - 0.001));
      await seekVideoForExport(hiddenVideo, t, false);
      throwIfAborted(signal);

      workCtx.clearRect(0, 0, tw, th);
      workCtx.drawImage(hiddenVideo, 0, 0, tw, th);
      const frameBlob = await canvasToPngBlob(workCanvas);
      throwIfAborted(signal);

      const outBlob = await mod.removeBackground(frameBlob, {
        model: 'isnet_quint8',
        output: { format: 'image/png', quality: 1 },
      });
      throwIfAborted(signal);

      const bitmap = await createImageBitmap(outBlob);
      outFrames.push({
        bitmap,
        startTime: i * frameDur,
        endTime: (i + 1) * frameDur,
        duration: frameDur,
      });

      const pct = 25 + Math.round(((i + 1) / frameCount) * 75);
      onProgress?.(pct, `Đang tách nền Video (AI Mọi vật thể): ${i + 1}/${frameCount} frames (${pct}%)`);
      await new Promise((r) => setTimeout(r, 0));
    }

    onProgress?.(100, 'Tách nền Video hoàn tất!');
    return {
      isAnimated: outFrames.length > 1,
      frames: outFrames,
      totalDuration: dur,
      width: tw,
      height: th,
      frameCount: outFrames.length,
    };
  } catch (err) {
    disposeAnimatedImage({ frames: outFrames });
    throw err;
  } finally {
    hiddenVideo.pause();
    hiddenVideo.removeAttribute('src');
    hiddenVideo.load();
    URL.revokeObjectURL(objUrl);
  }
}

/**
 * Releases cutout GPU resources safely.
 */
export function disposeCutoutBitmap(bitmap) {
  if (bitmap && typeof bitmap.close === 'function') {
    bitmap.close();
  }
}
