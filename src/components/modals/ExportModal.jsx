/**
 * components/modals/ExportModal.jsx
 * Pre-export quality settings, export progress, and download modal.
 */
import useAppStore from '../../store/useAppStore';
import { getExportProfile } from '../../hooks/useExport';

export default function ExportModal({
  show,
  step,
  phase,
  desc,
  progress,
  statusText,
  downloadUrl,
  downloadFilename,
  onStartExport,
  onCancel,
  onClose,
}) {
  const activeRatio = useAppStore((s) => s.activeRatio);
  const exportResolution = useAppStore((s) => s.exportResolution) || '1080p';
  const exportFps = useAppStore((s) => s.exportFps) || 60;
  const exportQuality = useAppStore((s) => s.exportQuality) || 'high';
  const set = useAppStore((s) => s.set);

  if (!show) return null;

  const profile = getExportProfile(activeRatio, exportResolution, exportFps, exportQuality);

  return (
    <div className="modal-overlay" id="modal-export">
      <div className="modal-card">
        <div className="modal-header">
          <h2>
            <i className="fa-solid fa-file-video text-accent"></i>{' '}
            {step === 'config' ? 'Cài Đặt Xuất Video MP4' : step === 'done' ? 'Xuất Video Hoàn Tất' : 'Đang Xuất Video MP4'}
          </h2>
          {step !== 'running' && (
            <button className="modal-close" id="btn-close-export" onClick={onClose}>
              <i className="fa-solid fa-xmark"></i>
            </button>
          )}
        </div>

        <div className="modal-body">
          {step === 'config' && (
            <div className="export-config-view" id="export-config-view" style={{ textAlign: 'left' }}>
              <div className="form-group">
                <label htmlFor="select-export-resolution">Độ phân giải (Resolution)</label>
                <select
                  id="select-export-resolution"
                  value={exportResolution}
                  onChange={(e) => set({ exportResolution: e.target.value })}
                >
                  <option value="720p">720p HD (Nhanh, dung lượng nhẹ)</option>
                  <option value="1080p">1080p Full HD — Khuyên dùng (Chữ sắc nét)</option>
                  <option value="1440p">1440p 2K — Siêu nét (Tốt nhất cho YouTube/TikTok)</option>
                </select>
              </div>

              <div className="form-grid" style={{ marginTop: '12px' }}>
                <div className="form-group">
                  <label htmlFor="select-export-fps">Khung hình (FPS)</label>
                  <select
                    id="select-export-fps"
                    value={exportFps}
                    onChange={(e) => set({ exportFps: parseInt(e.target.value, 10) || 60 })}
                  >
                    <option value={30}>30 FPS (Xuất nhanh)</option>
                    <option value={60}>60 FPS (Cuộn chữ &amp; hiệu ứng siêu mượt)</option>
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="select-export-quality">Chất lượng nén (Bitrate)</label>
                  <select
                    id="select-export-quality"
                    value={exportQuality}
                    onChange={(e) => set({ exportQuality: e.target.value })}
                  >
                    <option value="standard">Tiêu chuẩn (File gọn)</option>
                    <option value="high">Cao — High Profile VBR (Khuyên dùng)</option>
                    <option value="ultra">Tối đa — Siêu nét (Hạn chế nén vỡ chữ)</option>
                  </select>
                </div>
              </div>

              <div
                style={{
                  marginTop: '14px',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  background: 'rgba(255, 255, 255, 0.04)',
                  border: '1px solid var(--color-border, rgba(255,255,255,0.1))',
                  fontSize: '12px',
                  color: 'var(--color-text-muted, #aaa)',
                  lineHeight: 1.5,
                }}
              >
                <div>
                  <strong style={{ color: '#fff' }}>Thông số đầu ra ({activeRatio}):</strong>{' '}
                  {profile.width} × {profile.height} px • {profile.fps} FPS
                </div>
                <div>
                  <strong style={{ color: '#fff' }}>Mã hóa:</strong> H.264 High Profile VBR (~{profile.bitrateMbps} Mbps) + Audio AAC 192 kbps
                </div>
              </div>

              <div className="export-actions-row" style={{ marginTop: '18px' }}>
                <button
                  id="btn-confirm-export"
                  className="btn btn-primary btn-glow"
                  onClick={onStartExport}
                >
                  <i className="fa-solid fa-circle-arrow-down"></i> Bắt Đầu Xuất MP4
                </button>
                <button className="btn btn-secondary" onClick={onClose}>Hủy</button>
              </div>
            </div>
          )}

          {step === 'running' && (
            <div className="export-progress-container" id="export-running-view">
              <div className="spinner-spinner">
                <i className="fa-solid fa-spinner fa-spin-pulse"></i>
              </div>
              <h3 id="export-phase-title">{phase}</h3>
              <p id="export-phase-desc">{desc}</p>
              <div className="export-progress-bar">
                <div
                  className="export-progress-fill"
                  id="export-progress-fill"
                  style={{ width: `${progress}%` }}
                >
                  {progress}%
                </div>
              </div>
              <span className="export-progress-status" id="export-status-text">{statusText}</span>
              <button id="btn-cancel-export" className="btn btn-secondary mt-3" onClick={onCancel}>
                Hủy bỏ
              </button>
            </div>
          )}

          {step === 'done' && (
            <div className="export-result-container" id="export-success-view">
              <i className="fa-solid fa-circle-check success-icon"></i>
              <h3>Xuất MP4 thành công! 🎉</h3>
              <p>
                Video MP4 {profile.width}×{profile.height} ({profile.fps} FPS) đã sẵn sàng. Tương thích TikTok, YouTube, Instagram và mọi thiết bị.
              </p>
              {statusText && (
                <p style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginTop: '-6px' }}>{statusText}</p>
              )}
              <div className="export-actions-row">
                <a
                  href={downloadUrl}
                  id="download-video-link"
                  className="btn btn-primary btn-glow"
                  download={downloadFilename || 'lyrics-maker-output.mp4'}
                >
                  <i className="fa-solid fa-download"></i> Tải Video (.mp4)
                </a>
                <button id="btn-close-success" className="btn btn-secondary" onClick={onClose}>Đóng</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
