/**
 * lib/lyricsParser.js
 * Pure functions for parsing raw lyric text into structured data,
 * shared word tokenization (consistent across Timing Editor & Canvas Renderer),
 * and time formatting utilities.
 */

/**
 * Splits raw text (double-newline separated) into an array of block strings.
 * @param {string} text
 * @returns {string[]}
 */
export function parseLyricsText(text) {
  if (!text) return [];
  const blocks = text.split(/\n\s*\n+/);
  return blocks.map((b) => b.trim()).filter(Boolean);
}

/**
 * Parses a single line into styled segments based on highlight rules (e.g. [text]).
 * Shared by both Canvas Renderer and Word-Sync Tokenizer so word indices ALWAYS match 1:1.
 */
export function parseTextSegments(text, baseColor = '#ffffff', rules = [], shouldHighlight = true) {
  if (!text) return [];
  if (!rules || !rules.length) return [{ text, color: baseColor, isSpecial: false }];

  const segments = [];
  let cursor = 0;
  while (cursor < text.length) {
    let matched = false;
    for (const rule of rules) {
      const open = rule.pattern;
      if (!open) continue;
      const close = rule.close || '';
      if (text.startsWith(open, cursor)) {
        const endIdx = close ? text.indexOf(close, cursor + open.length) : -1;
        if (close && endIdx !== -1) {
          segments.push({
            text: text.slice(cursor + open.length, endIdx),
            color: shouldHighlight ? rule.color : baseColor,
            isSpecial: true,
          });
          cursor = endIdx + close.length;
          matched = true;
          break;
        } else if (!close) {
          let end = cursor + open.length;
          while (end < text.length && text[end] !== ' ') end++;
          segments.push({
            text: text.slice(cursor + open.length, end),
            color: shouldHighlight ? rule.color : baseColor,
            isSpecial: true,
          });
          cursor = end;
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      let nextSpecial = text.length;
      for (const rule of rules) {
        if (!rule.pattern) continue;
        const idx = text.indexOf(rule.pattern, cursor);
        if (idx !== -1 && idx < nextSpecial) nextSpecial = idx;
      }
      if (nextSpecial > cursor) {
        segments.push({ text: text.slice(cursor, nextSpecial), color: baseColor, isSpecial: false });
        cursor = nextSpecial;
      } else {
        segments.push({ text: text[cursor], color: baseColor, isSpecial: false });
        cursor++;
      }
    }
  }
  return segments;
}

/**
 * Extracts flat list of words across all sub-lines of a lyric block.
 * Each entry: `{ wordIndex, subLineIndex, text, isSpecial, specialColor }`.
 * Guaranteed to match the exact word numbering used by `canvasRenderer.js`.
 */
export function extractBlockWords(blockText, rules = []) {
  if (!blockText) return [];
  const subLines = blockText.replace(/\r/g, '').split('\n');
  const words = [];
  let wordIndex = 0;

  subLines.forEach((subText, subLineIndex) => {
    const segments = parseTextSegments(subText, '', rules, true);
    segments.forEach((seg) => {
      const tokens = seg.text.match(/\S+/g) || [];
      tokens.forEach((tok) => {
        words.push({
          wordIndex: wordIndex++,
          subLineIndex,
          text: tok,
          isSpecial: seg.isSpecial,
          specialColor: seg.color,
        });
      });
    });
  });

  return words;
}

/**
 * Checks whether a lyric block has at least one valid word-level timestamp.
 */
export function hasValidWordTimings(lyric) {
  if (!lyric || !Array.isArray(lyric.wordTimings) || lyric.wordTimings.length === 0) return false;
  return lyric.wordTimings.some((t) => typeof t === 'number' && Number.isFinite(t) && t >= 0);
}

/**
 * Checks whether a lyric block has any custom per-word scale (!== 1).
 */
export function hasCustomWordScales(lyric) {
  if (!lyric || !Array.isArray(lyric.wordScales) || lyric.wordScales.length === 0) return false;
  return lyric.wordScales.some((s) => typeof s === 'number' && Number.isFinite(s) && s > 0 && Math.abs(s - 1) > 0.005);
}

/**
 * Merges raw text + existing timings/endTimings/wordTimings/wordScales into a lyrics array.
 */
export function buildLyricsFromRaw(
  rawText,
  timings = [],
  endTimings = [],
  prevLyrics = [],
  wordTimingsList = [],
  wordScalesList = []
) {
  const blocks = parseLyricsText(rawText);
  return blocks.map((block, idx) => {
    let t = null;
    let et = null;
    let wt = null;
    let ws = null;
    if (timings[idx] !== undefined) {
      t = timings[idx];
    } else if (prevLyrics[idx]) {
      t = prevLyrics[idx].time;
    }
    if (endTimings[idx] !== undefined) {
      et = endTimings[idx];
    } else if (prevLyrics[idx]) {
      et = prevLyrics[idx].endTime;
    }
    if (Array.isArray(wordTimingsList[idx])) {
      wt = [...wordTimingsList[idx]];
    } else if (Array.isArray(prevLyrics[idx]?.wordTimings)) {
      wt = [...prevLyrics[idx].wordTimings];
    }
    if (Array.isArray(wordScalesList[idx])) {
      ws = [...wordScalesList[idx]];
    } else if (Array.isArray(prevLyrics[idx]?.wordScales)) {
      ws = [...prevLyrics[idx].wordScales];
    }
    return { text: block, time: t, endTime: et, wordTimings: wt, wordScales: ws };
  });
}

/**
 * Finds the first unsynchronised lyric index (time is null/undefined, or 0 on non-first line).
 * @param {Array<{text, time}>} lyrics
 * @returns {number}
 */
export function findFirstUnsyncedIndex(lyrics) {
  for (let i = 0; i < lyrics.length; i++) {
    const t = lyrics[i].time;
    if (t === null || t === undefined || (i > 0 && t === 0)) {
      return i;
    }
  }
  return 0;
}

/**
 * Format seconds → "m:ss" or "m:ss.cc".
 * @param {number|null} seconds
 * @param {boolean} showCentiseconds
 * @returns {string}
 */
export function formatTime(seconds, showCentiseconds = false) {
  if (seconds === null || isNaN(seconds) || seconds === undefined) return '--:--';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  if (showCentiseconds) {
    const c = Math.floor((seconds % 1) * 100);
    return `${m}:${s.toString().padStart(2, '0')}.${c.toString().padStart(2, '0')}`;
  }
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/**
 * Parse a time string (mm:ss, mm:ss.cc, raw seconds) → number.
 * @param {string|number} val
 * @returns {number}
 */
export function parseTimeStr(val) {
  if (val === 'auto' || val === '' || val === undefined || val === null) return 0;
  const str = String(val).trim();
  if (str.toLowerCase() === 'auto') return 0;
  if (str.includes(':')) {
    const parts = str.split(':');
    const m = parseFloat(parts[0]) || 0;
    const s = parseFloat(parts[1]) || 0;
    return m * 60 + s;
  }
  return parseFloat(str) || 0;
}
