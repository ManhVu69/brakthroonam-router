import React, { useState } from 'react';
import { AlertTriangle, Check, Copy, MessageSquare, Plug, Unplug } from 'lucide-react';

const CODE_TAB_LABELS = {
  configured: 'Đã đăng ký',
  not_configured: 'Chưa đăng ký',
  cli_missing: 'Chưa cài Claude CLI',
  unknown: 'Không đọc được trạng thái'
};

export default function ClaudeAppMcpCard({ info, copiedId, onCopy, onChanged, showToast }) {
  const [busy, setBusy] = useState(null); // 'configure' | 'restore'
  const chatOn = Boolean(info?.desktopConfigured);
  const codeOn = info?.claudeCodeCli === 'configured';
  const connected = chatOn || codeOn;
  const configPath = info?.desktopConfigPath || 'claude_desktop_config.json';
  const unsupported = info?.supported === false;

  const run = async (action, failureLabel) => {
    try {
      setBusy(action);
      const res = await fetch(`/api/clients/claude-mcp/${action}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || failureLabel);
      }
      showToast(data.message, data.targets?.claudeCode === 'failed' ? 'error' : 'success');
      await onChanged();
    } catch (err) {
      showToast(`${failureLabel}: ${err.message}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="settings-ide-card">
      <div className="settings-ide-head">
        <div className="settings-ide-head-left">
          <div className={`settings-ide-icon ${connected ? 'is-sky' : 'is-muted'}`}>
            <MessageSquare size={20} />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="settings-ide-title-row">
              <h2 className="settings-ide-title">App Claude (Chat &amp; Code)</h2>
              <span className={`settings-ide-badge ${connected ? 'is-active' : 'is-muted'}`}>
                <span className="settings-ide-badge-dot" aria-hidden="true" />
                <span>{connected ? 'Đã kết nối' : 'Chưa kết nối'}</span>
              </span>
            </div>
            <p className="settings-ide-desc">
              App Claude vẫn đăng nhập và dùng gói Pro của bạn. Router được thêm vào dưới dạng 2 công cụ MCP:{' '}
              <code className="mono-text">list_models</code> (xem model/combo) và{' '}
              <code className="mono-text">ask_model</code> (nhờ Gemini, Codex hoặc combo trả lời). Router phải đang chạy khi dùng.
            </p>
          </div>
        </div>

        <div className="settings-ide-actions">
          {(connected || info?.hasBackup) && (
            <button
              type="button"
              className="settings-ide-btn is-danger"
              onClick={() => run('restore', 'Lỗi gỡ kết nối app Claude')}
              disabled={Boolean(busy) || unsupported}
            >
              <Unplug size={14} />
              <span>{busy === 'restore' ? 'Đang gỡ...' : 'Gỡ kết nối'}</span>
            </button>
          )}
          <button
            type="button"
            className={`settings-ide-btn ${connected ? '' : 'is-primary'}`}
            onClick={() => run('configure', 'Lỗi kết nối app Claude')}
            disabled={Boolean(busy) || unsupported}
          >
            <Plug size={14} />
            <span>{busy === 'configure' ? 'Đang kết nối...' : 'Kết nối app Claude'}</span>
          </button>
        </div>
      </div>

      {(info?.error || unsupported) && (
        <div className="settings-ide-alert">
          <AlertTriangle size={15} />
          <span>{info?.error || 'Chưa hỗ trợ bản .exe, hãy chạy Router bằng node.'}</span>
        </div>
      )}

      <div className="settings-ide-strip is-2col">
        <div className="settings-ide-strip-cell">
          <span className="settings-ide-strip-label">Chat: {chatOn ? 'Đã cấu hình' : 'Chưa cấu hình'}</span>
          <div className="settings-ide-strip-code-row">
            <code className="settings-ide-strip-code" title={configPath}>{configPath}</code>
            <button
              type="button"
              className="settings-ide-inline-copy"
              onClick={() => onCopy(configPath, 'claude_mcp_config_path', 'Đã sao chép đường dẫn cấu hình')}
              title="Sao chép đường dẫn cấu hình"
              aria-label="Sao chép đường dẫn cấu hình"
            >
              {copiedId === 'claude_mcp_config_path' ? <Check size={13} /> : <Copy size={13} />}
            </button>
          </div>
          <span className="settings-ide-strip-help">
            Các MCP server khác được giữ nguyên. Thoát hẳn app Claude (cả biểu tượng ở khay hệ thống) rồi mở lại sau khi đổi. Nếu mở lại vẫn báo chưa kết nối, hãy thoát app rồi bấm kết nối lần nữa.
          </span>
        </div>

        <div className="settings-ide-strip-cell">
          <span className="settings-ide-strip-label">Tab Code</span>
          <div className="settings-ide-strip-code-row">
            <code className="settings-ide-strip-code">
              {info ? CODE_TAB_LABELS[info.claudeCodeCli] : 'Đang kiểm tra...'}
            </code>
          </div>
          <span className="settings-ide-strip-help">
            Đăng ký server user-scope bằng lệnh <code className="mono-text">claude mcp</code>.
          </span>
        </div>
      </div>
    </section>
  );
}
