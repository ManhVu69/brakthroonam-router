import React, { useState, useEffect } from 'react';
import { isOutOfCredit } from './account-billing-status';
import { GeminiIcon, OpenAIIcon, ClaudeIcon } from './brand-icons';
import {
  RefreshCw, Activity,
  Server, Cpu, ShieldCheck, ArrowUpRight, Check
} from 'lucide-react';
import ProviderDrawer from './ProviderDrawer';
import CountUpValue from './CountUpValue';

// Curate real flagship models per provider
function getTopModelsForProvider(p) {
  if (!p || !p.models) return [];
  if (p.id === 'gemini') {
    const geminiOnly = p.models.filter(m => m.id.startsWith('gemini') || m.id.startsWith('gpt-oss'));
    return geminiOnly.slice(0, 3);
  }
  if (p.id === 'codex') {
    const priority = ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-sol', 'gpt-4o', 'o3'];
    const found = [];
    for (const pid of priority) {
      const m = p.models.find(x => x.id === pid);
      if (m && !found.includes(m)) found.push(m);
      if (found.length >= 3) break;
    }
    return found.length >= 3 ? found : p.models.slice(0, 3);
  }
  if (p.id === 'claude') {
    return p.models.slice(0, 3);
  }
  return p.models.slice(0, 3);
}

export default function GatewayProvidersView({ status, onStatusChange }) {
  const [providers, setProviders] = useState([]);
  const [accountsMap, setAccountsMap] = useState({});
  const [selectedProvider, setSelectedProvider] = useState(null);
  const [probingAll, setProbingAll] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);

  useEffect(() => {
    const checkHash = () => {
      const hash = window.location.hash;
      const m = hash.match(/^#\/?(?:gateway|provider)\/([a-zA-Z0-9_-]+)/);
      if (m && providers.length > 0) {
        const found = providers.find(p => p.id === m[1]);
        if (found) {
          setSelectedProvider(found);
        }
      }
    };
    checkHash();
    window.addEventListener('hashchange', checkHash);
    return () => window.removeEventListener('hashchange', checkHash);
  }, [providers]);

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  async function fetchData() {
    try {
      const res = await fetch('/api/providers');
      const data = await res.json();
      setProviders(data);

      const accMap = {};
      await Promise.all(
        data.map(async (p) => {
          try {
            const accRes = await fetch(`/api/providers/${p.id}/accounts?live=false`);
            const accList = await accRes.json();
            accMap[p.id] = accList;
          } catch {
            accMap[p.id] = [];
          }
        })
      );
      setAccountsMap(accMap);
    } catch (e) {
      console.error(e);
    }
  }

  // Initial load; fetchData only uses state setters, so it never goes stale
  useEffect(() => {
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleProbeAll = async () => {
    setProbingAll(true);
    try {
      await fetch('/api/providers/probe-all', { method: 'POST' }).catch(() => {});
      await fetchData();
      if (onStatusChange) onStatusChange();
      showToast('Đã hoàn tất kiểm tra trạng thái toàn bộ tài khoản');
    } finally {
      setProbingAll(false);
    }
  };

  // Dedicated drawer view when clicked
  if (selectedProvider) {
    return (
      <ProviderDrawer
        // Fresh drawer state per provider instead of resetting it inside an effect
        key={selectedProvider.id}
        provider={selectedProvider}
        onClose={() => {
          setSelectedProvider(null);
          window.location.hash = '#provider';
          fetchData();
        }}
        onUpdated={fetchData}
      />
    );
  }

  const geminiAccounts = accountsMap['gemini'] || [];
  const codexAccounts = accountsMap['codex'] || [];
  const totalConnected = providers.reduce((acc, p) => acc + (p.connectedCount || 0), 0);
  const totalModels = providers.reduce((acc, p) => acc + (p.models?.length || 0), 0);

  return (
    <div className="gateway-shell">
      {/* Toast Feedback */}
      {toastMessage && (
        <div style={{
          position: 'fixed',
          bottom: '24px',
          right: '24px',
          background: 'var(--bg-surface)',
          color: 'var(--ink-primary)',
          border: 'var(--border-width) solid var(--border-ink)',
          padding: '10px 16px',
          borderRadius: 'var(--radius-md)',
          boxShadow: 'var(--shadow-overlay)',
          fontSize: 'var(--text-sm)',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          zIndex: 9999
        }}>
          <Check size={15} style={{ color: 'var(--ink-primary)' }} />
          {toastMessage}
        </div>
      )}

      {/* 1. Modern Header Command Bar */}
      <header className="gateway-top-bar">
        <div className="brand-hero">
          <div className="brand-logo-gem">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--ink-primary)" strokeWidth="2">
              <rect x="2" y="2" width="20" height="8" rx="2" />
              <rect x="2" y="14" width="20" height="8" rx="2" />
              <line x1="6" y1="6" x2="6.01" y2="6" strokeWidth="3" />
              <line x1="6" y1="18" x2="6.01" y2="18" strokeWidth="3" />
            </svg>
          </div>
          <div className="brand-info">
            <h1>
              Provider
              <span className="live-chip">
                <span className="pulse-dot"></span> Port :{status?.port || 20129}
              </span>
            </h1>
            <p>Hạ tầng định tuyến API và tự động xoay tua đa tài khoản cho Google Gemini, OpenAI Codex &amp; Anthropic Claude</p>
          </div>
        </div>

        <div className="top-toolbar">
          <button
            type="button"
            className="btn-glass"
            onClick={handleProbeAll}
            disabled={probingAll}
            title="Kiểm tra trực tiếp kết nối tất cả tài khoản"
          >
            <RefreshCw size={13} className={probingAll ? 'spin' : ''} />
            <span>{probingAll ? 'Đang Probe...' : 'Probe Toàn Bộ'}</span>
          </button>
        </div>
      </header>

      {/* 2. Unified Metric Ribbon */}
      <section className="metric-ribbon" aria-label="System Metrics">
        <div className="metric-segment">
          <div className="metric-label">
            <Activity size={12} style={{ color: 'var(--ink-primary)' }} />
            <span>Gateway Runtime</span>
          </div>
          <div className="metric-value-row">
            <span className="metric-value metric-port">:{status?.port || 20129}</span>
            <span className="status-dot-mini"></span>
            <span className="metric-tag-mini">Live</span>
          </div>
          <div className="metric-sub">
            {status?.host === '127.0.0.1' ? 'Chỉ máy này' : 'LAN mở · máy khác cần API Key'}
          </div>
        </div>

        <div className="metric-segment">
          <div className="metric-label">
            <Server size={12} style={{ color: 'var(--ink-primary)' }} />
            <span>Pooled Accounts</span>
          </div>
          <div className="metric-value-row">
            <span className="metric-value motion-tnum"><CountUpValue value={totalConnected} /> Accounts</span>
            <span className="metric-tag-mini">{totalConnected > 0 ? 'Ready' : 'Empty'}</span>
          </div>
          <div className="metric-sub">{geminiAccounts.length} Gemini · {codexAccounts.length} Codex</div>
        </div>

        <div className="metric-segment">
          <div className="metric-label">
            <Cpu size={12} style={{ color: 'var(--ink-primary)' }} />
            <span>Catalog Models</span>
          </div>
          <div className="metric-value-row">
            <span className="metric-value motion-tnum"><CountUpValue value={totalModels} /> Models</span>
            <span className="metric-tag-mini">Multi-Tier</span>
          </div>
          <div className="metric-sub">Dynamic Model Chain</div>
        </div>

        <div className="metric-segment">
          <div className="metric-label">
            <ShieldCheck size={12} style={{ color: 'var(--ink-primary)' }} />
            <span>Rate-Limit Shield</span>
          </div>
          <div className="metric-value-row">
            <span className="metric-value">Anti-429 Active</span>
            <span className="metric-tag-mini warning">2-Tier</span>
          </div>
          <div className="metric-sub">Auto Failover · Sticky Session</div>
        </div>
      </section>

      {/* 3. Section Header */}
      <section className="bento-section-header">
        <div>
          <div className="section-eyebrow">Active Infrastructure</div>
          <h2>AI Provider Pools</h2>
          <p>Nhấp vào bất kỳ thẻ provider để cấu hình tài khoản, quét live model probe và thiết lập ma trận fallback</p>
        </div>
      </section>

      {/* 4. Modern Provider Cards Grid */}
      <section className="bento-trio-grid">
        {providers.map((p) => {
          const hasConnected = (p.connectedCount || 0) > 0;
          const accounts = accountsMap[p.id] || [];
          const isGemini = p.id === 'gemini';
          const isCodex = p.id === 'codex';
          const isClaude = p.id === 'claude';
          const themeClass = isGemini ? 'gemini-theme' : isCodex ? 'codex-theme' : 'claude-theme';

          const topModels = getTopModelsForProvider(p);

          return (
            <article
              key={p.id}
              className={`provider-card-v2 ${themeClass}`}
              onClick={() => {
                setSelectedProvider(p);
                window.location.hash = `#provider/${p.id}`;
              }}
              tabIndex={0}
              role="button"
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  setSelectedProvider(p);
                  window.location.hash = `#provider/${p.id}`;
                }
              }}
            >
              {/* Header: Logo, Name, Badge, Status */}
              <div className="card-top-meta">
                <div className="card-brand-group">
                  <div className="card-logo-badge">
                    {isGemini && <GeminiIcon size={20} />}
                    {isCodex && <OpenAIIcon size={20} />}
                    {isClaude && <ClaudeIcon size={20} />}
                  </div>
                  <div className="card-titles">
                    <h3>{p.name}</h3>
                    <span>{isGemini ? 'Google Workspace & AI Studio' : isCodex ? 'Codex CLI & ChatGPT Backend' : 'Anthropic Direct Protocol'}</span>
                  </div>
                </div>

                <span className={`card-status-pill ${hasConnected ? 'active' : 'empty'}`}>
                  {hasConnected ? `● ${p.connectedCount} Active` : '○ Standby'}
                </span>
              </div>

              {/* Account Pool Tray */}
              <div className="card-accounts-block">
                <div className="block-header-label">
                  <span>Tài Khoản Kết Nối ({accounts.length})</span>
                  {accounts.length > 0 && <span>Gói</span>}
                </div>

                {accounts.length > 0 ? (
                  accounts.slice(0, 3).map((acc, idx) => {
                    const email = acc.email || acc.name || 'Active session';
                    const initial = (email[0] || 'A').toUpperCase();
                    const accTier = (acc.account_tier || '').toLowerCase();
                    const displayTierText = accTier
                      ? accTier.toUpperCase()
                      : (acc.auth_type === 'oauth' ? 'OAUTH' : 'API');
                    const displayTierClass = accTier || (acc.auth_type === 'oauth' ? 'free' : 'api');
                    const isDisabled = acc.is_active === 0 || acc.is_active === false;
                    const isFailed = acc.test_status === 'failed';

                    return (
                      <div key={acc.id || idx} className={`acc-row-v2${isDisabled ? ' is-disabled' : ''}`}>
                        <div className="acc-user-info">
                          <div className="acc-avatar-v2">
                            {initial}
                          </div>
                          <span className="acc-email-text" title={email}>{email}</span>
                        </div>
                        <div className="acc-meta-right">
                          {isDisabled ? (
                            <span className="acc-state-pill off" title="Tài khoản đang tắt xoay tua">
                              Tắt
                            </span>
                          ) : isOutOfCredit(acc) ? (
                            <span className="acc-state-pill error" title={acc.test_message}>
                              Không có credit API
                            </span>
                          ) : isFailed ? (
                            <span
                              className="acc-state-pill error"
                              title={acc.test_message || acc.last_error || 'Kết nối tài khoản bị lỗi'}
                            >
                              Lỗi
                            </span>
                          ) : null}
                          <span
                            className={`tier-badge-pill compact mono-text tier-${displayTierClass}`}
                            title={acc.account_tier_label || displayTierText}
                          >
                            {displayTierText}
                          </span>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="acc-row-v2" style={{ color: 'var(--ink-muted)', fontSize: 'var(--text-sm)' }}>
                    <span>Chưa liên kết tài khoản nào</span>
                    <span style={{ background: 'var(--highlight-mint)', color: 'var(--ink-primary)', padding: '1px 6px', borderRadius: 'var(--radius-sm)', fontWeight: 600 }}>+ Thêm ngay</span>
                  </div>
                )}
              </div>

              {/* Model Catalog Preview */}
              <div className="card-models-block">
                <div className="block-header-label">
                  <span>Model Tiêu Biểu &amp; Context</span>
                </div>
                <div className="model-chip-row">
                  {topModels.map((m) => {
                    const ctx = m.ctx || (m.contextWindow >= 1000000 ? `${(m.contextWindow / 1000000).toFixed(1)}M` : '128k');
                    return (
                      <span key={m.id} className="model-pill-v2">
                        {m.id} <span className="ctx-badge">{ctx}</span>
                      </span>
                    );
                  })}
                  {(p.models?.length || 0) > 3 && (
                    <span className="model-pill-v2 more-count">+{p.models.length - 3} models</span>
                  )}
                </div>
              </div>

              {/* Footer */}
              <div className="card-footer-v2">
                <span className="card-spec-text" title={isGemini ? 'OAuth 2.0 • 2.0M Context • 2-Tier Fallback' : isCodex ? 'Session Token • Sticky Affinity' : 'Upstream Direct • Zero Retain'}>
                  {isGemini && 'OAuth 2.0 • 2.0M • 2-Tier'}
                  {isCodex && 'Session Token • Sticky'}
                  {isClaude && 'Upstream Direct • 0-Retain'}
                </span>
                <span className="card-action-btn">
                  Quản lý tài khoản <ArrowUpRight size={13} />
                </span>
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}
