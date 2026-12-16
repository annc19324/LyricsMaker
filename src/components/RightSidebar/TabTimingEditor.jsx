/**
 * components/RightSidebar/TabTimingEditor.jsx
 * Timing list editor with Basic, Start-End Karaoke, and Word-Sync ("Nhịp Từng Từ") modes.
 * Memoized rows + in-place input updates keep scrolling and rapid tapping butter-smooth.
 */
import { memo, useEffect, useRef, useCallback, useMemo } from 'react';
import useAppStore from '../../store/useAppStore';
import { formatTime, extractBlockWords } from '../../lib/lyricsParser';
import { resetScrollY } from '../../lib/canvasRenderer';
import { showToast } from '../ui/Toast';

function formatInputValue(val, allowEmpty = false) {
  if (val === null || val === undefined) return allowEmpty ? '' : '0';
  return val === 0 ? '0' : val.toFixed(3);
}

function countTimedWords(wordTimings) {
  if (!Array.isArray(wordTimings)) return 0;
  let count = 0;
  for (let i = 0; i < wordTimings.length; i++) {
    if (typeof wordTimings[i] === 'number' && Number.isFinite(wordTimings[i]) && wordTimings[i] >= 0) {
      count++;
    }
  }
  return count;
}

const WordChipsEditor = memo(function WordChipsEditor({
  lineIdx,
  text,
  wordTimings,
  wordScales,
  syncWordIndex,
  highlightRules,
  onSelectWord,
  onCommitWordTime,
  onStampCurrentWord,
  onChangeWordScale,
}) {
  const words = useMemo(() => extractBlockWords(text, highlightRules), [text, highlightRules]);
  const safeWordIdx = words.length > 0 ? Math.max(0, Math.min(syncWordIndex, words.length - 1)) : 0;
  const activeWord = words[safeWordIdx];
  const activeWordTime = Array.isArray(wordTimings) ? wordTimings[safeWordIdx] : null;
  const activeWordScale = (Array.isArray(wordScales) && typeof wordScales[safeWordIdx] === 'number' && wordScales[safeWordIdx] > 0)
    ? wordScales[safeWordIdx]
    : 1.0;
  const wordTimeInputRef = useRef(null);

  useEffect(() => {
    const el = wordTimeInputRef.current;
    if (el && document.activeElement !== el) {
      el.value = typeof activeWordTime === 'number' && Number.isFinite(activeWordTime)
        ? activeWordTime.toFixed(3)
        : '';
    }
  }, [activeWordTime, safeWordIdx]);

  if (words.length === 0) return null;

  return (
    <div className="word-chips-panel">
      <div className="word-chips-grid">
        {words.map((w) => {
          const wt = Array.isArray(wordTimings) ? wordTimings[w.wordIndex] : null;
          const ws = Array.isArray(wordScales) ? wordScales[w.wordIndex] : null;
          const isTimed = typeof wt === 'number' && Number.isFinite(wt) && wt >= 0;
          const hasScale = typeof ws === 'number' && Number.isFinite(ws) && Math.abs(ws - 1) >= 0.01;
          const isArmed = w.wordIndex === safeWordIdx;
          return (
            <button
              key={w.wordIndex}
              type="button"
              className={`word-chip${isTimed ? ' timed' : ''}${isArmed ? ' armed' : ''}`}
              title={isTimed ? `Từ "${w.text}" — ${wt.toFixed(2)}s${hasScale ? ` • Cỡ ${ws.toFixed(2)}x` : ''} (Click để chọn & tua tới)` : `Chọn từ "${w.text}" để chấm nhịp / chỉnh độ to`}
              onClick={() => onSelectWord(lineIdx, w.wordIndex, isTimed ? wt : null)}
            >
              <span className="word-chip-label">{w.text}</span>
              <span className="word-chip-time">
                {isTimed ? `${wt.toFixed(2)}s` : '--'}
                {hasScale && <span className="word-chip-scale"> {ws.toFixed(1)}x</span>}
              </span>
            </button>
          );
        })}
      </div>

      {activeWord && (
        <>
          <div className="word-fine-tune-row">
            <span className="word-fine-label" title={activeWord.text}>
              Từ &ldquo;{activeWord.text}&rdquo;:
            </span>
            <input
              ref={wordTimeInputRef}
              type="text"
              className="word-time-input"
              placeholder="giây..."
              defaultValue={typeof activeWordTime === 'number' ? activeWordTime.toFixed(3) : ''}
              onBlur={(e) => onCommitWordTime(lineIdx, safeWordIdx, e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }}
            />
            <button
              type="button"
              className="btn btn-secondary btn-small"
              title="Đặt thời gian hiện tại của nhạc cho từ này"
              onClick={() => onStampCurrentWord(lineIdx, safeWordIdx)}
            >
              <i className="fa-solid fa-stopwatch"></i> Gán
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              title="Xóa mốc thời gian của từ này"
              onClick={() => onCommitWordTime(lineIdx, safeWordIdx, '')}
            >
              ×
            </button>
          </div>

          <div className="word-size-row">
            <span className="word-size-label">
              <i className="fa-solid fa-text-height"></i> Độ to từ này:
            </span>
            <input
              id="slider-single-word-scale"
              type="range"
              min="0.5"
              max="3.0"
              step="0.05"
              value={activeWordScale}
              onChange={(e) => onChangeWordScale(lineIdx, safeWordIdx, parseFloat(e.target.value))}
              style={{ flex: 1 }}
            />
            <span className="word-size-val">{activeWordScale.toFixed(2)}x</span>
            {Math.abs(activeWordScale - 1) >= 0.01 && (
              <button
                type="button"
                className="btn btn-secondary btn-small"
                style={{ padding: '2px 6px', fontSize: '10px' }}
                title="Đưa cỡ chữ từ này về 1.0x"
                onClick={() => onChangeWordScale(lineIdx, safeWordIdx, 1.0)}
              >
                1x
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
});

const TimingRow = memo(function TimingRow({
  idx,
  text,
  time,
  endTime,
  wordTimings,
  wordScales,
  isActive,
  syncMode,
  syncWordIndex,
  karaokeCursorState,
  timeFormatMMSS,
  highlightRules,
  onRowClick,
  onTimeCommit,
  onSelectWord,
  onCommitWordTime,
  onStampCurrentWord,
  onChangeWordScale,
}) {
  const startInputRef = useRef(null);
  const endInputRef = useRef(null);

  useEffect(() => {
    const el = startInputRef.current;
    if (el && document.activeElement !== el) {
      el.value = formatInputValue(time, false);
    }
  }, [time]);

  useEffect(() => {
    const el = endInputRef.current;
    if (el && document.activeElement !== el) {
      el.value = formatInputValue(endTime, true);
    }
  }, [endTime]);

  const timedWordCount = countTimedWords(wordTimings);
  const totalWordCount = useMemo(
    () => (timedWordCount > 0 || (syncMode === 'word' && isActive) ? extractBlockWords(text, highlightRules).length : 0),
    [text, highlightRules, timedWordCount, syncMode, isActive]
  );

  return (
    <div
      className={`timing-row-new${isActive ? ' active' : ''}${isActive && syncMode === 'word' ? ' word-expanded' : ''}`}
      data-index={idx}
    >
      <div className="timing-row-main">
        <span className="timing-row-index">
          {idx + 1}
          {syncMode === 'karaoke' && isActive && (
            <span style={{ display: 'block', fontSize: '9px', color: 'var(--color-primary)', marginTop: '2px' }}>
              {karaokeCursorState === 'start' ? 'BẮT ĐẦU' : 'KẾT THÚC'}
            </span>
          )}
          {syncMode === 'word' && isActive && (
            <span style={{ display: 'block', fontSize: '9px', color: 'var(--color-accent)', marginTop: '2px' }}>
              TỪ
            </span>
          )}
        </span>

        <div
          className="timing-row-text-wrap"
          title="Click để chọn làm câu hát hiện tại"
          onClick={() => onRowClick(idx, time)}
        >
          <span className="timing-row-text">{text}</span>
          {timedWordCount > 0 && (
            <span className="word-sync-badge">
              <i className="fa-solid fa-sparkles"></i> {timedWordCount}/{totalWordCount} từ
            </span>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <input
            ref={startInputRef}
            type="text"
            className="timing-row-input"
            title={timeFormatMMSS && time ? `Bắt đầu: ${formatTime(time)}` : 'Thời gian bắt đầu (giây)'}
            placeholder="Bắt đầu"
            defaultValue={formatInputValue(time, false)}
            onBlur={(e) => onTimeCommit(idx, e.target.value, false)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }}
          />

          {syncMode === 'karaoke' && (
            <input
              ref={endInputRef}
              type="text"
              className="timing-row-input"
              title={timeFormatMMSS && endTime ? `Kết thúc: ${formatTime(endTime)}` : 'Thời gian kết thúc (giây)'}
              placeholder="Kết thúc"
              defaultValue={formatInputValue(endTime, true)}
              onBlur={(e) => onTimeCommit(idx, e.target.value, true)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }}
            />
          )}
        </div>
      </div>

      {isActive && syncMode === 'word' && (
        <WordChipsEditor
          lineIdx={idx}
          text={text}
          wordTimings={wordTimings}
          wordScales={wordScales}
          syncWordIndex={syncWordIndex}
          highlightRules={highlightRules}
          onSelectWord={onSelectWord}
          onCommitWordTime={onCommitWordTime}
          onStampCurrentWord={onStampCurrentWord}
          onChangeWordScale={onChangeWordScale}
        />
      )}
    </div>
  );
});

export default function TabTimingEditor({ audioRef, initAudioContext }) {
  const lyrics = useAppStore((s) => s.lyrics);
  const syncCursorIndex = useAppStore((s) => s.syncCursorIndex);
  const syncWordIndex = useAppStore((s) => s.syncWordIndex);
  const markKeys = useAppStore((s) => s.markKeys);
  const timeFormatMMSS = useAppStore((s) => s.timeFormatMMSS);
  const highlightRules = useAppStore((s) => s.highlightRules);
  const setSyncCursor = useAppStore((s) => s.setSyncCursor);
  const setSyncWordIndex = useAppStore((s) => s.setSyncWordIndex);
  const updateTimingAt = useAppStore((s) => s.updateTimingAt);
  const updateWordTimingAt = useAppStore((s) => s.updateWordTimingAt);
  const updateWordScaleAt = useAppStore((s) => s.updateWordScaleAt);
  const clearWordTimingsAt = useAppStore((s) => s.clearWordTimingsAt);
  const autoDistributeWordsAt = useAppStore((s) => s.autoDistributeWordsAt);
  const stepBackWordSync = useAppStore((s) => s.stepBackWordSync);
  const setMarkKeys = useAppStore((s) => s.setMarkKeys);
  const updateLyrics = useAppStore((s) => s.updateLyrics);
  const syncMode = useAppStore((s) => s.syncMode);
  const karaokeCursorState = useAppStore((s) => s.karaokeCursorState);
  const wordPopScale = useAppStore((s) => s.visuals[s.activeRatio]?.wordPopScale ?? 1.06);
  const wordPopMode = useAppStore((s) => s.visuals[s.activeRatio]?.wordPopMode || 'bounce');
  const wordPopSpacing = useAppStore((s) => s.visuals[s.activeRatio]?.wordPopSpacing ?? 10);
  const wordSpacing = useAppStore((s) => s.visuals[s.activeRatio]?.wordSpacing ?? 0);
  const setVisual = useAppStore((s) => s.setVisual);
  const set = useAppStore((s) => s.set);

  // Scroll active row into view only when genuinely outside container viewport
  const listRef = useRef(null);
  useEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const active = container.querySelector(`.timing-row-new[data-index="${syncCursorIndex}"]`);
    if (!active) return;
    const cTop = container.scrollTop;
    const cBottom = cTop + container.clientHeight;
    const rTop = active.offsetTop;
    const rBottom = rTop + active.offsetHeight;
    if (rTop < cTop) {
      container.scrollTop = Math.max(0, rTop - 12);
    } else if (rBottom > cBottom) {
      container.scrollTop = rBottom - container.clientHeight + 12;
    }
  }, [syncCursorIndex]);

  const activeLine = lyrics[syncCursorIndex];
  const activeLineWords = useMemo(
    () => (syncMode === 'word' && activeLine ? extractBlockWords(activeLine.text, highlightRules) : []),
    [syncMode, activeLine, highlightRules]
  );
  const armedWord = activeLineWords[Math.min(syncWordIndex, Math.max(0, activeLineWords.length - 1))];

  const handleSort = () => {
    const sorted = [...lyrics].sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
    updateLyrics(sorted);
  };

  const handleClearTimings = () => {
    const cleared = lyrics.map((l) => ({ ...l, time: 0, endTime: null, wordTimings: null, wordScales: null }));
    updateLyrics(cleared);
    setSyncCursor(0, 0);
    set({ karaokeCursorState: 'start' });

    if (audioRef && audioRef.current) {
      const state = useAppStore.getState();
      const offset = (state.previewOffset || 0) / 1000;
      const start = parseFloat(state.audioStart) || 0;
      audioRef.current.currentTime = start - offset;

      if (audioRef.current.paused) {
        const playBtn = document.querySelector('.play-btn');
        if (playBtn) playBtn.click();
      }
    }
  };

  const handleTimeCommit = useCallback((idx, raw, isEnd = false) => {
    const val = raw.trim().replace(',', '.');
    const time = val === '' || isNaN(parseFloat(val)) ? 0 : parseFloat(val);
    const line = useAppStore.getState().lyrics[idx];
    if (!line) return;
    if (isEnd) {
      if (line.endTime === time) return;
      updateTimingAt(idx, line.time, time);
    } else {
      if (line.time === time) return;
      updateTimingAt(idx, time, line.endTime);
    }
  }, [updateTimingAt]);

  const handleRowClick = useCallback((idx, time) => {
    setSyncCursor(idx, 0);
    if (time !== null && time > 0) {
      initAudioContext();
      if (audioRef.current) audioRef.current.currentTime = time;
      resetScrollY();
    }
  }, [setSyncCursor, initAudioContext, audioRef]);

  const handleSelectWord = useCallback((lineIdx, wordIdx, wordTime) => {
    setSyncCursor(lineIdx, wordIdx);
    if (typeof wordTime === 'number' && Number.isFinite(wordTime) && wordTime >= 0) {
      initAudioContext();
      if (audioRef.current) {
        const offset = (useAppStore.getState().previewOffset || 0) / 1000;
        audioRef.current.currentTime = Math.max(0, wordTime - offset);
      }
    }
  }, [setSyncCursor, initAudioContext, audioRef]);

  const handleCommitWordTime = useCallback((lineIdx, wordIdx, raw) => {
    const trimmed = String(raw || '').trim().replace(',', '.');
    if (trimmed === '') {
      updateWordTimingAt(lineIdx, wordIdx, null);
      return;
    }
    const parsed = parseFloat(trimmed);
    if (!isNaN(parsed) && parsed >= 0) {
      updateWordTimingAt(lineIdx, wordIdx, parsed);
    }
  }, [updateWordTimingAt]);

  const handleStampCurrentWord = useCallback((lineIdx, wordIdx) => {
    initAudioContext();
    const audio = audioRef.current;
    if (!audio) return;
    const offset = (useAppStore.getState().previewOffset || 0) / 1000;
    const cur = Math.max(0, audio.currentTime + offset);
    updateWordTimingAt(lineIdx, wordIdx, cur);
    const words = extractBlockWords(useAppStore.getState().lyrics[lineIdx]?.text, useAppStore.getState().highlightRules);
    if (wordIdx < words.length - 1) {
      setSyncWordIndex(wordIdx + 1);
    }
    showToast(`✨ Gán "${words[wordIdx]?.text || ''}" = ${cur.toFixed(2)}s`, 'success', 900);
  }, [initAudioContext, audioRef, updateWordTimingAt, setSyncWordIndex]);

  const handleChangeWordScale = useCallback((lineIdx, wordIdx, scaleVal) => {
    updateWordScaleAt(lineIdx, wordIdx, scaleVal);
  }, [updateWordScaleAt]);

  const handleStepBackWord = () => {
    const prev = stepBackWordSync();
    if (prev?.wordText) {
      showToast(`↩ Lùi về từ "${prev.wordText}" (câu ${prev.lineIdx + 1})`, 'info', 900);
    }
  };

  const handleAutoDistribute = () => {
    const ok = autoDistributeWordsAt(syncCursorIndex, audioRef.current?.duration || 60);
    if (ok) {
      showToast(`⚡ Đã chia đều nhịp từ cho câu ${syncCursorIndex + 1} — click từng từ để tinh chỉnh!`, 'success', 2000);
    }
  };

  const handleClearLineWords = () => {
    clearWordTimingsAt(syncCursorIndex);
    showToast(`Đã xóa nhịp từng từ của câu ${syncCursorIndex + 1}.`, 'info', 1400);
  };

  const addHotkey = () => {
    const key = prompt('Nhập phím (vd: Enter, Space, KeyA, Digit1, ...)');
    if (key && !markKeys.includes(key)) setMarkKeys([...markKeys, key]);
  };
  const removeHotkey = (key) => setMarkKeys(markKeys.filter((k) => k !== key));

  if (lyrics.length === 0) {
    return (
      <div className="tab-panel active" id="tab-timing-editor">
        <div className="panel-section flex-column-expand">
          <div className="timings-list-wrapper">
            <div className="empty-timings-state">
              <i className="fa-solid fa-hourglass-empty"></i>
              <p>Chưa có dữ liệu lyrics. Nhấn tab <strong>Nhập Lyrics</strong> để bắt đầu.</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="tab-panel active" id="tab-timing-editor">
      <div className="panel-section flex-column-expand">
        <div className="section-header-row">
          <h3><i className="fa-solid fa-clock-rotate-left"></i> Chỉnh Sửa Thời Gian</h3>
          <button id="btn-toggle-time-format" className="btn btn-small"
            onClick={() => set({ timeFormatMMSS: !timeFormatMMSS })}>
            <i className="fa-solid fa-clock"></i> <span>{timeFormatMMSS ? 'Dạng 0:00' : 'Dạng số'}</span>
          </button>
        </div>
        <div className="timing-actions-row">
          <button id="btn-sort-timings" className="btn btn-secondary" onClick={handleSort}>Sắp xếp</button>
          <button id="btn-clear-timings" className="btn btn-secondary" onClick={handleClearTimings}>Xóa tất cả</button>
        </div>

        {/* 3-Mode Sync Selector: Cơ bản | Đầu-Cuối | Nhịp Từng Từ */}
        <div className="media-type-selector mt-2" id="sync-mode-selector">
          <button
            type="button"
            className={`toggle-media-type${syncMode === 'basic' ? ' active' : ''}`}
            title="Chấm 1 mốc đầu câu"
            onClick={() => set({ syncMode: 'basic', karaokeCursorState: 'start' })}
          >
            Cơ bản
          </button>
          <button
            type="button"
            className={`toggle-media-type${syncMode === 'karaoke' ? ' active' : ''}`}
            title="Chấm 2 mốc đầu & cuối câu"
            onClick={() => set({ syncMode: 'karaoke', karaokeCursorState: 'start' })}
          >
            Đầu - Cuối
          </button>
          <button
            type="button"
            id="btn-mode-word-sync"
            className={`toggle-media-type${syncMode === 'word' ? ' active' : ''}`}
            title="Nhịp Từng Từ — đặt mốc thời gian riêng cho từng từ (phù hợp nhạc chậm / ballad)"
            onClick={() => {
              set({ syncMode: 'word', karaokeCursorState: 'start' });
              setSyncWordIndex(0);
            }}
          >
            ✨ Nhịp Từng Từ
          </button>
        </div>

        {/* Word-Sync Studio Helper Bar */}
        {syncMode === 'word' && (
          <div className="word-sync-bar" id="word-sync-bar">
            <div className="word-sync-armed-info">
              <span>
                Đang chờ từ:{' '}
                <strong style={{ color: '#fff' }}>
                  {armedWord ? `"${armedWord.text}"` : '—'}
                </strong>
              </span>
              <span className="word-sync-counter">
                {activeLineWords.length > 0 ? `${Math.min(syncWordIndex + 1, activeLineWords.length)}/${activeLineWords.length}` : '0/0'} • Câu {syncCursorIndex + 1}
              </span>
            </div>
            <small className="word-sync-hint">
              Bấm <strong>Enter / Space</strong> mỗi khi hát tới từng từ • <strong>Backspace</strong> để lùi 1 từ.
            </small>
            <div className="word-sync-actions">
              <button type="button" id="btn-word-step-back" className="btn btn-secondary btn-small" onClick={handleStepBackWord}>
                <i className="fa-solid fa-rotate-left"></i> Lùi 1 từ
              </button>
              <button type="button" id="btn-word-auto-split" className="btn btn-secondary btn-small" onClick={handleAutoDistribute}>
                <i className="fa-solid fa-bolt"></i> Chia đều
              </button>
              <button type="button" id="btn-word-clear-line" className="btn btn-secondary btn-small" onClick={handleClearLineWords}>
                <i className="fa-solid fa-eraser"></i> Xóa từ
              </button>
            </div>
            <div className="word-sync-spacing-group">
              <div className="word-size-row">
                <span className="word-size-label" title="Phóng to toàn bộ mọi từ khi đến nhịp sáng của từ đó">
                  <i className="fa-solid fa-text-height" style={{ fontSize: '10px', marginRight: '4px' }}></i>
                  Độ to toàn bộ:
                </span>
                <input
                  id="slider-quick-word-pop-scale"
                  type="range"
                  min="1.0"
                  max="2.5"
                  step="0.02"
                  value={wordPopScale}
                  onChange={(e) => setVisual('wordPopScale', parseFloat(e.target.value))}
                  style={{ flex: 1 }}
                />
                <span className="word-size-val">{wordPopScale.toFixed(2)}x</span>
              </div>
              <div className="word-size-row">
                <span className="word-size-label" title="Chọn giữ nguyên cỡ chữ to hay thu về cỡ cũ khi nhảy sang từ tiếp theo">
                  Khi nhảy từ:
                </span>
                <div className="word-pop-mode-toggle" id="quick-word-pop-mode">
                  <button
                    type="button"
                    className={`word-mode-pill${wordPopMode !== 'hold' ? ' active' : ''}`}
                    title="Nhảy sang từ mới thì từ cũ thu về cỡ chữ ban đầu"
                    onClick={() => setVisual('wordPopMode', 'bounce')}
                  >
                    Trở về cỡ cũ
                  </button>
                  <button
                    type="button"
                    className={`word-mode-pill${wordPopMode === 'hold' ? ' active' : ''}`}
                    title="Nhảy sang từ mới thì từ đã hát vẫn duy trì cỡ chữ to"
                    onClick={() => setVisual('wordPopMode', 'hold')}
                  >
                    Duy trì cỡ to
                  </button>
                </div>
              </div>
              <div className="word-size-row">
                <span className="word-size-label" title="Đẩy 2 từ bên cạnh xa hơn khi từ đang hát phóng to">
                  <i className="fa-solid fa-arrows-left-right" style={{ fontSize: '10px', marginRight: '4px' }}></i>
                  Giãn 2 bên khi sáng:
                </span>
                <input
                  id="slider-quick-word-pop-spacing"
                  type="range"
                  min="0"
                  max="80"
                  step="1"
                  value={wordPopSpacing}
                  onChange={(e) => setVisual('wordPopSpacing', parseInt(e.target.value, 10))}
                  style={{ flex: 1 }}
                />
                <span className="word-size-val">{wordPopSpacing}px</span>
              </div>
              <div className="word-size-row">
                <span className="word-size-label" title="Khoảng cách chung giữa tất cả các từ trong câu">
                  <i className="fa-solid fa-text-width" style={{ fontSize: '10px', marginRight: '4px' }}></i>
                  Khoảng cách các từ:
                </span>
                <input
                  id="slider-quick-word-spacing"
                  type="range"
                  min="0"
                  max="50"
                  step="1"
                  value={wordSpacing}
                  onChange={(e) => setVisual('wordSpacing', parseInt(e.target.value, 10))}
                  style={{ flex: 1 }}
                />
                <span className="word-size-val">{wordSpacing}px</span>
              </div>
            </div>
          </div>
        )}

        {/* Hotkey config */}
        <div className="form-group hotkey-config-group mt-3">
          <label><i className="fa-solid fa-keyboard"></i> Phím tắt đánh dấu:</label>
          <div className="hotkey-badges-row" id="hotkey-badges-container">
            {markKeys.map((key) => (
              <span key={key} className="hotkey-badge">
                {key}
                <button onClick={() => removeHotkey(key)} style={{ marginLeft: '4px', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}>×</button>
              </span>
            ))}
          </div>
          <button id="btn-add-hotkey" className="btn btn-secondary btn-small" onClick={addHotkey}>
            <i className="fa-solid fa-plus"></i> Thêm phím
          </button>
        </div>

        {/* Timing rows (memoized — only changed rows re-render!) */}
        <div className="timings-list-wrapper" id="timings-list-container" ref={listRef}>
          {lyrics.map((line, idx) => (
            <TimingRow
              key={idx}
              idx={idx}
              text={line.text}
              time={line.time}
              endTime={line.endTime}
              wordTimings={line.wordTimings}
              wordScales={line.wordScales}
              isActive={idx === syncCursorIndex}
              syncMode={syncMode}
              syncWordIndex={idx === syncCursorIndex ? syncWordIndex : 0}
              karaokeCursorState={idx === syncCursorIndex ? karaokeCursorState : 'start'}
              timeFormatMMSS={timeFormatMMSS}
              highlightRules={highlightRules}
              onRowClick={handleRowClick}
              onTimeCommit={handleTimeCommit}
              onSelectWord={handleSelectWord}
              onCommitWordTime={handleCommitWordTime}
              onStampCurrentWord={handleStampCurrentWord}
              onChangeWordScale={handleChangeWordScale}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
