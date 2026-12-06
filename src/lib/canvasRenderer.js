/**
 * lib/canvasRenderer.js
 * Pure canvas drawing functions. No React, no store — receives all data as arguments.
 */
import { getAnimatedFrameAtTime } from './animatedImage';

function resolveDrawableMedia(mediaType, imageEl, videoEl, animated, curTime, loopEnabled = true, bgRemove = null) {
  if (mediaType === 'image') {
    if (animated?.isAnimated) {
      if (bgRemove?.enabled && bgRemove.cutoutGif?.isAnimated) {
        const cutoutFrame = getAnimatedFrameAtTime(bgRemove.cutoutGif, curTime, loopEnabled);
        if (cutoutFrame) return cutoutFrame;
      }
      const frame = getAnimatedFrameAtTime(animated, curTime, loopEnabled);
      if (frame) return frame;
    }
    if (bgRemove?.enabled && bgRemove.cutoutImage && bgRemove.cutoutImage.width > 0) {
      return bgRemove.cutoutImage;
    }
    if (imageEl?.src && imageEl.complete && imageEl.naturalWidth > 0) {
      return imageEl;
    }
  } else if (mediaType === 'video') {
    if (bgRemove?.enabled) {
      if (bgRemove.effectiveMode === 'object' && bgRemove.cutoutVideo?.isAnimated) {
        const cutoutFrame = getAnimatedFrameAtTime(bgRemove.cutoutVideo, curTime, loopEnabled);
        if (cutoutFrame) return cutoutFrame;
      }
      if (bgRemove.effectiveMode === 'person' && bgRemove.videoMaskCanvas && bgRemove.videoMaskCanvas.width > 0) {
        return bgRemove.videoMaskCanvas;
      }
    }
    if (videoEl?.src && videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      return videoEl;
    }
  }
  return null;
}

function getSourceDimensions(source, fallbackW, fallbackH) {
  const sw = source.naturalWidth || source.videoWidth || source.width || fallbackW;
  const sh = source.naturalHeight || source.videoHeight || source.height || fallbackH;
  return { sw, sh };
}

// ── Fog particles (module-level singleton) ────────────────────────────────────
const fogParticles = [];
export function initFogParticles() {
  fogParticles.length = 0;
  for (let i = 0; i < 20; i++) {
    fogParticles.push({
      x: Math.random() * 120 - 10,
      y: Math.random() * 120 - 10,
      r: 80 + Math.random() * 150,
      dx: 0.02 + Math.random() * 0.05,
      dy: (Math.random() - 0.5) * 0.02,
      opacity: 0.05 + Math.random() * 0.15,
    });
  }
}

// ── Firefly particles ─────────────────────────────────────────────────────────
const fireflyParticles = [];
export function initFireflyParticles() {
  fireflyParticles.length = 0;
  // Khởi tạo tối đa 200 đom đóm
  for (let i = 0; i < 200; i++) {
    fireflyParticles.push({
      x: Math.random() * 100,
      y: Math.random() * 100,
      r: Math.random() * 2 + 1,
      baseDx: (Math.random() - 0.5) * 0.2,
      baseDy: (Math.random() - 0.5) * 0.2,
      phase: Math.random() * Math.PI * 2,
      blinkSpeed: Math.random() * 2 + 1,
      targetX: Math.random() * 100,
      targetY: Math.random() * 100,
    });
  }
}

// ── Scroll LERP state (Now stateless, resetScrollY kept for API compatibility) ──
export function resetScrollY() {}

// ── Main render entry ─────────────────────────────────────────────────────────
/**
 * Renders one frame onto the given canvas context.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {HTMLCanvasElement} canvas
 * @param {number} curTime        - current audio time (seconds)
 * @param {object} visuals        - visual settings for the active ratio
 * @param {object} meta           - { songTitle, songArtist, songChannel }
 * @param {Array}  lyrics         - [{ text, time }]
 * @param {object} media          - { bgImage, bgVideo, bgMediaType, mainImage, mainVideo, mainMediaType }
 * @param {Array}  highlightRules - [{ pattern, close, color }]
 * @param {number} audioDuration  - total audio duration in seconds
 */
export function renderFrame(ctx, canvas, curTime, visuals, meta, lyrics, media, highlightRules = [], audioDuration = 60, pips = [], audioLevel = { beat: 0, volume: 0 }) {
  let w = canvas.width;
  let h = canvas.height;

  ctx.save();
  
  // High-DPI scaling for sharp rendering
  if (canvas.dataset.logicalWidth && canvas.dataset.logicalHeight) {
    const dpr = window.devicePixelRatio || 1;
    w = parseFloat(canvas.dataset.logicalWidth);
    h = parseFloat(canvas.dataset.logicalHeight);
    ctx.scale(dpr, dpr);
  }

  // Clear
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);

  if (!visuals) {
    ctx.restore();
    return;
  }

  // 1. Background
  if (media.bgMediaType !== 'none') {
    drawBackground(ctx, w, h, curTime, visuals, media);
  }

  // 2. Dark overlay
  if (visuals.bgOverlayOpacity > 0) {
    ctx.fillStyle = `rgba(0,0,0,${visuals.bgOverlayOpacity / 100})`;
    ctx.fillRect(0, 0, w, h);
  }

  // 3. Song info
  drawSongInfo(ctx, w, h, visuals, meta, highlightRules);

  // 4. Main media (disc / image / video)
  let mainOffset = { x: 0, y: 0 };
  if (media.mainMediaType !== 'none') {
    mainOffset = drawMainMedia(ctx, w, h, curTime, visuals, media, audioLevel);
  }

  // 5. Fog
  if (visuals.fogIntensity > 0) {
    drawFog(ctx, w, h, visuals.fogIntensity / 100, visuals);
  }

  // 5.5 Fireflies
  if (visuals.fireflyEnabled) {
    drawFireflies(ctx, w, h, curTime, visuals);
  }

  // 5.8 PIPs
  if (pips && Array.isArray(pips)) {
    pips.forEach((pip) => {
      if (pip.enabled) {
        const img = media.pipImages?.[`pip_image_${pip.id}`];
        drawPip(ctx, w, h, curTime, pip, img?.src ? img : null);
      }
    });
  }

  // 6. Watermark
  drawWatermark(ctx, w, h, visuals, mainOffset);

  // 7. Lyrics
  drawLyrics(ctx, w, h, curTime, visuals, lyrics, highlightRules, audioDuration);

  ctx.restore();
}

// ── Background ────────────────────────────────────────────────────────────────
function drawBackground(ctx, w, h, curTime, visuals, media) {
  ctx.save();
  
  if (visuals.bgFloatEnabled) {
    const bgScale = 1.1;
    const speed = visuals.bgFloatSpeed || 1.0;
    const offsetX = Math.sin(curTime * 0.8 * speed) * (w * 0.05);
    const offsetY = Math.cos(curTime * 1.1 * speed) * (h * 0.05);
    ctx.translate(w / 2 + offsetX, h / 2 + offsetY);
    ctx.scale(bgScale, bgScale);
    ctx.translate(-w / 2, -h / 2);
  }

  let loaded = false;
  const bgSource = resolveDrawableMedia(
    media.bgMediaType,
    media.bgImage,
    media.bgVideo,
    media.bgAnimated,
    curTime,
    media.bgMediaLoop !== false
  );

  if (bgSource) {
    loaded = true;
    if (visuals.bgBlur > 0) {
      ctx.filter = `blur(${visuals.bgBlur}px)`;
      const b = visuals.bgBlur * 2;
      ctx.drawImage(bgSource, -b, -b, w + b * 2, h + b * 2);
      ctx.filter = 'none';
    } else {
      ctx.drawImage(bgSource, 0, 0, w, h);
    }
  }

  if (!loaded) {
    const grad = ctx.createRadialGradient(w / 2, h / 2, 50, w / 2, h / 2, Math.max(w, h) * 0.8);
    grad.addColorStop(0, '#1c1836');
    grad.addColorStop(1, '#07050d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

// ── Song Info ─────────────────────────────────────────────────────────────────
function drawSongInfo(ctx, w, h, visuals, meta, rules) {
  ctx.save();
  const fs = visuals.songInfoFontSize || 20;
  const x = ((visuals.songInfoX || 50) / 100) * w;
  const y = ((visuals.songInfoY || 8) / 100) * h;
  ctx.textAlign = visuals.songInfoAlign || 'center';
  ctx.font = `bold ${fs}px Outfit`;
  drawHighlightedText(ctx, meta.songTitle || '', x, y, fs, 'rgba(255,255,255,0.9)', rules);
  ctx.font = `normal ${Math.round(fs * 0.75)}px Outfit`;
  const parts = [];
  if (meta.songArtist) parts.push(meta.songArtist);
  if (meta.songChannel) parts.push(meta.songChannel);
  const sub = parts.join(' - ');
  drawHighlightedText(ctx, sub, x, y + fs * 1.4, Math.round(fs * 0.75), 'rgba(255,255,255,0.6)', rules);
  ctx.restore();
}

// ── Main Media (disc / image / video) ────────────────────────────────────────
function drawMainMedia(ctx, w, h, curTime, visuals, media, audioLevel = { beat: 0, volume: 0 }) {
  const mainXPixel = (visuals.mainX / 100) * w;
  let mainYPixel = (visuals.mainY / 100) * h;
  const baseSize = visuals.mainSize;
  const offset = { x: 0, y: 0 };

  if (visuals.floatEnabled) {
    const floatOffset = Math.sin(curTime * 2.0 * (visuals.floatSpeed || 1)) * 15;
    mainYPixel += floatOffset;
    offset.y = floatOffset;
  }

  // ── Phóng to thu nhỏ (Scale / Pulse / Beat / Heartbeat) ──
  let scaleFactor = 1.0;
  if (visuals.scaleEnabled) {
    const intensity = (visuals.scaleIntensity !== undefined ? visuals.scaleIntensity : 8) / 100;
    const speed = visuals.scaleSpeed !== undefined ? visuals.scaleSpeed : 1.0;
    const sensitivity = visuals.scaleSensitivity !== undefined ? visuals.scaleSensitivity : 1.0;
    const mode = visuals.scaleMode || 'beat';

    if (mode === 'heartbeat') {
      // Heartbeat Effect: Mô phỏng nhịp tim đập 2 nhịp (lub-dub) êm ái bằng đường cong Gaussian
      const period = 1.0 / (Math.max(0.1, speed) * 1.15);
      const phase = ((curTime % period) + period) % period;
      const t = phase / period; // 0.0 -> 1.0

      // Nhịp 1 (LUB) mềm mại
      const d1 = (t - 0.10) / 0.055;
      const p1 = Math.exp(-d1 * d1);

      // Nhịp 2 (DUB) nhẹ nhàng
      const d2 = (t - 0.25) / 0.05;
      const p2 = Math.exp(-d2 * d2) * 0.65;

      const beatVal = Math.max(p1, p2);
      scaleFactor += beatVal * intensity;
    } else if (mode === 'pulse') {
      // Pulse Effect: Dao động nhịp nhàng, êm dịu như hơi thở (smoothstep easing)
      const raw = (Math.sin(curTime * Math.PI * 2 * speed * 0.8) + 1) / 2;
      const smoothPulse = raw * raw * (3 - 2 * raw);
      scaleFactor += smoothPulse * intensity;
    } else if (mode === 'beat') {
      // Beat Sync Zoom: Phóng to theo nhịp beat / bass của nhạc với độ đàn hồi mượt mà
      const beatVal = audioLevel && audioLevel.beat !== undefined ? audioLevel.beat : 0;
      if (beatVal > 0) {
        // Làm dịu bằng đường cong sin để nhịp nảy nhẹ nhàng, không bị giật sốc
        const softBeat = Math.sin(Math.min(1.0, beatVal * sensitivity) * (Math.PI / 2));
        scaleFactor += softBeat * intensity;
      } else {
        const fb = (Math.sin(curTime * Math.PI * 2 * speed * 0.5) + 1) / 2;
        scaleFactor += fb * intensity * 0.15;
      }
    } else if (mode === 'audio') {
      // Audio Reactive Scale: Thay đổi theo cường độ âm thanh với chuyển động mềm
      const volVal = audioLevel && audioLevel.volume !== undefined ? audioLevel.volume : 0;
      if (volVal > 0) {
        const softVol = Math.sin(Math.min(1.0, volVal * sensitivity) * (Math.PI / 2));
        scaleFactor += softVol * intensity;
      } else {
        const fb = (Math.sin(curTime * Math.PI * 2 * speed * 0.5) + 1) / 2;
        scaleFactor += fb * intensity * 0.15;
      }
    }
  }

  const size = baseSize * scaleFactor;

  const spinEnabled = visuals.spinEnabled !== false;
  const rotationAngle = spinEnabled ? curTime * 0.72 * (visuals.spinSpeed || 1.0) : 0;

  ctx.save();
  let loaded = false;
  const isFull = visuals.mainFullEnabled === true;
  const mainSource = resolveDrawableMedia(
    media.mainMediaType,
    media.mainImage,
    media.mainVideo,
    media.mainAnimated,
    curTime,
    media.mainMediaLoop !== false,
    media.mainBgRemove || null
  );

  ctx.save();
  if (isFull) {
    if (mainSource) {
      loaded = true;
      const { sw, sh } = getSourceDimensions(mainSource, size, size);
      const scale = size / Math.max(sw, sh);
      ctx.translate(mainXPixel, mainYPixel);
      ctx.rotate(rotationAngle);
      ctx.drawImage(mainSource, -(sw * scale) / 2, -(sh * scale) / 2, sw * scale, sh * scale);
    }
  } else {
    ctx.beginPath();
    if (visuals.mainShape === 'circle') {
      ctx.arc(mainXPixel, mainYPixel, size / 2, 0, Math.PI * 2);
    } else {
      ctx.rect(mainXPixel - size / 2, mainYPixel - size / 2, size, size);
    }
    ctx.clip();

    if (mainSource) {
      loaded = true;
      ctx.translate(mainXPixel, mainYPixel);
      ctx.rotate(rotationAngle);
      drawCover(ctx, mainSource, -size / 2, -size / 2, size, size);
    }
  }
  ctx.restore();

  if (!loaded) {
    drawDefaultVinyl(ctx, mainXPixel, mainYPixel, size, rotationAngle);
  } else if (visuals.mainBorderEnabled !== false) {
    ctx.beginPath();
    if (visuals.mainShape === 'circle') {
      ctx.arc(mainXPixel, mainYPixel, size / 2, 0, Math.PI * 2);
    } else {
      ctx.rect(mainXPixel - size / 2, mainYPixel - size / 2, size, size);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  ctx.restore();
  return offset;
}

// ── Fog ───────────────────────────────────────────────────────────────────────
function drawFog(ctx, w, h, intensity, visuals) {
  ctx.save();
  const speedMult = visuals.fogSpeed !== undefined ? visuals.fogSpeed : 0.5;
  fogParticles.forEach((p) => {
    p.x += p.dx * (speedMult / 0.5);
    p.y += p.dy * (speedMult / 0.5);
    if (p.x * (w / 100) > w + p.r) p.x = -p.r / (w / 100);
    if (p.y * (h / 100) > h + p.r) p.y = -p.r / (h / 100);
    if (p.y * (h / 100) < -p.r) p.y = (h + p.r) / (h / 100);

    const px = p.x * (w / 100);
    const py = p.y * (h / 100);
    const grad = ctx.createRadialGradient(px, py, 0, px, py, p.r);
    grad.addColorStop(0, `rgba(220,225,255,${p.opacity * intensity})`);
    grad.addColorStop(0.5, `rgba(220,225,255,${p.opacity * intensity * 0.3})`);
    grad.addColorStop(1, 'rgba(220,225,255,0)');
    ctx.beginPath();
    ctx.arc(px, py, p.r, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
  });
  ctx.restore();
}

// ── Fireflies ─────────────────────────────────────────────────────────────────
function drawFireflies(ctx, w, h, curTime, visuals) {
  const count = visuals.fireflyCount !== undefined ? visuals.fireflyCount : 50;
  const speed = visuals.fireflySpeed !== undefined ? visuals.fireflySpeed : 1.0;
  const color = visuals.fireflyColor || '#f59e0b';
  const direction = visuals.fireflyDirection || 'random'; // random, border, center, up

  ctx.save();
  const activeParticles = fireflyParticles.slice(0, count);
  
  activeParticles.forEach((p) => {
    // Movement logic
    if (direction === 'random') {
      p.x += p.baseDx * speed;
      p.y += p.baseDy * speed;
      // Wrap around
      if (p.x > 105) p.x = -5; if (p.x < -5) p.x = 105;
      if (p.y > 105) p.y = -5; if (p.y < -5) p.y = 105;
    } else if (direction === 'up') {
      p.y -= Math.abs(p.baseDy) * speed * 2;
      p.x += (Math.sin(curTime * p.blinkSpeed + p.phase) * 0.1) * speed;
      if (p.y < -5) { p.y = 105; p.x = Math.random() * 100; }
    } else if (direction === 'center' || direction === 'border') {
      if (Math.random() < 0.02 * speed) {
         if (direction === 'center') {
            p.targetX = 30 + Math.random() * 40; // 30-70%
            p.targetY = 30 + Math.random() * 40; // 30-70%
         } else {
            // border
            if (Math.random() < 0.5) {
                p.targetX = Math.random() < 0.5 ? -5 + Math.random() * 20 : 85 + Math.random() * 20;
                p.targetY = Math.random() * 100;
            } else {
                p.targetX = Math.random() * 100;
                p.targetY = Math.random() < 0.5 ? -5 + Math.random() * 20 : 85 + Math.random() * 20;
            }
         }
      }
      p.x += (p.targetX - p.x) * 0.01 * speed;
      p.y += (p.targetY - p.y) * 0.01 * speed;
      p.x += (Math.random() - 0.5) * 0.2 * speed; // jitter
      p.y += (Math.random() - 0.5) * 0.2 * speed;
    }

    const px = p.x * (w / 100);
    const py = p.y * (h / 100);
    const opacity = (Math.sin(curTime * p.blinkSpeed + p.phase) + 1) / 2; // 0 to 1

    ctx.beginPath();
    ctx.arc(px, py, p.r, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(color, opacity);
    ctx.shadowColor = color;
    ctx.shadowBlur = p.r * 4 * opacity;
    ctx.fill();
  });
  ctx.restore();
}

// ── PIP ───────────────────────────────────────────────────────────────────────
function drawPip(ctx, w, h, curTime, pip, pipImage) {
  const { startTime = 0, endTime = 0, fadeIn = 0.5, fadeOut = 0.5, x = 50, y = 50, size = 200, shape = 'rectangle', borderRadius = 12 } = pip;
  
  if (startTime > 0 && curTime < startTime) return;
  if (endTime > 0 && curTime > endTime) return;

  let opacity = 1.0;
  if (fadeIn > 0 && curTime < startTime + fadeIn) {
    opacity = (curTime - startTime) / fadeIn;
  } else if (endTime > 0 && fadeOut > 0 && curTime > endTime - fadeOut) {
    opacity = (endTime - curTime) / fadeOut;
  }
  opacity = Math.max(0, Math.min(1, opacity));
  
  if (opacity <= 0) return;

  const xPixel = (x / 100) * w;
  const yPixel = (y / 100) * h;

  ctx.save();
  ctx.globalAlpha = opacity;
  
  const imgW = pipImage && pipImage.naturalWidth ? pipImage.naturalWidth : size;
  const imgH = pipImage && pipImage.naturalHeight ? pipImage.naturalHeight : size;
  const scale = size / Math.max(imgW, imgH);
  const dw = imgW * scale;
  const dh = imgH * scale;

  ctx.translate(xPixel, yPixel);
  ctx.beginPath();

  if (shape === 'circle') {
    ctx.arc(0, 0, Math.min(dw, dh) / 2, 0, Math.PI * 2);
  } else if (shape === 'square') {
    const s = Math.min(dw, dh);
    drawRoundRect(ctx, -s / 2, -s / 2, s, s, borderRadius || 0);
  } else {
    drawRoundRect(ctx, -dw / 2, -dh / 2, dw, dh, borderRadius || 0);
  }
  ctx.clip();

  if (pipImage) {
    if (shape === 'circle' || shape === 'square') {
      const s = Math.min(dw, dh);
      drawCover(ctx, pipImage, -s / 2, -s / 2, s, s);
    } else {
      ctx.drawImage(pipImage, -dw / 2, -dh / 2, dw, dh);
    }
  } else {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.fillRect(-dw / 2, -dh / 2, dw, dh);
    ctx.fillStyle = '#ffffff';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Chưa có ảnh', 0, 0);
  }
  
  // Optional border for PIP
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.restore();
}

// ── Lyrics ────────────────────────────────────────────────────────────────────
function drawLyrics(ctx, w, h, curTime, visuals, lyrics, rules, audioDuration) {
  if (!lyrics.length) return;

  let activeIndex = -1;
  for (let i = 0; i < lyrics.length; i++) {
    const t = lyrics[i].time;
    if (t !== null && t !== undefined) {
      if (i > 0 && t === 0) continue;
      if (curTime >= t) activeIndex = i;
    }
  }
  if (activeIndex === -1) activeIndex = 0;

  const lyricX = (visuals.lyricX / 100) * w;
  const lyricY = (visuals.lyricY / 100) * h;
  const fontSize = visuals.lyricFontSize;
  const lineSpacingMult = visuals.lineSpacing !== undefined ? visuals.lineSpacing : 1.5;
  const lineSpacing = fontSize * lineSpacingMult;
  const subLineSpacingMult = visuals.subLineSpacing !== undefined ? visuals.subLineSpacing : 1.2;
  const subLineSpacing = fontSize * subLineSpacingMult;

  // Precompute block positions to account for subLineSpacing
  const blockY = new Array(lyrics.length).fill(0);
  const subLinesArray = new Array(lyrics.length);
  for (let i = 0; i < lyrics.length; i++) {
    subLinesArray[i] = lyrics[i].text.replace(/\r/g, '').split('\n');
    if (i > 0) {
      const prevHalf = (subLinesArray[i - 1].length - 1) / 2 * subLineSpacing;
      const currHalf = (subLinesArray[i].length - 1) / 2 * subLineSpacing;
      blockY[i] = blockY[i - 1] + prevHalf + currHalf + lineSpacing;
    }
  }

  const linesAbove = visuals.linesAbove;
  const linesBelow = visuals.linesBelow === 'auto' ? 1 : visuals.linesBelow;

  // Smooth frame-rate-independent scroll transition (stateless)
  const targetScrollY = blockY[activeIndex];
  const transitionEnabled = visuals.transitionEnabled !== false;
  let currentScrollY = targetScrollY;

  if (transitionEnabled && activeIndex > 0 && lyrics.length > 0) {
    const activeLyr = lyrics[activeIndex];
    const prevLyr = lyrics[activeIndex - 1];
    if (activeLyr && prevLyr && activeLyr.time !== null && prevLyr.time !== null) {
      const tStart = activeLyr.time;
      const tPrev = prevLyr.time;
      const gap = tStart - tPrev;
      const duration = Math.min(0.35, gap > 0 ? gap : 0.35);
      if (curTime < tStart + duration) {
        const elapsed = curTime - tStart;
        if (elapsed >= 0) {
          const progress = elapsed / duration;
          const ease = progress * progress * (3 - 2 * progress); // smoothstep
          const prevScrollY = blockY[activeIndex - 1];
          currentScrollY = prevScrollY + (targetScrollY - prevScrollY) * ease;
        } else {
          currentScrollY = blockY[activeIndex - 1];
        }
      }
    }
  }

  const startIdx = Math.max(0, activeIndex - linesAbove - 1);
  const endIdx = Math.min(lyrics.length - 1, activeIndex + linesBelow + 1);

  // Frame box
  if (visuals.frameOpacity > 0) {
    ctx.save();
    const fW = visuals.frameWidth;
    const fH = visuals.frameHeight;
    ctx.beginPath();
    drawRoundRect(ctx, lyricX - fW / 2, lyricY - fH / 2, fW, fH, 12);
    ctx.fillStyle = hexToRgba(visuals.colorFrameBg, visuals.frameOpacity / 100);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  for (let i = startIdx; i <= endIdx; i++) {
    const isActive = i === activeIndex;
    const yPos = lyricY + blockY[i] - currentScrollY;
    const scale = isActive ? (visuals.lyricZoom || 1.1) : 1.0;

    let lineOpacity = 1.0;
    if (!isActive) {
      const topY = lyricY - linesAbove * lineSpacing;
      const bottomY = lyricY + linesBelow * lineSpacing;
      
      let progressDown = 0;
      if (bottomY > topY) {
        progressDown = (yPos - topY) / (bottomY - topY);
      }
      progressDown = Math.max(0, Math.min(1, progressDown));
      
      // Mờ dần từ trên xuống dưới: trên cùng (0) -> 0.85, dưới cùng (1) -> 0.1
      lineOpacity = 0.85 - (0.75 * progressDown);
    }

    ctx.save();
    if (isActive) {
      const weight = visuals.lyricBoldEnabled !== false ? 'bold' : 'normal';
      ctx.font = `${weight} ${fontSize * scale}px "${visuals.lyricFontFamily}"`;
      ctx.fillStyle = visuals.colorLyricBase;
      if (visuals.lyricGlow > 0) {
        ctx.shadowColor = visuals.colorLyricGlow;
        ctx.shadowBlur = visuals.lyricGlow;
      }
    } else {
      ctx.font = `normal ${fontSize}px "${visuals.lyricFontFamily}"`;
      ctx.fillStyle = hexToRgba(visuals.colorLyricBase, lineOpacity);
      ctx.shadowBlur = 0;
    }

    let textX = lyricX;
    if (visuals.lyricAlign === 'center') ctx.textAlign = 'center';
    else if (visuals.lyricAlign === 'left') { ctx.textAlign = 'left'; textX = lyricX - (visuals.frameWidth ? visuals.frameWidth / 2.2 : 200); }
    else if (visuals.lyricAlign === 'right') { ctx.textAlign = 'right'; textX = lyricX + (visuals.frameWidth ? visuals.frameWidth / 2.2 : 200); }

    const subLines = subLinesArray[i];
    const karaokeSpeedMult = visuals.karaokeSpeed !== undefined ? visuals.karaokeSpeed : 1.0;
    const karaokeEnabled = visuals.karaokeEnabled !== false && karaokeSpeedMult > 0;
    const karaokeMode = visuals.karaokeMode || 'char'; // 'char' | 'word'
    const highlightScale = visuals.highlightFontScale !== undefined ? visuals.highlightFontScale : 1.0;
    const baseColorEnabled = visuals.lyricBaseColorEnabled !== false; // mặc định true

    subLines.forEach((subText, subIdx) => {
      const subLineY = yPos + (subIdx - (subLines.length - 1) / 2) * subLineSpacing;

      // Vẽ chữ nền (base):
      // - Nếu tắt màu chữ gốc (!baseColorEnabled): ẩn các dòng không active và dòng active khi karaoke bật
      // - Nếu là karaokeMode === 'word': dòng active được Word Mode vẽ trực tiếp (cả từ chưa tới và từ đã tới)
      //   để tránh vẽ đè hoặc lệch vị trí
      const skipBase = (!baseColorEnabled && (!isActive || karaokeEnabled)) || (isActive && karaokeEnabled && karaokeMode === 'word');
      if (!skipBase) {
        let baseClr = isActive ? visuals.colorLyricBase : hexToRgba(visuals.colorLyricBase, lineOpacity);
        if (isActive && !karaokeEnabled) baseClr = visuals.colorLyricActive;
        // shouldHighlight = isActive && !karaokeEnabled: khi karaoke bật, chữ nền KHÔNG hiện màu rule trước
        // để karaoke quét qua mới hiển thị màu từng chữ/từ
        drawHighlightedText(ctx, subText, textX, subLineY, isActive ? fontSize * scale : fontSize, baseClr, rules, isActive && !karaokeEnabled, highlightScale);
      }

      if (isActive && karaokeEnabled && lyrics[i].time !== null) {
        const tStart = lyrics[i].time;
        const tEnd = (lyrics[i].endTime !== undefined && lyrics[i].endTime !== null && lyrics[i].endTime > tStart)
          ? lyrics[i].endTime
          : ((i < lyrics.length - 1 && lyrics[i + 1].time !== null)
            ? lyrics[i + 1].time
            : audioDuration);

        const numSubLines = subLines.length;
        const totalDuration = tEnd - tStart;
        
        const requestedDelay = visuals.karaokeDelay !== undefined ? visuals.karaokeDelay : 0.5;
        const maxDelay = Math.max(0, (totalDuration - 0.1) / numSubLines);
        const actualDelay = Math.min(requestedDelay, maxDelay);
        
        const remainingTime = totalDuration - (numSubLines * actualDelay);
        const baseSubDuration = Math.max(0.01, remainingTime / numSubLines);
        
        const actualFillDuration = baseSubDuration / (karaokeSpeedMult || 1);
        const subStart = tStart + subIdx * (actualFillDuration + actualDelay);
        
        let progress = actualFillDuration > 0 ? (curTime - subStart) / actualFillDuration : 0;
        progress = Math.max(0, Math.min(1, progress));

        if (karaokeMode === 'word') {
          // ── Word-by-word reveal: mỗi từ sáng lên theo tiến trình ──────────────
          // Parse toàn bộ dòng thành segments (xử lý ký tự đặc biệt như [text] hoặc (text))
          const segments = parseTextSegments(subText, visuals.colorLyricBase, rules, true);

          const baseFont = ctx.font;
          const specialFont = highlightScale !== 1.0
            ? baseFont.replace(/\d+(?:\.\d+)?px/, `${fontSize * scale * highlightScale}px`)
            : baseFont;

          // Tách tất cả segments thành danh sách token (từ và khoảng trắng)
          // để đếm và hiển thị màu chính xác cho từng từ kể cả trong ký tự đặc biệt
          const items = [];
          let wordCount = 0;

          segments.forEach((seg) => {
            const font = seg.isSpecial ? specialFont : baseFont;
            ctx.font = font;
            const tokens = seg.text.match(/\S+|\s+/g) || [];
            tokens.forEach((tok) => {
              const isWhitespace = /^\s+$/.test(tok);
              const wordIdx = isWhitespace ? Math.max(0, wordCount - 1) : wordCount;
              if (!isWhitespace) {
                wordCount++;
              }
              const width = ctx.measureText(tok).width;
              items.push({
                text: tok,
                isWhitespace,
                wordIndex: wordIdx,
                isSpecial: seg.isSpecial,
                specialColor: seg.color,
                font,
                width,
              });
            });
          });

          if (items.length > 0) {
            const totalW = items.reduce((sum, it) => sum + it.width, 0);
            let wx = textX;
            if (visuals.lyricAlign === 'center') wx = textX - totalW / 2;
            else if (visuals.lyricAlign === 'right') wx = textX - totalW;

            // Số từ cần sáng lên theo tiến trình karaoke
            const litCount = wordCount > 0 ? Math.min(wordCount, Math.floor(progress * wordCount + 0.3)) : 0;

            ctx.save();
            ctx.shadowBlur = 0;
            ctx.shadowColor = 'transparent';
            ctx.textAlign = 'left';

            let curX = wx;
            items.forEach((item) => {
              const isLit = item.wordIndex < litCount;
              ctx.font = item.font;

              if (isLit) {
                // Đã tới từ này: nếu nằm trong ký tự đặc biệt thì hiện màu rule, ngược lại màu active karaoke
                ctx.fillStyle = item.isSpecial ? item.specialColor : visuals.colorLyricActive;
                ctx.fillText(item.text, curX, subLineY);
              } else if (baseColorEnabled) {
                // Chưa tới từ này: nếu bật hiển thị màu chữ gốc -> hiện màu chữ gốc
                ctx.fillStyle = visuals.colorLyricBase;
                ctx.fillText(item.text, curX, subLineY);
              }
              // Nếu !isLit và !baseColorEnabled thì không vẽ gì (từ chưa hát sẽ ẩn)

              curX += item.width;
            });

            ctx.restore();
          }
        } else {
          // ── Char-by-char (mặc định): clip rectangle trái sang phải ───────────
          if (progress > 0) {
            const activeFontSize = fontSize * scale;
            const textWidth = measureHighlightedTextWidth(ctx, subText, activeFontSize, rules, highlightScale);
            ctx.save();
            ctx.shadowBlur = 0;
            ctx.shadowColor = 'transparent';
            ctx.beginPath();
            let startX = textX;
            if (visuals.lyricAlign === 'center') startX = textX - textWidth / 2;
            else if (visuals.lyricAlign === 'right') startX = textX - textWidth;
            // Clip full canvas height (0..h) so tall uppercase Vietnamese double diacritics
            // (Ỗ, Ẫ, Ắ, Ặ, Ể, Ệ, Ứ, Ự...) and tall/script fonts are never vertically cut off
            const leftPad = Math.max(20, activeFontSize * 0.4);
            const rightPad = progress >= 0.999 ? Math.max(24, activeFontSize * 0.5) : 0;
            ctx.rect(startX - leftPad, 0, textWidth * progress + leftPad + rightPad, h);
            ctx.clip();
            drawHighlightedText(ctx, subText, textX, subLineY, activeFontSize, visuals.colorLyricActive, rules, true, highlightScale);
            ctx.restore();
          }
        }
      }
    });
    ctx.restore();
  }
}

// ── Watermark ─────────────────────────────────────────────────────────────────
function drawWatermark(ctx, w, h, visuals, offset) {
  if (!visuals.watermarkEnabled) return;
  const text = visuals.watermarkText || '@annc19324';
  let wmX = ((visuals.watermarkX || 50) / 100) * w;
  let wmY = ((visuals.watermarkY || 50) / 100) * h;
  if (visuals.watermarkFloatEnabled && offset) { wmX += offset.x; wmY += offset.y; }

  const opacity = (visuals.watermarkOpacity || 60) / 100;
  const color = visuals.watermarkColor || '#ffffff';
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);

  ctx.save();
  ctx.translate(wmX, wmY);
  ctx.rotate(((visuals.watermarkRotate || 0) * Math.PI) / 180);
  ctx.font = `${visuals.watermarkItalic ? 'italic ' : ''}${visuals.watermarkBold ? 'bold ' : ''}${visuals.watermarkFontSize || 18}px Outfit`;
  ctx.fillStyle = `rgba(${r},${g},${b},${opacity})`;
  ctx.shadowColor = `rgba(0,0,0,${opacity * 0.5})`;
  ctx.shadowBlur = 4;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const ls = visuals.watermarkLetterSpacing || 0;
  if (ls > 0) {
    let totalW = 0;
    for (const ch of text) totalW += ctx.measureText(ch).width + ls;
    let cx = -totalW / 2;
    for (const ch of text) { ctx.fillText(ch, cx, 0); cx += ctx.measureText(ch).width + ls; }
  } else {
    ctx.fillText(text, 0, 0);
  }
  ctx.restore();
}

// ── Default vinyl ─────────────────────────────────────────────────────────────
function drawDefaultVinyl(ctx, x, y, size, rotation) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  const r = size / 2;

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = '#121215';
  ctx.fill();
  ctx.strokeStyle = '#272730';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  for (let i = 0.35; i < 0.9; i += 0.08) {
    ctx.beginPath();
    ctx.arc(0, 0, r * i, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.35, 0, Math.PI * 2);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.35);
  grad.addColorStop(0, '#ff2e93');
  grad.addColorStop(1, '#6366f1');
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.rotate(-rotation);
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${r * 0.09}px Outfit`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('LYRICS', 0, -r * 0.07);
  ctx.fillText('MAKER', 0, r * 0.07);
  ctx.rotate(rotation);

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.08, 0, Math.PI * 2);
  ctx.fillStyle = '#09090c';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

// ── Helpers ───────────────────────────────────────────────────────────────────
// ── Parse text thành segments (dùng chung cho drawHighlightedText và word-by-word) ──────────────
function parseTextSegments(text, baseColor, rules, shouldHighlight) {
  if (!text) return [];
  if (!rules || !rules.length) return [{ text, color: baseColor, isSpecial: false }];

  const segments = [];
  let cursor = 0;
  while (cursor < text.length) {
    let matched = false;
    for (const rule of rules) {
      const open = rule.pattern;
      const close = rule.close || '';
      if (text.startsWith(open, cursor)) {
        const endIdx = close ? text.indexOf(close, cursor + open.length) : -1;
        if (close && endIdx !== -1) {
          segments.push({ text: text.slice(cursor + open.length, endIdx), color: shouldHighlight ? rule.color : baseColor, isSpecial: true });
          cursor = endIdx + close.length;
          matched = true; break;
        } else if (!close) {
          let end = cursor + open.length;
          while (end < text.length && text[end] !== ' ') end++;
          segments.push({ text: text.slice(cursor + open.length, end), color: shouldHighlight ? rule.color : baseColor, isSpecial: true });
          cursor = end; matched = true; break;
        }
      }
    }
    if (!matched) {
      let nextSpecial = text.length;
      for (const rule of rules) {
        const idx = text.indexOf(rule.pattern, cursor);
        if (idx !== -1 && idx < nextSpecial) nextSpecial = idx;
      }
      if (nextSpecial > cursor) { segments.push({ text: text.slice(cursor, nextSpecial), color: baseColor, isSpecial: false }); cursor = nextSpecial; }
      else { segments.push({ text: text[cursor], color: baseColor, isSpecial: false }); cursor++; }
    }
  }
  return segments;
}

function measureHighlightedTextWidth(ctx, text, fontSize, rules = [], highlightScale = 1.0) {
  if (!text) return 0;
  if (!rules || !rules.length) return ctx.measureText(text).width;

  const segments = parseTextSegments(text, '', rules, false);
  const baseFont = ctx.font;
  const specialFont = highlightScale !== 1.0
    ? baseFont.replace(/\d+(?:\.\d+)?px/, `${fontSize * highlightScale}px`)
    : baseFont;

  let totalW = 0;
  segments.forEach((s) => {
    ctx.font = s.isSpecial ? specialFont : baseFont;
    totalW += ctx.measureText(s.text).width;
  });
  ctx.font = baseFont;
  return totalW;
}

function drawHighlightedText(ctx, text, x, y, fontSize, baseColor, rules = [], shouldHighlight = true, highlightScale = 1.0) {
  if (!text) return;
  if (!rules.length) { ctx.fillStyle = baseColor; ctx.fillText(text, x, y); return; }

  const segments = [];
  let cursor = 0;
  while (cursor < text.length) {
    let matched = false;
    for (const rule of rules) {
      const open = rule.pattern;
      const close = rule.close || '';
      if (text.startsWith(open, cursor)) {
        const endIdx = close ? text.indexOf(close, cursor + open.length) : -1;
        if (close && endIdx !== -1) {
          segments.push({ text: text.slice(cursor + open.length, endIdx), color: shouldHighlight ? rule.color : baseColor, isSpecial: true });
          cursor = endIdx + close.length;
          matched = true; break;
        } else if (!close) {
          let end = cursor + open.length;
          while (end < text.length && text[end] !== ' ') end++;
          segments.push({ text: text.slice(cursor + open.length, end), color: shouldHighlight ? rule.color : baseColor, isSpecial: true });
          cursor = end; matched = true; break;
        }
      }
    }
    if (!matched) {
      let nextSpecial = text.length;
      for (const rule of rules) {
        const idx = text.indexOf(rule.pattern, cursor);
        if (idx !== -1 && idx < nextSpecial) nextSpecial = idx;
      }
      if (nextSpecial > cursor) { segments.push({ text: text.slice(cursor, nextSpecial), color: baseColor, isSpecial: false }); cursor = nextSpecial; }
      else { segments.push({ text: text[cursor], color: baseColor, isSpecial: false }); cursor++; }
    }
  }

  const baseFont = ctx.font;
  const specialFont = highlightScale !== 1.0 ? baseFont.replace(/\d+(?:\.\d+)?px/, `${fontSize * highlightScale}px`) : baseFont;

  let totalW = 0;
  segments.forEach((s) => { 
    ctx.font = s.isSpecial ? specialFont : baseFont;
    totalW += ctx.measureText(s.text).width; 
  });

  const align = ctx.textAlign;
  let drawX = x;
  if (align === 'center') drawX = x - totalW / 2;
  else if (align === 'right') drawX = x - totalW;

  const savedAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  let cx = drawX;
  segments.forEach((s) => { 
    ctx.font = s.isSpecial ? specialFont : baseFont;
    ctx.fillStyle = s.color; 
    ctx.fillText(s.text, cx, y); 
    cx += ctx.measureText(s.text).width; 
  });
  ctx.textAlign = savedAlign;
  ctx.font = baseFont;
}

function drawCover(ctx, source, dx, dy, dw, dh) {
  const sw = source.naturalWidth || source.videoWidth || source.width || dw;
  const sh = source.naturalHeight || source.videoHeight || source.height || dh;
  if (!sw || !sh) { ctx.drawImage(source, dx, dy, dw, dh); return; }
  const scale = Math.max(dw / sw, dh / sh);
  const scaledW = sw * scale;
  const scaledH = sh * scale;
  ctx.drawImage(source, dx + (dw - scaledW) / 2, dy + (dh - scaledH) / 2, scaledW, scaledH);
}

function drawRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function hexToRgba(hex, alpha) {
  hex = hex.replace('#', '');
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}
