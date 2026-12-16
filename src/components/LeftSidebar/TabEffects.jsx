/**
 * components/LeftSidebar/TabEffects.jsx
 * Main media effects, lyrics effects, watermark, and highlight rules.
 */
import useAppStore from '../../store/useAppStore';
import SliderRow from '../ui/SliderRow';
import ToggleRow from '../ui/ToggleRow';
import ColorPickerRow from '../ui/ColorPickerRow';

export default function TabEffects() {
  const v = useAppStore((s) => s.visuals[s.activeRatio]);
  const setVisual = useAppStore((s) => s.setVisual);
  const highlightRules = useAppStore((s) => s.highlightRules);
  const setHighlightRules = useAppStore((s) => s.setHighlightRules);

  const sv = (key, val) => setVisual(key, val);

  const addHighlightRule = () => {
    setHighlightRules([...highlightRules, { pattern: '[', close: ']', color: '#f59e0b' }]);
  };
  const removeHighlightRule = (idx) => {
    setHighlightRules(highlightRules.filter((_, i) => i !== idx));
  };
  const updateHighlightRule = (idx, field, val) => {
    const updated = highlightRules.map((r, i) => i === idx ? { ...r, [field]: val } : r);
    setHighlightRules(updated);
  };

  return (
    <>
      {/* Main Image Effects */}
      <div className="panel-section">
        <h3><i className="fa-solid fa-circle-nodes"></i> Hiệu Ứng Ảnh/Video Chính</h3>
        <ToggleRow id="toggle-float" label="Hiệu ứng trôi nổi (Floating)"
          checked={v?.floatEnabled !== false} onChange={(c) => sv('floatEnabled', c)} />
        <SliderRow id="slider-float-speed" label="Tốc độ trôi nổi" min={0.1} max={5} step={0.1}
          value={v?.floatSpeed ?? 1} displayValue={`${v?.floatSpeed ?? 1}x`}
          onChange={(val) => sv('floatSpeed', val)} />

        <h4 style={{ marginTop: '16px', marginBottom: '10px', color: 'var(--color-primary)' }}>
          <i className="fa-solid fa-heart-pulse"></i> Phóng To Thu Nhỏ / Nhịp Tim (Scale & Pulse)
        </h4>
        <ToggleRow id="toggle-scale" label="Bật hiệu ứng phóng to - thu nhỏ"
          checked={v?.scaleEnabled === true} onChange={(c) => sv('scaleEnabled', c)} />
        {v?.scaleEnabled && (
          <>
            <div className="form-group">
              <label>Kiểu hiệu ứng phóng to</label>
              <select value={v?.scaleMode || 'beat'} onChange={(e) => sv('scaleMode', e.target.value)}>
                <option value="beat">Beat Sync Zoom (Phóng to theo nhịp beat của nhạc)</option>
                <option value="audio">Audio Reactive Scale (Kích thước thay đổi theo cường độ âm thanh)</option>
                <option value="heartbeat">Heartbeat Effect (Phóng to nhanh rồi thu nhỏ - Mô phỏng tim đập)</option>
                <option value="pulse">Pulse Effect (Ảnh phóng to – thu nhỏ nhịp nhàng liên tục)</option>
              </select>
            </div>
            <SliderRow id="slider-scale-intensity" label="Mức độ phóng to (Zoom)" min={1} max={30} step={1}
              value={v?.scaleIntensity ?? 8} displayValue={`+${v?.scaleIntensity ?? 8}%`}
              onChange={(val) => sv('scaleIntensity', val)} />
            {(v?.scaleMode === 'heartbeat' || v?.scaleMode === 'pulse') && (
              <SliderRow id="slider-scale-speed" label="Tốc độ nhịp đập" min={0.2} max={3} step={0.1}
                value={v?.scaleSpeed ?? 1.0} displayValue={`${v?.scaleSpeed ?? 1.0}x`}
                onChange={(val) => sv('scaleSpeed', val)} />
            )}
            {(v?.scaleMode === 'beat' || v?.scaleMode === 'audio' || !v?.scaleMode) && (
              <SliderRow id="slider-scale-sensitivity" label="Độ nhạy bắt nhạc (Sensitivity)" min={0.2} max={2.5} step={0.1}
                value={v?.scaleSensitivity ?? 1.0} displayValue={`${v?.scaleSensitivity ?? 1.0}x`}
                onChange={(val) => sv('scaleSensitivity', val)} />
            )}
          </>
        )}

        <SliderRow id="slider-fog-intensity" label="Mật độ sương mù (Fog)" min={0} max={100}
          value={v?.fogIntensity ?? 30} displayValue={`${v?.fogIntensity ?? 30}%`}
          onChange={(val) => sv('fogIntensity', val)} />
        <SliderRow id="slider-fog-speed" label="Tốc độ sương mù (Fog Speed)" min={0} max={10} step={0.1}
          value={v?.fogSpeed ?? 0.5} displayValue={`${v?.fogSpeed ?? 0.5}x`}
          onChange={(val) => sv('fogSpeed', val)} />
          
        <h4 style={{marginTop: '15px', marginBottom: '10px', color: 'var(--color-primary)'}}><i className="fa-solid fa-bug"></i> Đom đóm (Fireflies)</h4>
        <ToggleRow id="toggle-firefly" label="Bật đom đóm"
          checked={v?.fireflyEnabled === true} onChange={(c) => sv('fireflyEnabled', c)} />
        {v?.fireflyEnabled && (
          <>
            <div className="form-group">
              <label>Hướng bay (Kiểu di chuyển)</label>
              <select value={v?.fireflyDirection || 'random'} onChange={(e) => sv('fireflyDirection', e.target.value)}>
                <option value="random">Lộn xộn (Bay tự do mọi hướng)</option>
                <option value="up">Bay lên trên (Như đốm sáng bay lên)</option>
                <option value="center">Tập trung (Bay quanh vị trí trung tâm)</option>
                <option value="border">Quanh viền (Chạy dọc theo các viền)</option>
              </select>
            </div>
            <ColorPickerRow id="color-firefly" label="Màu đom đóm"
              value={v?.fireflyColor ?? '#f59e0b'} onChange={(c) => sv('fireflyColor', c)} />
            <SliderRow id="slider-firefly-count" label="Số lượng" min={10} max={200} step={10}
              value={v?.fireflyCount ?? 50} displayValue={`${v?.fireflyCount ?? 50}`}
              onChange={(val) => sv('fireflyCount', val)} />
            <SliderRow id="slider-firefly-speed" label="Tốc độ di chuyển" min={0.1} max={5} step={0.1}
              value={v?.fireflySpeed ?? 1.0} displayValue={`${v?.fireflySpeed ?? 1.0}x`}
              onChange={(val) => sv('fireflySpeed', val)} />
          </>
        )}
      </div>

      {/* Lyrics Effects */}
      <div className="panel-section">
        <h3><i className="fa-solid fa-sparkles"></i> Hiệu Ứng Lyrics</h3>
        <div className="form-grid">
          <ColorPickerRow id="color-lyric-base" label="Màu chữ gốc"
            value={v?.colorLyricBase ?? '#ffffff'} onChange={(c) => sv('colorLyricBase', c)} />
          <ColorPickerRow id="color-lyric-active" label="Màu Karaoke"
            value={v?.colorLyricActive ?? '#ff2e93'} onChange={(c) => sv('colorLyricActive', c)} />
        </div>
        <ToggleRow id="toggle-lyric-base-color" label="Hiển thị màu chữ gốc"
          checked={v?.lyricBaseColorEnabled !== false} onChange={(c) => sv('lyricBaseColorEnabled', c)} />
        <ToggleRow id="toggle-karaoke" label="Bật hiệu ứng Karaoke"
          checked={v?.karaokeEnabled !== false} onChange={(c) => sv('karaokeEnabled', c)} />
        {v?.karaokeEnabled !== false && (
          <>
            <div className="form-group">
              <label>Kiểu hiệu ứng Karaoke (khi chưa đặt nhịp từng từ)</label>
              <select value={v?.karaokeMode || 'char'} onChange={(e) => sv('karaokeMode', e.target.value)}>
                <option value="char">Từng ký tự – Trái sang Phải (Mặc định)</option>
                <option value="word">Từng từ – Tự động chia đều</option>
              </select>
            </div>

            <div
              style={{
                marginTop: '10px',
                marginBottom: '12px',
                padding: '10px 12px',
                borderRadius: '8px',
                border: '1px solid var(--color-border)',
                background: 'rgba(99, 102, 241, 0.06)',
              }}
            >
              <div style={{ fontSize: '12px', fontWeight: 600, color: '#fff', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <i className="fa-solid fa-wand-magic-sparkles" style={{ color: 'var(--color-accent)' }}></i>
                Nhịp Từng Từ (Word-Sync — Nhạc chậm)
              </div>
              <div className="form-group" style={{ marginBottom: '8px' }}>
                <label htmlFor="select-word-sync-style">Hiệu ứng phát sáng từng từ</label>
                <select
                  id="select-word-sync-style"
                  value={v?.wordSyncStyle || 'glow-fade'}
                  onChange={(e) => sv('wordSyncStyle', e.target.value)}
                >
                  <option value="glow-fade">Sáng dần êm ái — Ballad Glow (Mặc định)</option>
                  <option value="spotlight">Tiêu điểm từng từ — Spotlight (Chỉ sáng từ đang hát)</option>
                  <option value="karaoke-fill">Quét mượt từng từ — Word Sweep (Theo độ dài ngân)</option>
                </select>
              </div>
              <SliderRow
                id="slider-word-fade-dur"
                label="Độ mượt sáng dần (Fade)"
                min={0.04}
                max={0.8}
                step={0.02}
                value={v?.wordFadeDuration ?? 0.28}
                displayValue={`${(v?.wordFadeDuration ?? 0.28).toFixed(2)}s`}
                onChange={(val) => sv('wordFadeDuration', val)}
              />
              <SliderRow
                id="slider-word-pop-scale"
                label="Độ to toàn bộ khi sáng (Phóng to)"
                min={1.0}
                max={2.5}
                step={0.02}
                value={v?.wordPopScale ?? 1.06}
                displayValue={`${(v?.wordPopScale ?? 1.06).toFixed(2)}x`}
                onChange={(val) => sv('wordPopScale', val)}
              />
              <div className="form-group" style={{ marginBottom: '8px' }}>
                <label htmlFor="select-word-pop-mode">Khi nhảy sang từ tiếp theo</label>
                <div className="word-pop-mode-toggle" id="select-word-pop-mode">
                  <button
                    type="button"
                    className={`word-mode-pill${(v?.wordPopMode || 'bounce') !== 'hold' ? ' active' : ''}`}
                    onClick={() => sv('wordPopMode', 'bounce')}
                  >
                    Trở về cỡ chữ cũ
                  </button>
                  <button
                    type="button"
                    className={`word-mode-pill${v?.wordPopMode === 'hold' ? ' active' : ''}`}
                    onClick={() => sv('wordPopMode', 'hold')}
                  >
                    Duy trì cỡ chữ to
                  </button>
                </div>
              </div>
              <SliderRow
                id="slider-word-pop-spacing"
                label="Giãn 2 bên từ đang hát (Chống sát chữ)"
                min={0}
                max={80}
                step={1}
                value={v?.wordPopSpacing ?? 10}
                displayValue={`${v?.wordPopSpacing ?? 10}px`}
                onChange={(val) => sv('wordPopSpacing', val)}
              />
              <SliderRow
                id="slider-word-spacing"
                label="Khoảng cách giữa các từ"
                min={0}
                max={50}
                step={1}
                value={v?.wordSpacing ?? 0}
                displayValue={`${v?.wordSpacing ?? 0}px`}
                onChange={(val) => sv('wordSpacing', val)}
              />
              <small style={{ color: 'var(--text-muted)', fontSize: '11px', display: 'block', marginTop: '2px' }}>
                Vào tab <strong>Thời Gian → Nhịp Từng Từ</strong> ở cột phải để chấm thời gian cho từng từ.
              </small>
            </div>
          </>
        )}
        <SliderRow id="slider-karaoke-speed" label="Tốc độ chuyển màu Karaoke" min={0} max={5} step={0.1}
          value={v?.karaokeSpeed ?? 1.0}
          displayValue={v?.karaokeSpeed === 0 ? 'Tắt' : `${v?.karaokeSpeed ?? 1.0}x`}
          onChange={(val) => sv('karaokeSpeed', val)} />
        <SliderRow id="slider-karaoke-delay" label="Độ trễ khi xuống dòng Karaoke" min={0} max={2} step={0.1}
          value={v?.karaokeDelay ?? 0.5} displayValue={`${v?.karaokeDelay ?? 0.5}s`}
          onChange={(val) => sv('karaokeDelay', val)} />
        <div className="form-group">
          <label>Hiệu ứng chuyển dòng (Khắc phục vỡ nền video)</label>
          <select 
            value={v?.transitionEnabled === false ? 'jump' : 'scroll'}
            onChange={(e) => sv('transitionEnabled', e.target.value === 'scroll')}
          >
            <option value="scroll">Cuộn mượt mà (Mặc định)</option>
            <option value="jump">Chuyển tức thì / Không cuộn (Tránh vỡ nền khi xem trên điện thoại)</option>
          </select>
        </div>
        <SliderRow id="slider-transition-speed" label="Tốc độ cuộn lyrics" min={0.02} max={0.5} step={0.01}
          value={v?.transitionSpeed ?? 0.1} displayValue={`${v?.transitionSpeed ?? 0.1}x`}
          onChange={(val) => sv('transitionSpeed', val)} />
        <SliderRow id="slider-lyric-zoom" label="Phóng to chữ hiện tại (Scale)" min={0.5} max={3.0} step={0.05}
          value={v?.lyricZoom ?? 1.1} displayValue={`${v?.lyricZoom ?? 1.1}x`}
          onChange={(val) => sv('lyricZoom', val)} />
        <SliderRow id="slider-lyric-glow" label="Độ phát sáng chữ (Glow)" min={0} max={60}
          value={v?.lyricGlow ?? 10} displayValue={`${v?.lyricGlow ?? 10}px`}
          onChange={(val) => sv('lyricGlow', val)} />
        <ColorPickerRow id="color-lyric-glow" label="Màu phát sáng"
          value={v?.colorLyricGlow ?? '#ff2e93'} onChange={(c) => sv('colorLyricGlow', c)} />
        <SliderRow id="slider-lyric-stroke" label="Độ dày viền chữ (Outline - tăng độ nét)" min={0} max={8} step={0.5}
          value={v?.lyricStrokeWidth ?? 0} displayValue={v?.lyricStrokeWidth ? `${v.lyricStrokeWidth}px` : 'Tắt'}
          onChange={(val) => sv('lyricStrokeWidth', val)} />
        {(v?.lyricStrokeWidth ?? 0) > 0 && (
          <ColorPickerRow id="color-lyric-stroke" label="Màu viền chữ"
            value={v?.colorLyricStroke ?? '#000000'} onChange={(c) => sv('colorLyricStroke', c)} />
        )}
        <SliderRow id="slider-frame-opacity" label="Độ mờ khung nền chữ (Frame Opacity)" min={0} max={100}
          value={v?.frameOpacity ?? 0} displayValue={`${v?.frameOpacity ?? 0}%`}
          onChange={(val) => sv('frameOpacity', val)} />
        <div className="form-grid">
          <SliderRow id="slider-frame-width" label="Chiều rộng khung" min={50} max={2000}
            value={v?.frameWidth ?? 800} displayValue={`${v?.frameWidth ?? 800}px`}
            onChange={(val) => sv('frameWidth', val)} />
          <SliderRow id="slider-frame-height" label="Chiều cao khung" min={20} max={800}
            value={v?.frameHeight ?? 150} displayValue={`${v?.frameHeight ?? 150}px`}
            onChange={(val) => sv('frameHeight', val)} />
        </div>
        <ColorPickerRow id="color-frame-bg" label="Màu nền khung"
          value={v?.colorFrameBg ?? '#000000'} onChange={(c) => sv('colorFrameBg', c)} />
      </div>

      {/* Watermark */}
      <div className="panel-section">
        <h3><i className="fa-solid fa-copyright"></i> Watermark</h3>
        <ToggleRow id="toggle-watermark" label="Bật Watermark"
          checked={v?.watermarkEnabled === true} onChange={(c) => sv('watermarkEnabled', c)} />
        <ToggleRow id="toggle-wm-float" label="Trôi nổi đồng bộ với đĩa nhạc"
          checked={v?.watermarkFloatEnabled === true} onChange={(c) => sv('watermarkFloatEnabled', c)} />
        <div className="form-group">
          <label htmlFor="input-watermark-text">Nội dung</label>
          <input type="text" id="input-watermark-text" placeholder="@username"
            value={v?.watermarkText ?? '@annc19324'} onChange={(e) => sv('watermarkText', e.target.value)} />
        </div>
        <div className="form-grid">
          <SliderRow id="slider-wm-x" label="Vị trí X" min={0} max={100} step={0.1}
            value={v?.watermarkX ?? 50} displayValue={`${v?.watermarkX ?? 50}%`}
            onChange={(val) => sv('watermarkX', val)} />
          <SliderRow id="slider-wm-y" label="Vị trí Y" min={0} max={100} step={0.1}
            value={v?.watermarkY ?? 50} displayValue={`${v?.watermarkY ?? 50}%`}
            onChange={(val) => sv('watermarkY', val)} />
        </div>
        <div className="form-grid">
          <SliderRow id="slider-wm-size" label="Cỡ chữ" min={8} max={200}
            value={v?.watermarkFontSize ?? 18} displayValue={`${v?.watermarkFontSize ?? 18}px`}
            onChange={(val) => sv('watermarkFontSize', val)} />
          <SliderRow id="slider-wm-opacity" label="Độ mờ" min={0} max={100}
            value={v?.watermarkOpacity ?? 60} displayValue={`${v?.watermarkOpacity ?? 60}%`}
            onChange={(val) => sv('watermarkOpacity', val)} />
        </div>
        <div className="form-grid">
          <SliderRow id="slider-wm-rotate" label="Xoay" min={-180} max={180}
            value={v?.watermarkRotate ?? 0} displayValue={`${v?.watermarkRotate ?? 0}°`}
            onChange={(val) => sv('watermarkRotate', val)} />
          <SliderRow id="slider-wm-spacing" label="Khoảng chữ" min={0} max={20}
            value={v?.watermarkLetterSpacing ?? 0} displayValue={`${v?.watermarkLetterSpacing ?? 0}px`}
            onChange={(val) => sv('watermarkLetterSpacing', val)} />
        </div>
        <ColorPickerRow id="color-wm" label="Màu chữ"
          value={v?.watermarkColor ?? '#ffffff'} onChange={(c) => sv('watermarkColor', c)} />
        <div className="form-group flex-row" style={{ gap: '12px' }}>
          <ToggleRow id="toggle-wm-italic" label="Nghiêng"
            checked={v?.watermarkItalic === true} onChange={(c) => sv('watermarkItalic', c)} />
          <ToggleRow id="toggle-wm-bold" label="Đậm"
            checked={v?.watermarkBold === true} onChange={(c) => sv('watermarkBold', c)} />
        </div>
      </div>

      {/* Highlight Rules */}
      <div className="panel-section">
        <h3><i className="fa-solid fa-highlighter"></i> Highlight Chữ</h3>
        <p style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginBottom: '8px' }}>
          Chọn ký tự mở/đóng và màu. Áp dụng cho lyrics, tên bài, ca sĩ, kênh.
        </p>
        <div id="highlight-rules-container">
          {highlightRules.map((rule, idx) => (
            <div key={idx} className="highlight-rule-row" style={{ display: 'flex', gap: '6px', marginBottom: '6px', alignItems: 'center' }}>
              <input type="text" placeholder="Mở" value={rule.pattern} style={{ width: '50px' }}
                onChange={(e) => updateHighlightRule(idx, 'pattern', e.target.value)} />
              <input type="text" placeholder="Đóng" value={rule.close} style={{ width: '50px' }}
                onChange={(e) => updateHighlightRule(idx, 'close', e.target.value)} />
              <input type="color" value={rule.color}
                onChange={(e) => updateHighlightRule(idx, 'color', e.target.value)} />
              <button className="btn btn-secondary btn-small" onClick={() => removeHighlightRule(idx)}>
                <i className="fa-solid fa-trash"></i>
              </button>
            </div>
          ))}
        </div>
        <button id="btn-add-highlight" className="btn btn-secondary mt-3" style={{ width: '100%' }}
          onClick={addHighlightRule}>
          <i className="fa-solid fa-plus"></i> Thêm quy tắc highlight
        </button>
      </div>
    </>
  );
}
