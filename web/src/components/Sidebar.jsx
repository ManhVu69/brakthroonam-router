import React, { useState, useEffect } from 'react';
import { Network, Cpu, BarChart3, Settings, Check, Copy, Gauge, Heart, Radio, AlertTriangle, Sparkles, Workflow, Sun, Moon, BookOpen } from 'lucide-react';
import { getStoredThemeMode, resolveEffectiveTheme, setThemeMode, subscribeThemeChanges } from '../utils/theme';

export default function Sidebar({ currentTab, setCurrentTab, status }) {
  const [copied, setCopied] = useState(false);
  const [mitmStatus, setMitmStatus] = useState(null);
  const [mitmActivity, setMitmActivity] = useState(null);
  const [effectiveTheme, setEffectiveTheme] = useState(() => resolveEffectiveTheme(getStoredThemeMode()));

  useEffect(() => {
    let es = null;
    fetch('/api/antigravity/mitm/status')
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d) {
          setMitmStatus(d);
          if (d.latestActivity) setMitmActivity(d.latestActivity);
        }
      })
      .catch(() => {});

    try {
      es = new EventSource('/api/antigravity/mitm/events');
      es.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.status) {
            setMitmStatus(msg.status);
            window.dispatchEvent(new CustomEvent('mitm-sse-status', { detail: msg.status }));
          }
          if (msg.type === 'snapshot') {
            if (msg.status?.latestActivity) setMitmActivity(msg.status.latestActivity);
            else if (Array.isArray(msg.logs) && msg.logs[0]) setMitmActivity(msg.logs[0]);
          } else if (msg.type === 'request_start' || msg.type === 'request_update' || msg.type === 'request_complete' || msg.type === 'request_error') {
            if (msg.data) setMitmActivity(msg.data);
          } else if (msg.type === 'cleared') {
            setMitmActivity(null);
          }
        } catch (_) {}
      };
    } catch (_) {}

    const unsubTheme = subscribeThemeChanges(({ effective }) => {
      setEffectiveTheme(effective);
    });
    const handleLocalMitmStatus = (ev) => {
      if (ev?.detail) {
        setMitmStatus((prev) => ({ ...(prev || {}), ...ev.detail }));
      }
    };
    window.addEventListener('mitm-local-status', handleLocalMitmStatus);

    return () => {
      unsubTheme();
      window.removeEventListener('mitm-local-status', handleLocalMitmStatus);
      if (es) es.close();
    };
  }, []);

  const navItems = [
    { id: 'provider', label: 'Provider', icon: Network },
    { id: 'quotas', label: 'Quota Tracker', icon: Gauge },
    { id: 'skills', label: 'Skills', icon: Sparkles },
    { id: 'combos', label: 'Combos', icon: Cpu },
    { id: 'workflow', label: 'Workflow', icon: Workflow },
    { id: 'usage', label: 'Usage & Analytics', icon: BarChart3 },
    { id: 'settings', label: 'Settings', icon: Settings },
    { id: 'guide', label: 'User Guide', icon: BookOpen },
    { id: 'donate', label: 'Donate & Support', icon: Heart },
  ];

  const handleCopyPort = (e) => {
    e.stopPropagation();
    navigator.clipboard.writeText(`http://localhost:${status?.port || 20129}/v1`);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <aside className="sidebar">
      {/* Brand & App Info */}
      <div className="sidebar-header">
        <div className="logo-badge" title="Brakthroonam Router Local Gateway Engine">
          <img src="/brand/brakthroonam-icon.svg" width="22" height="22" alt="Brakthroonam Logo" style={{ objectFit: 'contain' }} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
          <span className="sidebar-title" style={{ fontSize: '13.5px', fontWeight: 500, color: 'var(--text-main)', letterSpacing: '-0.025em', whiteSpace: 'nowrap' }}>
            Brakthroonam Router
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px', whiteSpace: 'nowrap' }}>
            <span className="sidebar-version" style={{ fontSize: 'var(--text-xs)', whiteSpace: 'nowrap' }}>Gateway</span>
            <span className="badge-tag" style={{ fontSize: 'var(--text-xs)', padding: '1px 6px', borderRadius: 'var(--radius-sm)', whiteSpace: 'nowrap' }}>
              v{status?.version || '1.0.0'}
            </span>
          </div>
        </div>
      </div>

      {/* Navigation Links */}
      <nav className="nav-list">
        <div className="nav-section-head">
          <span className="nav-section-title" style={{ padding: 0 }}>CORE NAVIGATION</span>
          <button
            type="button"
            className="sidebar-theme-btn"
            onClick={(e) => setThemeMode(effectiveTheme === 'dark' ? 'light' : 'dark', e)}
            title={effectiveTheme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
            aria-label={effectiveTheme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
          >
            {effectiveTheme === 'dark' ? <Sun size={12} /> : <Moon size={12} />}
            <span>{effectiveTheme === 'dark' ? 'Sáng' : 'Tối'}</span>
          </button>
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentTab === item.id;
          return (
            <button
              type="button"
              key={item.id}
              className={`nav-item ${isActive ? 'active' : ''}`}
              onClick={() => setCurrentTab(item.id)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                <Icon size={16} className="nav-item-icon" />
                <span className="nav-item-label">{item.label}</span>
              </div>
            </button>
          );
        })}
      </nav>

      {/* Server Status & Gateway Quick-Connect */}
      <div className="sidebar-footer" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {(() => {
          const isMitmActive = Boolean(mitmStatus?.hostsConfigured && mitmStatus?.isRunning);
          const isMitmBroken = Boolean(mitmStatus?.hostsConfigured && !mitmStatus?.isRunning);
          const isMitmPendingHosts = Boolean(!mitmStatus?.hostsConfigured && mitmStatus?.isRunning);
          const openIdeSettings = () => {
            setCurrentTab('settings');
            window.dispatchEvent(new CustomEvent('settings-open-section', { detail: 'ide' }));
          };

          if (isMitmBroken) {
            return (
              <div
                onClick={openIdeSettings}
                title="Hosts đang trỏ 127.0.0.1 nhưng cổng 443 chưa chạy — Bấm để sửa trong Settings"
                style={{
                  background: 'var(--highlight-peach)',
                  border: 'var(--border-width) solid var(--status-danger)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '8px 11px',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px',
                  fontSize: 'var(--text-xs)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontWeight: 700, color: 'var(--status-danger)' }}>
                    <AlertTriangle size={12} />
                    <span>MITM Lỗi :443</span>
                  </span>
                  <span className="mono-text" style={{ fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--status-danger)', background: 'var(--bg-surface)', color: 'var(--status-danger)' }}>
                    ERR
                  </span>
                </div>
                <div style={{ color: 'var(--ink-primary)', fontSize: 'var(--text-xs)', fontWeight: 500 }}>
                  Hosts lệch • Bấm để sửa
                </div>
              </div>
            );
          }

          if (!isMitmActive) {
            return (
              <div
                onClick={openIdeSettings}
                title={
                  isMitmPendingHosts
                    ? 'Cổng 443 đang chạy nhưng file hosts chưa trỏ 127.0.0.1 — Bấm để mở Kết nối IDE'
                    : 'Antigravity MITM Proxy đang tắt — Bấm để mở Kết nối IDE'
                }
                style={{
                  background: isMitmPendingHosts ? 'var(--status-warning-bg)' : 'var(--bg-surface-muted)',
                  border: `1px solid ${isMitmPendingHosts ? 'var(--status-warning-border)' : 'var(--border-subtle)'}`,
                  borderRadius: 'var(--radius-sm)',
                  padding: '8px 11px',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px',
                  fontSize: 'var(--text-xs)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      fontWeight: 700,
                      color: isMitmPendingHosts ? 'var(--status-warning-ink)' : 'var(--ink-secondary)'
                    }}
                  >
                    <Radio size={12} />
                    <span>{isMitmPendingHosts ? 'MITM: Chờ Hosts' : 'MITM: Đang tắt'}</span>
                  </span>
                  <span
                    className="mono-text"
                    style={{
                      fontSize: '10px',
                      fontWeight: 700,
                      padding: '1px 6px',
                      borderRadius: 'var(--radius-sm)',
                      border: `1px solid ${isMitmPendingHosts ? 'var(--status-warning-border)' : 'var(--border-subtle)'}`,
                      background: 'var(--bg-surface)',
                      color: isMitmPendingHosts ? 'var(--status-warning-ink)' : 'var(--ink-muted)'
                    }}
                  >
                    {isMitmPendingHosts ? 'WAIT' : 'OFF'}
                  </span>
                </div>
                <div style={{ color: isMitmPendingHosts ? 'var(--status-warning-ink)' : 'var(--ink-secondary)', fontSize: 'var(--text-xs)', fontWeight: 500 }}>
                  {isMitmPendingHosts ? 'Cổng :443 mở • Chờ UAC Hosts' : 'IDE đi thẳng Google • Bấm bật'}
                </div>
              </div>
            );
          }

          const act = mitmActivity;
          const shortMail = (em) => (em ? String(em).split('@')[0] : '');
          const tier = (act?.actualTier || mitmStatus?.priorityAccount?.tier || 'free').toLowerCase();
          const tierColors = tier === 'ultra'
            ? { bg: 'var(--highlight-peach)', fg: 'var(--ink-primary)' }
            : tier === 'pro'
              ? { bg: 'var(--highlight-mint)', fg: 'var(--ink-primary)' }
              : { bg: 'var(--bg-surface)', fg: 'var(--ink-secondary)' };
          const isStreaming = act?.status === 'streaming';
          const isError = act?.status === 'error';
          const isSwapped = act?.ideEmail && act?.actualEmail && act.ideEmail.toLowerCase() !== act.actualEmail.toLowerCase();

          return (
            <div
              onClick={() => setCurrentTab('usage')}
              title="Nhấp để xem chi tiết MITM Live Execution Trace"
              style={{
                background: act?.isDowngraded ? 'var(--highlight-peach)' : 'var(--bg-surface-muted)',
                border: 'var(--border-width) solid var(--border-ink)',
                borderRadius: 'var(--radius-sm)',
                padding: '9px 11px',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
                fontSize: 'var(--text-xs)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontWeight: 700, color: isError ? 'var(--status-danger)' : 'var(--ink-primary)' }}>
                  <Radio size={12} className={isStreaming ? 'animate-pulse' : ''} />
                  <span>MITM Live</span>
                </span>
                <span className="mono-text" style={{ fontSize: 'var(--text-xs)', fontWeight: 700, padding: '1px 6px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-ink)', background: tierColors.bg, color: tierColors.fg }}>
                  {tier.toUpperCase()}
                </span>
              </div>

              {act ? (
                <>
                  <div className="mono-text" style={{ color: 'var(--ink-primary)', fontSize: 'var(--text-xs)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {isSwapped ? `${shortMail(act.ideEmail)} → ${shortMail(act.actualEmail)}` : shortMail(act.actualEmail)}
                  </div>
                  <div className="mono-text" style={{ color: 'var(--ink-secondary)', fontSize: 'var(--text-xs)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{act.actualModel}</span>
                    <span style={{ color: 'var(--ink-muted)', flexShrink: 0 }}>T{act.modelTier || 2}</span>
                  </div>
                  {act.isDowngraded && (
                    <div className="mono-text" style={{ color: 'var(--status-danger)', fontSize: 'var(--text-xs)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '4px', marginTop: '1px' }}>
                      <AlertTriangle size={12} style={{ flexShrink: 0 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        Hạ: {act.requestedModel} → {act.actualModel}
                      </span>
                    </div>
                  )}
                </>
              ) : (
                <div className="mono-text" style={{ color: 'var(--ink-secondary)', fontSize: 'var(--text-xs)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  #1: {shortMail(mitmStatus?.priorityAccount?.email || mitmStatus?.currentAccount || 'None')}
                </div>
              )}
            </div>
          );
        })()}

        <div className="server-status-card" onClick={handleCopyPort} title="Click để sao chép Endpoint URL">
          <div className="server-status-header">
            <div className="pulse-indicator">
              <span className="pulse-dot"></span>
              <span className="pulse-ping"></span>
            </div>
            <span className="server-status-text" style={{ fontSize: 'var(--text-xs)' }}>Gateway Online</span>
            <span className="server-status-copy-hint">
              {copied ? <Check size={13} style={{ color: 'var(--ink-primary)' }} /> : <Copy size={13} />}
            </span>
          </div>
          <div className="server-status-port" style={{ fontSize: 'var(--text-xs)' }}>
            Port {status?.port || 20129} • /v1
          </div>
        </div>
      </div>
    </aside>
  );
}
