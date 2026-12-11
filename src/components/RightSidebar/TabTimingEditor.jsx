/**
 * components/RightSidebar/TabTimingEditor.jsx
 * Timing list editor with memoized rows, zero input remounting, and crisp scrolling.
 */
import { memo, useEffect, useRef, useCallback } from 'react';
import useAppStore from '../../store/useAppStore';
import { formatTime } from '../../lib/lyricsParser';
import { resetScrollY } from '../../lib/canvasRenderer';

function formatInputValue(val, allowEmpty = false) {
  if (val === null || val === undefined) return allowEmpty ? '' : '0';
  return val === 0 ? '0' : val.toFixed(5);
}

const TimingRow = memo(function TimingRow({
  idx,
  text,
  time,
  endTime,
  isActive,
  syncMode,
  karaokeCursorState,
  timeFormatMMSS,
  onRowClick,
  onTimeCommit,
}) {
  const startInputRef = useRef(null);
  const endInputRef = useRef(null);

  // Sync input values in-place when timing changes externally (no DOM unmount/remount!)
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

  return (
    <div
      className={`timing-row-new${isActive ? ' active' : ''}`}
      data-index={idx}
    >
      <span className="timing-row-index">
        {idx + 1}
        {syncMode === 'karaoke' && isActive && (
          <span style={{ display: 'block', fontSize: '9px', color: 'var(--color-primary)', marginTop: '2px' }}>
            {karaokeCursorState === 'start' ? 'BẮT ĐẦU' : 'KẾT THÚC'}
          </span>
        )}
      </span>
      <span
        className="timing-row-text"
        title="Click để chọn làm câu hát hiện tại"
        onClick={() => onRowClick(idx, time)}
      >
        {text}
      </span>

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
  );
});

export default function TabTimingEditor({ audioRef, initAudioContext }) {
  const lyrics = useAppStore((s) => s.lyrics);
  const syncCursorIndex = useAppStore((s) => s.syncCursorIndex);
  const markKeys = useAppStore((s) => s.markKeys);
  const timeFormatMMSS = useAppStore((s) => s.timeFormatMMSS);
  const setSyncCursor = useAppStore((s) => s.setSyncCursor);
  const updateTimingAt = useAppStore((s) => s.updateTimingAt);
  const setMarkKeys = useAppStore((s) => s.setMarkKeys);
  const updateLyrics = useAppStore((s) => s.updateLyrics);
  const syncMode = useAppStore((s) => s.syncMode);
  const karaokeCursorState = useAppStore((s) => s.karaokeCursorState);
  const set = useAppStore((s) => s.set);

  // Only scroll active row into view when it is genuinely outside the container viewport (instant, never fights mouse wheel)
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

  const handleSort = () => {
    const sorted = [...lyrics].sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
    updateLyrics(sorted);
  };

  const handleClearTimings = () => {
    const cleared = lyrics.map((l) => ({ ...l, time: 0, endTime: null }));
    updateLyrics(cleared);
    setSyncCursor(0);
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
    setSyncCursor(idx);
    if (time !== null && time > 0) {
      initAudioContext();
      if (audioRef.current) audioRef.current.currentTime = time;
      resetScrollY();
    }
  }, [setSyncCursor, initAudioContext, audioRef]);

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

        <div className="timing-actions-row mt-2">
          <button
            className={`btn btn-secondary ${syncMode === 'karaoke' ? 'active-mode' : ''}`}
            onClick={() => set({ syncMode: syncMode === 'karaoke' ? 'basic' : 'karaoke', karaokeCursorState: 'start' })}
            style={{ width: '100%', background: syncMode === 'karaoke' ? 'var(--color-primary)' : '', color: syncMode === 'karaoke' ? '#fff' : '' }}
          >
            <i className={`fa-solid ${syncMode === 'karaoke' ? 'fa-microphone-lines' : 'fa-list-ul'}`}></i>
            {syncMode === 'karaoke' ? ' Chế độ Karaoke (Đầu - Cuối)' : ' Chế độ Cơ bản (1 lần bấm)'}
          </button>
        </div>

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
              isActive={idx === syncCursorIndex}
              syncMode={syncMode}
              karaokeCursorState={idx === syncCursorIndex ? karaokeCursorState : 'start'}
              timeFormatMMSS={timeFormatMMSS}
              onRowClick={handleRowClick}
              onTimeCommit={handleTimeCommit}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
