import React, { useState } from 'react';
import { AlertTriangle, Check, Copy, RotateCcw, SquareTerminal, Terminal } from 'lucide-react';

export default function ClaudeCodeCard({ info, port, copiedId, onCopy, onChanged, showToast }) {
  const [busy, setBusy] = useState(null); // 'configure' | 'restore'
  const baseUrl = info?.baseUrl || `http://127.0.0.1:${port}/anthropic`;
  const configPath = info?.configPath || '~/.claude/settings.json';
  const modelCount = info?.modelCount;

  const run = async (action, failureLabel) => {
    try {
      setBusy(action);
      const res = await fetch(`/api/clients/claude-code/${action}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || failureLabel);
      }
      showToast(data.message);
      await onChanged();
    } catch (err) {
      showToast(`${failureLabel}: ${err.message}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const copyButton = (value, id, label) => (
    <button
      type="button"
      className="settings-ide-inline-copy"
      onClick={() => onCopy(value, id, `Đã sao chép ${label}`)}
      title={`Sao chép ${label}`}
      aria-label={`Sao chép ${label}`}
    >
      {copiedId === id ? <Check size={13} /> : <Copy size={13} />}
    </button>
  );

  return (
    <section className="settings-ide-card">
      <div className="settings-ide-head">
        <div className="settings-ide-head-left">
          <div className={`settings-ide-icon ${info?.isConfigured ? 'is-sky' : 'is-muted'}`}>
            <SquareTerminal size={20} />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="settings-ide-title-row">
              <h2 className="settings-ide-title">Claude Code</h2>
              <span className={`settings-ide-badge ${info?.isConfigured ? 'is-active' : info?.installed ? 'is-warning' : 'is-muted'}`}>
                <span className="settings-ide-badge-dot" aria-hidden="true" />
                <span>{info?.isConfigured ? 'Đã cấu hình' : info?.installed ? 'Chưa trỏ về Router' : 'Chưa thấy ~/.claude'}</span>
              </span>
            </div>
            <p className="settings-ide-desc">
              Cập nhật các biến <code className="mono-text">env</code> trong <code className="mono-text">settings.json</code> để Claude Code
              chạy qua Router bằng API Key Anthropic Console của bạn.
              Gateway <code className="mono-text">/anthropic</code> luôn yêu cầu API Key của Router; nút Kích hoạt tự tạo và ghi key này.
            </p>
          </div>
        </div>

        <div className="settings-ide-actions">
          {(info?.isConfigured || info?.hasBackup) && (
            <button
              type="button"
              className="settings-ide-btn is-danger"
              onClick={() => run('restore', 'Lỗi khôi phục Claude Code')}
              disabled={Boolean(busy)}
            >
              <RotateCcw size={14} />
              <span>{busy === 'restore' ? 'Đang khôi phục...' : 'Khôi phục gốc'}</span>
            </button>
          )}
          <button
            type="button"
            className={`settings-ide-btn ${info?.isConfigured ? '' : 'is-primary'}`}
            onClick={() => run('configure', 'Lỗi cấu hình Claude Code')}
            disabled={Boolean(busy)}
          >
            <Terminal size={14} />
            <span>{busy === 'configure' ? 'Đang cấu hình...' : info?.isConfigured ? 'Đồng bộ lại' : 'Kích hoạt'}</span>
          </button>
        </div>
      </div>

      {(info?.error || modelCount === 0) && (
        <div className="settings-ide-alert">
          <AlertTriangle size={15} />
          <span>
            {info?.error ||
              'Chưa có model Claude nào gọi được. Hãy thêm API Key Anthropic còn credit ở tab Provider rồi quét lại.'}
          </span>
        </div>
      )}

      <div className="settings-ide-strip is-2col">
        <div className="settings-ide-strip-cell">
          <span className="settings-ide-strip-label">Base URL</span>
          <div className="settings-ide-strip-code-row">
            <code className="settings-ide-strip-code" title={baseUrl}>{baseUrl}</code>
            {copyButton(baseUrl, 'claude_base_url', 'Base URL')}
          </div>
          <span className="settings-ide-strip-help">
            {modelCount === undefined ? 'Đang đếm model...' : `${modelCount} model Claude gọi được từ tài khoản của bạn.`}
          </span>
        </div>

        <div className="settings-ide-strip-cell">
          <span className="settings-ide-strip-label">Đường dẫn settings.json</span>
          <div className="settings-ide-strip-code-row">
            <code className="settings-ide-strip-code" title={configPath}>{configPath}</code>
            {copyButton(configPath, 'claude_config_path', 'đường dẫn settings.json')}
          </div>
          <span className="settings-ide-strip-help">
            Giá trị cũ được sao lưu trước khi ghi. Mở lại phiên Claude Code sau khi đổi.
          </span>
        </div>
      </div>
    </section>
  );
}
