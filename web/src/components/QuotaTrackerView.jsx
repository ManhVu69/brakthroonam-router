import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  RotateCw, Zap, Trash2, Eye, EyeOff, Layers,
  Hourglass, Ban, CheckCircle2, RefreshCw, Copy, Check,
  Activity, Gauge, ShieldCheck, ArrowRight, SlidersHorizontal, AlertCircle
} from 'lucide-react';
import CustomSelect from './CustomSelect';

// 1. Google Antigravity Official Logo (from Antigravity binary /brand/antigravity-icon.png)
function AntigravityIcon({ size = 20 }) {
  return (
    <img
      src="/brand/antigravity-icon.png"
      width={size}
      height={size}
      alt="Antigravity Logo"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        objectFit: 'contain',
        flexShrink: 0,
        borderRadius: '5px'
      }}
    />
  );
}

// 2. OpenAI Official Mathematical Vector Rosette SVG (Smooth vector curves, 0% pixelation, no sharp corner artifacts)
function OpenAIIcon({ size = 20, color = '#10b981' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={color}
      style={{ flexShrink: 0, display: 'inline-block' }}
      aria-hidden="true"
    >
      <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.08 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.493zm-9.66-4.22a4.47 4.47 0 0 1-.534-3.037l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062l-4.832 2.79a4.5 4.5 0 0 1-6.15-1.622zm-1.89-9.52a4.484 4.484 0 0 1 2.34-1.996v5.665a.792.792 0 0 0 .39.681l5.84 3.37-2.02 1.168a.082.082 0 0 1-.071 0l-4.83-2.79a4.508 4.508 0 0 1-1.65-6.098zm15.908 3.73-5.84-3.37 2.02-1.168a.082.082 0 0 1 .071 0l4.83 2.79a4.5 4.5 0 0 1 1.65 6.098 4.494 4.494 0 0 1-2.34 2v-5.669a.783.783 0 0 0-.391-.681zm2.01-3.69a4.47 4.47 0 0 1 .533 3.037l-.142-.085-4.783-2.759a.771.771 0 0 0-.78 0l-5.843 3.369v-2.332a.08.08 0 0 1 .033-.062l4.832-2.79a4.5 4.5 0 0 1 6.15 1.632zM8.307 8.328l2.02-1.168a.076.076 0 0 1 .077 0l4.832 2.79a4.495 4.495 0 0 1 1.65 6.098 4.48 4.48 0 0 1-2.34 2v-5.665a.792.792 0 0 0-.39-.681zm.996 3.12 2.697-1.558 2.698 1.558v3.114l-2.698 1.558-2.697-1.558z" />
    </svg>
  );
}

// 3. Anthropic Official Asterisk Logo SVG
function ClaudeIcon({ size = 20, color = '#D97757' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={{ flexShrink: 0 }}>
      <path
        d="M12 2.5v5.2m0 8.6v5.2M2.5 12h5.2m8.6 0h5.2M5.28 5.28l3.68 3.68m6.08 6.08l3.68 3.68M5.28 18.72l3.68-3.68m6.08-6.08l3.68-3.68"
        stroke={color}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <circle cx="12" cy="12" r="2.2" fill={color} />
    </svg>
  );
}


// Module-level snapshot cache to avoid empty-state flash when switching tabs back to #quotas
let lastAccountsSnapshot = null;

export default function QuotaTrackerView() {
  const REFRESH_INTERVAL = 15;
  const [accounts, setAccounts] = useState(() => lastAccountsSnapshot ?? []);
  const [loading, setLoading] = useState(() => lastAccountsSnapshot === null);
  const [loadError, setLoadError] = useState(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [providerFilter, setProviderFilter] = useState('all'); // 'all' | 'antigravity' | 'codex'
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'active' | 'turned-off'
  const [isExpiringFirst, setIsExpiringFirst] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [countdown, setCountdown] = useState(REFRESH_INTERVAL);
  const [hiddenQuotas, setHiddenQuotas] = useState({}); // { `${accountId}-${quotaIdx}`: true }
  const [toastMessage, setToastMessage] = useState(null);
  const [copiedEmail, setCopiedEmail] = useState(null);
  const requestSeqRef = useRef(0);

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const handleCopyEmail = (email) => {
    navigator.clipboard.writeText(email);
    setCopiedEmail(email);
    setTimeout(() => setCopiedEmail(null), 1800);
    showToast(`Đã sao chép email: ${email}`);
  };

  const fetchAccounts = useCallback(async (silent = false, forceRefresh = false) => {
    const reqSeq = ++requestSeqRef.current;
    if (!silent) {
      setIsRefreshing(true);
      if (lastAccountsSnapshot === null) {
        setLoading(true);
        setLoadError(null);
      }
    }
    try {
      const res = await fetch(`/api/quota-tracker?_t=${Date.now()}${forceRefresh ? '&refresh=true' : ''}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache'
        }
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      if (data && Array.isArray(data.accounts)) {
        if (reqSeq !== requestSeqRef.current) return;
        lastAccountsSnapshot = data.accounts;
        setAccounts(data.accounts);
        setLoadError(null);
      } else {
        throw new Error('Invalid quota payload');
      }
    } catch (e) {
      if (reqSeq !== requestSeqRef.current) return;
      console.error('Failed to fetch quota accounts', e);
      setLoadError('Không thể kết nối tới Gateway để tải dữ liệu hạn mức.');
    } finally {
      if (reqSeq === requestSeqRef.current) {
        setLoading(false);
      }
      if (!silent) {
        setTimeout(() => setIsRefreshing(false), 300);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchAccounts(lastAccountsSnapshot !== null);
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchAccounts]);

  // Auto-refresh countdown loop
  useEffect(() => {
    if (!autoRefresh) return;

    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          fetchAccounts(true);
          return REFRESH_INTERVAL;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      clearInterval(timer);
    };
  }, [autoRefresh, fetchAccounts]);

  const handleManualRefresh = () => {
    setCountdown(REFRESH_INTERVAL);
    fetchAccounts(false, true);
    showToast('Quotas đã được làm mới trực tiếp từ Provider API');
  };

  // Toggle single account active status
  const handleToggleAccount = async (account) => {
    const nextActive = !account.isActive;
    // Optimistic update
    setAccounts((prev) => {
      const next = prev.map((acc) => (acc.id === account.id ? { ...acc, isActive: nextActive } : acc));
      lastAccountsSnapshot = next;
      return next;
    });

    try {
      const res = await fetch('/api/quota-tracker/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: account.id, isActive: nextActive })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data?.success) {
        showToast(`Đã ${nextActive ? 'BẬT' : 'TẮT'} tài khoản ${account.email}`);
      } else {
        fetchAccounts(true); // rollback
      }
    } catch (e) {
      console.error(e);
      fetchAccounts(true); // rollback
    }
  };

  // Batch toggle: Turn off empty
  const handleTurnOffEmpty = async () => {
    try {
      setAccounts((prev) => {
        const next = prev.map((acc) => {
          if (acc.minRemaining === 0) {
            return { ...acc, isActive: false };
          }
          return acc;
        });
        lastAccountsSnapshot = next;
        return next;
      });

      const res = await fetch('/api/quota-tracker/batch-toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'turn-off-empty' })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      showToast('Đã tự động tắt toàn bộ tài khoản cạn hạn mức (0%)');
    } catch (e) {
      console.error(e);
      fetchAccounts(true);
    }
  };

  // Batch toggle: Turn on available
  const handleTurnOnAvailable = async () => {
    try {
      setAccounts((prev) => {
        const next = prev.map((acc) => {
          if (acc.minRemaining > 0) {
            return { ...acc, isActive: true };
          }
          return acc;
        });
        lastAccountsSnapshot = next;
        return next;
      });

      const res = await fetch('/api/quota-tracker/batch-toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'turn-on-available' })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      showToast('Đã kích hoạt lại toàn bộ tài khoản còn hạn ngạch');
    } catch (e) {
      console.error(e);
      fetchAccounts(true);
    }
  };

  // Delete account from database
  const handleDeleteAccount = async (account) => {
    if (!window.confirm(`Bạn có chắc muốn xóa tài khoản ${account.email} (${account.providerTitle}) khỏi hệ thống?`)) {
      return;
    }
    try {
      const provParam = account.provider === 'codex' ? 'codex' : (account.provider === 'claude' ? 'claude' : 'gemini');
      const res = await fetch(`/api/providers/${provParam}/accounts/${account.id}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        setAccounts((prev) => {
          const next = prev.filter((acc) => acc.id !== account.id);
          lastAccountsSnapshot = next;
          return next;
        });
        showToast(`Đã xóa tài khoản ${account.email}`);
        fetchAccounts(true);
      } else {
        showToast('Lỗi khi xóa tài khoản');
      }
    } catch (e) {
      console.error(e);
      showToast('Lỗi kết nối khi xóa tài khoản');
    }
  };

  const toggleHideQuota = (accId, idx) => {
    const key = `${accId}-${idx}`;
    setHiddenQuotas((prev) => ({
      ...prev,
      [key]: !prev[key]
    }));
  };


  const isInitialLoading = loading && accounts.length === 0;
  const isInitialError = !loading && Boolean(loadError) && accounts.length === 0;

  // Options for custom GlassSelect dropdowns
  const providerOptions = useMemo(() => {
    const totalCount = accounts.length;
    const codexCount = accounts.filter(a => a.provider === 'codex').length;
    const antiCount = accounts.filter(a => a.provider === 'antigravity').length;

    return [
      {
        value: 'all',
        label: isInitialLoading ? 'Tất cả Provider' : `Tất cả Provider (${totalCount})`,
        icon: <Layers size={14} color="var(--ink-primary)" />,
        count: totalCount
      },
      {
        value: 'codex',
        label: 'OpenAI Codex',
        icon: <OpenAIIcon size={14} color="#10b981" />,
        count: codexCount
      },
      {
        value: 'antigravity',
        label: 'Google Antigravity',
        icon: <AntigravityIcon size={14} />,
        count: antiCount
      }
    ];
  }, [accounts, isInitialLoading]);

  const statusOptions = useMemo(() => {
    const activeCount = accounts.filter(a => a.isActive).length;
    const pausedCount = accounts.filter(a => !a.isActive).length;

    return [
      {
        value: 'all',
        label: 'Tất cả trạng thái',
        icon: <Activity size={14} color="var(--ink-primary)" />
      },
      {
        value: 'active',
        label: `Đang hoạt động (${activeCount})`,
        icon: <span className="status-dot green" />
      },
      {
        value: 'turned-off',
        label: `Tạm tắt (${pausedCount})`,
        icon: <span className="status-dot gray" />
      }
    ];
  }, [accounts]);

  // Filter and sort accounts
  const displayedAccounts = useMemo(() => {
    let list = [...accounts];

    if (providerFilter !== 'all') {
      list = list.filter((a) => a.provider === providerFilter);
    }

    if (statusFilter === 'active') {
      list = list.filter((a) => a.isActive);
    } else if (statusFilter === 'turned-off') {
      list = list.filter((a) => !a.isActive);
    }

    if (isExpiringFirst) {
      list.sort((a, b) => a.minRemaining - b.minRemaining);
    }

    return list;
  }, [accounts, providerFilter, statusFilter, isExpiringFirst]);

  // Executive Telemetry Analytics
  const telemetry = useMemo(() => {
    const totalAccs = accounts.length;
    const activeAccs = accounts.filter(a => a.isActive).length;
    
    let totalQuotasCount = 0;
    let sumPercentages = 0;
    let soonestReset = null;

    accounts.forEach(acc => {
      (acc.quotas || []).forEach(q => {
        totalQuotasCount++;
        sumPercentages += (q.remainingPercentage || 0);
        if (q.resetTime && q.remainingPercentage < 100) {
          if (!soonestReset || q.resetTime < soonestReset) {
            soonestReset = q.resetTime;
          }
        }
      });
    });

    const avgHealth = totalQuotasCount > 0 ? Math.round(sumPercentages / totalQuotasCount) : 100;

    return {
      totalAccs,
      activeAccs,
      totalQuotasCount,
      avgHealth,
      soonestReset: soonestReset || 'Đầy hạn ngạch'
    };
  }, [accounts]);

  return (
    <div className="quota-tracker-shell">
      {/* Toast Notification */}
      {toastMessage && (
        <div style={{
          position: 'fixed',
          bottom: '24px',
          right: '24px',
          backgroundColor: 'var(--bg-surface)',
          color: 'var(--ink-primary)',
          border: 'var(--border-width) solid var(--border-ink)',
          padding: '10px 18px',
          borderRadius: 'var(--radius-md)',
          fontSize: 'var(--text-sm)',
          fontWeight: 600,
          boxShadow: 'var(--shadow-mint)',
          zIndex: 9999,
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          fontFamily: 'var(--font-sans)',
          animation: 'fadeIn 0.15s ease'
        }}>
          <CheckCircle2 size={16} color="var(--ink-primary)" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* 1. Header Row */}
      <div className="quota-header-row">
        <div className="quota-title-lockup">
          <div className="quota-title-icon-box">
            <Gauge size={22} />
          </div>
          <div className="quota-title-text">
            <h1>
              Quota Tracker
              <span className="quota-status-pill">
                <span className="pulse-dot"></span>
                Live Monitor
              </span>
            </h1>
            <p>
              Theo dõi hạn mức API, chu kỳ reset 5h & Weekly, tự động điều phối tài khoản chống lỗi HTTP 429.
            </p>
          </div>
        </div>

        {/* Right quick stats / direct link */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button
            type="button"
            className="quota-action-btn primary-subtle"
            onClick={() => { window.location.hash = '#gateway'; }}
            title="Thêm tài khoản hoặc cấu hình token"
          >
            <span>+ Cấu hình Gateway</span>
            <ArrowRight size={13} />
          </button>
        </div>
      </div>

      {/* 2. Executive Telemetry Ribbon (4 Cards) */}
      <div className="quota-telemetry-strip">
        <div className="quota-telemetry-card">
          <span className="kpi-label">Tài khoản giám sát</span>
          <div className="kpi-val">
            {isInitialLoading || isInitialError ? (
              <>
                <span>--</span>
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)', fontWeight: 500 }}>/ --</span>
              </>
            ) : (
              <>
                <span>{telemetry.activeAccs}</span>
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)', fontWeight: 500 }}>/ {telemetry.totalAccs}</span>
              </>
            )}
          </div>
          <span className="kpi-sub">
            {isInitialLoading
              ? 'Đang đồng bộ từ Gateway...'
              : isInitialError
                ? 'Không thể tải danh sách'
                : `${telemetry.totalQuotasCount} hạn ngạch API đang đo`}
          </span>
        </div>

        <div className="quota-telemetry-card">
          <span className="kpi-label">Sức khỏe Quota trung bình</span>
          <div className={`kpi-val ${!isInitialLoading && !isInitialError && telemetry.avgHealth <= 50 ? 'is-warn' : ''}`}>
            <span>{isInitialLoading || isInitialError ? '--%' : `${telemetry.avgHealth}%`}</span>
          </div>
          <span className="kpi-sub">
            {isInitialLoading
              ? 'Đang kiểm tra hạn mức...'
              : isInitialError
                ? 'Chưa có dữ liệu đo'
                : (telemetry.avgHealth >= 90 ? 'Hạn mức rất dồi dào' : 'Cần chú ý xoay tua')}
          </span>
        </div>

        <div className="quota-telemetry-card">
          <span className="kpi-label">Reset gần nhất</span>
          <div className="kpi-val" style={{ fontSize: 'var(--text-lg)' }}>
            <span>
              {isInitialLoading
                ? 'Đang đồng bộ...'
                : isInitialError
                  ? 'Chưa rõ'
                  : telemetry.soonestReset}
            </span>
          </div>
          <span className="kpi-sub">
            Tự động hồi phục token
          </span>
        </div>

        <div className="quota-telemetry-card">
          <span className="kpi-label">Auto-Sync Engine</span>
          <div className="kpi-val" style={{ fontSize: 'var(--text-lg)' }}>
            <span style={{ color: autoRefresh ? 'var(--ink-primary)' : 'var(--ink-muted)' }}>
              {autoRefresh ? `Đang bật (${countdown}s)` : 'Tạm dừng'}
            </span>
          </div>
          <span className="kpi-sub">
            Đồng bộ nền ngầm không reload trang
          </span>
        </div>
      </div>

      {/* 3. Toolbar / Filters Bar */}
      <div className="quota-toolbar">
        <div className="quota-toolbar-group">
          {/* Provider Filter - Shared CustomSelect */}
          <CustomSelect
            size="sm"
            value={providerFilter}
            onChange={setProviderFilter}
            options={providerOptions}
            icon={Layers}
            placeholder="Lọc Provider..."
            ariaLabel="Lọc Provider"
          />

          {/* Status Filter - Shared CustomSelect */}
          <CustomSelect
            size="sm"
            value={statusFilter}
            onChange={setStatusFilter}
            options={statusOptions}
            icon={Activity}
            placeholder="Lọc trạng thái..."
            ariaLabel="Lọc trạng thái"
          />

          {/* Expiring First Button */}
          <button
            type="button"
            className={`quota-filter-pill-btn ${isExpiringFirst ? 'active' : ''}`}
            onClick={() => setIsExpiringFirst(!isExpiringFirst)}
          >
            <Hourglass size={13} />
            <span>Hết hạn ngạch trước</span>
          </button>
        </div>

        <div className="quota-toolbar-group">
          {/* Batch Actions */}
          <button
            type="button"
            className="quota-action-btn danger-subtle"
            onClick={handleTurnOffEmpty}
            title="Tắt các tài khoản đã hết hạn mức để router không chuyển request vào"
          >
            <Ban size={13} />
            <span>Tắt tài khoản hết Quota</span>
          </button>

          <button
            type="button"
            className="quota-action-btn success-subtle"
            onClick={handleTurnOnAvailable}
            title="Kích hoạt lại tất cả các tài khoản còn hạn mức"
          >
            <CheckCircle2 size={13} />
            <span>Bật tài khoản khả dụng</span>
          </button>

          {/* Auto-refresh indicator toggle */}
          <button
            type="button"
            className={`quota-autorefresh-toggle ${autoRefresh ? 'is-active' : ''}`}
            onClick={() => {
              const next = !autoRefresh;
              setAutoRefresh(next);
              if (next) {
                setCountdown(REFRESH_INTERVAL);
                fetchAccounts(true);
              }
            }}
            title="Bật/Tắt tự động đồng bộ hạn mức"
          >
            <RefreshCw size={12} className={autoRefresh ? 'spin-slow' : ''} />
            <span>Auto ({autoRefresh ? `${countdown}s` : 'Tắt'})</span>
          </button>

          {/* Manual Refresh Button */}
          <button
            type="button"
            className="quota-refresh-icon-btn"
            onClick={handleManualRefresh}
            title="Làm mới trực tiếp từ API"
          >
            <RotateCw size={14} className={isRefreshing ? 'spin' : ''} />
          </button>
        </div>
      </div>

      {/* 4. Cards 2-Column Responsive Bento Grid with Loading, Error & Empty States */}
      {isInitialLoading ? (
        <div className="quota-cards-grid quota-skeleton-grid" aria-busy="true" aria-label="Đang tải dữ liệu Quota">
          {[0, 1].map((idx) => (
            <div key={idx} className="quota-pro-card quota-skeleton-card">
              <div className="quota-card-head">
                <div className="quota-card-identity" style={{ flex: 1 }}>
                  <div className="quota-skeleton-block quota-skeleton-avatar" />
                  <div className="quota-info-meta" style={{ flex: 1, gap: '6px' }}>
                    <div className="quota-skeleton-block quota-skeleton-line" style={{ width: '48%' }} />
                    <div className="quota-skeleton-block quota-skeleton-line sm" style={{ width: '68%' }} />
                  </div>
                </div>
                <div className="quota-skeleton-block quota-skeleton-pill" />
              </div>

              <div className="quota-skeleton-block quota-skeleton-subhead" />

              <div className="quota-rows-container">
                <div className="quota-skeleton-block quota-skeleton-metric" />
                <div className="quota-skeleton-block quota-skeleton-metric" />
                <div className="quota-skeleton-block quota-skeleton-metric" />
              </div>

              <div className="quota-card-footer">
                <div className="quota-skeleton-block quota-skeleton-footer" style={{ width: '42%' }} />
                <div className="quota-skeleton-block quota-skeleton-footer" style={{ width: '24%' }} />
              </div>
            </div>
          ))}
        </div>
      ) : isInitialError ? (
        <div className="quota-empty-filter-state quota-error-state">
          <AlertCircle size={32} className="text-muted" />
          <h3>Không thể tải dữ liệu Quota</h3>
          <p>{loadError}</p>
          <button
            type="button"
            className="quota-action-btn"
            onClick={() => fetchAccounts(false, true)}
          >
            <RotateCw size={13} />
            <span>Thử lại</span>
          </button>
        </div>
      ) : accounts.length === 0 ? (
        <div className="quota-empty-hero">
          <div className="quota-empty-ambient-glow" />
          <div className="quota-empty-content">
            <div className="quota-empty-brands">
              <div className="quota-brand-orb">
                <img src="/brand/openai-icon.png" alt="OpenAI" className="empty-brand-img openai-img" />
              </div>
              <div className="quota-connect-dots">
                <span className="dot dot-ping" />
                <span className="dot" />
                <span className="dot" />
              </div>
              <div className="quota-brand-orb center-orb">
                <img src="/brand/brakthroonam-icon.svg" alt="Brakthroonam" className="empty-brand-img" />
              </div>
              <div className="quota-connect-dots">
                <span className="dot" />
                <span className="dot" />
                <span className="dot dot-ping" />
              </div>
              <div className="quota-brand-orb">
                <AntigravityIcon size={28} />
              </div>
            </div>

            <h3 className="quota-empty-title">Chưa Có Tài Khoản Provider Nào Được Giám Sát</h3>
            <p className="quota-empty-desc">
              Brakthroonam Router cần ít nhất một tài khoản Provider để bắt đầu kích hoạt cơ chế xoay tua thông minh, giám sát chu kỳ reset và tự động triệt tiêu lỗi <strong className="text-emerald">HTTP 429</strong>.
            </p>

            <div className="quota-empty-actions">
              <button
                type="button"
                className="quota-empty-cta primary"
                onClick={() => { window.location.hash = '#gateway'; }}
              >
                <Zap size={15} />
                <span>Cấu Hình 1-Click Gateway Ngay</span>
              </button>
              <button
                type="button"
                className="quota-empty-cta secondary"
                onClick={() => { window.location.hash = '#gateway'; }}
              >
                <SlidersHorizontal size={14} />
                <span>Quản Lý Providers</span>
              </button>
            </div>

            <div className="quota-empty-recommendations">
              <div className="quota-rec-card" onClick={() => { window.location.hash = '#gateway'; }}>
                <div className="rec-card-head">
                  <AntigravityIcon size={16} />
                  <span className="rec-name">Google Antigravity IDE</span>
                  <span className="rec-badge">Khuyên dùng</span>
                </div>
                <p className="rec-desc">Hạn ngạch dồi dào, tự động reset 5h & Tuần. Tích hợp trực tiếp agent không cần API key thủ công.</p>
              </div>

              <div className="quota-rec-card" onClick={() => { window.location.hash = '#gateway'; }}>
                <div className="rec-card-head">
                  <OpenAIIcon size={16} />
                  <span className="rec-name">OpenAI Codex / GPT</span>
                  <span className="rec-badge-subtle">Chu kỳ 5h &amp; Tuần</span>
                </div>
                <p className="rec-desc">Theo dõi hạn ngạch chu kỳ tháng, phù hợp sinh code phức tạp và task suy luận chuyên sâu.</p>
              </div>
            </div>
          </div>
        </div>
      ) : displayedAccounts.length === 0 ? (
        <div className="quota-empty-filter-state">
          <SlidersHorizontal size={32} className="text-muted" />
          <h3>Không tìm thấy tài khoản phù hợp với bộ lọc</h3>
          <p>Hãy thử thay đổi tiêu chí tìm kiếm hoặc xóa bộ lọc để hiển thị toàn bộ tài khoản.</p>
          <button
            type="button"
            className="quota-action-btn"
            onClick={() => { setProviderFilter('all'); setStatusFilter('all'); }}
          >
            Đặt lại bộ lọc
          </button>
        </div>
      ) : (
        <div className="quota-cards-grid">
          {displayedAccounts.map((account) => {
            const isAntigravity = account.provider === 'antigravity';
            const isCodex = account.provider === 'codex';
            const isClaude = account.provider === 'claude';
            const quotaCountText = account.quotasCount === 1 ? '1 hạn ngạch' : `${account.quotasCount} hạn ngạch`;
            const isCooldown = account.quotas?.some((q) => q.remainingPercentage < 100 && q.resetTime && (q.resetTime.includes('m') || q.resetTime.includes('h')));

            return (
              <div
                key={account.id}
                className={`quota-pro-card ${!account.isActive ? 'is-off' : ''} ${isCooldown ? 'is-cooldown' : ''}`}
              >
                {/* Card Head */}
                <div className="quota-card-head">
                  <div className="quota-card-identity">
                    <div className={`quota-brand-badge ${isCodex ? "codex" : (isAntigravity ? "antigravity" : "")}`}>
                      {isCodex && <OpenAIIcon size={20} color="#10b981" />}
                      {isAntigravity && <AntigravityIcon size={20} />}
                                            {isClaude && <ClaudeIcon size={20} color="#D97757" />}
                    </div>
                    <div className="quota-info-meta">
                      <div className="quota-provider-title">
                        <span>{account.providerTitle || (isAntigravity ? 'Google Gemini' : isCodex ? 'OpenAI Codex' : 'Anthropic Claude')}</span>
                        {account.accountTier && (
                          <span
                            className={`quota-tier-tag tier-${String(account.accountTier).toLowerCase()}`}
                            title={account.accountTierLabel || String(account.accountTier).toUpperCase()}
                          >
                            {String(account.accountTier).toUpperCase()}
                          </span>
                        )}
                        <span className={`quota-status-tag ${account.isActive ? (isCooldown ? 'cooldown' : 'active') : 'paused'}`}>
                          {account.isActive ? (isCooldown ? 'Active • Cooldown' : 'Active') : 'Paused'}
                        </span>
                      </div>
                      <div className="quota-email-row">
                        <span className="quota-email-text" title={account.email}>{account.email}</span>
                        <button
                          type="button"
                          className="quota-copy-btn"
                          onClick={() => handleCopyEmail(account.email)}
                          title="Sao chép email"
                        >
                          {copiedEmail === account.email ? <Check size={12} color="#10b981" /> : <Copy size={12} />}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Card Controls */}
                  <div className="quota-card-tools">
                    <button
                      type="button"
                      className="quota-tool-icon-btn"
                      onClick={() => handleManualRefresh()}
                      title="Đồng bộ hạn mức tài khoản này"
                    >
                      <RotateCw size={13} className={isRefreshing ? 'spin' : ''} />
                    </button>
                    <button
                      type="button"
                      className="quota-tool-icon-btn"
                      onClick={() => { window.location.hash = '#gateway'; }}
                      title="Mở bảng điều khiển chi tiết trong Gateway"
                    >
                      <SlidersHorizontal size={13} />
                    </button>
                    <button
                      type="button"
                      className="quota-tool-icon-btn danger"
                      onClick={() => handleDeleteAccount(account)}
                      title="Xóa tài khoản này khỏi hệ thống"
                    >
                      <Trash2 size={13} />
                    </button>
                    <div
                      className={`quota-modern-switch ${account.isActive ? 'checked' : ''}`}
                      onClick={() => handleToggleAccount(account)}
                      title={account.isActive ? 'Nhấp để tạm tắt tài khoản' : 'Nhấp để kích hoạt tài khoản'}
                    >
                      <div className="switch-handle" />
                    </div>
                  </div>
                </div>

                {/* Subheader Banner */}
                <div className="quota-card-subhead">
                  <span className="quota-count-label">{quotaCountText} đang theo dõi</span>
                  <span className="quota-auto-badge">
                    <ShieldCheck size={12} />
                    <span>Tự động xoay tua khi chạm 429</span>
                  </span>
                </div>

                {/* Card Body */}
                {account.message ? (
                  <div className="quota-card-message">
                    <div>{account.message}</div>
                  </div>
                ) : (
                  <div className="quota-rows-container">
                    {account.quotas.map((quota, idx) => {
                      const isHidden = hiddenQuotas[`${account.id}-${idx}`];
                      const pct = quota.remainingPercentage;

                      let colorTheme = 'green';
                      if (pct === 0) {
                        colorTheme = 'red';
                      } else if (pct <= 50) {
                        colorTheme = 'amber';
                      }

                      return (
                        <div key={idx} className="quota-metric-line">
                          <div className={`quota-dot-pip ${colorTheme}`} />
                          <div className="quota-name-cell" title={quota.name}>{quota.name}</div>
                          <div className="quota-fraction-cell">
                            {quota.used?.toLocaleString()} / {quota.total?.toLocaleString()}
                          </div>
                          <div className="quota-gauge-cell">
                            {!isHidden && (
                              <div
                                className={`quota-gauge-fill ${colorTheme}`}
                                style={{ width: `${pct}%` }}
                              />
                            )}
                          </div>
                          <div className={`quota-percent-cell ${colorTheme}`}>{pct}%</div>
                          <div className="quota-countdown-chip" title="Thời gian đặt lại hạn ngạch">
                            {quota.resetTime}
                          </div>
                          <button
                            type="button"
                            className="quota-eye-btn"
                            onClick={() => toggleHideQuota(account.id, idx)}
                            title={isHidden ? 'Hiển thị thanh đo' : 'Ẩn thanh đo'}
                          >
                            {isHidden ? <EyeOff size={13} /> : <Eye size={13} />}
                          </button>
                        </div>
                      );
                    })}

                    {/* Equal-height balancer widget for 1-quota cards */}
                    {account.quotas?.length === 1 && (
                      <div className="quota-balancer-widget">
                        <div className="quota-balancer-header">
                          <span className="quota-balancer-title">
                            <Zap size={13} className="text-emerald" />
                            Thông lượng Gateway & Trạng thái tải
                          </span>
                        </div>
                        {/* Only values the router actually knows for this account */}
                        <div className="quota-balancer-grid">
                          <div className="quota-metric-chip">
                            <span className="chip-label">Còn lại</span>
                            <span className="chip-val">
                              {Number.isFinite(Number(account.quotas[0]?.remainingPercentage))
                                ? `${Math.round(Number(account.quotas[0].remainingPercentage))}%`
                                : '—'}
                            </span>
                          </div>
                          <div className="quota-metric-chip">
                            <span className="chip-label">Chống 429</span>
                            <span className="chip-val active">Active</span>
                          </div>
                          <div className="quota-metric-chip">
                            <span className="chip-label">Reset</span>
                            <span className="chip-val">{account.quotas[0]?.resetTime || '—'}</span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Card Footer for Equal Height Symmetry */}
                <div className="quota-card-footer">
                  <span className="quota-footer-status">
                    <span className={`pulse-dot-small ${account.isActive ? 'active' : 'paused'}`} />
                    {account.isActive ? 'Trạng thái: Hoạt động tối ưu' : 'Trạng thái: Đang tạm dừng'}
                  </span>
                  <span className="quota-footer-cycle">
                    Chu kỳ: 5h &amp; Tuần
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 5. Smart Clean Footer */}
      <div className="quota-footer-bar">
        <div>
          {isInitialLoading ? (
            <span>Đang đồng bộ danh sách tài khoản từ Gateway...</span>
          ) : isInitialError ? (
            <span>Không thể tải dữ liệu tài khoản từ Gateway</span>
          ) : (
            <>
              Đang hiển thị <strong style={{ color: 'var(--ink-primary)', fontFamily: 'var(--font-mono)' }}>{displayedAccounts.length}</strong> / {accounts.length} tài khoản
            </>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
            Dữ liệu cache thời gian thực · Cập nhật trực tiếp từ Gateway
          </span>
        </div>
      </div>
    </div>
  );
}
