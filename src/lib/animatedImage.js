/**
 * lib/animatedImage.js
 * Decodes animated GIF (and animated WebP via ImageDecoder) into frame-accurate
 * ImageBitmap / Canvas frames so they animate & loop seamlessly in both live
 * preview and WebCodecs MP4 export.
 */

const MAX_TOTAL_PIXELS = 40_000_000; // ~160MB RGBA cap across all decoded frames

/**
 * Quick check whether a File/Blob might be an animated image format (GIF / WebP).
 */
export function isPotentiallyAnimatedImage(file) {
  if (!file) return false;
  const type = (file.type || '').toLowerCase();
  if (type === 'image/gif' || type === 'image/webp') return true;
  const name = (file.name || '').toLowerCase();
  return name.endsWith('.gif') || name.endsWith('.webp');
}

/**
 * Sniffs MIME type from binary magic header bytes.
 */
function sniffAnimatedMimeType(bytes, fallbackType = '') {
  if (bytes.length >= 6) {
    // GIF87a or GIF89a
    if (
      bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 &&
      bytes[3] === 0x38 && (bytes[4] === 0x37 || bytes[4] === 0x39) &&
      bytes[5] === 0x61
    ) {
      return 'image/gif';
    }
  }
  if (bytes.length >= 12) {
    // RIFF....WEBP
    if (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
  }
  const lower = (fallbackType || '').toLowerCase();
  if (lower === 'image/gif' || lower === 'image/webp') return lower;
  return null;
}

/**
 * Normalizes GIF/WebP frame delay to match browser behavior:
 * missing / 0 / <=10ms delays become 100ms (0.1s), preserving 20ms+ (up to 50fps).
 */
function normalizeFrameDurationSec(durSec) {
  if (!isFinite(durSec) || durSec <= 0.011) return 0.1;
  return durSec;
}

/**
 * Computes scaled target dimensions when a huge multi-frame GIF would exceed
 * our memory budget.
 */
function computeTargetSize(srcW, srcH, frameCount) {
  const totalPixels = srcW * srcH * Math.max(1, frameCount);
  if (totalPixels <= MAX_TOTAL_PIXELS) {
    return { targetW: srcW, targetH: srcH, resized: false };
  }
  const scale = Math.sqrt(MAX_TOTAL_PIXELS / totalPixels);
  return {
    targetW: Math.max(64, Math.round(srcW * scale)),
    targetH: Math.max(64, Math.round(srcH * scale)),
    resized: true,
  };
}

/**
 * Native WebCodecs ImageDecoder path (Chrome, Edge, Opera, modern Firefox).
 * Supports animated GIF and animated WebP with native speed & spec accuracy.
 */
async function decodeWithImageDecoder(buffer, mimeType) {
  if (typeof window === 'undefined' || typeof window.ImageDecoder === 'undefined') {
    return null;
  }

  let supported;
  try {
    supported = await window.ImageDecoder.isTypeSupported(mimeType);
  } catch {
    supported = false;
  }
  if (!supported) return null;

  const decoder = new window.ImageDecoder({ data: buffer, type: mimeType });
  try {
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    if (!track) return null;

    const frameCount = track.frameCount || 0;
    if (frameCount <= 1) {
      return { isAnimated: false, frames: [], totalDuration: 0, width: 0, height: 0, frameCount };
    }

    const firstResult = await decoder.decode({ frameIndex: 0 });
    const srcW = firstResult.image.displayWidth || firstResult.image.codedWidth;
    const srcH = firstResult.image.displayHeight || firstResult.image.codedHeight;
    const { targetW, targetH, resized } = computeTargetSize(srcW, srcH, frameCount);
    const bitmapOpts = resized
      ? { resizeWidth: targetW, resizeHeight: targetH, resizeQuality: 'medium' }
      : undefined;

    const frames = [];
    let currentTime = 0;

    const pushVideoFrame = async (videoFrame) => {
      try {
        const durSec = normalizeFrameDurationSec((videoFrame.duration || 0) / 1_000_000);
        const bitmap = bitmapOpts
          ? await createImageBitmap(videoFrame, bitmapOpts)
          : await createImageBitmap(videoFrame);
        frames.push({
          bitmap,
          startTime: currentTime,
          endTime: currentTime + durSec,
          duration: durSec,
        });
        currentTime += durSec;
      } finally {
        videoFrame.close();
      }
    };

    await pushVideoFrame(firstResult.image);

    for (let i = 1; i < frameCount; i++) {
      try {
        const res = await decoder.decode({ frameIndex: i });
        await pushVideoFrame(res.image);
      } catch (frameErr) {
        // Tolerate truncated trailing frames in malformed GIFs
        if (frames.length >= 2) break;
        throw frameErr;
      }
    }

    return {
      isAnimated: frames.length > 1,
      frames,
      totalDuration: currentTime,
      width: targetW,
      height: targetH,
      frameCount: frames.length,
    };
  } finally {
    try {
      decoder.close();
    } catch {
      // ignore close errors
    }
  }
}

// ── Pure-JS GIF87a / GIF89a Fallback Decoder ──────────────────────────────────

function lzwDecode(minCodeSize, data, pixelCount) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  const prefix = new Int16Array(4096);
  const suffix = new Uint8Array(4096);
  const pixelStack = new Uint8Array(4097);
  const output = new Uint8Array(pixelCount);

  let codeSize = minCodeSize + 1;
  let codeMask = (1 << codeSize) - 1;
  let available = clearCode + 2;
  let oldCode = -1;
  let first = 0;
  let outPos = 0;

  let bitPos = 0;
  const totalBits = data.length * 8;

  const readCode = (size) => {
    if (bitPos + size > totalBits) return -1;
    let val = 0;
    for (let i = 0; i < size; i++) {
      const byteIdx = bitPos >> 3;
      const bitIdx = bitPos & 7;
      if (data[byteIdx] & (1 << bitIdx)) {
        val |= 1 << i;
      }
      bitPos++;
    }
    return val;
  };

  while (outPos < pixelCount) {
    let code = readCode(codeSize);
    if (code < 0 || code === eoiCode) break;

    if (code === clearCode) {
      codeSize = minCodeSize + 1;
      codeMask = (1 << codeSize) - 1;
      available = clearCode + 2;
      oldCode = -1;
      continue;
    }

    if (oldCode === -1) {
      if (code >= clearCode) break;
      output[outPos++] = code;
      oldCode = code;
      first = code;
      continue;
    }

    const inCode = code;
    let top = 0;

    if (code >= available) {
      if (code > available) break;
      pixelStack[top++] = first;
      code = oldCode;
    }

    while (code >= clearCode) {
      pixelStack[top++] = suffix[code];
      code = prefix[code];
      if (top >= 4096) break;
    }

    first = code & 0xff;
    pixelStack[top++] = first;

    if (available < 4096) {
      prefix[available] = oldCode;
      suffix[available] = first;
      available++;
      if ((available & codeMask) === 0 && available < 4096) {
        codeSize++;
        codeMask = (1 << codeSize) - 1;
      }
    }

    oldCode = inCode;

    while (top > 0 && outPos < pixelCount) {
      output[outPos++] = pixelStack[--top];
    }
  }

  return output;
}

function parseGifRawFrames(bytes) {
  if (bytes.length < 13) return null;
  let pos = 6; // skip GIF87a/GIF89a

  const width = bytes[pos] | (bytes[pos + 1] << 8);
  const height = bytes[pos + 2] | (bytes[pos + 3] << 8);
  const packed = bytes[pos + 4];
  pos += 7; // width(2) + height(2) + packed(1) + bgIndex(1) + aspect(1)

  if (!width || !height) return null;

  let gct = null;
  if (packed & 0x80) {
    const gctSize = 1 << ((packed & 0x07) + 1);
    const byteLen = gctSize * 3;
    gct = bytes.subarray(pos, pos + byteLen);
    pos += byteLen;
  }

  const rawFrames = [];
  let gce = { disposal: 0, delayCs: 10, hasTransparency: false, transparentIndex: -1 };

  const skipSubBlocks = () => {
    while (pos < bytes.length) {
      const len = bytes[pos++];
      if (len === 0) break;
      pos += len;
    }
  };

  while (pos < bytes.length) {
    const blockId = bytes[pos++];
    if (blockId === 0x3b) break; // Trailer

    if (blockId === 0x21) {
      // Extension block
      const label = bytes[pos++];
      if (label === 0xf9 && pos + 5 < bytes.length) {
        const blockSize = bytes[pos++];
        if (blockSize === 4) {
          const gcePacked = bytes[pos++];
          const delayCs = bytes[pos] | (bytes[pos + 1] << 8);
          pos += 2;
          const transparentIndex = bytes[pos++];
          gce = {
            disposal: (gcePacked >> 2) & 0x07,
            delayCs,
            hasTransparency: (gcePacked & 0x01) !== 0,
            transparentIndex,
          };
          pos++; // block terminator 0x00
        } else {
          pos += blockSize;
          skipSubBlocks();
        }
      } else {
        skipSubBlocks();
      }
    } else if (blockId === 0x2c) {
      // Image Descriptor
      if (pos + 9 > bytes.length) break;
      const left = bytes[pos] | (bytes[pos + 1] << 8);
      const top = bytes[pos + 2] | (bytes[pos + 3] << 8);
      const fw = bytes[pos + 4] | (bytes[pos + 5] << 8);
      const fh = bytes[pos + 6] | (bytes[pos + 7] << 8);
      const imgPacked = bytes[pos + 8];
      pos += 9;

      let lct = null;
      if (imgPacked & 0x80) {
        const lctSize = 1 << ((imgPacked & 0x07) + 1);
        const byteLen = lctSize * 3;
        lct = bytes.subarray(pos, pos + byteLen);
        pos += byteLen;
      }

      const interlaced = (imgPacked & 0x40) !== 0;
      const minCodeSize = bytes[pos++];

      // Collect LZW sub-blocks
      const chunks = [];
      let totalLen = 0;
      while (pos < bytes.length) {
        const subLen = bytes[pos++];
        if (subLen === 0) break;
        const end = Math.min(pos + subLen, bytes.length);
        chunks.push(bytes.subarray(pos, end));
        totalLen += end - pos;
        pos = end;
      }

      const lzwData = new Uint8Array(totalLen);
      let offset = 0;
      for (const ch of chunks) {
        lzwData.set(ch, offset);
        offset += ch.length;
      }

      rawFrames.push({
        left,
        top,
        fw,
        fh,
        interlaced,
        colorTable: lct || gct,
        minCodeSize,
        lzwData,
        ...gce,
      });

      // Reset GCE for next frame
      gce = { disposal: 0, delayCs: 10, hasTransparency: false, transparentIndex: -1 };
    } else if (blockId === 0x00) {
      // Stray padding byte
      continue;
    } else {
      break;
    }
  }

  return { width, height, rawFrames };
}

async function decodeGifPureJS(bytes) {
  const parsed = parseGifRawFrames(bytes);
  if (!parsed || parsed.rawFrames.length <= 1) {
    return { isAnimated: false, frames: [], totalDuration: 0, width: 0, height: 0, frameCount: parsed?.rawFrames?.length || 0 };
  }

  const { width, height, rawFrames } = parsed;
  const { targetW, targetH, resized } = computeTargetSize(width, height, rawFrames.length);

  const compCanvas = document.createElement('canvas');
  compCanvas.width = width;
  compCanvas.height = height;
  const compCtx = compCanvas.getContext('2d');
  const compImageData = compCtx.createImageData(width, height);
  const compPixels = compImageData.data;

  const INTERLACE_OFFSETS = [0, 4, 2, 1];
  const INTERLACE_STEPS = [8, 8, 4, 2];

  const frames = [];
  let currentTime = 0;

  for (const rf of rawFrames) {
    const {
      left, top, fw, fh, interlaced, colorTable, minCodeSize, lzwData,
      disposal, delayCs, hasTransparency, transparentIndex,
    } = rf;

    let prevPixels = null;
    if (disposal === 3) {
      prevPixels = new Uint8ClampedArray(compPixels);
    }

    if (colorTable && fw > 0 && fh > 0 && minCodeSize >= 2 && minCodeSize <= 8) {
      const indices = lzwDecode(minCodeSize, lzwData, fw * fh);

      const writeRow = (srcY, destY) => {
        const py = top + destY;
        if (py < 0 || py >= height) return;
        const srcRowOffset = srcY * fw;
        const dstRowOffset = py * width;
        for (let x = 0; x < fw; x++) {
          const px = left + x;
          if (px < 0 || px >= width) continue;
          const colorIdx = indices[srcRowOffset + x];
          if (hasTransparency && colorIdx === transparentIndex) continue;
          const ctOff = colorIdx * 3;
          if (ctOff + 2 >= colorTable.length) continue;
          const dstOff = (dstRowOffset + px) * 4;
          compPixels[dstOff] = colorTable[ctOff];
          compPixels[dstOff + 1] = colorTable[ctOff + 1];
          compPixels[dstOff + 2] = colorTable[ctOff + 2];
          compPixels[dstOff + 3] = 255;
        }
      };

      if (interlaced) {
        let srcY = 0;
        for (let pass = 0; pass < 4; pass++) {
          for (let destY = INTERLACE_OFFSETS[pass]; destY < fh; destY += INTERLACE_STEPS[pass]) {
            writeRow(srcY++, destY);
          }
        }
      } else {
        for (let y = 0; y < fh; y++) {
          writeRow(y, y);
        }
      }
    }

    compCtx.putImageData(compImageData, 0, 0);

    let bitmap;
    if (typeof createImageBitmap === 'function') {
      bitmap = resized
        ? await createImageBitmap(compCanvas, { resizeWidth: targetW, resizeHeight: targetH, resizeQuality: 'medium' })
        : await createImageBitmap(compCanvas);
    } else {
      const frameCanvas = document.createElement('canvas');
      frameCanvas.width = targetW;
      frameCanvas.height = targetH;
      frameCanvas.getContext('2d').drawImage(compCanvas, 0, 0, targetW, targetH);
      bitmap = frameCanvas;
    }

    const durSec = normalizeFrameDurationSec(delayCs / 100);
    frames.push({
      bitmap,
      startTime: currentTime,
      endTime: currentTime + durSec,
      duration: durSec,
    });
    currentTime += durSec;

    // Post-frame disposal
    if (disposal === 2) {
      const x0 = Math.max(0, left);
      const y0 = Math.max(0, top);
      const x1 = Math.min(width, left + fw);
      const y1 = Math.min(height, top + fh);
      for (let py = y0; py < y1; py++) {
        let dstOff = (py * width + x0) * 4;
        for (let px = x0; px < x1; px++) {
          compPixels[dstOff] = 0;
          compPixels[dstOff + 1] = 0;
          compPixels[dstOff + 2] = 0;
          compPixels[dstOff + 3] = 0;
          dstOff += 4;
        }
      }
    } else if (disposal === 3 && prevPixels) {
      compPixels.set(prevPixels);
    }
  }

  return {
    isAnimated: frames.length > 1,
    frames,
    totalDuration: currentTime,
    width: targetW,
    height: targetH,
    frameCount: frames.length,
  };
}

/**
 * Decodes an animated image (GIF or animated WebP) from a File or Blob.
 * Returns { isAnimated, frames, totalDuration, width, height, frameCount } or null.
 */
export async function decodeAnimatedImage(fileOrBlob) {
  if (!fileOrBlob) return null;
  const buffer = await fileOrBlob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const mimeType = sniffAnimatedMimeType(bytes, fileOrBlob.type);
  if (!mimeType) return null;

  try {
    const nativeResult = await decodeWithImageDecoder(buffer, mimeType);
    if (nativeResult) return nativeResult;
  } catch (err) {
    console.warn('[animatedImage] ImageDecoder failed, trying JS fallback:', err);
  }

  if (mimeType === 'image/gif') {
    try {
      return await decodeGifPureJS(bytes);
    } catch (err) {
      console.warn('[animatedImage] Pure-JS GIF decode failed:', err);
    }
  }

  return null;
}

/**
 * Picks the exact decoded frame (ImageBitmap / Canvas) for timestamp curTime.
 * Automatically loops when loop === true and curTime exceeds totalDuration.
 */
export function getAnimatedFrameAtTime(animated, curTime, loop = true) {
  if (!animated || !animated.frames || animated.frames.length === 0) return null;
  const { frames, totalDuration } = animated;
  if (frames.length === 1 || totalDuration <= 0) return frames[0].bitmap;

  let t = Number.isFinite(curTime) ? curTime : 0;
  if (t < 0) t = 0;
  if (loop) {
    t = t % totalDuration;
  } else if (t >= totalDuration) {
    return frames[frames.length - 1].bitmap;
  }

  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (t < frames[mid].endTime) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  return frames[lo].bitmap;
}

/**
 * Releases all ImageBitmap GPU resources held by an AnimatedImage object.
 */
export function disposeAnimatedImage(animated) {
  if (!animated || !animated.frames) return;
  for (const frame of animated.frames) {
    if (frame?.bitmap && typeof frame.bitmap.close === 'function') {
      frame.bitmap.close();
    }
  }
  animated.frames = [];
}
