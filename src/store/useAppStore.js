import { create } from 'zustand';
import { extractBlockWords } from '../lib/lyricsParser';

export const DEFAULT_SETTINGS = {
  songTitle: 'Tên bài hát',
  songArtist: 'Tên ca sĩ/rapper',
  songChannel: '@annc19324',
  rawLyrics: `[Intro - Lofi Synth Melody]

Chào mừng bạn đến với Lyrics Maker

Nơi thiết kế video karaoke chuyên nghiệp

Tự động đồng bộ và lưu thông số thiết lập

Hỗ trợ nhiều tỷ lệ khung hình 16:9, 9:16, 1:1

Thêm hiệu ứng sương mù và đĩa nhạc trôi nổi

Thử ngay nút xuất video trực tiếp cực kì tiện lợi

[Outro - Âm nhạc nhỏ dần]`,
  audioStart: 0,
  audioEnd: 'auto',
  fadeIn: 1,
  fadeOut: 2,
  volume: 80,
  timings: [0, 6.0, 12.0, 18.0, 24.0, 30.0, 36.0, 42.0],
  endTimings: [],
  wordTimings: [],       // Array<Array<number|null>|null> parallel to lyrics blocks
  wordScales: [],        // Array<Array<number|null>|null> per-word font scale multiplier (0.5..3.0)
  syncMode: 'basic',     // 'basic' | 'karaoke' | 'word'
  karaokeCursorState: 'start', // 'start' | 'end'
  activeRatio: '16:9',
  markKeys: ['Enter', 'Space'],
  previewZoom: 100,
  pips: [], // Array of PIP objects
  visuals: {
    '16:9': {
      bgBlur: 0, lineSpacing: 1.5, subLineSpacing: 1.2, bgFloatEnabled: false, bgFloatSpeed: 1.0, karaokeEnabled: true, transitionEnabled: true,
      transitionSpeed: 0.1, bgOverlayOpacity: 0, mainShape: 'circle', mainSize: 220, highlightFontScale: 1.0,
      mainX: 30, mainY: 50, lyricFontFamily: 'Montserrat', lyricFontSize: 28,
      lyricAlign: 'center', lyricX: 70, lyricY: 50, linesAbove: 0, linesBelow: 'auto',
      floatEnabled: true, floatSpeed: 1.0, fogIntensity: 30, colorLyricBase: '#ffffff',
      colorLyricActive: '#ff2e93', karaokeSpeed: 1.0, lyricZoom: 1.1,
      lyricBoldEnabled: true, lyricGlow: 10, colorLyricGlow: '#ff2e93',
      lyricStrokeWidth: 0, colorLyricStroke: '#000000',
      frameOpacity: 25, frameWidth: 500, frameHeight: 180, colorFrameBg: '#000000',
      mainBorderEnabled: true, mainFullEnabled: false, spinEnabled: true, spinSpeed: 1.0,
      fogSpeed: 0.5, watermarkEnabled: false, watermarkFloatEnabled: false,
      watermarkText: '@annc19324', watermarkX: 50, watermarkY: 50, watermarkFontSize: 18,
      watermarkOpacity: 60, watermarkColor: '#ffffff', watermarkItalic: false,
      watermarkBold: false, watermarkRotate: -15, watermarkLetterSpacing: 2,
      songInfoX: 50, songInfoY: 8, songInfoFontSize: 20, songInfoAlign: 'center',
      pipEnabled: false, pipX: 80, pipY: 80, pipSize: 200, pipShape: 'rectangle', pipBorderRadius: 12,
      pipStartTime: 0, pipEndTime: 0, pipFadeIn: 0.5, pipFadeOut: 0.5,
      scaleEnabled: false, scaleMode: 'beat', scaleIntensity: 8, scaleSpeed: 1.0, scaleSensitivity: 1.0,
      karaokeMode: 'char', // 'char' | 'word'
      lyricBaseColorEnabled: true,
      wordSyncStyle: 'glow-fade', // 'glow-fade' | 'spotlight' | 'karaoke-fill'
      wordFadeDuration: 0.28,     // seconds for gentle glow-in on slow songs
      wordPopScale: 1.06,         // gentle lift/scale for the currently singing word
      wordPopMode: 'bounce',      // 'bounce' (trở về cỡ cũ) | 'hold' (duy trì cỡ to)
      wordPopSpacing: 10,         // extra left/right px gap when active word enlarges
      wordSpacing: 0,             // extra px gap between all words in Word-Sync lines
    },
    '9:16': {
      bgBlur: 0, lineSpacing: 1.5, subLineSpacing: 1.2, bgFloatEnabled: false, bgFloatSpeed: 1.0, karaokeEnabled: true, transitionEnabled: true,
      transitionSpeed: 0.1, bgOverlayOpacity: 0, mainShape: 'circle', mainSize: 200, highlightFontScale: 1.0,
      mainX: 50, mainY: 30, lyricFontFamily: 'Montserrat', lyricFontSize: 24,
      lyricAlign: 'center', lyricX: 50, lyricY: 70, linesAbove: 0, linesBelow: 'auto',
      floatEnabled: true, floatSpeed: 1.2, fogIntensity: 40, colorLyricBase: '#ffffff',
      colorLyricActive: '#00f0ff', karaokeSpeed: 1.0, lyricZoom: 1.15,
      lyricBoldEnabled: true, lyricGlow: 12, colorLyricGlow: '#00f0ff',
      lyricStrokeWidth: 0, colorLyricStroke: '#000000',
      frameOpacity: 0, frameWidth: 600, frameHeight: 140, colorFrameBg: '#000000',
      mainBorderEnabled: true, mainFullEnabled: false, spinEnabled: true, spinSpeed: 1.0,
      fogSpeed: 0.5, watermarkEnabled: false, watermarkFloatEnabled: false,
      watermarkText: '@annc19324', watermarkX: 50, watermarkY: 50, watermarkFontSize: 18,
      watermarkOpacity: 60, watermarkColor: '#ffffff', watermarkItalic: false,
      watermarkBold: false, watermarkRotate: -15, watermarkLetterSpacing: 2,
      songInfoX: 50, songInfoY: 8, songInfoFontSize: 20, songInfoAlign: 'center',
      pipEnabled: false, pipX: 50, pipY: 80, pipSize: 180, pipShape: 'rectangle', pipBorderRadius: 12,
      pipStartTime: 0, pipEndTime: 0, pipFadeIn: 0.5, pipFadeOut: 0.5,
      scaleEnabled: false, scaleMode: 'beat', scaleIntensity: 8, scaleSpeed: 1.0, scaleSensitivity: 1.0,
      karaokeMode: 'char',
      lyricBaseColorEnabled: true,
      wordSyncStyle: 'glow-fade',
      wordFadeDuration: 0.28,
      wordPopScale: 1.06,
      wordPopMode: 'bounce',
      wordPopSpacing: 10,
      wordSpacing: 0,
    },
    '1:1': {
      bgBlur: 0, lineSpacing: 1.5, subLineSpacing: 1.2, bgFloatEnabled: false, bgFloatSpeed: 1.0, karaokeEnabled: true, transitionEnabled: true,
      transitionSpeed: 0.1, bgOverlayOpacity: 0, mainShape: 'circle', mainSize: 180, highlightFontScale: 1.0,
      mainX: 50, mainY: 35, lyricFontFamily: 'Montserrat', lyricFontSize: 26,
      lyricAlign: 'center', lyricX: 50, lyricY: 75, linesAbove: 0, linesBelow: 'auto',
      floatEnabled: true, floatSpeed: 1.0, fogIntensity: 25, colorLyricBase: '#ffffff',
      colorLyricActive: '#10b981', karaokeSpeed: 1.0, lyricZoom: 1.1,
      lyricBoldEnabled: true, lyricGlow: 8, colorLyricGlow: '#10b981',
      lyricStrokeWidth: 0, colorLyricStroke: '#000000',
      frameOpacity: 15, frameWidth: 550, frameHeight: 150, colorFrameBg: '#000000',
      mainBorderEnabled: true, mainFullEnabled: false, spinEnabled: true, spinSpeed: 1.0,
      fogSpeed: 0.5, watermarkEnabled: false, watermarkFloatEnabled: false,
      watermarkText: '@annc19324', watermarkX: 50, watermarkY: 50, watermarkFontSize: 18,
      watermarkOpacity: 60, watermarkColor: '#ffffff', watermarkItalic: false,
      watermarkBold: false, watermarkRotate: -15, watermarkLetterSpacing: 2,
      songInfoX: 50, songInfoY: 8, songInfoFontSize: 20, songInfoAlign: 'center',
      pipEnabled: false, pipX: 80, pipY: 80, pipSize: 150, pipShape: 'rectangle', pipBorderRadius: 12,
      pipStartTime: 0, pipEndTime: 0, pipFadeIn: 0.5, pipFadeOut: 0.5,
      scaleEnabled: false, scaleMode: 'beat', scaleIntensity: 8, scaleSpeed: 1.0, scaleSensitivity: 1.0,
      karaokeMode: 'char',
      lyricBaseColorEnabled: true,
      wordSyncStyle: 'glow-fade',
      wordFadeDuration: 0.28,
      wordPopScale: 1.06,
      wordPopMode: 'bounce',
      wordPopSpacing: 10,
      wordSpacing: 0,
    },
  },
  highlightRules: [{ pattern: '[', close: ']', color: '#f59e0b' }],
  activeLeftTab: 'tab-media',
  activeRightTab: 'tab-lyrics-input',
  previewOffset: 0,      // in milliseconds
  exportOffset: 0,       // in milliseconds
  bgMediaType: 'default',   // 'default' | 'image' | 'video' | 'none'
  mainMediaType: 'default', // 'default' | 'image' | 'video' | 'none'
  bgMediaLoop: true,        // auto-loop bg video/GIF when shorter than music
  mainMediaLoop: true,      // auto-loop main video/GIF when shorter than music
  mainBgRemoveEnabled: false,
  mainBgRemoveMode: 'auto', // 'auto' | 'object' | 'person'
  mainBgRemoveThreshold: 0.5,
  mainBgRemoveSoftness: 2,
  exportResolution: '1080p', // '720p' | '1080p' | '1440p'
  exportFps: 60,             // 30 | 60
  exportQuality: 'high',     // 'standard' | 'high' | 'ultra'
};

// ── localStorage helpers ──────────────────────────────────────────────────────
function loadPersistedState() {
  try {
    const globalRaw = localStorage.getItem('lyricsmaker_global');
    const global = globalRaw ? JSON.parse(globalRaw) : {};
    const visuals = { ...DEFAULT_SETTINGS.visuals };
    ['16:9', '9:16', '1:1'].forEach((ratio) => {
      const key = `lyricsmaker_visuals_${ratio.replace(':', '_')}`;
      const raw = localStorage.getItem(key);
      if (raw) visuals[ratio] = { ...DEFAULT_SETTINGS.visuals[ratio], ...JSON.parse(raw) };
    });
    return { ...DEFAULT_SETTINGS, ...global, visuals };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

const GLOBAL_PERSIST_KEYS = [
  'songTitle', 'songArtist', 'songChannel', 'rawLyrics', 'audioStart', 'audioEnd',
  'fadeIn', 'fadeOut', 'volume', 'activeRatio', 'previewZoom', 'timings', 'endTimings', 'wordTimings', 'wordScales',
  'highlightRules', 'markKeys', 'activeLeftTab', 'activeRightTab',
  'previewOffset', 'exportOffset', 'syncMode', 'karaokeCursorState', 'pips',
  'bgMediaType', 'mainMediaType', 'bgMediaLoop', 'mainMediaLoop',
  'mainBgRemoveEnabled', 'mainBgRemoveMode', 'mainBgRemoveThreshold', 'mainBgRemoveSoftness',
  'exportResolution', 'exportFps', 'exportQuality',
];

let pendingGlobalState = null;
let globalPersistTimer = null;
const pendingVisualsMap = new Map();
let visualsPersistTimer = null;

function flushPersistedState() {
  if (globalPersistTimer) {
    clearTimeout(globalPersistTimer);
    globalPersistTimer = null;
  }
  if (pendingGlobalState) {
    try {
      const payload = {};
      for (const k of GLOBAL_PERSIST_KEYS) payload[k] = pendingGlobalState[k];
      localStorage.setItem('lyricsmaker_global', JSON.stringify(payload));
    } catch { /* ignore quota errors */ }
    pendingGlobalState = null;
  }
  if (visualsPersistTimer) {
    clearTimeout(visualsPersistTimer);
    visualsPersistTimer = null;
  }
  if (pendingVisualsMap.size > 0) {
    for (const [ratio, vis] of pendingVisualsMap.entries()) {
      try {
        localStorage.setItem(`lyricsmaker_visuals_${ratio.replace(':', '_')}`, JSON.stringify(vis));
      } catch { /* ignore quota errors */ }
    }
    pendingVisualsMap.clear();
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', flushPersistedState);
  window.addEventListener('pagehide', flushPersistedState);
}

// Debounced persistence prevents synchronous JSON.stringify / localStorage stalls during slider drags & rapid timing clicks
function persistGlobal(state) {
  pendingGlobalState = state;
  if (globalPersistTimer) return;
  globalPersistTimer = setTimeout(() => {
    globalPersistTimer = null;
    if (!pendingGlobalState) return;
    const snap = pendingGlobalState;
    pendingGlobalState = null;
    try {
      const payload = {};
      for (const k of GLOBAL_PERSIST_KEYS) payload[k] = snap[k];
      localStorage.setItem('lyricsmaker_global', JSON.stringify(payload));
    } catch { /* ignore quota errors */ }
  }, 250);
}

function persistVisuals(ratio, visuals) {
  pendingVisualsMap.set(ratio, visuals);
  if (visualsPersistTimer) return;
  visualsPersistTimer = setTimeout(() => {
    visualsPersistTimer = null;
    for (const [r, vis] of pendingVisualsMap.entries()) {
      try {
        localStorage.setItem(`lyricsmaker_visuals_${r.replace(':', '_')}`, JSON.stringify(vis));
      } catch { /* ignore quota errors */ }
    }
    pendingVisualsMap.clear();
  }, 250);
}

// ── Store ─────────────────────────────────────────────────────────────────────
const useAppStore = create((set, get) => ({
  // ---- state ----
  ...loadPersistedState(),
  lyrics: [],            // [{ text, time, endTime, wordTimings }]
  syncCursorIndex: 0,
  syncWordIndex: 0,
  timeFormatMMSS: true,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  debugMode: false,      // canvas debug overlay
  mediaInfo: {
    audio: 'Đang dùng nhạc demo mặc định',
    bgImage: 'Mặc định: Gradient tối',
    bgVideo: 'Chưa có video nền',
    mainImage: 'Mặc định: Đĩa Vinyl',
    mainVideo: 'Chưa có video chính',
    hasMainVideo: false,
    hasBgVideo: false,
    mainIsAnimated: false,
    bgIsAnimated: false,
  },
  bgRemoveState: {
    status: 'idle', // 'idle' | 'loading' | 'processing' | 'ready' | 'error'
    progress: 0,
    message: '',
    hasImageCutout: false,
    hasGifCutout: false,
    hasVideoCutout: false,
    mpReady: false,
    error: '',
  },
  pipMediaInfo: {},      // { [pipId]: { imageName, videoName, hasVideo, isAnimated } }
  pipBgRemoveStates: {}, // { [pipId]: { status, progress, message, hasImageCutout, hasGifCutout, hasVideoCutout, mpReady, error } }

  // ---- actions ----
  setMediaInfo(partial) {
    set((s) => ({ mediaInfo: { ...s.mediaInfo, ...partial } }));
  },

  setBgRemoveState(partial) {
    set((s) => ({ bgRemoveState: { ...s.bgRemoveState, ...partial } }));
  },

  setPipMediaInfo(pipId, partial) {
    set((s) => ({
      pipMediaInfo: {
        ...s.pipMediaInfo,
        [pipId]: {
          imageName: 'Chưa có ảnh/GIF',
          videoName: 'Chưa có video PIP',
          hasVideo: false,
          isAnimated: false,
          ...(s.pipMediaInfo[pipId] || {}),
          ...partial,
        },
      },
    }));
  },

  setPipBgRemoveState(pipId, partial) {
    set((s) => ({
      pipBgRemoveStates: {
        ...s.pipBgRemoveStates,
        [pipId]: {
          status: 'idle',
          progress: 0,
          message: '',
          hasImageCutout: false,
          hasGifCutout: false,
          hasVideoCutout: false,
          mpReady: false,
          error: '',
          ...(s.pipBgRemoveStates[pipId] || {}),
          ...partial,
        },
      },
    }));
  },

  clearPipRuntimeState(pipId) {
    set((s) => {
      const nextInfo = { ...s.pipMediaInfo };
      const nextBg = { ...s.pipBgRemoveStates };
      delete nextInfo[pipId];
      delete nextBg[pipId];
      return { pipMediaInfo: nextInfo, pipBgRemoveStates: nextBg };
    });
  },

  set(partial) {
    set(partial);
    const next = { ...get(), ...partial };
    persistGlobal(next);
  },

  setVisual(key, value) {
    const ratio = get().activeRatio;
    const visuals = {
      ...get().visuals,
      [ratio]: { ...get().visuals[ratio], [key]: value },
    };
    set({ visuals });
    persistVisuals(ratio, visuals[ratio]);
  },

  setVisuals(partial) {
    const ratio = get().activeRatio;
    const updated = { ...get().visuals[ratio], ...partial };
    const visuals = { ...get().visuals, [ratio]: updated };
    set({ visuals });
    persistVisuals(ratio, updated);
  },

  setActiveRatio(ratio) {
    set({ activeRatio: ratio });
    persistGlobal({ ...get(), activeRatio: ratio });
  },

  updateLyrics(lyrics) {
    const timings = lyrics.map((l) => l.time);
    const endTimings = lyrics.map((l) => l.endTime);
    const wordTimings = lyrics.map((l) => (Array.isArray(l.wordTimings) ? l.wordTimings : null));
    const wordScales = lyrics.map((l) => (Array.isArray(l.wordScales) ? l.wordScales : null));
    set({ lyrics, timings, endTimings, wordTimings, wordScales });
    persistGlobal({ ...get(), timings, endTimings, wordTimings, wordScales });
  },

  setSyncCursor(index, wordIndex = 0) {
    set({ syncCursorIndex: index, syncWordIndex: wordIndex });
  },

  setSyncWordIndex(wordIndex) {
    set({ syncWordIndex: Math.max(0, wordIndex) });
  },

  updateTimingAt(index, time, endTime) {
    const lyrics = [...get().lyrics];
    if (!lyrics[index]) return;
    if (endTime !== undefined) {
      lyrics[index] = { ...lyrics[index], time, endTime };
    } else {
      lyrics[index] = { ...lyrics[index], time };
    }
    const timings = lyrics.map((l) => l.time);
    const endTimings = lyrics.map((l) => l.endTime);
    set({ lyrics, timings, endTimings });
    persistGlobal({ ...get(), timings, endTimings });
  },

  updateWordTimingAt(lineIndex, wordIndex, timeVal) {
    const st = get();
    const lyrics = [...st.lyrics];
    const line = lyrics[lineIndex];
    if (!line) return;

    const words = extractBlockWords(line.text, st.highlightRules);
    const nextWt = Array.isArray(line.wordTimings) ? [...line.wordTimings] : new Array(words.length).fill(null);
    while (nextWt.length < words.length) nextWt.push(null);

    nextWt[wordIndex] = timeVal === null || timeVal === '' || isNaN(timeVal) ? null : timeVal;

    // Keep line start time aligned when editing word 0 if line time was unset/0
    let nextLineTime = line.time;
    if (wordIndex === 0 && typeof nextWt[0] === 'number' && (nextLineTime === null || nextLineTime === undefined || (lineIndex > 0 && nextLineTime === 0))) {
      nextLineTime = nextWt[0];
    }

    lyrics[lineIndex] = { ...line, time: nextLineTime, wordTimings: nextWt };
    const timings = lyrics.map((l) => l.time);
    const wordTimings = lyrics.map((l) => (Array.isArray(l.wordTimings) ? l.wordTimings : null));
    set({ lyrics, timings, wordTimings });
    persistGlobal({ ...get(), timings, wordTimings });
  },

  clearWordTimingsAt(lineIndex) {
    const lyrics = [...get().lyrics];
    if (!lyrics[lineIndex]) return;
    lyrics[lineIndex] = { ...lyrics[lineIndex], wordTimings: null, wordScales: null };
    const wordTimings = lyrics.map((l) => (Array.isArray(l.wordTimings) ? l.wordTimings : null));
    const wordScales = lyrics.map((l) => (Array.isArray(l.wordScales) ? l.wordScales : null));
    set({ lyrics, wordTimings, wordScales, syncWordIndex: 0 });
    persistGlobal({ ...get(), wordTimings, wordScales });
  },

  updateWordScaleAt(lineIndex, wordIndex, scaleVal) {
    const st = get();
    const lyrics = [...st.lyrics];
    const line = lyrics[lineIndex];
    if (!line) return;

    const words = extractBlockWords(line.text, st.highlightRules);
    const nextWs = Array.isArray(line.wordScales) ? [...line.wordScales] : new Array(words.length).fill(null);
    while (nextWs.length < words.length) nextWs.push(null);

    if (scaleVal === null || scaleVal === undefined || isNaN(scaleVal) || Math.abs(scaleVal - 1) < 0.005) {
      nextWs[wordIndex] = null;
    } else {
      nextWs[wordIndex] = Math.max(0.5, Math.min(3.0, Number(scaleVal)));
    }

    const hasAny = nextWs.some((v) => typeof v === 'number' && Math.abs(v - 1) >= 0.005);
    lyrics[lineIndex] = { ...line, wordScales: hasAny ? nextWs : null };
    const wordScales = lyrics.map((l) => (Array.isArray(l.wordScales) ? l.wordScales : null));
    set({ lyrics, wordScales });
    persistGlobal({ ...get(), wordScales });
  },

  autoDistributeWordsAt(lineIndex, audioDuration = 60) {
    const st = get();
    const lyrics = [...st.lyrics];
    const line = lyrics[lineIndex];
    if (!line) return false;
    const words = extractBlockWords(line.text, st.highlightRules);
    if (words.length === 0) return false;

    const tStart = (typeof line.time === 'number' && Number.isFinite(line.time)) ? line.time : 0;
    let tEnd;
    if (typeof line.endTime === 'number' && line.endTime > tStart) {
      tEnd = line.endTime;
    } else if (lineIndex < lyrics.length - 1 && typeof lyrics[lineIndex + 1].time === 'number' && lyrics[lineIndex + 1].time > tStart) {
      tEnd = lyrics[lineIndex + 1].time;
    } else {
      tEnd = Math.max(tStart + words.length * 0.6, audioDuration);
    }

    const span = Math.max(0.2, tEnd - tStart);
    const step = span / words.length;
    const nextWt = words.map((_, i) => Number((tStart + i * step).toFixed(3)));
    lyrics[lineIndex] = { ...line, wordTimings: nextWt };
    const wordTimings = lyrics.map((l) => (Array.isArray(l.wordTimings) ? l.wordTimings : null));
    set({ lyrics, wordTimings });
    persistGlobal({ ...get(), wordTimings });
    return true;
  },

  stepBackWordSync() {
    const st = get();
    if (!st.lyrics.length) return null;
    let lineIdx = Math.max(0, Math.min(st.syncCursorIndex, st.lyrics.length - 1));
    let wordIdx = st.syncWordIndex || 0;

    if (wordIdx > 0) {
      wordIdx -= 1;
    } else if (lineIdx > 0) {
      lineIdx -= 1;
      const prevWords = extractBlockWords(st.lyrics[lineIdx].text, st.highlightRules);
      wordIdx = Math.max(0, prevWords.length - 1);
    }

    set({ syncCursorIndex: lineIdx, syncWordIndex: wordIdx });
    const targetWords = extractBlockWords(st.lyrics[lineIdx]?.text, st.highlightRules);
    return { lineIdx, wordIdx, wordText: targetWords[wordIdx]?.text || '' };
  },

  // Single atomic update when pressing Enter / clicking "Đánh Dấu" (1 render, 0 sync disk I/O)
  markTimingAt(cur) {
    const st = get();
    if (!st.lyrics.length) return null;
    const idx = Math.max(0, Math.min(st.syncCursorIndex, st.lyrics.length - 1));
    const updated = [...st.lyrics];
    let nextCursor = idx;
    let nextWordIdx = st.syncWordIndex || 0;
    let nextKaraokeState = st.karaokeCursorState;
    let toastMsg;
    let toastMs = 1000;

    if (st.syncMode === 'word') {
      const line = updated[idx];
      const words = extractBlockWords(line.text, st.highlightRules);
      if (words.length === 0) {
        if (idx < updated.length - 1) { nextCursor = idx + 1; nextWordIdx = 0; }
        set({ syncCursorIndex: nextCursor, syncWordIndex: nextWordIdx });
        return null;
      }

      const wIdx = Math.max(0, Math.min(nextWordIdx, words.length - 1));
      const nextWt = Array.isArray(line.wordTimings) ? [...line.wordTimings] : new Array(words.length).fill(null);
      while (nextWt.length < words.length) nextWt.push(null);
      nextWt[wIdx] = cur;

      // Auto-sync line start time on word 0 (or if line time hasn't been marked yet)
      let nextLineTime = line.time;
      if (wIdx === 0 || nextLineTime === null || nextLineTime === undefined || (idx > 0 && nextLineTime === 0)) {
        nextLineTime = wIdx === 0 ? cur : (typeof nextWt[0] === 'number' ? nextWt[0] : cur);
      }

      updated[idx] = { ...line, time: nextLineTime, wordTimings: nextWt };
      const markedWord = words[wIdx]?.text || `#${wIdx + 1}`;

      if (wIdx < words.length - 1) {
        nextWordIdx = wIdx + 1;
      } else if (idx < updated.length - 1) {
        nextCursor = idx + 1;
        nextWordIdx = 0;
      } else {
        nextWordIdx = wIdx;
      }

      toastMsg = `✨ "${markedWord}" (${wIdx + 1}/${words.length}) tại ${cur.toFixed(2)}s`;
      toastMs = 900;
    } else if (st.syncMode === 'karaoke') {
      if (st.karaokeCursorState === 'start') {
        updated[idx] = { ...updated[idx], time: cur, endTime: null };
        nextKaraokeState = 'end';
        toastMsg = `✓ Bắt đầu dòng ${idx + 1} tại ${cur.toFixed(2)}s`;
      } else {
        updated[idx] = { ...updated[idx], endTime: cur };
        nextKaraokeState = 'start';
        if (idx < updated.length - 1) nextCursor = idx + 1;
        toastMsg = `✓ Kết thúc dòng ${idx + 1} tại ${cur.toFixed(2)}s`;
      }
    } else {
      updated[idx] = { ...updated[idx], time: cur };
      if (idx < updated.length - 1) nextCursor = idx + 1;
      toastMsg = `✓ Đánh dấu tại ${cur.toFixed(2)}s`;
      toastMs = 1200;
    }

    const timings = updated.map((l) => l.time);
    const endTimings = updated.map((l) => l.endTime);
    const wordTimings = updated.map((l) => (Array.isArray(l.wordTimings) ? l.wordTimings : null));
    set({
      lyrics: updated,
      timings,
      endTimings,
      wordTimings,
      syncCursorIndex: nextCursor,
      syncWordIndex: nextWordIdx,
      karaokeCursorState: nextKaraokeState,
    });
    persistGlobal({ ...get(), timings, endTimings, wordTimings, karaokeCursorState: nextKaraokeState });
    return { message: toastMsg, duration: toastMs };
  },

  setHighlightRules(rules) {
    set({ highlightRules: rules });
    persistGlobal({ ...get(), highlightRules: rules });
  },

  setMarkKeys(keys) {
    set({ markKeys: keys });
    persistGlobal({ ...get(), markKeys: keys });
  },

  resetToDefaults() {
    pendingGlobalState = null;
    pendingVisualsMap.clear();
    if (globalPersistTimer) { clearTimeout(globalPersistTimer); globalPersistTimer = null; }
    if (visualsPersistTimer) { clearTimeout(visualsPersistTimer); visualsPersistTimer = null; }
    localStorage.clear();
    set({
      ...JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
      lyrics: [],
      syncCursorIndex: 0,
      syncWordIndex: 0,
      pipMediaInfo: {},
      pipBgRemoveStates: {},
    });
  },

  getActiveVisuals() {
    return get().visuals[get().activeRatio];
  },

  addPip(pip) {
    const pips = [...get().pips, pip];
    set({ pips });
    persistGlobal({ ...get(), pips });
  },

  updatePip(id, partial) {
    const pips = get().pips.map((p) => p.id === id ? { ...p, ...partial } : p);
    set({ pips });
    persistGlobal({ ...get(), pips });
  },

  removePip(id) {
    const pips = get().pips.filter((p) => p.id !== id);
    set({ pips });
    persistGlobal({ ...get(), pips });
  },
}));

export default useAppStore;
