/**
 * lib/videoSync.js
 * Shared video timestamp looping and synchronization utilities for both
 * real-time canvas preview (useCanvas) and frame-accurate MP4 export (useExport).
 */

/**
 * Computes the target video timestamp for audio time `curTime`, wrapping
 * seamlessly when `loopEnabled` is true and `curTime` exceeds `duration`.
 */
export function computeMediaLoopTime(curTime, duration, loopEnabled = true) {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  const safeTime = Number.isFinite(curTime) && curTime > 0 ? curTime : 0;
  const maxSeek = Math.max(0, duration - 0.001);

  if (!loopEnabled) {
    return Math.min(safeTime, maxSeek);
  }

  const looped = safeTime % duration;
  return Math.min(looped, maxSeek);
}

/**
 * Syncs an HTMLVideoElement to the current audio timestamp during live preview.
 * Handles play/pause syncing, scrubbing while paused, and glitch-free looping.
 */
export function syncVideoForPreview(video, curTime, isAudioPlaying, loopEnabled = true) {
  if (!video || !video.src || video.readyState < 1) return;
  const dur = video.duration;
  if (!Number.isFinite(dur) || dur <= 0) return;

  const safeTime = Number.isFinite(curTime) && curTime > 0 ? curTime : 0;
  const maxSeek = Math.max(0, dur - 0.001);
  const targetTime = computeMediaLoopTime(safeTime, dur, loopEnabled);

  if (video.loop !== loopEnabled) {
    video.loop = loopEnabled;
  }

  if (isAudioPlaying) {
    const shouldPlay = loopEnabled || safeTime < dur - 0.02;
    if (shouldPlay) {
      if (video.paused || video.ended) {
        if (!video.seeking && Math.abs(video.currentTime - targetTime) > 0.08) {
          video.currentTime = targetTime;
        }
        const now = performance.now();
        if (!video._lastPlayAttempt || now - video._lastPlayAttempt > 200) {
          video._lastPlayAttempt = now;
          video.play().catch(() => {});
        }
      } else if (!video.seeking) {
        const rawDiff = Math.abs(video.currentTime - targetTime);
        // Circular wrap distance prevents unnecessary seeks right at the loop boundary
        const drift = loopEnabled ? Math.min(rawDiff, Math.max(0, dur - rawDiff)) : rawDiff;
        const driftThreshold = Math.min(0.25, Math.max(0.08, dur * 0.25));
        if (drift > driftThreshold) {
          video.currentTime = targetTime;
        }
      }
    } else {
      // Non-looping video reached its end: hold on the final frame
      if (!video.paused) video.pause();
      if (!video.seeking && Math.abs(video.currentTime - maxSeek) > 0.05) {
        video.currentTime = maxSeek;
      }
    }
  } else {
    // Audio is paused: pause video and align to exact frame so scrubbing updates preview
    if (!video.paused) video.pause();
    if (!video.seeking && Math.abs(video.currentTime - targetTime) > 0.04) {
      video.currentTime = targetTime;
    }
  }
}

/**
 * Ensures a video element has loaded metadata before frame-by-frame export.
 */
export async function ensureVideoReady(video, timeoutMs = 2000) {
  if (!video || !video.src) return;
  if (video.readyState >= 1 && Number.isFinite(video.duration) && video.duration > 0) return;

  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener('loadedmetadata', finish);
      video.removeEventListener('loadeddata', finish);
      video.removeEventListener('error', finish);
      resolve();
    };
    video.addEventListener('loadedmetadata', finish, { once: true });
    video.addEventListener('loadeddata', finish, { once: true });
    video.addEventListener('error', finish, { once: true });
    setTimeout(finish, timeoutMs);
  });
}

/**
 * Frame-accurate seek for WebCodecs MP4 export, with automatic looping when
 * audio timestamp exceeds video duration.
 */
export async function seekVideoForExport(video, t, loopEnabled = true) {
  if (!video || !video.src || video.readyState < 1) return;
  const dur = video.duration;
  if (!Number.isFinite(dur) || dur <= 0) return;

  if (!video.paused) video.pause();

  const targetTime = computeMediaLoopTime(t, dur, loopEnabled);

  // Skip seeking if already on the exact target frame and frame data is decoded
  if (Math.abs(video.currentTime - targetTime) < 0.0005 && video.readyState >= 2) {
    return;
  }

  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener('seeked', finish);
      resolve();
    };
    // Attach listener BEFORE mutating currentTime so fast seeks are never missed
    video.addEventListener('seeked', finish, { once: true });
    video.currentTime = targetTime;
    setTimeout(finish, 250);
  });
}
