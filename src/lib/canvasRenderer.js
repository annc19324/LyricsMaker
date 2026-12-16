/**
 * lib/canvasRenderer.js
 * Pure canvas drawing functions. No React, no store — receives all data as arguments.
 */
import { getAnimatedFrameAtTime } from './animatedImage.js';
import { parseTextSegments, hasValidWordTimings, hasCustomWordScales } from './lyricsParser.js';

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

// ── Fog particles (module-level seeded pool, deterministic wrt curTime) ───────
const fogParticles = [];
export function initFogParticles() {
  fogParticles.length = 0;
  for (let i = 0; i < 20; i++) {
    fogParticles.push({
      x0: Math.random() * 120 - 10,
      y0: Math.random() * 120 - 10,
      r: 80 + Math.random() * 150,
      vx: (0.02 + Math.random() * 0.05) * 60, // percent per second at speed 0.5
      vy: ((Math.random() - 0.5) * 0.02) * 60,
      opacity: 0.05 + Math.random() * 0.15,
    });
  }
}

// ── Firefly particles (seeded pool, deterministic wrt curTime) ────────────────
const fireflyParticles = [];
export function initFireflyParticles() {
  fireflyParticles.length = 0;
  for (let i = 0; i < 200; i++) {
    fireflyParticles.push({
      x0: Math.random() * 100,
      y0: Math.random() * 100,
      r: Math.random() * 2 + 1,
      vx: (Math.random() - 0.5) * 12,
      vy: (Math.random() - 0.5) * 12,
      upSpeed: 4 + Math.random() * 8,
      phase: Math.random() * Math.PI * 2,
      blinkSpeed: Math.random() * 2 + 1,
      orbitAmpX: 8 + Math.random() * 18,
      orbitAmpY: 8 + Math.random() * 18,
      orbitFreqX: 0.25 + Math.random() * 0.45,
      orbitFreqY: 0.25 + Math.random() * 0.45,
      borderSide: i % 4, // 0=top, 1=right, 2=bottom, 3=left
      borderBand: Math.random() * 14,
    });
  }
}

// ── Scroll LERP state (Stateless, resetScrollY kept for API compatibility) ───
export function resetScrollY() {}

// ── Reusable offscreen canvas for crisp, zero-bleed karaoke glow compositing ─
let karaokeLayerCanvas = null;
let karaokeLayerCtx = null;
function getKaraokeLayer(physW, physH) {
  if (typeof document === 'undefined') return null;
  if (!karaokeLayerCanvas) {
    karaokeLayerCanvas = document.createElement('canvas');
    karaokeLayerCtx = karaokeLayerCanvas.getContext('2d');
  }
  if (karaokeLayerCanvas.width < physW || karaokeLayerCanvas.height < physH) {
    karaokeLayerCanvas.width = Math.max(karaokeLayerCanvas.width, physW);
    karaokeLayerCanvas.height = Math.max(karaokeLayerCanvas.height, physH);
  }
  return { canvas: karaokeLayerCanvas, ctx: karaokeLayerCtx };
}

// ── Static blurred background cache (avoids running expensive ctx.filter blur every frame) ─
let blurredBgCanvas = null;
let blurredBgCtx = null;
let blurredBgKey = '';
function getCachedBlurredBg(bgImage, w, h, bgBlur, renderScale) {
  if (typeof document === 'undefined') return null;
  const key = `${bgImage.src}|${w}|${h}|${bgBlur}|${renderScale.toFixed(3)}`;
  const physW = Math.max(1, Math.round(w * renderScale));
  const physH = Math.max(1, Math.round(h * renderScale));
  if (blurredBgCanvas && blurredBgKey === key && blurredBgCanvas.width === physW && blurredBgCanvas.height === physH) {
    return blurredBgCanvas;
  }
  if (!blurredBgCanvas) {
    blurredBgCanvas = document.createElement('canvas');
    blurredBgCtx = blurredBgCanvas.getContext('2d', { alpha: false });
  }
  blurredBgCanvas.width = physW;
  blurredBgCanvas.height = physH;
  blurredBgCtx.save();
  blurredBgCtx.setTransform(1, 0, 0, 1, 0, 0);
  blurredBgCtx.scale(renderScale, renderScale);
  blurredBgCtx.imageSmoothingEnabled = true;
  blurredBgCtx.imageSmoothingQuality = 'high';
  blurredBgCtx.filter = `blur(${(bgBlur * renderScale).toFixed(2)}px)`;
  const b = bgBlur * 2;
  drawCover(blurredBgCtx, bgImage, -b, -b, w + b * 2, h + b * 2);
  blurredBgCtx.filter = 'none';
  blurredBgCtx.restore();
  blurredBgKey = key;
  return blurredBgCanvas;
}

// ── Main render entry ─────────────────────────────────────────────────────────
/**
 * Renders one frame onto the given canvas context.
 * Decouples logical layout dimensions (`dataset.logicalWidth/Height`) from physical
 * output pixel resolution (e.g. 1920x1080, 1080x1920, 2560x1440) for razor-sharp output.
 */
export function renderFrame(
  ctx,
  canvas,
  curTime,
  visuals,
  meta,
  lyrics,
  media,
  highlightRules = [],
  audioDuration = 60,
  pips = [],
  audioLevel = { beat: 0, volume: 0 }
) {
  let w = canvas.width;
  let h = canvas.height;
  let renderScale = 1;

  ctx.save();

  // Compute true logical -> physical scale from canvas dimensions (independent of window DPR/zoom)
  if (canvas.dataset.logicalWidth && canvas.dataset.logicalHeight) {
    w = parseFloat(canvas.dataset.logicalWidth);
    h = parseFloat(canvas.dataset.logicalHeight);
    const scaleX = canvas.width / w;
    const scaleY = canvas.height / h;
    renderScale = (scaleX + scaleY) / 2;
    ctx.scale(scaleX, scaleY);
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  // Clear
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);

  if (!visuals) {
    ctx.restore();
    return;
  }

  // 1. Background
  if (media.bgMediaType !== 'none') {
    drawBackground(ctx, w, h, curTime, visuals, media, renderScale);
  }

  // 2. Dark overlay
  if (visuals.bgOverlayOpacity > 0) {
    ctx.fillStyle = `rgba(0,0,0,${visuals.bgOverlayOpacity / 100})`;
    ctx.fillRect(0, 0, w, h);
  }

  // 3. Song info
  drawSongInfo(ctx, w, h, visuals, meta, highlightRules);

  // 4. Main media (disc / image / GIF / video)
  let mainOffset = { x: 0, y: 0 };
  if (media.mainMediaType !== 'none') {
    mainOffset = drawMainMedia(ctx, w, h, curTime, visuals, media, audioLevel);
  }

  // 5. Fog (deterministic wrt curTime)
  if (visuals.fogIntensity > 0) {
    drawFog(ctx, w, h, curTime, visuals.fogIntensity / 100, visuals);
  }

  // 5.5 Fireflies (deterministic wrt curTime, fast radial gradient glow)
  if (visuals.fireflyEnabled) {
    drawFireflies(ctx, w, h, curTime, visuals);
  }

  // 5.8 PIPs (Image / Animated GIF / Video / AI Cutout + Spin / Float / Scale / Beat)
  if (pips && Array.isArray(pips)) {
    pips.forEach((pip) => {
      if (pip.enabled) {
        const pipEntry = media.pipMedia?.[pip.id] || null;
        const legacyImg = media.pipImages?.[`pip_image_${pip.id}`];
        drawPip(ctx, w, h, curTime, pip, pipEntry || (legacyImg?.src ? legacyImg : null), audioLevel);
      }
    });
  }

  // 6. Watermark
  drawWatermark(ctx, w, h, visuals, mainOffset, renderScale);

  // 7. Lyrics
  drawLyrics(ctx, w, h, curTime, visuals, lyrics, highlightRules, audioDuration, renderScale);

  ctx.restore();
}

// ── Background ────────────────────────────────────────────────────────────────
function drawBackground(ctx, w, h, curTime, visuals, media, renderScale = 1) {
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
    // Use drawCover so background media preserves natural aspect ratio across 16:9, 9:16, 1:1
    if (visuals.bgBlur > 0) {
      const isStaticImage = media.bgMediaType === 'image' && !media.bgAnimated?.isAnimated && bgSource === media.bgImage;
      const cached = isStaticImage ? getCachedBlurredBg(bgSource, w, h, visuals.bgBlur, renderScale) : null;
      if (cached) {
        ctx.drawImage(cached, 0, 0, w, h);
      } else {
        const scaledBlur = visuals.bgBlur * renderScale;
        ctx.filter = `blur(${scaledBlur.toFixed(2)}px)`;
        const b = visuals.bgBlur * 2;
        drawCover(ctx, bgSource, -b, -b, w + b * 2, h + b * 2);
        ctx.filter = 'none';
      }
    } else {
      drawCover(ctx, bgSource, 0, 0, w, h);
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
  ctx.textBaseline = 'alphabetic';
  ctx.font = `bold ${fs}px "Outfit", sans-serif`;
  drawHighlightedText(ctx, meta.songTitle || '', x, y, fs, 'rgba(255,255,255,0.92)', rules);
  ctx.font = `normal ${Math.round(fs * 0.75)}px "Outfit", sans-serif`;
  const parts = [];
  if (meta.songArtist) parts.push(meta.songArtist);
  if (meta.songChannel) parts.push(meta.songChannel);
  const sub = parts.join(' - ');
  drawHighlightedText(ctx, sub, x, y + fs * 1.4, Math.round(fs * 0.75), 'rgba(255,255,255,0.65)', rules);
  ctx.restore();
}

// ── Shared Scale / Pulse / Beat / Heartbeat helper (used by Main Media & PIPs) ─
export function computeMediaScaleFactor(curTime, cfg, audioLevel = { beat: 0, volume: 0 }) {
  if (!cfg || !cfg.scaleEnabled) return 1.0;

  let scaleFactor = 1.0;
  const intensity = (cfg.scaleIntensity !== undefined ? cfg.scaleIntensity : 8) / 100;
  const speed = cfg.scaleSpeed !== undefined ? cfg.scaleSpeed : 1.0;
  const sensitivity = cfg.scaleSensitivity !== undefined ? cfg.scaleSensitivity : 1.0;
  const mode = cfg.scaleMode || 'beat';

  if (mode === 'heartbeat') {
    const period = 1.0 / (Math.max(0.1, speed) * 1.15);
    const phase = ((curTime % period) + period) % period;
    const t = phase / period;
    const d1 = (t - 0.10) / 0.055;
    const p1 = Math.exp(-d1 * d1);
    const d2 = (t - 0.25) / 0.05;
    const p2 = Math.exp(-d2 * d2) * 0.65;
    scaleFactor += Math.max(p1, p2) * intensity;
  } else if (mode === 'pulse') {
    const raw = (Math.sin(curTime * Math.PI * 2 * speed * 0.8) + 1) / 2;
    const smoothPulse = raw * raw * (3 - 2 * raw);
    scaleFactor += smoothPulse * intensity;
  } else if (mode === 'beat') {
    const beatVal = audioLevel && audioLevel.beat !== undefined ? audioLevel.beat : 0;
    if (beatVal > 0) {
      const softBeat = Math.sin(Math.min(1.0, beatVal * sensitivity) * (Math.PI / 2));
      scaleFactor += softBeat * intensity;
    } else {
      const fb = (Math.sin(curTime * Math.PI * 2 * speed * 0.5) + 1) / 2;
      scaleFactor += fb * intensity * 0.15;
    }
  } else if (mode === 'audio') {
    const volVal = audioLevel && audioLevel.volume !== undefined ? audioLevel.volume : 0;
    if (volVal > 0) {
      const softVol = Math.sin(Math.min(1.0, volVal * sensitivity) * (Math.PI / 2));
      scaleFactor += softVol * intensity;
    } else {
      const fb = (Math.sin(curTime * Math.PI * 2 * speed * 0.5) + 1) / 2;
      scaleFactor += fb * intensity * 0.15;
    }
  }

  return scaleFactor;
}

// ── Main Media (disc / image / GIF / video) ──────────────────────────────────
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

  const scaleFactor = computeMediaScaleFactor(curTime, visuals, audioLevel);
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

// ── Fog (deterministic wrt curTime, identical speed at 30fps / 60fps / 144Hz) ─
function drawFog(ctx, w, h, curTime, intensity, visuals) {
  ctx.save();
  const speedMult = visuals.fogSpeed !== undefined ? visuals.fogSpeed : 0.5;
  const t = Math.max(0, curTime || 0);
  const speedRatio = speedMult / 0.5;

  fogParticles.forEach((p) => {
    const spanX = w + p.r * 2;
    const spanY = h + p.r * 2;
    const rawX = p.x0 * (w / 100) + p.vx * speedRatio * t * (w / 100) + p.r;
    const rawY = p.y0 * (h / 100) + p.vy * speedRatio * t * (h / 100) + p.r;
    const px = (((rawX % spanX) + spanX) % spanX) - p.r;
    const py = (((rawY % spanY) + spanY) % spanY) - p.r;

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

// ── Fireflies (deterministic wrt curTime, smooth radial glow without shadowBlur)
function drawFireflies(ctx, w, h, curTime, visuals) {
  const count = visuals.fireflyCount !== undefined ? visuals.fireflyCount : 50;
  const speed = visuals.fireflySpeed !== undefined ? visuals.fireflySpeed : 1.0;
  const color = visuals.fireflyColor || '#f59e0b';
  const direction = visuals.fireflyDirection || 'random';
  const t = Math.max(0, curTime || 0);

  ctx.save();
  const activeParticles = fireflyParticles.slice(0, count);

  activeParticles.forEach((p) => {
    let xPct;
    let yPct;

    if (direction === 'up') {
      const span = 110;
      yPct = 105 - ((((105 - p.y0) + p.upSpeed * speed * t) % span + span) % span);
      xPct = p.x0 + Math.sin(t * p.blinkSpeed * speed + p.phase) * 3.5;
    } else if (direction === 'center') {
      xPct = 50 + Math.sin(t * p.orbitFreqX * speed + p.phase) * p.orbitAmpX;
      yPct = 50 + Math.cos(t * p.orbitFreqY * speed + p.phase * 1.3) * p.orbitAmpY;
    } else if (direction === 'border') {
      const drift = (((p.x0 + t * 5 * speed) % 100) + 100) % 100;
      const wobble = Math.sin(t * p.orbitFreqX * speed + p.phase) * 3;
      if (p.borderSide === 0) { xPct = drift; yPct = p.borderBand + wobble; }
      else if (p.borderSide === 1) { xPct = 100 - p.borderBand + wobble; yPct = drift; }
      else if (p.borderSide === 2) { xPct = 100 - drift; yPct = 100 - p.borderBand + wobble; }
      else { xPct = p.borderBand + wobble; yPct = 100 - drift; }
    } else {
      // 'random'
      const span = 110;
      xPct = ((((p.x0 + 5 + p.vx * speed * t) % span) + span) % span) - 5;
      yPct = ((((p.y0 + 5 + p.vy * speed * t) % span) + span) % span) - 5;
    }

    const px = xPct * (w / 100);
    const py = yPct * (h / 100);
    const opacity = (Math.sin(t * p.blinkSpeed + p.phase) + 1) / 2;
    if (opacity < 0.02) return;

    // Soft outer halo via radial gradient (fast & crisp at 1080p/2K 60fps)
    const haloR = p.r * 3.8;
    const grad = ctx.createRadialGradient(px, py, 0, px, py, haloR);
    grad.addColorStop(0, hexToRgba(color, opacity));
    grad.addColorStop(0.35, hexToRgba(color, opacity * 0.55));
    grad.addColorStop(1, hexToRgba(color, 0));
    ctx.beginPath();
    ctx.arc(px, py, haloR, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
  });
  ctx.restore();
}

// ── PIP (Image / Animated GIF / Video / AI Cutout + Spin / Float / Scale / Beat) ─
function drawPip(ctx, w, h, curTime, pip, pipMediaOrImage, audioLevel = { beat: 0, volume: 0 }) {
  const {
    startTime = 0,
    endTime = 0,
    fadeIn = 0.5,
    fadeOut = 0.5,
    x = 50,
    y = 50,
    size = 200,
    shape = 'rectangle',
    borderRadius = 12,
    borderEnabled = true,
    fullEnabled = false,
    spinEnabled = false,
    spinSpeed = 1.0,
    floatEnabled = false,
    floatSpeed = 1.0,
    mediaType = 'image',
    mediaLoop = true,
  } = pip;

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
  let yPixel = (y / 100) * h;

  if (floatEnabled) {
    yPixel += Math.sin(curTime * 2.0 * (floatSpeed || 1.0)) * 15;
  }

  const scaleFactor = computeMediaScaleFactor(curTime, pip, audioLevel);
  const effSize = size * scaleFactor;
  const rotationAngle = spinEnabled ? curTime * 0.72 * (spinSpeed || 1.0) : 0;

  // Local media time so a PIP starting at startTime plays its GIF/Video from 0s and auto-loops cleanly
  const localTime = Math.max(0, curTime - startTime);

  let pipSource = null;
  if (
    pipMediaOrImage &&
    typeof pipMediaOrImage === 'object' &&
    ('image' in pipMediaOrImage || 'video' in pipMediaOrImage || 'animated' in pipMediaOrImage || 'bgRemove' in pipMediaOrImage)
  ) {
    pipSource = resolveDrawableMedia(
      mediaType || 'image',
      pipMediaOrImage.image,
      pipMediaOrImage.video,
      pipMediaOrImage.animated,
      localTime,
      mediaLoop !== false,
      pipMediaOrImage.bgRemove || null
    );
  } else if (pipMediaOrImage) {
    // Legacy plain HTMLImageElement / ImageBitmap / Canvas
    const hasDims = (pipMediaOrImage.naturalWidth || pipMediaOrImage.videoWidth || pipMediaOrImage.width || 0) > 0;
    if (hasDims && (pipMediaOrImage.complete === undefined || pipMediaOrImage.complete)) {
      pipSource = pipMediaOrImage;
    }
  }

  const { sw, sh } = pipSource ? getSourceDimensions(pipSource, effSize, effSize) : { sw: effSize, sh: effSize };
  const aspectScale = effSize / Math.max(sw, sh);
  const dw = sw * aspectScale;
  const dh = sh * aspectScale;
  const showBorder = borderEnabled !== false;
  const isFull = fullEnabled === true;

  ctx.save();
  ctx.globalAlpha *= opacity;
  ctx.translate(xPixel, yPixel);
  if (rotationAngle !== 0) {
    ctx.rotate(rotationAngle);
  }

  const traceShapePath = () => {
    ctx.beginPath();
    if (isFull) {
      drawRoundRect(ctx, -dw / 2, -dh / 2, dw, dh, borderRadius || 0);
    } else if (shape === 'circle') {
      ctx.arc(0, 0, effSize / 2, 0, Math.PI * 2);
    } else if (shape === 'square') {
      drawRoundRect(ctx, -effSize / 2, -effSize / 2, effSize, effSize, borderRadius || 0);
    } else {
      drawRoundRect(ctx, -dw / 2, -dh / 2, dw, dh, borderRadius || 0);
    }
  };

  if (isFull) {
    if (pipSource) {
      ctx.drawImage(pipSource, -dw / 2, -dh / 2, dw, dh);
    } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
      ctx.fillRect(-effSize / 2, -effSize / 2, effSize, effSize);
      ctx.fillStyle = '#ffffff';
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(mediaType === 'video' ? 'Chưa có video' : 'Chưa có ảnh', 0, 0);
    }
  } else {
    ctx.save();
    traceShapePath();
    ctx.clip();

    if (pipSource) {
      if (shape === 'circle' || shape === 'square') {
        drawCover(ctx, pipSource, -effSize / 2, -effSize / 2, effSize, effSize);
      } else {
        ctx.drawImage(pipSource, -dw / 2, -dh / 2, dw, dh);
      }
    } else {
      const pw = (shape === 'circle' || shape === 'square') ? effSize : dw;
      const ph = (shape === 'circle' || shape === 'square') ? effSize : dh;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
      ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
      ctx.fillStyle = '#ffffff';
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(mediaType === 'video' ? 'Chưa có video' : 'Chưa có ảnh', 0, 0);
    }
    ctx.restore();
  }

  if (showBorder) {
    traceShapePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  ctx.restore();
}

// ── Lyrics ────────────────────────────────────────────────────────────────────
function drawLyrics(ctx, w, h, curTime, visuals, lyrics, rules, audioDuration, renderScale = 1) {
  if (!lyrics.length) return;

  let activeIndex = -1;
  for (let i = 0; i < lyrics.length; i++) {
    const t = lyrics[i].time;
    if (t !== null && t !== undefined) {
      if (i > 0 && t === 0) continue;
      if (curTime >= t) activeIndex = i;
    }
  }
  const hasReachedFirstLyric = activeIndex !== -1;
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

  // Smooth frame-rate-independent scroll transition respecting visuals.transitionSpeed
  const targetScrollY = blockY[activeIndex];
  const transitionEnabled = visuals.transitionEnabled !== false;
  let currentScrollY = targetScrollY;
  let isScrolling = false;

  if (transitionEnabled && activeIndex > 0 && lyrics.length > 0) {
    const activeLyr = lyrics[activeIndex];
    const prevLyr = lyrics[activeIndex - 1];
    if (activeLyr && prevLyr && activeLyr.time !== null && prevLyr.time !== null) {
      const tStart = activeLyr.time;
      const tPrev = prevLyr.time;
      const gap = tStart - tPrev;
      const speedSetting = Math.max(0.02, visuals.transitionSpeed ?? 0.1);
      const baseDur = Math.max(0.08, Math.min(0.85, 0.035 / speedSetting));
      const duration = Math.min(baseDur, gap > 0 ? gap : baseDur);
      if (curTime < tStart + duration) {
        const elapsed = curTime - tStart;
        if (elapsed >= 0) {
          isScrolling = true;
          const progress = elapsed / duration;
          const ease = progress * progress * (3 - 2 * progress);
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

  const strokeWidth = Math.max(0, visuals.lyricStrokeWidth || 0);
  const strokeColorBase = visuals.colorLyricStroke || '#000000';
  const rawGlow = Math.max(0, visuals.lyricGlow || 0);
  const scaledGlow = rawGlow * renderScale;
  const glowColor = visuals.colorLyricGlow || visuals.colorLyricActive;

  for (let i = startIdx; i <= endIdx; i++) {
    const isActive = i === activeIndex;
    const rawYPos = lyricY + blockY[i] - currentScrollY;
    // Snap stationary lines to pixel grid for sharper text rendering
    const yPos = isScrolling ? rawYPos : Math.round(rawYPos);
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
      lineOpacity = 0.85 - (0.75 * progressDown);
    }

    ctx.save();
    ctx.textBaseline = 'alphabetic';
    // Always start clean with zero shadow — glow is applied ONLY to sung/active text!
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';

    if (isActive) {
      const weight = visuals.lyricBoldEnabled !== false ? 'bold' : 'normal';
      ctx.font = `${weight} ${fontSize * scale}px "${visuals.lyricFontFamily}", sans-serif`;
      ctx.fillStyle = visuals.colorLyricBase;
    } else {
      ctx.font = `normal ${fontSize}px "${visuals.lyricFontFamily}", sans-serif`;
      ctx.fillStyle = hexToRgba(visuals.colorLyricBase, lineOpacity);
    }

    let textX = lyricX;
    if (visuals.lyricAlign === 'center') ctx.textAlign = 'center';
    else if (visuals.lyricAlign === 'left') { ctx.textAlign = 'left'; textX = lyricX - (visuals.frameWidth ? visuals.frameWidth / 2.2 : 200); }
    else if (visuals.lyricAlign === 'right') { ctx.textAlign = 'right'; textX = lyricX + (visuals.frameWidth ? visuals.frameWidth / 2.2 : 200); }
    if (!isScrolling) textX = Math.round(textX);

    const subLines = subLinesArray[i];
    const karaokeSpeedMult = visuals.karaokeSpeed !== undefined ? visuals.karaokeSpeed : 1.0;
    const karaokeEnabled = visuals.karaokeEnabled !== false && karaokeSpeedMult > 0;
    const karaokeMode = visuals.karaokeMode || 'char';
    const highlightScale = visuals.highlightFontScale !== undefined ? visuals.highlightFontScale : 1.0;
    const baseColorEnabled = visuals.lyricBaseColorEnabled !== false;
    const activeFontSize = isActive ? fontSize * scale : fontSize;
    const inactiveStrokeColor = strokeWidth > 0 ? hexToRgba(strokeColorBase, lineOpacity) : null;
    const activeStrokeOpts = strokeWidth > 0 ? { width: strokeWidth, color: strokeColorBase } : null;
    const inactiveStrokeOpts = strokeWidth > 0 ? { width: strokeWidth, color: inactiveStrokeColor } : null;

    // ── Word-Sync (Nhịp Từng Từ) path when block has per-word timestamps (active) or custom per-word sizes (active & inactive) ──
    const blockHasWordTimings = hasValidWordTimings(lyrics[i]);
    const blockHasWordScales = hasCustomWordScales(lyrics[i]);
    const useWordSync = (isActive && karaokeEnabled && blockHasWordTimings) || blockHasWordScales;
    if (useWordSync) {
      const lineEnd = (lyrics[i].endTime !== undefined && lyrics[i].endTime !== null && lyrics[i].endTime > (lyrics[i].time || 0))
        ? lyrics[i].endTime
        : ((i < lyrics.length - 1 && lyrics[i + 1].time !== null)
          ? lyrics[i + 1].time
          : audioDuration);

      drawWordSyncedBlock({
        ctx,
        subLines,
        yPos,
        subLineSpacing,
        isScrolling,
        textX,
        activeFontSize,
        visuals,
        rules,
        highlightScale,
        baseColorEnabled,
        strokeWidth,
        strokeColorBase: isActive ? strokeColorBase : (inactiveStrokeColor || strokeColorBase),
        rawGlow,
        scaledGlow,
        glowColor,
        renderScale,
        curTime,
        wordTimings: isActive && blockHasWordTimings && karaokeEnabled ? lyrics[i].wordTimings : null,
        wordScales: lyrics[i].wordScales || null,
        isActive,
        lineOpacity,
        hasTimedWords: isActive && blockHasWordTimings && karaokeEnabled,
        hasReachedFirstLyric: hasReachedFirstLyric || lyrics[i].time === null,
        lineEnd,
      });
      ctx.restore();
      continue;
    }

    subLines.forEach((subText, subIdx) => {
      const rawSubY = yPos + (subIdx - (subLines.length - 1) / 2) * subLineSpacing;
      const subLineY = isScrolling ? rawSubY : Math.round(rawSubY);

      // ── 1. Base (un-sung) text pass ──────────────────────────────────────────
      // NEVER applies glow when karaoke is enabled — prevents premature glow bleed!
      const skipBase =
        (!baseColorEnabled && (!isActive || karaokeEnabled)) ||
        (isActive && karaokeEnabled && karaokeMode === 'word');

      if (!skipBase) {
        if (isActive && !karaokeEnabled) {
          // Non-karaoke active line: glow only once the lyric's timestamp has been reached
          const shouldGlow = rawGlow > 0 && (hasReachedFirstLyric || lyrics[i].time === null);
          if (shouldGlow) {
            ctx.save();
            ctx.shadowColor = glowColor;
            ctx.shadowBlur = scaledGlow;
            drawHighlightedText(ctx, subText, textX, subLineY, activeFontSize, visuals.colorLyricActive, rules, true, highlightScale, null);
            ctx.restore();
          }
          // Crisp text + optional outline on top of glow (shadowBlur = 0)
          drawHighlightedText(ctx, subText, textX, subLineY, activeFontSize, visuals.colorLyricActive, rules, true, highlightScale, activeStrokeOpts);
        } else {
          const baseClr = isActive ? visuals.colorLyricBase : hexToRgba(visuals.colorLyricBase, lineOpacity);
          const strokeOpts = isActive ? activeStrokeOpts : inactiveStrokeOpts;
          // When karaoke is enabled, base text stays crisp & un-glowed until karaoke sweeps over it
          drawHighlightedText(ctx, subText, textX, subLineY, activeFontSize, baseClr, rules, false, highlightScale, strokeOpts);
        }
      }

      // ── 2. Karaoke active overlay (ONLY sung portion gets color + glow!) ─────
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
          // ── Word-by-word reveal: only lit words glow + crisp 2-pass text ─────
          const segments = parseTextSegments(subText, visuals.colorLyricBase, rules, true);
          const baseFont = ctx.font;
          const specialFont = highlightScale !== 1.0
            ? baseFont.replace(/\d+(?:\.\d+)?px/, `${activeFontSize * highlightScale}px`)
            : baseFont;

          const items = [];
          let wordCount = 0;
          segments.forEach((seg) => {
            const font = seg.isSpecial ? specialFont : baseFont;
            ctx.font = font;
            const tokens = seg.text.match(/\S+|\s+/g) || [];
            tokens.forEach((tok) => {
              const isWhitespace = /^\s+$/.test(tok);
              const wordIdx = isWhitespace ? Math.max(0, wordCount - 1) : wordCount;
              if (!isWhitespace) wordCount++;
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
            if (!isScrolling) wx = Math.round(wx);

            const litCount = (progress > 0 && wordCount > 0)
              ? Math.min(wordCount, Math.floor(progress * wordCount + 0.3))
              : 0;

            ctx.save();
            ctx.textAlign = 'left';

            // Pass A: Un-sung words (clean, NO glow!)
            if (baseColorEnabled) {
              ctx.shadowBlur = 0;
              ctx.shadowColor = 'transparent';
              let curX = wx;
              items.forEach((item) => {
                if (item.wordIndex >= litCount) {
                  ctx.font = item.font;
                  if (strokeWidth > 0) {
                    ctx.lineWidth = strokeWidth * 2;
                    ctx.strokeStyle = strokeColorBase;
                    ctx.strokeText(item.text, curX, subLineY);
                  }
                  ctx.fillStyle = visuals.colorLyricBase;
                  ctx.fillText(item.text, curX, subLineY);
                }
                curX += item.width;
              });
            }

            // Pass B: Outer glow ONLY for lit words
            if (litCount > 0 && rawGlow > 0) {
              ctx.save();
              ctx.shadowColor = glowColor;
              ctx.shadowBlur = scaledGlow;
              let curX = wx;
              items.forEach((item) => {
                if (item.wordIndex < litCount && !item.isWhitespace) {
                  ctx.font = item.font;
                  ctx.fillStyle = item.isSpecial ? item.specialColor : visuals.colorLyricActive;
                  ctx.fillText(item.text, curX, subLineY);
                }
                curX += item.width;
              });
              ctx.restore();
            }

            // Pass C: Crisp outline + solid fill ON TOP of glow for lit words (razor-sharp!)
            if (litCount > 0) {
              ctx.shadowBlur = 0;
              ctx.shadowColor = 'transparent';
              let curX = wx;
              items.forEach((item) => {
                if (item.wordIndex < litCount) {
                  ctx.font = item.font;
                  if (strokeWidth > 0 && !item.isWhitespace) {
                    ctx.lineWidth = strokeWidth * 2;
                    ctx.strokeStyle = strokeColorBase;
                    ctx.strokeText(item.text, curX, subLineY);
                  }
                  ctx.fillStyle = item.isSpecial ? item.specialColor : visuals.colorLyricActive;
                  ctx.fillText(item.text, curX, subLineY);
                }
                curX += item.width;
              });
            }

            ctx.restore();
          }
        } else {
          // ── Char-by-char (mặc định): fast paths khi không glow hoặc đã hát xong; offscreen chặt khi đang quét có glow ─
          if (progress > 0) {
            const textWidth = measureHighlightedTextWidth(ctx, subText, activeFontSize, rules, highlightScale);
            let startX = textX;
            if (visuals.lyricAlign === 'center') startX = textX - textWidth / 2;
            else if (visuals.lyricAlign === 'right') startX = textX - textWidth;

            if (rawGlow === 0) {
              // Fast path 1: no glow — direct crisp clip with zero offscreen overhead
              ctx.save();
              ctx.shadowBlur = 0;
              ctx.shadowColor = 'transparent';
              ctx.beginPath();
              const leftPad = Math.max(20, activeFontSize * 0.4);
              const rightPad = progress >= 0.999 ? Math.max(24, activeFontSize * 0.5) : 0;
              ctx.rect(startX - leftPad, 0, textWidth * progress + leftPad + rightPad, h);
              ctx.clip();
              drawHighlightedText(ctx, subText, textX, subLineY, activeFontSize, visuals.colorLyricActive, rules, true, highlightScale, activeStrokeOpts);
              ctx.restore();
            } else if (progress >= 0.999) {
              // Fast path 2: entire line already sung — direct 2-pass text glow + crisp fill (5x faster than bitmap shadow)
              ctx.save();
              ctx.shadowColor = glowColor;
              ctx.shadowBlur = scaledGlow;
              drawHighlightedText(ctx, subText, textX, subLineY, activeFontSize, visuals.colorLyricActive, rules, true, highlightScale, null);
              ctx.restore();
              ctx.save();
              ctx.shadowBlur = 0;
              ctx.shadowColor = 'transparent';
              drawHighlightedText(ctx, subText, textX, subLineY, activeFontSize, visuals.colorLyricActive, rules, true, highlightScale, activeStrokeOpts);
              ctx.restore();
            } else {
              // Active mid-sweep with glow: compact offscreen layer sized ONLY to the revealed portion
              const scaleMax = Math.max(1, highlightScale);
              const padX = Math.max(20, Math.ceil(activeFontSize * 0.45 * scaleMax));
              const padTop = Math.max(32, Math.ceil(activeFontSize * 1.55 * scaleMax));
              const padBottom = Math.max(18, Math.ceil(activeFontSize * 0.65 * scaleMax));
              const rawOriginX = startX - padX;
              const rawOriginY = subLineY - padTop;
              const originX = isScrolling ? rawOriginX : Math.round(rawOriginX * renderScale) / renderScale;
              const originY = isScrolling ? rawOriginY : Math.round(rawOriginY * renderScale) / renderScale;
              const revealW = Math.max(1, (startX - originX) + textWidth * progress);
              const boxH = Math.ceil(padTop + padBottom);
              const physW = Math.max(1, Math.ceil(revealW * renderScale));
              const physH = Math.max(1, Math.ceil(boxH * renderScale));
              const layer = getKaraokeLayer(physW, physH);

              if (layer) {
                const { canvas: kCanvas, ctx: kCtx } = layer;
                const drawW = physW / renderScale;
                const drawH = physH / renderScale;

                kCtx.save();
                kCtx.setTransform(1, 0, 0, 1, 0, 0);
                kCtx.clearRect(0, 0, physW, physH);
                kCtx.scale(renderScale, renderScale);
                kCtx.imageSmoothingEnabled = true;
                kCtx.imageSmoothingQuality = 'high';
                kCtx.lineJoin = 'round';
                kCtx.miterLimit = 2;
                kCtx.font = ctx.font;
                kCtx.textAlign = ctx.textAlign;
                kCtx.textBaseline = 'alphabetic';

                kCtx.beginPath();
                kCtx.rect(0, 0, revealW, drawH);
                kCtx.clip();

                drawHighlightedText(
                  kCtx,
                  subText,
                  textX - originX,
                  subLineY - originY,
                  activeFontSize,
                  visuals.colorLyricActive,
                  rules,
                  true,
                  highlightScale,
                  activeStrokeOpts
                );
                kCtx.restore();

                // Pass 1: Soft outer glow cast EXCLUSIVELY by the sung pixels (zero bleed!)
                ctx.save();
                ctx.shadowColor = glowColor;
                ctx.shadowBlur = scaledGlow;
                ctx.drawImage(kCanvas, 0, 0, physW, physH, originX, originY, drawW, drawH);
                ctx.restore();

                // Pass 2: Crisp 1:1 physical-pixel letters stamped cleanly ON TOP of the glow
                ctx.save();
                ctx.shadowBlur = 0;
                ctx.shadowColor = 'transparent';
                ctx.drawImage(kCanvas, 0, 0, physW, physH, originX, originY, drawW, drawH);
                ctx.restore();
              } else {
                // Fallback without offscreen DOM canvas
                ctx.save();
                ctx.beginPath();
                const leftPad = Math.max(20, activeFontSize * 0.4);
                ctx.rect(startX - leftPad, 0, textWidth * progress + leftPad, h);
                ctx.clip();
                ctx.save();
                ctx.shadowColor = glowColor;
                ctx.shadowBlur = scaledGlow;
                drawHighlightedText(ctx, subText, textX, subLineY, activeFontSize, visuals.colorLyricActive, rules, true, highlightScale, null);
                ctx.restore();
                ctx.shadowBlur = 0;
                ctx.shadowColor = 'transparent';
                drawHighlightedText(ctx, subText, textX, subLineY, activeFontSize, visuals.colorLyricActive, rules, true, highlightScale, activeStrokeOpts);
                ctx.restore();
              }
            }
          }
        }
      }
    });
    ctx.restore();
  }
}

// ── Word-Sync (Nhịp Từng Từ) Renderer for Slow Songs / Ballads ───────────────
function smoothstep01(x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return x * x * (3 - 2 * x);
}

/**
 * Resolves exact start & end timestamps for every word in a block,
 * interpolating any untimed gaps between two timed words cleanly.
 */
export function resolveWordIntervals(rawTimings, totalWords, lineEnd) {
  const starts = new Array(totalWords).fill(Infinity);
  const ends = new Array(totalWords).fill(Infinity);
  if (!totalWords || !Array.isArray(rawTimings)) return { starts, ends };

  // Copy explicit numeric timestamps
  for (let i = 0; i < totalWords; i++) {
    const val = rawTimings[i];
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      starts[i] = val;
    }
  }

  // Linearly interpolate untimed gaps bounded by timed words on both sides
  let prevIdx = -1;
  for (let i = 0; i < totalWords; i++) {
    if (Number.isFinite(starts[i])) {
      if (prevIdx !== -1 && i - prevIdx > 1) {
        const span = starts[i] - starts[prevIdx];
        const steps = i - prevIdx;
        for (let k = prevIdx + 1; k < i; k++) {
          starts[k] = starts[prevIdx] + (span * (k - prevIdx)) / steps;
        }
      }
      prevIdx = i;
    }
  }

  // Compute end time of each timed word
  for (let i = 0; i < totalWords; i++) {
    if (!Number.isFinite(starts[i])) continue;
    let nextStart = Infinity;
    for (let j = i + 1; j < totalWords; j++) {
      if (Number.isFinite(starts[j])) {
        nextStart = starts[j];
        break;
      }
    }
    if (Number.isFinite(nextStart) && nextStart > starts[i]) {
      ends[i] = nextStart;
    } else if (typeof lineEnd === 'number' && Number.isFinite(lineEnd) && lineEnd > starts[i]) {
      ends[i] = Math.min(lineEnd, starts[i] + 3.0);
    } else {
      ends[i] = starts[i] + 0.8;
    }
  }

  return { starts, ends };
}

function drawWordSyncedBlock({
  ctx,
  subLines,
  yPos,
  subLineSpacing,
  isScrolling,
  textX,
  activeFontSize,
  visuals,
  rules,
  highlightScale,
  baseColorEnabled,
  strokeWidth,
  strokeColorBase,
  rawGlow,
  scaledGlow,
  glowColor,
  renderScale,
  curTime,
  wordTimings,
  wordScales,
  isActive = true,
  lineOpacity = 1,
  hasTimedWords = true,
  hasReachedFirstLyric = true,
  lineEnd,
}) {
  const baseFont = ctx.font;
  const makeScaledFont = (mul) => (
    Math.abs(mul - 1) < 0.002
      ? baseFont
      : baseFont.replace(/\d+(?:\.\d+)?px/, `${(activeFontSize * mul).toFixed(2)}px`)
  );

  const style = visuals.wordSyncStyle || 'glow-fade'; // 'glow-fade' | 'spotlight' | 'karaoke-fill'
  const fadeDur = Math.max(0.04, visuals.wordFadeDuration ?? 0.28);
  const popScale = Math.max(1.0, Math.min(2.5, visuals.wordPopScale ?? 1.06));
  const popDelta = popScale - 1.0;
  const holdPopSize = visuals.wordPopMode === 'hold';
  const wordPopSpacing = Math.max(0, Math.min(80, visuals.wordPopSpacing ?? 10));
  const wordSpacing = Math.max(0, Math.min(50, visuals.wordSpacing ?? 0));

  // Step 1: Tokenize all sub-lines in block order so wordIndex matches extractBlockWords 1:1
  const rawLines = [];
  let blockWordCount = 0;

  subLines.forEach((subText, subIdx) => {
    const rawSubY = yPos + (subIdx - (subLines.length - 1) / 2) * subLineSpacing;
    const subLineY = isScrolling ? rawSubY : Math.round(rawSubY);
    const segments = parseTextSegments(subText, visuals.colorLyricBase, rules, true);
    const items = [];

    segments.forEach((seg) => {
      const tokens = seg.text.match(/\S+|\s+/g) || [];
      tokens.forEach((tok) => {
        const isWhitespace = /^\s+$/.test(tok);
        const wordIndex = isWhitespace ? -1 : blockWordCount++;
        const customScale = (!isWhitespace && Array.isArray(wordScales) && typeof wordScales[wordIndex] === 'number' && wordScales[wordIndex] > 0)
          ? Math.max(0.5, Math.min(3.0, wordScales[wordIndex]))
          : 1.0;
        const sizeMul = (seg.isSpecial ? highlightScale : 1.0) * customScale;
        const font = makeScaledFont(sizeMul);
        ctx.font = font;
        const baseWidth = ctx.measureText(tok).width;
        items.push({
          text: tok,
          isWhitespace,
          wordIndex,
          isSpecial: seg.isSpecial,
          specialColor: seg.color,
          customScale,
          sizeMul,
          font,
          baseWidth,
        });
      });
    });

    rawLines.push({ subLineY, items });
  });

  const { starts, ends } = hasTimedWords
    ? resolveWordIntervals(wordTimings, blockWordCount, lineEnd)
    : { starts: new Array(blockWordCount).fill(Infinity), ends: new Array(blockWordCount).fill(Infinity) };

  // Determine the currently singing word (highest timed word whose start <= curTime)
  let currentWordIdx = -1;
  if (hasTimedWords) {
    for (let i = 0; i < blockWordCount; i++) {
      if (Number.isFinite(starts[i]) && curTime >= starts[i]) {
        currentWordIdx = i;
      }
    }
  }

  // Step 2: Precompute per-word live pop emphasis ('bounce' returns to old size; 'hold' keeps enlarged size after singing)
  const wordStates = new Array(blockWordCount);
  for (let wi = 0; wi < blockWordCount; wi++) {
    if (!hasTimedWords) {
      wordStates[wi] = { reached: hasReachedFirstLyric, fadeIn: 1, spot: 1, wProg: 1, activeEmphasis: 0, sizeEmphasis: 0, livePopScale: 1 };
      continue;
    }
    const wStart = starts[wi];
    const wEnd = ends[wi];
    if (!Number.isFinite(wStart) || curTime < wStart) {
      wordStates[wi] = { reached: false, fadeIn: 0, spot: 0, wProg: 0, activeEmphasis: 0, sizeEmphasis: 0, livePopScale: 1 };
      continue;
    }
    const fadeIn = smoothstep01((curTime - wStart) / fadeDur);
    let spot = fadeIn;
    if (curTime > wEnd) {
      const fadeOut = smoothstep01((curTime - wEnd) / (fadeDur * 1.25));
      spot = fadeIn * (1 - fadeOut);
    }
    const wDur = Math.max(0.04, wEnd - wStart);
    const wProg = Math.max(0, Math.min(1, (curTime - wStart) / wDur));

    let activeEmphasis = 0;
    if (style === 'spotlight') {
      activeEmphasis = spot;
    } else if (wi === currentWordIdx) {
      activeEmphasis = fadeIn;
    } else if (curTime > wEnd) {
      activeEmphasis = Math.max(0, 1 - smoothstep01((curTime - wEnd) / fadeDur));
    }

    const sizeEmphasis = holdPopSize ? fadeIn : activeEmphasis;
    const livePopScale = 1 + sizeEmphasis * popDelta;
    wordStates[wi] = { reached: true, fadeIn, spot, wProg, activeEmphasis, sizeEmphasis, livePopScale };
  }

  // Step 3: Compute dynamic line widths using livePopScale + wordPopSpacing + wordSpacing
  // Using min(1, prevEmp + nextEmp) on inter-word spaces guarantees:
  // - symmetric parting around a single active word
  // - smooth zero-dip handoff between adjacent words
  // - uniform spacing (never double-wide) between adjacent held enlarged words
  // - anchored outer margins for left/right aligned lines
  const lineLayouts = rawLines.map(({ subLineY, items }) => {
    let firstWordPos = -1;
    let lastWordPos = -1;
    for (let idx = 0; idx < items.length; idx++) {
      if (!items[idx].isWhitespace) {
        if (firstWordPos === -1) firstWordPos = idx;
        lastWordPos = idx;
      }
    }

    let totalW = 0;
    const laidOutItems = items.map((it, idx) => {
      if (it.isWhitespace) {
        const isInterWord = idx > firstWordPos && idx < lastWordPos;
        let extraPopGap = 0;
        if (isInterWord && wordPopSpacing > 0) {
          let prevEmp = 0;
          for (let p = idx - 1; p >= 0; p--) {
            if (!items[p].isWhitespace) {
              prevEmp = wordStates[items[p].wordIndex]?.sizeEmphasis || 0;
              break;
            }
          }
          let nextEmp = 0;
          for (let n = idx + 1; n < items.length; n++) {
            if (!items[n].isWhitespace) {
              nextEmp = wordStates[items[n].wordIndex]?.sizeEmphasis || 0;
              break;
            }
          }
          extraPopGap = Math.min(1, prevEmp + nextEmp) * wordPopSpacing;
        }
        const slotWidth = it.baseWidth + (isInterWord ? wordSpacing + extraPopGap : 0);
        totalW += slotWidth;
        return { ...it, liveScale: 1, scaledW: slotWidth, slotWidth };
      }
      const ws = wordStates[it.wordIndex];
      const liveScale = ws?.livePopScale || 1;
      const scaledW = it.baseWidth * liveScale;
      totalW += scaledW;
      return { ...it, liveScale, scaledW, slotWidth: scaledW };
    });
    let startX = textX;
    if (visuals.lyricAlign === 'center') startX = textX - totalW / 2;
    else if (visuals.lyricAlign === 'right') startX = textX - totalW;
    if (!isScrolling && popDelta === 0 && wordPopSpacing === 0) startX = Math.round(startX);
    return { subLineY, startX, items: laidOutItems };
  });

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  const drawWordStyled = (item, slotX, y, fillColor, alpha, glowPx, scaleMul, liftY, withStroke) => {
    if (alpha <= 0.005) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.font = item.font;

    // Anchor horizontally at scaled box center inside [slotX, slotX + scaledW]
    const cx = slotX + item.scaledW / 2;
    const drawX = cx - item.baseWidth / 2;
    const cy = y - activeFontSize * item.sizeMul * 0.35;
    if (scaleMul !== 1 || liftY !== 0) {
      ctx.translate(cx, cy + liftY);
      if (scaleMul !== 1) ctx.scale(scaleMul, scaleMul);
      ctx.translate(-cx, -cy);
    }

    if (glowPx > 0) {
      ctx.save();
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = glowPx;
      ctx.fillStyle = fillColor;
      ctx.fillText(item.text, drawX, y);
      ctx.restore();
    }

    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
    if (withStroke && strokeWidth > 0) {
      ctx.lineWidth = strokeWidth * 2;
      ctx.strokeStyle = strokeColorBase;
      ctx.strokeText(item.text, drawX, y);
    }
    ctx.fillStyle = fillColor;
    ctx.fillText(item.text, drawX, y);
    ctx.restore();
  };

  lineLayouts.forEach(({ subLineY, startX, items }) => {
    let curX = startX;
    items.forEach((item) => {
      const slotX = curX;
      curX += item.slotWidth;
      if (item.isWhitespace) return;

      const wi = item.wordIndex;
      const ws = wordStates[wi];
      const activeColor = item.isSpecial ? item.specialColor : visuals.colorLyricActive;

      // Custom word sizes WITHOUT per-word timings (or inactive preview lines with custom word sizes)
      if (!hasTimedWords) {
        if (!isActive) {
          if (baseColorEnabled) {
            drawWordStyled(item, slotX, subLineY, hexToRgba(visuals.colorLyricBase, lineOpacity), 1, 0, 1, 0, true);
          }
          return;
        }
        const clr = hasReachedFirstLyric ? activeColor : visuals.colorLyricBase;
        const glowPx = hasReachedFirstLyric && rawGlow > 0 ? scaledGlow : 0;
        drawWordStyled(item, slotX, subLineY, clr, 1, glowPx, 1, 0, true);
        return;
      }

      // Untimed or not reached yet: draw clean un-glowed base word (if baseColorEnabled)
      if (!ws.reached) {
        if (baseColorEnabled) {
          drawWordStyled(item, slotX, subLineY, visuals.colorLyricBase, 1, 0, 1, 0, true);
        }
        return;
      }

      const wordFontH = activeFontSize * item.sizeMul;

      if (style === 'spotlight') {
        const spot = ws.spot;
        const liftY = -spot * Math.min(activeFontSize * 0.12, wordFontH * 0.09);
        if (baseColorEnabled && spot < 0.99) {
          drawWordStyled(item, slotX, subLineY, visuals.colorLyricBase, 1, 0, ws.livePopScale, liftY, true);
        }
        if (spot > 0.01) {
          const glowPx = rawGlow > 0 ? scaledGlow * (1 + spot * 0.25) : 0;
          drawWordStyled(item, slotX, subLineY, activeColor, spot, glowPx, ws.livePopScale, liftY, true);
        }
      } else if (style === 'karaoke-fill') {
        const wProg = ws.wProg;
        const sc = ws.livePopScale;
        const liftY = -ws.activeEmphasis * Math.min(activeFontSize * 0.1, wordFontH * 0.07);

        if (baseColorEnabled && wProg < 0.999) {
          drawWordStyled(item, slotX, subLineY, visuals.colorLyricBase, 1, 0, sc, liftY, true);
        }

        if (wProg >= 0.999) {
          drawWordStyled(item, slotX, subLineY, activeColor, 1, rawGlow > 0 ? scaledGlow : 0, sc, liftY, true);
        } else if (wProg > 0) {
          const cx = slotX + item.scaledW / 2;
          const drawX = cx - item.baseWidth / 2;
          const cy = subLineY - wordFontH * 0.35;
          const padX = Math.max(16, Math.ceil(wordFontH * 0.45));
          const padTop = Math.max(32, Math.ceil(wordFontH * 1.55));
          const padBottom = Math.max(18, Math.ceil(wordFontH * 0.65));
          const originX = drawX - padX;
          const originY = subLineY - padTop;
          const revealW = Math.max(1, padX + item.baseWidth * wProg);
          const boxH = Math.ceil(padTop + padBottom);
          const effScale = renderScale * sc;
          const physW = Math.max(1, Math.ceil(revealW * effScale));
          const physH = Math.max(1, Math.ceil(boxH * effScale));
          const layer = rawGlow > 0 ? getKaraokeLayer(physW, physH) : null;

          ctx.save();
          if (sc !== 1 || liftY !== 0) {
            ctx.translate(cx, cy + liftY);
            if (sc !== 1) ctx.scale(sc, sc);
            ctx.translate(-cx, -cy);
          }

          if (layer) {
            const { canvas: kCanvas, ctx: kCtx } = layer;
            const drawW = physW / effScale;
            const drawH = physH / effScale;
            kCtx.save();
            kCtx.setTransform(1, 0, 0, 1, 0, 0);
            kCtx.clearRect(0, 0, physW, physH);
            kCtx.scale(effScale, effScale);
            kCtx.lineJoin = 'round';
            kCtx.miterLimit = 2;
            kCtx.font = item.font;
            kCtx.textAlign = 'left';
            kCtx.textBaseline = 'alphabetic';
            kCtx.beginPath();
            kCtx.rect(0, 0, revealW, drawH);
            kCtx.clip();
            if (strokeWidth > 0) {
              kCtx.lineWidth = strokeWidth * 2;
              kCtx.strokeStyle = strokeColorBase;
              kCtx.strokeText(item.text, padX, padTop);
            }
            kCtx.fillStyle = activeColor;
            kCtx.fillText(item.text, padX, padTop);
            kCtx.restore();

            ctx.save();
            ctx.shadowColor = glowColor;
            ctx.shadowBlur = scaledGlow;
            ctx.drawImage(kCanvas, 0, 0, physW, physH, originX, originY, drawW, drawH);
            ctx.restore();

            ctx.save();
            ctx.shadowBlur = 0;
            ctx.shadowColor = 'transparent';
            ctx.drawImage(kCanvas, 0, 0, physW, physH, originX, originY, drawW, drawH);
            ctx.restore();
          } else {
            ctx.beginPath();
            ctx.rect(drawX - padX, subLineY - padTop, padX + item.baseWidth * wProg, boxH);
            ctx.clip();
            ctx.font = item.font;
            if (strokeWidth > 0) {
              ctx.lineWidth = strokeWidth * 2;
              ctx.strokeStyle = strokeColorBase;
              ctx.strokeText(item.text, drawX, subLineY);
            }
            ctx.fillStyle = activeColor;
            ctx.fillText(item.text, drawX, subLineY);
          }
          ctx.restore();
        }
      } else {
        // Default: 'glow-fade' (Ballad Glow — dreamy smooth glow-in + scalable active emphasis, stays lit)
        const fadeIn = ws.fadeIn;
        const liftY = -ws.activeEmphasis * Math.min(activeFontSize * 0.11, wordFontH * 0.08);
        if (baseColorEnabled && fadeIn < 0.99) {
          drawWordStyled(item, slotX, subLineY, visuals.colorLyricBase, 1, 0, ws.livePopScale, liftY, true);
        }
        const glowPx = rawGlow > 0 ? scaledGlow * (1 + ws.activeEmphasis * 0.3) : 0;
        drawWordStyled(item, slotX, subLineY, activeColor, fadeIn, glowPx, ws.livePopScale, liftY, true);
      }
    });
  });

  ctx.restore();
}

// ── Watermark ─────────────────────────────────────────────────────────────────
function drawWatermark(ctx, w, h, visuals, offset, renderScale = 1) {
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
  ctx.font = `${visuals.watermarkItalic ? 'italic ' : ''}${visuals.watermarkBold ? 'bold ' : ''}${visuals.watermarkFontSize || 18}px "Outfit", sans-serif`;
  ctx.fillStyle = `rgba(${r},${g},${b},${opacity})`;
  ctx.shadowColor = `rgba(0,0,0,${opacity * 0.5})`;
  ctx.shadowBlur = 4 * renderScale;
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
  ctx.font = `bold ${r * 0.09}px "Outfit", sans-serif`;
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

function drawHighlightedText(
  ctx,
  text,
  x,
  y,
  fontSize,
  baseColor,
  rules = [],
  shouldHighlight = true,
  highlightScale = 1.0,
  strokeOpts = null
) {
  if (!text) return;
  const hasStroke = strokeOpts && strokeOpts.width > 0;

  if (!rules || !rules.length) {
    if (hasStroke) {
      ctx.lineWidth = strokeOpts.width * 2;
      ctx.strokeStyle = strokeOpts.color;
      ctx.strokeText(text, x, y);
    }
    ctx.fillStyle = baseColor;
    ctx.fillText(text, x, y);
    return;
  }

  const segments = parseTextSegments(text, baseColor, rules, shouldHighlight);
  const baseFont = ctx.font;
  const specialFont = highlightScale !== 1.0
    ? baseFont.replace(/\d+(?:\.\d+)?px/, `${fontSize * highlightScale}px`)
    : baseFont;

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

  // Stroke pass first across all segments so outlines never cover adjacent glyphs
  if (hasStroke) {
    ctx.lineWidth = strokeOpts.width * 2;
    ctx.strokeStyle = strokeOpts.color;
    let sx = drawX;
    segments.forEach((s) => {
      ctx.font = s.isSpecial ? specialFont : baseFont;
      ctx.strokeText(s.text, sx, y);
      sx += ctx.measureText(s.text).width;
    });
  }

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
  if (!hex || typeof hex !== 'string') return `rgba(0,0,0,${alpha})`;
  const cleaned = hex.replace('#', '');
  const r = parseInt(cleaned.substring(0, 2), 16) || 0;
  const g = parseInt(cleaned.substring(2, 4), 16) || 0;
  const b = parseInt(cleaned.substring(4, 6), 16) || 0;
  return `rgba(${r},${g},${b},${alpha})`;
}
