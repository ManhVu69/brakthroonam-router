import React, { useState, useEffect, useRef } from 'react';
import { Network, Cpu, BarChart3, Settings, Check, Copy, Gauge, Heart, Sparkles, Workflow, Sun, Moon, BookOpen, Zap, MonitorCog, ZapOff } from 'lucide-react';
import { getStoredThemeMode, resolveEffectiveTheme, setThemeMode, subscribeThemeChanges } from '../utils/theme';
import { getStoredMotionMode, isMotionReduced, nextMotionMode, setMotionMode, subscribeMotionChanges } from '../utils/motion-preference';
import { useStretchyIndicator } from '../hooks/use-stretchy-indicator';

const motionIcons = { on: Zap, system: MonitorCog, off: ZapOff };

export default function Sidebar({ currentTab, setCurrentTab, status, isMobileOpen = false }) {
  const [copied, setCopied] = useState(false);
  const [mitmStatus, setMitmStatus] = useState(null);
  const [mitmActivity, setMitmActivity] = useState(null);
  const [effectiveTheme, setEffectiveTheme] = useState(() => resolveEffectiveTheme(getStoredThemeMode()));
  const [motion, setMotion] = useState(() => ({
    mode: getStoredMotionMode(),
    effective: isMotionReduced() ? 'reduce' : 'full',
  }));
  const navRef = useRef(null);
  useStretchyIndicator(navRef, currentTab, 'y', isMobileOpen);

  useEffect(() => subscribeMotionChanges(setMotion), []);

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
        } catch {}
      };
    } catch {}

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

  const MotionIcon = motionIcons[motion.mode];
  const motionLabels = {
    on: 'Hiệu ứng: Luôn bật — nhấp để theo hệ thống',
    system: `Hiệu ứng: Theo hệ thống (Windows đang ${motion.effective === 'reduce' ? 'tắt' : 'bật'}) — nhấp để tắt`,
    off: 'Hiệu ứng: Tắt — nhấp để luôn bật',
  };
  const motionLabel = motionLabels[motion.mode];

  return (
    <aside id="app-sidebar" className={`sidebar${isMobileOpen ? ' sidebar--open' : ''}`}>
      {/* Brand & App Info */}
      <div className="sidebar-header">
        <div className="logo-badge" title="Brakthroonam Router Local Gateway Engine">
          <img src="/brand/brakthroonam-icon.svg" width="22" height="22" alt="Brakthroonam Logo" style={{ objectFit: 'contain' }} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
          <span className="sidebar-title" style={{ fontSize: '13.5px', fontWeight: 500, color: 'var(--text-main)', letterSpacing: '-0.025em', whiteSpace: 'nowrap' }}>
            Brakthroonam Router
          </span>
          <div style={{ display: 'flex', alignItems: 'center', marginTop: '3px', whiteSpace: 'nowrap' }}>
            <span className="badge-tag" style={{ fontSize: '11px', padding: '1px 6px', borderRadius: 'var(--radius-sm)', whiteSpace: 'nowrap' }}>
              v{status?.version || '1.0.0'}
            </span>
          </div>
        </div>
      </div>

      {/* Navigation Links */}
      <nav className="nav-list" ref={navRef}>
        <span className="nav-pill stretchy-indicator" data-stretchy-indicator aria-hidden="true" />
        <div className="nav-section-head">
          <span className="nav-section-title" style={{ padding: 0 }}>CORE NAVIGATION</span>
          <div className="sidebar-head-actions">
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
            <button
              type="button"
              className="sidebar-theme-btn is-icon"
              onClick={() => setMotionMode(nextMotionMode(motion.mode))}
              title={motionLabel}
              aria-label={motionLabel}
            >
              <MotionIcon size={12} aria-hidden="true" />
            </button>
          </div>
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentTab === item.id;
          return (
            <button
              type="button"
              key={item.id}
              data-indicator-key={item.id}
              aria-current={isActive ? 'page' : undefined}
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
      <div className="sidebar-footer">
        <div className="sidebar-status-dock">
          {(() => {
            const isMitmActive = Boolean(mitmStatus?.hostsConfigured && mitmStatus?.isRunning);
            const isMitmBroken = Boolean(mitmStatus?.hostsConfigured && !mitmStatus?.isRunning);
            const isMitmPendingHosts = Boolean(!mitmStatus?.hostsConfigured && mitmStatus?.isRunning);
            const openIdeSettings = () => {
              setCurrentTab('settings');
              window.dispatchEvent(new CustomEvent('settings-open-section', { detail: 'ide' }));
            };

            const act = mitmActivity;
            const shortMail = (em) => (em ? String(em).split('@')[0] : '');
            const tier = (act?.actualTier || mitmStatus?.priorityAccount?.tier || 'free').toLowerCase();
            const isSwapped = act?.ideEmail && act?.actualEmail && act.ideEmail.toLowerCase() !== act.actualEmail.toLowerCase();

            let rowClass = 'sidebar-status-row';
            let dotClass = 'sidebar-status-dot';
            let pillClass = 'sidebar-status-pill';
            let pillText = 'OFF';
            let tooltipText = 'Antigravity MITM Proxy đang tắt (IDE đi thẳng Google) — Nhấp để mở Settings → Kết nối IDE';
            let onRowClick = openIdeSettings;

            if (isMitmBroken) {
              rowClass += ' sidebar-status-row--danger';
              dotClass += ' sidebar-status-dot--danger';
              pillClass += ' sidebar-status-pill--danger';
              pillText = 'ERR';
              tooltipText = 'Hosts đang trỏ 127.0.0.1 nhưng cổng :443 chưa chạy — Nhấp để sửa trong Settings';
            } else if (isMitmPendingHosts) {
              rowClass += ' sidebar-status-row--warning';
              dotClass += ' sidebar-status-dot--warning';
              pillClass += ' sidebar-status-pill--warning';
              pillText = 'WAIT';
              tooltipText = 'Cổng :443 đang chạy nhưng file hosts chưa trỏ 127.0.0.1 — Nhấp để mở Kết nối IDE';
            } else if (isMitmActive) {
              dotClass += act?.status === 'error' ? ' sidebar-status-dot--danger' : ' sidebar-status-dot--live';
              pillClass += act?.isDowngraded ? ' sidebar-status-pill--warning' : ' sidebar-status-pill--live';
              pillText = act?.isDowngraded ? 'Live !' : 'Live';
              onRowClick = () => setCurrentTab('usage');

              const accountInfo = act
                ? `${isSwapped ? `${shortMail(act.ideEmail)} → ${shortMail(act.actualEmail)}` : shortMail(act.actualEmail)} • ${act.actualModel}`
                : `#1: ${shortMail(mitmStatus?.priorityAccount?.email || mitmStatus?.currentAccount || 'None')}`;
              const downgradeInfo = act?.isDowngraded ? ` • Hạ: ${act.requestedModel} → ${act.actualModel}` : '';
              tooltipText = `MITM Live (${tier.toUpperCase()}) • ${accountInfo}${downgradeInfo} — Nhấp để xem Execution Trace`;
            }

            return (
              <button
                type="button"
                className={rowClass}
                onClick={onRowClick}
                title={tooltipText}
              >
                <span className="sidebar-status-left">
                  <span className={dotClass} />
                  <span>MITM Proxy</span>
                </span>
                <span className={pillClass}>{pillText}</span>
              </button>
            );
          })()}

          <button
            type="button"
            className="sidebar-status-row"
            onClick={handleCopyPort}
            title={`Endpoint: http://localhost:${status?.port || 20129}/v1 — Nhấp để sao chép`}
          >
            <span className="sidebar-status-left">
              <span className="pulse-indicator">
                <span className="pulse-dot"></span>
                <span className="pulse-ping"></span>
              </span>
              <span>Gateway</span>
            </span>
            <span className="sidebar-status-right">
              <span>:{status?.port || 20129}</span>
              {copied ? <Check size={12} style={{ color: 'var(--status-success-ink)' }} /> : <Copy size={12} />}
            </span>
          </button>
        </div>
      </div>
    </aside>
  );
}
