import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Settings, Save, Check, RefreshCw, Zap, Shield,
  HardDrive, Trash2, Wifi, Sliders, Terminal,
  AlertTriangle, RotateCcw, ShieldCheck, Power,
  Radio, KeyRound, Plus, Copy, Eye, EyeOff, ArrowUpRight,
  CheckCircle2, Sparkles, Sun, Moon, Monitor
} from 'lucide-react';
import CustomSelect from './CustomSelect';
import { getStoredThemeMode, setThemeMode, subscribeThemeChanges } from '../utils/theme';

const PROVIDERS = [
  {
    id: 'gemini',
    title: 'Google Gemini & Antigravity',
    subtitle: 'Pool tài khoản Google OAuth / API Key dùng chung cho Gemini & Antigravity'
  },
  {
    id: 'codex',
    title: 'OpenAI Codex',
    subtitle: 'Pool tài khoản ChatGPT / Codex Backend'
  },
  {
    id: 'claude',
    title: 'Anthropic Claude',
    subtitle: 'Pool tài khoản Claude OAuth / API Key'
  }
];

const STRATEGY_HINTS = {
  priority: 'Ưu tiên tài khoản xếp hạng Priority nhỏ nhất, chỉ chuyển khi lỗi hoặc cạn quota',
  'round-robin': 'Xoay tua đều giữa các tài khoản sau mỗi Sticky Cache request',
  'least-quota': 'Luôn ưu tiên tài khoản còn tỷ lệ phần trăm quota cao nhất'
};

function formatStrategyChipLabel(stratCfg) {
  const mode = stratCfg?.fallbackStrategy || 'priority';
  if (mode === 'round-robin') {
    const sticky = clampSticky(stratCfg?.stickyLimit, 3);
    return `Điều phối: Round-Robin (${sticky} reqs)`;
  }
  if (mode === 'least-quota') {
    return 'Điều phối: Least Quota';
  }
  return 'Điều phối: Priority Waterfall';
}

function clampSticky(value, fallback = 3) {
  if (value === '' || value === null || value === undefined) return fallback;
  const num = Math.round(Number(value));
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(20, num));
}

function normalizeStrategies(rawStrategies = {}) {
  const source = rawStrategies && typeof rawStrategies === 'object' ? rawStrategies : {};
  const normalized = {};

  for (const p of PROVIDERS) {
    const raw = source[p.id] || (p.id === 'gemini' ? source.antigravity : null) || {};
    let fallbackStrategy = raw.fallbackStrategy || 'priority';
    if (fallbackStrategy === 'fill-first') {
      fallbackStrategy = 'priority';
    }
    if (!['priority', 'round-robin', 'least-quota'].includes(fallbackStrategy)) {
      fallbackStrategy = 'priority';
    }
    normalized[p.id] = {
      ...raw,
      fallbackStrategy,
      stickyLimit: clampSticky(raw.stickyLimit, 3)
    };
  }

  return normalized;
}

function normalizeConfigSnapshot(data = {}) {
  return {
    ...data,
    port: Number(data.port) || 20129,
    host: data.host === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0',
    requireApiKey: Boolean(data.requireApiKey),
    mitmFailoverPolicy: data.mitmFailoverPolicy === 'strict' ? 'strict' : 'smart_downgrade',
    mitmRespectRouterPriority: data.mitmRespectRouterPriority !== false,
    mitmFallbackCombo: typeof data.mitmFallbackCombo === 'string' ? data.mitmFallbackCombo : '',
    mitmFollowWorkflowCombo: data.mitmFollowWorkflowCombo !== false,
    providerStrategies: normalizeStrategies(data.providerStrategies)
  };
}

function maskApiKey(key) {
  const str = String(key || '');
  if (str.length <= 14) return '••••••••••••';
  return `${str.slice(0, 11)}••••••••${str.slice(-4)}`;
}

export default function SettingsView({ status, onStatusChange }) {
  const [activeSection, setActiveSection] = useState('ide');
  const [config, setConfig] = useState(null);
  const [savedConfig, setSavedConfig] = useState(null);
  const [portInput, setPortInput] = useState('20129');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);

  const [toast, setToast] = useState(null);
  const [mitmStatus, setMitmStatus] = useState(null);
  const [mitmLoading, setMitmLoading] = useState(false);
  const [clientsStatus, setClientsStatus] = useState(null);
  const [codexLoading, setCodexLoading] = useState(false);
  const [codexRestoring, setCodexRestoring] = useState(false);
  const [combos, setCombos] = useState([]);

  const [apiKeys, setApiKeys] = useState([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [creatingKey, setCreatingKey] = useState(false);
  const [revealedKeys, setRevealedKeys] = useState({});
  const [copiedId, setCopiedId] = useState(null);
  const [confirmDeleteKeyId, setConfirmDeleteKeyId] = useState(null);

  const [syncingSkills, setSyncingSkills] = useState(false);
  const [confirmClearLogs, setConfirmClearLogs] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [themeMode, setThemeModeState] = useState(() => getStoredThemeMode());

  const toastTimerRef = useRef(null);
  const copyTimerRef = useRef(null);
  const savedTimerRef = useRef(null);
  const mitmPollRef = useRef(null);

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    const unsubTheme = subscribeThemeChanges(({ mode }) => {
      setThemeModeState(mode);
    });
    const handleOpenSection = (e) => {
      const nextSec = e?.detail;
      if (['ide', 'network', 'routing', 'system'].includes(nextSec)) {
        setActiveSection(nextSec);
      }
    };
    const handleSseMitmStatus = (e) => {
      if (e?.detail) {
        setMitmStatus(e.detail);
      }
    };
    window.addEventListener('settings-open-section', handleOpenSection);
    window.addEventListener('mitm-sse-status', handleSseMitmStatus);
    return () => {
      unsubTheme();
      window.removeEventListener('settings-open-section', handleOpenSection);
      window.removeEventListener('mitm-sse-status', handleSseMitmStatus);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      if (mitmPollRef.current) clearInterval(mitmPollRef.current);
    };
  }, []);

  const broadcastLocalMitmStatus = useCallback((nextStatus) => {
    if (!nextStatus) return;
    window.dispatchEvent(new CustomEvent('mitm-local-status', { detail: nextStatus }));
  }, []);

  const fetchMitmStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/antigravity/mitm/status');
      if (res.ok) {
        const data = await res.json();
        setMitmStatus(data);
        broadcastLocalMitmStatus(data);
      }
    } catch {
      // ignore background status polling failure
    }
  }, [broadcastLocalMitmStatus]);

  const fetchClientsStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/clients/status');
      if (res.ok) {
        const data = await res.json();
        setClientsStatus(data);
      }
    } catch {
      // ignore client status check failure
    }
  }, []);

  const fetchApiKeys = useCallback(async () => {
    try {
      const res = await fetch('/api/keys');
      if (res.ok) {
        const data = await res.json();
        setApiKeys(Array.isArray(data) ? data : []);
      }
    } catch {
      // ignore keys fetch failure
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [settingsRes, mitmRes, clientsRes, combosRes, keysRes] = await Promise.allSettled([
          fetch('/api/settings'),
          fetch('/api/antigravity/mitm/status'),
          fetch('/api/clients/status'),
          fetch('/api/combos'),
          fetch('/api/keys')
        ]);

        if (!active) return;

        if (settingsRes.status === 'fulfilled' && settingsRes.value.ok) {
          const raw = await settingsRes.value.json();
          const normalized = normalizeConfigSnapshot(raw);
          setConfig(normalized);
          setSavedConfig(normalized);
          setPortInput(String(normalized.port));
        } else {
          const fallback = normalizeConfigSnapshot({});
          setConfig(fallback);
          setSavedConfig(fallback);
          setPortInput(String(fallback.port));
        }

        if (mitmRes.status === 'fulfilled' && mitmRes.value.ok) {
          const initialMitm = await mitmRes.value.json();
          if (active) {
            setMitmStatus(initialMitm);
            broadcastLocalMitmStatus(initialMitm);
          }
        }
        if (clientsRes.status === 'fulfilled' && clientsRes.value.ok) {
          setClientsStatus(await clientsRes.value.json());
        }
        if (combosRes.status === 'fulfilled' && combosRes.value.ok) {
          const comboList = await combosRes.value.json();
          if (active) setCombos(Array.isArray(comboList) ? comboList : []);
        }
        if (keysRes.status === 'fulfilled' && keysRes.value.ok) {
          const keyList = await keysRes.value.json();
          if (active) setApiKeys(Array.isArray(keyList) ? keyList : []);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [broadcastLocalMitmStatus]);

  const trimmedPort = portInput.trim();
  const parsedPort = Number(trimmedPort);
  const portValid =
    trimmedPort !== '' &&
    /^\d+$/.test(trimmedPort) &&
    Number.isInteger(parsedPort) &&
    parsedPort >= 1024 &&
    parsedPort <= 65535;

  const hasUnsavedChanges = useMemo(() => {
    if (!config || !savedConfig) return false;
    if (trimmedPort !== String(savedConfig.port || 20129)) return true;
    if ((config.host || '0.0.0.0') !== (savedConfig.host || '0.0.0.0')) return true;
    if (Boolean(config.requireApiKey) !== Boolean(savedConfig.requireApiKey)) return true;

    for (const p of PROVIDERS) {
      const cur = config.providerStrategies?.[p.id] || {};
      const orig = savedConfig.providerStrategies?.[p.id] || {};
      if ((cur.fallbackStrategy || 'priority') !== (orig.fallbackStrategy || 'priority')) return true;
      if (clampSticky(cur.stickyLimit, 3) !== clampSticky(orig.stickyLimit, 3)) return true;
    }

    return false;
  }, [config, savedConfig, trimmedPort]);

  const handleCopyText = (text, id, label = 'Đã sao chép vào clipboard') => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedId(id);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedId(null), 1800);
    showToast(label);
  };

  const handleStrategyChange = (providerId, field, value) => {
    setConfig((prev) => {
      const currentStrat = prev?.providerStrategies?.[providerId] || {
        fallbackStrategy: 'priority',
        stickyLimit: 3
      };
      return {
        ...prev,
        providerStrategies: {
          ...(prev?.providerStrategies || {}),
          [providerId]: {
            ...currentStrat,
            [field]: value
          }
        }
      };
    });
  };

  const handleRevert = () => {
    if (!savedConfig) return;
    setConfig(normalizeConfigSnapshot(savedConfig));
    setPortInput(String(savedConfig.port || 20129));
    showToast('Đã hoàn tác các thay đổi chưa lưu.');
  };

  const handleSave = async (e) => {
    if (e) e.preventDefault();
    if (!config) return;
    if (!portValid) {
      showToast('Cổng Gateway phải là số nguyên từ 1024 đến 65535.', 'error');
      return;
    }

    try {
      setSaving(true);
      const strategiesPayload = {};
      for (const p of PROVIDERS) {
        const current = config.providerStrategies?.[p.id] || {};
        strategiesPayload[p.id] = {
          ...current,
          fallbackStrategy: current.fallbackStrategy || 'priority',
          stickyLimit: clampSticky(current.stickyLimit, 3)
        };
      }

      const payload = {
        port: parsedPort,
        host: config.host === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0',
        requireApiKey: Boolean(config.requireApiKey),
        providerStrategies: strategiesPayload
      };

      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Không thể lưu cấu hình');
      }

      const nextSnapshot = normalizeConfigSnapshot(data);
      setConfig(nextSnapshot);
      setSavedConfig(nextSnapshot);
      setPortInput(String(nextSnapshot.port));
      setSavedFlash(true);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => setSavedFlash(false), 2500);
      showToast('Đã lưu cài đặt hệ thống thành công!');
      if (onStatusChange) onStatusChange();
      fetchClientsStatus();
    } catch (err) {
      showToast('Lỗi lưu cài đặt: ' + err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleMitm = async (enable) => {
    try {
      setMitmLoading(true);
      const needsHostsChange = enable ? !mitmStatus?.hostsConfigured : Boolean(mitmStatus?.hostsConfigured);
      if (needsHostsChange) {
        window.location.href = enable ? 'brakthroonam://setup-antigravity' : 'brakthroonam://uninstall-antigravity';
      }
      const url = enable ? '/api/antigravity/mitm/enable' : '/api/antigravity/mitm/disable';
      const res = await fetch(url, { method: 'POST' });
      const data = await res.json();
      setMitmStatus((prev) => ({ ...(prev || {}), ...data }));
      broadcastLocalMitmStatus(data);
      if (data.success) {
        showToast(
          data.message || (
            needsHostsChange
              ? 'Hãy bấm "Mở Brakthroonam Router" trên trình duyệt và chọn "Yes" trên hộp thoại UAC!'
              : 'Đã cập nhật trạng thái MITM Proxy!'
          )
        );
        if (mitmPollRef.current) clearInterval(mitmPollRef.current);
        let attempts = 0;
        mitmPollRef.current = setInterval(async () => {
          attempts += 1;
          const st = await fetch('/api/antigravity/mitm/status')
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);
          if (st) {
            setMitmStatus(st);
            broadcastLocalMitmStatus(st);
          }
          if ((st && ((enable && st.hostsConfigured && st.isRunning) || (!enable && !st.hostsConfigured))) || attempts >= 20) {
            clearInterval(mitmPollRef.current);
            mitmPollRef.current = null;
          }
        }, 1500);
      } else {
        throw new Error(data.error || data.message || 'Thao tác thất bại');
      }
    } catch (err) {
      showToast('Lỗi cấu hình MITM: ' + err.message, 'error');
    } finally {
      setMitmLoading(false);
    }
  };

  const handleSaveMitmPolicy = async (patch) => {
    setConfig((prev) => ({ ...prev, ...patch }));
    setSavedConfig((prev) => (prev ? { ...prev, ...patch } : prev));
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Cập nhật thất bại');
      }
      fetchMitmStatus();
      showToast('Đã cập nhật chính sách điều phối MITM!');
    } catch (err) {
      showToast('Lỗi cập nhật chính sách MITM: ' + err.message, 'error');
    }
  };

  const handleConfigureCodex = async () => {
    try {
      setCodexLoading(true);
      const res = await fetch('/api/clients/codex/configure', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Cấu hình Codex thất bại');
      }
      showToast(data.message || 'Đã cấu hình Codex 1-Click thành công!');
      await Promise.all([fetchClientsStatus(), fetchApiKeys()]);
    } catch (err) {
      showToast('Lỗi cấu hình Codex: ' + err.message, 'error');
    } finally {
      setCodexLoading(false);
    }
  };

  const handleRestoreCodex = async () => {
    try {
      setCodexRestoring(true);
      const res = await fetch('/api/clients/codex/restore', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Khôi phục cấu hình Codex thất bại');
      }
      showToast(data.message || 'Đã khôi phục cấu hình Codex gốc!');
      await fetchClientsStatus();
    } catch (err) {
      showToast('Lỗi khôi phục Codex: ' + err.message, 'error');
    } finally {
      setCodexRestoring(false);
    }
  };

  const handleCreateKey = async (e) => {
    if (e) e.preventDefault();
    try {
      setCreatingKey(true);
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newKeyName.trim() || 'Client Key' })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Không thể tạo API Key');
      }
      setNewKeyName('');
      setRevealedKeys((prev) => ({ ...prev, [data.id]: true }));
      await fetchApiKeys();
      showToast(`Đã tạo API Key "${data.name}"!`);
    } catch (err) {
      showToast('Lỗi tạo key: ' + err.message, 'error');
    } finally {
      setCreatingKey(false);
    }
  };

  const handleToggleKey = async (id) => {
    try {
      const res = await fetch(`/api/keys/${id}/toggle`, { method: 'PATCH' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Không thể đổi trạng thái key');
      }
      setApiKeys((prev) => prev.map((k) => (k.id === id ? { ...k, is_active: data.is_active } : k)));
      showToast(data.is_active ? 'Đã bật API Key.' : 'Đã tạm tắt API Key.');
    } catch (err) {
      showToast('Lỗi cập nhật key: ' + err.message, 'error');
    }
  };

  const handleDeleteKey = async (id) => {
    try {
      const res = await fetch(`/api/keys/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        throw new Error('Không thể xóa key');
      }
      setConfirmDeleteKeyId(null);
      setApiKeys((prev) => prev.filter((k) => k.id !== id));
      showToast('Đã xóa API Key.');
    } catch (err) {
      showToast('Lỗi xóa key: ' + err.message, 'error');
    }
  };

  const handleSyncSkills = async () => {
    try {
      setSyncingSkills(true);
      const res = await fetch('/api/skills/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: 'all' })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(data.message || 'Đã đồng bộ 4 Core Skills cho tất cả nền tảng!');
      } else {
        throw new Error(data.error || 'Đồng bộ skills thất bại');
      }
    } catch (err) {
      showToast('Lỗi đồng bộ skills: ' + err.message, 'error');
    } finally {
      setSyncingSkills(false);
    }
  };

  const handleClearLogs = async () => {
    try {
      setClearingLogs(true);
      const res = await fetch('/api/usage/clear-logs', { method: 'POST' });
      if (!res.ok) {
        throw new Error('Không thể xóa logs');
      }
      setConfirmClearLogs(false);
      if (onStatusChange) onStatusChange();
      showToast('Đã dọn dẹp sạch toàn bộ lịch sử Request Logs!');
    } catch (err) {
      showToast('Lỗi dọn dẹp logs: ' + err.message, 'error');
    } finally {
      setClearingLogs(false);
    }
  };

  if (loading || !config) {
    return (
      <div className="settings-shell">
        <div className="settings-loading-card">
          <RefreshCw size={16} className="settings-spin" />
          <span>Đang tải cấu hình hệ thống...</span>
        </div>
      </div>
    );
  }

  const isMitmFullyActive = Boolean(mitmStatus?.hostsConfigured && mitmStatus?.isRunning);
  const isMitmBroken = Boolean(mitmStatus?.hostsConfigured && !mitmStatus?.isRunning);
  const isMitmPendingHosts = Boolean(!mitmStatus?.hostsConfigured && mitmStatus?.isRunning);
  const codexInfo = clientsStatus?.codex || null;
  const activeKeysCount = apiKeys.filter((k) => Number(k.is_active) === 1).length;
  const effectivePort = status?.port || config.port || 20129;
  const endpointUrl = `http://127.0.0.1:${effectivePort}/v1`;
  const dbPathDisplay = status?.dbPath || 'data.sqlite';
  const skillsDirDisplay = status?.skillsDir || '~/.gemini/config/skills';
  const geminiStrategyLabel = formatStrategyChipLabel(config.providerStrategies?.gemini);
  const codexStrategyLabel = formatStrategyChipLabel(config.providerStrategies?.codex);
  const isManualSaveTab = activeSection === 'network' || activeSection === 'routing';

  const showSection = (id) => activeSection === id;

  return (
    <div className="settings-shell">
      {/* Toast Notification */}
      {toast && (
        <div className={`settings-toast ${toast.type === 'error' ? 'is-error' : ''}`} role="status">
          {toast.type === 'error' ? <AlertTriangle size={16} /> : <Check size={16} />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Page Header */}
      <header className="settings-page-header">
        <div className="settings-title-group">
          <div className="settings-title-badge">
            <Settings size={20} />
          </div>
          <div>
            <h1 className="settings-page-title">Settings</h1>
            <p className="settings-page-subtitle">
              Cấu hình kết nối IDE 1-Click, Gateway Network, Master API Keys và chiến lược xoay vòng tài khoản.
            </p>
          </div>
        </div>

        <div className="settings-header-actions">
          {hasUnsavedChanges ? (
            <span className="settings-badge is-peach">Chưa lưu thay đổi</span>
          ) : (
            <span className="settings-badge is-mint">
              <CheckCircle2 size={12} />
              {savedFlash ? 'Đã lưu xong' : 'Đã đồng bộ'}
            </span>
          )}

          {hasUnsavedChanges && (
            <button
              type="button"
              className="settings-btn-pill is-sm"
              onClick={handleRevert}
              disabled={saving}
            >
              <RotateCcw size={13} />
              <span>Hoàn tác</span>
            </button>
          )}

          {(hasUnsavedChanges || isManualSaveTab) && (
            <button
              type="button"
              className={`settings-btn-pill ${hasUnsavedChanges || savedFlash ? 'is-primary' : ''}`}
              onClick={handleSave}
              disabled={saving || !portValid}
            >
              {savedFlash ? <Check size={14} /> : <Save size={14} />}
              <span>{saving ? 'Đang lưu...' : savedFlash ? 'Đã lưu' : 'Lưu thay đổi'}</span>
            </button>
          )}
        </div>
      </header>

      {/* Category Filter Pills (4 focused tabs) */}
      <nav className="settings-tabs-bar" aria-label="Phân nhóm cài đặt">
        <button
          type="button"
          className={`settings-tab-pill ${activeSection === 'ide' ? 'is-active' : ''}`}
          onClick={() => setActiveSection('ide')}
        >
          <span
            className={`settings-status-dot ${
              isMitmBroken ? 'is-danger' : isMitmFullyActive ? 'is-live' : 'is-idle'
            }`}
          />
          <span>Kết nối IDE</span>
        </button>

        <button
          type="button"
          className={`settings-tab-pill ${activeSection === 'network' ? 'is-active' : ''}`}
          onClick={() => setActiveSection('network')}
        >
          <span>Gateway &amp; API Keys</span>
          <span className="settings-tab-count">{apiKeys.length}</span>
        </button>

        <button
          type="button"
          className={`settings-tab-pill ${activeSection === 'routing' ? 'is-active' : ''}`}
          onClick={() => setActiveSection('routing')}
        >
          <span>Điều phối</span>
          <span className="settings-tab-count">{PROVIDERS.length}</span>
        </button>

        <button
          type="button"
          className={`settings-tab-pill ${activeSection === 'system' ? 'is-active' : ''}`}
          onClick={() => setActiveSection('system')}
        >
          <span>Hệ thống</span>
        </button>
      </nav>

      <div className="settings-section-stack">
        {/* SECTION 1: IDE CONNECTIONS & AUTO-SWITCH */}
        {showSection('ide') && (
          <>
            {/* 1A. Antigravity MITM Proxy */}
            <section className={`settings-ide-card ${isMitmBroken ? 'is-danger' : ''}`}>
              <div className="settings-ide-head">
                <div className="settings-ide-head-left">
                  <div
                    className={`settings-ide-icon ${
                      isMitmBroken
                        ? 'is-danger'
                        : isMitmFullyActive
                          ? 'is-active'
                          : isMitmPendingHosts
                            ? 'is-sky'
                            : 'is-muted'
                    }`}
                  >
                    <img
                      src="/brand/antigravity-icon.png"
                      alt="Google Antigravity"
                      className="settings-ide-brand-img"
                    />
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="settings-ide-title-row">
                      <h2 className="settings-ide-title">Antigravity Native Auto-Switch (MITM Proxy)</h2>
                      <span
                        className={`settings-ide-badge ${
                          isMitmBroken
                            ? 'is-danger'
                            : isMitmFullyActive
                              ? 'is-active'
                              : isMitmPendingHosts
                                ? 'is-warning'
                                : 'is-muted'
                        }`}
                      >
                        <span className="settings-ide-badge-dot" aria-hidden="true" />
                        <span>
                          {isMitmBroken
                            ? 'Lỗi lệch Hosts / Cổng 443'
                            : isMitmFullyActive
                              ? 'Đang bật • :443'
                              : isMitmPendingHosts
                                ? 'Chờ cấp quyền Hosts'
                                : 'Chưa kích hoạt'}
                        </span>
                      </span>
                    </div>
                    <p className="settings-ide-desc">
                      Tự động bắt lỗi 429 Quota trong Antigravity IDE và thay token tài khoản dự phòng trong Pool tức thì.
                    </p>
                    <div className="settings-ide-meta">
                      <button
                        type="button"
                        className="settings-ide-meta-link"
                        onClick={() => setActiveSection('routing')}
                        title="Bấm để đổi chiến lược điều phối Gemini & Antigravity"
                      >
                        <Sliders size={12} />
                        <span>{geminiStrategyLabel}</span>
                      </button>
                      <span className="settings-ide-meta-sep" aria-hidden="true">•</span>
                      <span>Tự động lưu</span>
                    </div>
                  </div>
                </div>

                <div className="settings-ide-actions">
                  {isMitmBroken && (
                    <button
                      type="button"
                      className="settings-ide-btn is-primary"
                      onClick={() => handleToggleMitm(true)}
                      disabled={mitmLoading}
                    >
                      <Zap size={14} />
                      <span>{mitmLoading ? 'Đang bật...' : 'Bật lại cổng 443'}</span>
                    </button>
                  )}

                  {mitmStatus?.hostsConfigured ? (
                    <button
                      type="button"
                      className="settings-ide-btn is-danger"
                      onClick={() => handleToggleMitm(false)}
                      disabled={mitmLoading}
                    >
                      <Power size={14} />
                      <span>{mitmLoading ? 'Đang xử lý...' : 'Tắt Proxy'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="settings-ide-btn is-primary"
                      onClick={() => handleToggleMitm(true)}
                      disabled={mitmLoading}
                    >
                      <Zap size={14} />
                      <span>{mitmLoading ? 'Đang cấu hình...' : 'Kích hoạt'}</span>
                    </button>
                  )}
                </div>
              </div>

              {isMitmBroken && (
                <div className="settings-ide-alert">
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '1px' }} />
                  <span>
                    File hosts đang trỏ cloudcode-pa về 127.0.0.1 nhưng cổng 443 chưa lắng nghe — Antigravity sẽ báo lỗi mạng. Hãy bấm &ldquo;Bật lại cổng 443&rdquo; hoặc &ldquo;Tắt Proxy&rdquo;.
                  </span>
                </div>
              )}

              {/* Metric Strip 4 cột (divide-x) */}
              <div className="settings-ide-strip">
                <div className="settings-ide-strip-cell">
                  <span className="settings-ide-strip-label">Cổng 443</span>
                  <div className={`settings-ide-strip-value mono-text ${mitmStatus?.isRunning ? '' : 'is-danger'}`}>
                    <Radio size={14} />
                    <span>{mitmStatus?.isRunning ? '127.0.0.1:443' : 'Đã dừng'}</span>
                  </div>
                </div>

                <div className="settings-ide-strip-cell">
                  <span className="settings-ide-strip-label">DNS Hosts</span>
                  <div className="settings-ide-strip-value mono-text">
                    <span>{mitmStatus?.hostsConfigured ? 'cloudcode-pa → 127.0.0.1' : 'Chưa định tuyến'}</span>
                  </div>
                </div>

                <div className="settings-ide-strip-cell">
                  <span className="settings-ide-strip-label">Chứng chỉ Root CA</span>
                  <div className="settings-ide-strip-value">
                    <ShieldCheck size={14} />
                    <span>{mitmStatus?.caInstalled ? 'Brakthroonam CA (Trusted)' : 'Tự động cài khi bật'}</span>
                  </div>
                </div>

                <div className="settings-ide-strip-cell">
                  <span className="settings-ide-strip-label">Pool xoay tua</span>
                  <div className="settings-ide-strip-value settings-tnum">
                    <span>{mitmStatus?.totalActiveAccounts || 0} tài khoản Gemini sẵn sàng</span>
                  </div>
                </div>
              </div>

              {/* 4 Hàng cài đặt (divide-y) */}
              <div className="settings-ide-rows">
                <div className="settings-ide-row">
                  <div className="settings-ide-row-info">
                    <div className="settings-ide-row-title">Chính sách khi hết acc Ultra/Pro</div>
                    <div className="settings-ide-row-desc">
                      {config.mitmFailoverPolicy === 'strict'
                        ? 'Giữ nguyên tài khoản/model đang chọn; báo lỗi 429 khi hết lượt.'
                        : 'Tự động hạ sang tài khoản Pro/Free hoặc model dự phòng để không bị ngắt quãng.'}
                    </div>
                  </div>
                  <div className="settings-ide-row-control">
                    <div className="settings-ide-segmented" role="group" aria-label="Chính sách khi hết acc Ultra/Pro">
                      <button
                        type="button"
                        className={`settings-ide-seg-btn ${
                          (config.mitmFailoverPolicy || 'smart_downgrade') === 'smart_downgrade' ? 'is-active' : ''
                        }`}
                        onClick={() => handleSaveMitmPolicy({ mitmFailoverPolicy: 'smart_downgrade' })}
                      >
                        <Sliders size={13} />
                        <span>Smart Downgrade</span>
                      </button>
                      <button
                        type="button"
                        className={`settings-ide-seg-btn ${config.mitmFailoverPolicy === 'strict' ? 'is-active' : ''}`}
                        onClick={() => handleSaveMitmPolicy({ mitmFailoverPolicy: 'strict' })}
                      >
                        <Shield size={13} />
                        <span>Strict Mode</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="settings-ide-row">
                  <div className="settings-ide-row-info">
                    <div className="settings-ide-row-title">Chủ động điều phối theo Router (Override IDE)</div>
                    <div className="settings-ide-row-desc">
                      Khi bật, mọi prompt từ Antigravity IDE luôn xoay tài khoản theo chiến lược ở tab Điều phối (kể cả khác tài khoản đang đăng nhập IDE).
                    </div>
                  </div>
                  <div className="settings-ide-row-control">
                    <span className={`settings-ide-switch-label ${config.mitmRespectRouterPriority !== false ? 'is-on' : ''}`}>
                      {config.mitmRespectRouterPriority !== false ? 'Đang theo Router' : 'Chỉ xoay khi lỗi 429'}
                    </span>
                    <label className="settings-toggle">
                      <input
                        type="checkbox"
                        className="settings-toggle-input"
                        aria-label="Chủ động điều phối theo Router (Override IDE)"
                        checked={config.mitmRespectRouterPriority !== false}
                        onChange={(e) => handleSaveMitmPolicy({ mitmRespectRouterPriority: e.target.checked })}
                      />
                      <span className="settings-ide-switch-track">
                        <span className="settings-ide-switch-thumb" />
                      </span>
                    </label>
                  </div>
                </div>

                <div className="settings-ide-row">
                  <div className="settings-ide-row-info">
                    <div className="settings-ide-row-title">Tự động áp dụng Combo của Workflow (/flow)</div>
                    <div className="settings-ide-row-desc">
                      Khi gõ /flow &lt;tên-flow&gt; trên Antigravity IDE, MITM tự động chọn model ưu tiên trong Combo của bước đó (tự lùi về model gốc nếu gặp lỗi 400 cross-family).
                    </div>
                  </div>
                  <div className="settings-ide-row-control">
                    <span className={`settings-ide-switch-label ${config.mitmFollowWorkflowCombo !== false ? 'is-on' : ''}`}>
                      {config.mitmFollowWorkflowCombo !== false ? 'Đang bật theo Flow' : 'Giữ nguyên model IDE'}
                    </span>
                    <label className="settings-toggle">
                      <input
                        type="checkbox"
                        className="settings-toggle-input"
                        aria-label="Tự động áp dụng Combo của Workflow (/flow)"
                        checked={config.mitmFollowWorkflowCombo !== false}
                        onChange={(e) => handleSaveMitmPolicy({ mitmFollowWorkflowCombo: e.target.checked })}
                      />
                      <span className="settings-ide-switch-track">
                        <span className="settings-ide-switch-thumb" />
                      </span>
                    </label>
                  </div>
                </div>

                <div className={`settings-ide-row ${config.mitmFailoverPolicy === 'strict' ? 'is-disabled' : ''}`}>
                  <div className="settings-ide-row-info">
                    <div className="settings-ide-row-title">Combo model dự phòng</div>
                    <div className="settings-ide-row-desc">
                      {config.mitmFailoverPolicy === 'strict'
                        ? 'Vô hiệu hóa khi đang ở Strict Mode (chỉ khả dụng với Smart Downgrade).'
                        : 'Khi Smart Downgrade kích hoạt, ưu tiên trượt qua chuỗi model trong Combo này trước.'}
                    </div>
                    {config.mitmFailoverPolicy !== 'strict' && (
                      <div
                        className="settings-ide-row-desc"
                        style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', marginTop: '2px', fontSize: '12px' }}
                      >
                        <span>Thử lần lượt các model từ trên xuống theo thứ tự trong Combo.</span>
                        <button
                          type="button"
                          className="settings-ide-meta-link"
                          onClick={() => {
                            window.location.hash = '#combos';
                          }}
                        >
                          <span>Chỉnh ở tab Combos →</span>
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="settings-ide-row-control">
                    <div className="settings-ide-select-wrap">
                      <CustomSelect
                        size="md"
                        className="mono-text"
                        menuAlign="right"
                        disabled={config.mitmFailoverPolicy === 'strict'}
                        ariaLabel="Combo Fallback cho Antigravity MITM"
                        value={config.mitmFallbackCombo || ''}
                        onChange={(val) => handleSaveMitmPolicy({ mitmFallbackCombo: val })}
                        options={[
                          { value: '', label: 'Tự động (Smart Downgrade)' },
                          ...combos
                            .filter((c) => c.is_active !== 0)
                            .map((c) => ({
                              value: c.name,
                              label: `${c.name} (${c.models?.length || 0} models)`
                            }))
                        ]}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* 1B. OpenAI Codex CLI / Desktop */}
            <section className="settings-ide-card">
              <div className="settings-ide-head">
                <div className="settings-ide-head-left">
                  <div className={`settings-ide-icon ${codexInfo?.isConfigured ? 'is-sky' : 'is-muted'}`}>
                    <img
                      src="/brand/openai-icon.png"
                      alt="OpenAI Codex"
                      className="settings-ide-brand-img settings-ide-brand-img--openai"
                    />
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="settings-ide-title-row">
                      <h2 className="settings-ide-title">OpenAI Codex CLI &amp; Desktop</h2>
                      <span
                        className={`settings-ide-badge ${
                          codexInfo?.isConfigured
                            ? 'is-active'
                            : codexInfo?.installed
                              ? 'is-warning'
                              : 'is-muted'
                        }`}
                      >
                        <span className="settings-ide-badge-dot" aria-hidden="true" />
                        <span>
                          {codexInfo?.isConfigured
                            ? 'Đã cấu hình'
                            : codexInfo?.installed
                              ? 'Chưa trỏ về Router'
                              : 'Chưa thấy ~/.codex'}
                        </span>
                      </span>
                    </div>
                    <p className="settings-ide-desc">
                      Tự động cập nhật <code className="mono-text">~/.codex/config.toml</code> và{' '}
                      <code className="mono-text">auth.json</code> để Codex CLI / Desktop đi qua Brakthroonam Router.
                    </p>
                    <div className="settings-ide-meta">
                      <button
                        type="button"
                        className="settings-ide-meta-link"
                        onClick={() => setActiveSection('routing')}
                        title="Bấm để đổi chiến lược điều phối OpenAI Codex"
                      >
                        <Sliders size={12} />
                        <span>{codexStrategyLabel}</span>
                      </button>
                      <span className="settings-ide-meta-sep" aria-hidden="true">•</span>
                      <span>Tự động lưu</span>
                    </div>
                  </div>
                </div>

                <div className="settings-ide-actions">
                  {codexInfo?.isConfigured && (
                    <button
                      type="button"
                      className="settings-ide-btn is-danger"
                      onClick={handleRestoreCodex}
                      disabled={codexLoading || codexRestoring}
                    >
                      <RotateCcw size={14} />
                      <span>{codexRestoring ? 'Đang khôi phục...' : 'Khôi phục gốc'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className={`settings-ide-btn ${codexInfo?.isConfigured ? '' : 'is-primary'}`}
                    onClick={handleConfigureCodex}
                    disabled={codexLoading || codexRestoring}
                  >
                    <Terminal size={14} />
                    <span>
                      {codexLoading
                        ? 'Đang cấu hình...'
                        : codexInfo?.isConfigured
                          ? 'Đồng bộ lại'
                          : 'Kích hoạt'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="settings-ide-strip is-2col">
                <div className="settings-ide-strip-cell">
                  <span className="settings-ide-strip-label">Đường dẫn config.toml</span>
                  <div className="settings-ide-strip-code-row">
                    <code className="settings-ide-strip-code" title={codexInfo?.configPath || '~/.codex/config.toml'}>
                      {codexInfo?.configPath || '~/.codex/config.toml'}
                    </code>
                    <button
                      type="button"
                      className="settings-ide-inline-copy"
                      onClick={() =>
                        handleCopyText(
                          codexInfo?.configPath || '~/.codex/config.toml',
                          'codex_config_path',
                          'Đã sao chép đường dẫn config.toml'
                        )
                      }
                      title="Sao chép đường dẫn config.toml"
                      aria-label="Sao chép đường dẫn config.toml"
                    >
                      {copiedId === 'codex_config_path' ? <Check size={13} /> : <Copy size={13} />}
                    </button>
                  </div>
                  <span className="settings-ide-strip-help">
                    {codexInfo?.hasBrakthroonam
                      ? 'Provider model_provider = "brakthroonam" đã được thiết lập.'
                      : 'Chưa gắn provider brakthroonam (tự động sao lưu .bak trước khi ghi).'}
                  </span>
                </div>

                <div className="settings-ide-strip-cell">
                  <span className="settings-ide-strip-label">Target Endpoint &amp; Auth</span>
                  <div className="settings-ide-strip-code-row">
                    <code className="settings-ide-strip-code">
                      {`http://127.0.0.1:${clientsStatus?.port || effectivePort}/v1`}
                    </code>
                  </div>
                  <span className="settings-ide-strip-help">
                    {codexInfo?.authClean
                      ? 'auth.json đang dùng Master Client Key hợp lệ.'
                      : 'Khi bấm 1-Click sẽ tự tạo và gắn Brakthroonam Master Client Key.'}
                  </span>
                </div>
              </div>
            </section>

            {/* 1C. Other IDEs / Agents (Claude Code, Cursor, Cline...) */}
            <section className="settings-ide-card is-compact">
              <div className="settings-ide-other-layout">
                <div className="settings-ide-other-copy">
                  <h2 className="settings-ide-row-title" style={{ fontSize: '14.5px', fontWeight: 600 }}>
                    Claude Code, Cursor, Cline &amp; IDE khác
                  </h2>
                  <p className="settings-ide-row-desc" style={{ marginTop: '3px' }}>
                    Trỏ Base URL về endpoint dưới đây để tự động xoay tài khoản theo chiến lược ở tab Điều phối.
                  </p>
                </div>

                <div className="settings-ide-other-actions">
                  <div className="settings-ide-url-box">
                    <span>{endpointUrl}</span>
                    <button
                      type="button"
                      className="settings-ide-inline-copy"
                      onClick={() => handleCopyText(endpointUrl, 'ide_endpoint', 'Đã sao chép Base URL')}
                      title="Sao chép Base URL"
                      aria-label="Sao chép Base URL cho IDE khác"
                    >
                      {copiedId === 'ide_endpoint' ? <Check size={13} /> : <Copy size={13} />}
                    </button>
                  </div>

                  <button
                    type="button"
                    className="settings-ide-btn"
                    onClick={() => setActiveSection('network')}
                  >
                    <KeyRound size={14} />
                    <span>Xem API Keys</span>
                  </button>
                </div>
              </div>
            </section>
          </>
        )}

        {/* SECTION 2: GATEWAY NETWORK & MASTER API KEYS */}
        {showSection('network') && (
          <section className="settings-card is-sky">
            <div className="settings-card-head">
              <div className="settings-card-head-left">
                <div className="settings-card-icon is-sky">
                  <Wifi size={18} />
                </div>
                <div>
                  <div className="settings-card-title-row">
                    <h2 className="settings-card-title">Cổng Mạng Gateway &amp; Master API Keys</h2>
                    <span className="settings-badge is-mono is-sky">:{effectivePort}</span>
                  </div>
                  <p className="settings-card-desc">
                    Thiết lập cổng lắng nghe OpenAI/Anthropic Proxy, phạm vi truy cập mạng LAN và quản lý khóa xác thực client.
                  </p>
                </div>
              </div>
            </div>

            {status?.restartRequired && (
              <div className="settings-alert is-peach">
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '1px' }} />
                <span>
                  Cấu hình mạng đang chờ áp dụng: Server hiện chạy tại{' '}
                  <code className="mono-text">{status.host || '0.0.0.0'}:{status.port}</code>, cấu hình đã lưu là{' '}
                  <code className="mono-text">{status.configuredHost}:{status.configuredPort}</code>. Hãy khởi động lại Router để áp dụng.
                </span>
              </div>
            )}

            <div className="settings-grid-2">
              <div className="settings-subcard">
                <label htmlFor="gateway-port-input" className="settings-field-label">
                  Cổng Lắng Nghe (Gateway Port)
                </label>
                <input
                  id="gateway-port-input"
                  type="text"
                  inputMode="numeric"
                  className={`settings-input mono-text settings-tnum ${portValid ? '' : 'is-error'}`}
                  value={portInput}
                  onChange={(e) => setPortInput(e.target.value)}
                  placeholder="20129"
                />
                {!portValid ? (
                  <span className="settings-field-error">
                    Cổng phải là số nguyên hợp lệ từ 1024 đến 65535.
                  </span>
                ) : (
                  <span className="settings-field-help">
                    Mặc định: 20129. Lưu xong cần khởi động lại server để lắng nghe cổng mới.
                  </span>
                )}
              </div>

              <div className="settings-subcard">
                <label className="settings-field-label">Phạm Vi Kết Nối (Host Binding)</label>
                <CustomSelect
                  ariaLabel="Phạm Vi Kết Nối (Host Binding)"
                  value={config.host || '0.0.0.0'}
                  onChange={(val) => setConfig((prev) => ({ ...prev, host: val }))}
                  options={[
                    {
                      value: '0.0.0.0',
                      label: '0.0.0.0 — Toàn mạng LAN',
                      description: 'Cho phép điện thoại và máy phụ trong mạng nội bộ gọi API'
                    },
                    {
                      value: '127.0.0.1',
                      label: '127.0.0.1 — Chỉ máy này (Localhost)',
                      description: 'Chỉ chấp nhận kết nối trực tiếp từ máy tính đang chạy Router'
                    }
                  ]}
                />
                <span className="settings-field-help">
                  Chọn 127.0.0.1 nếu chỉ chạy nội bộ trên máy cá nhân để tăng bảo mật.
                </span>
              </div>
            </div>

            <div className="settings-divider" />

            {/* API Key Enforcement Toggle */}
            <div className="settings-subcard">
              <div className="settings-toggle-row">
                <div>
                  <div className="settings-field-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <KeyRound size={15} />
                    <span>Yêu Cầu Xác Thực API Key (/v1/*)</span>
                    <span className={`settings-badge ${config.requireApiKey ? 'is-mint' : 'is-muted'}`}>
                      {config.requireApiKey ? 'Đang bật' : 'Đang tắt'}
                    </span>
                  </div>
                  <div className="settings-field-help" style={{ marginTop: '3px' }}>
                    Khi bật, mọi request gửi tới <code className="mono-text">/v1/chat/completions</code>,{' '}
                    <code className="mono-text">/v1/responses</code>, <code className="mono-text">/v1/messages</code> phải kèm header{' '}
                    <code className="mono-text">Authorization: Bearer &lt;key&gt;</code> hoặc <code className="mono-text">x-api-key</code>.
                  </div>
                </div>

                <label className="settings-toggle" aria-label="Yêu cầu xác thực API Key">
                  <input
                    type="checkbox"
                    className="settings-toggle-input"
                    checked={Boolean(config.requireApiKey)}
                    onChange={(e) => setConfig((prev) => ({ ...prev, requireApiKey: e.target.checked }))}
                  />
                  <span className="settings-toggle-track">
                    <span className="settings-toggle-thumb" />
                  </span>
                </label>
              </div>
            </div>

            {config.requireApiKey && activeKeysCount === 0 && (
              <div className="settings-alert is-peach">
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '1px' }} />
                <span>
                  Bạn đang bật xác thực API Key nhưng chưa có key nào ở trạng thái Hoạt động. Hãy tạo hoặc bật ít nhất 1 key bên dưới trước khi gọi API.
                </span>
              </div>
            )}

            {/* Create Key Inline Form */}
            <form className="settings-key-create-row" onSubmit={handleCreateKey}>
              <input
                type="text"
                className="settings-input settings-key-create-input"
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="Tên key mới (vd: Cursor IDE, Claude Code, Mobile)..."
                aria-label="Tên API Key mới"
              />
              <button
                type="submit"
                className="settings-btn-pill is-primary"
                disabled={creatingKey}
              >
                <Plus size={14} />
                <span>{creatingKey ? 'Đang tạo...' : 'Tạo Key Mới'}</span>
              </button>
            </form>

            {/* API Keys Table */}
            <div className="settings-table-wrap">
              <table className="settings-table">
                <thead>
                  <tr>
                    <th>Tên Key</th>
                    <th>Mã Bí Mật</th>
                    <th>Trạng Thái</th>
                    <th style={{ textAlign: 'right' }}>Thao Tác</th>
                  </tr>
                </thead>
                <tbody>
                  {apiKeys.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ textAlign: 'center', padding: '18px', color: 'var(--ink-secondary)' }}>
                        Chưa có Master API Key nào. Nhập tên ở trên và bấm &ldquo;Tạo Key Mới&rdquo;.
                      </td>
                    </tr>
                  ) : (
                    apiKeys.map((k) => {
                      const isActive = Number(k.is_active) === 1;
                      const isRevealed = Boolean(revealedKeys[k.id]);
                      const isConfirming = confirmDeleteKeyId === k.id;
                      return (
                        <tr key={k.id}>
                          <td style={{ fontWeight: 700 }}>{k.name}</td>
                          <td>
                            <div className="settings-key-cell">
                              <code className="settings-key-code">
                                {isRevealed ? k.key : maskApiKey(k.key)}
                              </code>
                              <button
                                type="button"
                                className="settings-btn-icon"
                                onClick={() =>
                                  setRevealedKeys((prev) => ({ ...prev, [k.id]: !prev[k.id] }))
                                }
                                title={isRevealed ? 'Ẩn key' : 'Hiện đầy đủ key'}
                                aria-label={isRevealed ? `Ẩn key ${k.name}` : `Hiện key ${k.name}`}
                              >
                                {isRevealed ? <EyeOff size={13} /> : <Eye size={13} />}
                              </button>
                              <button
                                type="button"
                                className="settings-btn-icon"
                                onClick={() => handleCopyText(k.key, `key_${k.id}`, `Đã sao chép key "${k.name}"`)}
                                title="Sao chép key"
                                aria-label={`Sao chép key ${k.name}`}
                              >
                                {copiedId === `key_${k.id}` ? <Check size={13} /> : <Copy size={13} />}
                              </button>
                            </div>
                          </td>
                          <td>
                            <span className={`settings-badge ${isActive ? 'is-mint' : 'is-muted'}`}>
                              {isActive ? 'Hoạt động' : 'Đang tắt'}
                            </span>
                          </td>
                          <td>
                            <div className="settings-table-actions">
                              <button
                                type="button"
                                className="settings-btn-pill is-xs"
                                onClick={() => handleToggleKey(k.id)}
                              >
                                {isActive ? 'Tắt' : 'Bật'}
                              </button>

                              {isConfirming ? (
                                <span className="settings-confirm-inline">
                                  <span>Xóa?</span>
                                  <button
                                    type="button"
                                    className="settings-btn-pill is-xs is-danger"
                                    onClick={() => handleDeleteKey(k.id)}
                                  >
                                    Xác nhận
                                  </button>
                                  <button
                                    type="button"
                                    className="settings-btn-pill is-xs"
                                    onClick={() => setConfirmDeleteKeyId(null)}
                                  >
                                    Hủy
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className="settings-btn-pill is-xs is-danger"
                                  onClick={() => setConfirmDeleteKeyId(k.id)}
                                >
                                  <Trash2 size={12} />
                                  <span>Xóa</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* SECTION 3: PROVIDER ACCOUNT ROUTING STRATEGIES */}
        {showSection('routing') && (
          <section className="settings-card is-peach">
            <div className="settings-card-head">
              <div className="settings-card-head-left">
                <div className="settings-card-icon is-peach">
                  <Sliders size={18} />
                </div>
                <div>
                  <div className="settings-card-title-row">
                    <h2 className="settings-card-title">Chiến Lược Điều Phối &amp; Xoay Vòng Tài Khoản</h2>
                    <span className="settings-badge is-peach">{PROVIDERS.length} Providers</span>
                  </div>
                  <p className="settings-card-desc">
                    Áp dụng đồng bộ cho Proxy <code className="mono-text">/v1/*</code> (Codex, Cursor, Claude Code...) và Antigravity MITM Auto-Switch.
                  </p>
                </div>
              </div>
            </div>

            <div className="settings-routing-list">
              {PROVIDERS.map((p) => {
                const strat = config.providerStrategies?.[p.id]?.fallbackStrategy || 'priority';
                const sticky = config.providerStrategies?.[p.id]?.stickyLimit ?? 3;

                return (
                  <div key={p.id} className="settings-routing-row">
                    <div className="settings-routing-info">
                      <div className="settings-routing-title-line">
                        <span className="settings-field-title">{p.title}</span>
                        <button
                          type="button"
                          className="settings-btn-pill is-xs"
                          onClick={() => {
                            window.location.hash = `#provider/${p.id}`;
                          }}
                        >
                          <span>Quản lý pool</span>
                          <ArrowUpRight size={12} />
                        </button>
                      </div>
                      <span className="settings-field-help">{STRATEGY_HINTS[strat] || p.subtitle}</span>
                    </div>

                    <div className="settings-routing-controls">
                      <div className="settings-routing-select-wrap">
                        <CustomSelect
                          size="sm"
                          ariaLabel={`Chiến lược điều phối cho ${p.title}`}
                          value={strat}
                          onChange={(val) => handleStrategyChange(p.id, 'fallbackStrategy', val)}
                          options={[
                            { value: 'priority', label: '#1 Priority Waterfall (Mặc định)' },
                            { value: 'round-robin', label: 'Round-Robin (Xoay tua đều)' },
                            { value: 'least-quota', label: 'Least Quota Usage (Quota cao nhất)' }
                          ]}
                        />
                      </div>

                      {strat === 'round-robin' && (
                        <div className="settings-sticky-input-wrap">
                          <label htmlFor={`sticky-${p.id}`} className="settings-field-help" style={{ fontWeight: 700 }}>
                            Sticky Cache:
                          </label>
                          <input
                            id={`sticky-${p.id}`}
                            type="number"
                            className="settings-input is-sm mono-text settings-tnum settings-sticky-input"
                            min={1}
                            max={20}
                            value={sticky}
                            onChange={(e) => handleStrategyChange(p.id, 'stickyLimit', e.target.value)}
                            onBlur={(e) => handleStrategyChange(p.id, 'stickyLimit', clampSticky(e.target.value, 3))}
                            title="Số request liên tiếp giữ trên cùng 1 tài khoản trước khi xoay tua"
                          />
                          <span className="settings-field-help mono-text">reqs</span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* SECTION 4: MAINTENANCE & DIAGNOSTICS */}
        {showSection('system') && (
          <section className="settings-card is-gray">
            <div className="settings-card-head">
              <div className="settings-card-head-left">
                <div className="settings-card-icon">
                  <HardDrive size={18} />
                </div>
                <div>
                  <div className="settings-card-title-row">
                    <h2 className="settings-card-title">Bảo Trì Dữ Liệu &amp; Chẩn Đoán Hệ Thống</h2>
                  </div>
                  <p className="settings-card-desc">
                    Đồng bộ nhanh 4 Core Slash Commands toàn cục, dọn dẹp dữ liệu SQLite và kiểm tra thông số runtime.
                  </p>
                </div>
              </div>
            </div>

            {/* Compact Theme Switcher Row */}
            <div className="settings-subcard settings-theme-row">
              <div>
                <div className="settings-field-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span>Giao Diện Hiển Thị</span>
                  <span className="settings-badge is-muted">Tự động lưu</span>
                </div>
                <p className="settings-field-help" style={{ marginTop: '3px' }}>
                  Chuyển đổi giữa Sáng (Warm Cream), Tối (Deep Moss) hoặc tự động theo hệ điều hành.
                </p>
              </div>
              <div className="settings-segmented" role="group" aria-label="Chế độ giao diện">
                <button
                  type="button"
                  className={`settings-seg-btn ${themeMode === 'light' ? 'is-active' : ''}`}
                  onClick={(e) => {
                    setThemeMode('light', e);
                    showToast('Đã chuyển giao diện: Sáng (Warm Cream)');
                  }}
                >
                  <Sun size={13} />
                  <span>Sáng</span>
                </button>
                <button
                  type="button"
                  className={`settings-seg-btn ${themeMode === 'dark' ? 'is-active' : ''}`}
                  onClick={(e) => {
                    setThemeMode('dark', e);
                    showToast('Đã chuyển giao diện: Tối (Deep Moss)');
                  }}
                >
                  <Moon size={13} />
                  <span>Tối</span>
                </button>
                <button
                  type="button"
                  className={`settings-seg-btn ${themeMode === 'system' ? 'is-active' : ''}`}
                  onClick={(e) => {
                    setThemeMode('system', e);
                    showToast('Đã chuyển giao diện: Theo máy');
                  }}
                >
                  <Monitor size={13} />
                  <span>Theo máy</span>
                </button>
              </div>
            </div>

            <div className="settings-grid-2">
              <div className="settings-subcard">
                <div>
                  <div className="settings-field-title" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Sparkles size={15} />
                    <span>Global Agent Skills</span>
                  </div>
                  <p className="settings-field-help" style={{ marginTop: '4px' }}>
                    Đồng bộ nhanh 4 lệnh chuẩn hóa (<code className="mono-text">/todo</code>,{' '}
                    <code className="mono-text">/fix</code>, <code className="mono-text">/planning</code>,{' '}
                    <code className="mono-text">/ask</code>) cho Antigravity, Codex và Claude Code.
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginTop: '4px' }}>
                  <button
                    type="button"
                    className="settings-btn-pill is-primary is-sm"
                    onClick={handleSyncSkills}
                    disabled={syncingSkills}
                  >
                    <RefreshCw size={13} className={syncingSkills ? 'settings-spin' : ''} />
                    <span>{syncingSkills ? 'Đang đồng bộ...' : 'Đồng bộ tất cả'}</span>
                  </button>

                  <button
                    type="button"
                    className="settings-btn-pill is-sm"
                    onClick={() => {
                      window.location.hash = '#skills';
                    }}
                  >
                    <span>Mở Skills Hub</span>
                    <ArrowUpRight size={13} />
                  </button>
                </div>
              </div>

              <div className="settings-subcard is-danger">
                <div>
                  <div className="settings-field-title" style={{ color: 'var(--status-danger)' }}>
                    Xóa Lịch Sử Request Logs (Danger Zone)
                  </div>
                  <p className="settings-field-help" style={{ marginTop: '4px' }}>
                    Xóa toàn bộ lịch sử request &amp; thống kê token đã ghi nhận trong cơ sở dữ liệu{' '}
                    <code className="mono-text">data.sqlite</code>. Hành động này không thể hoàn tác.
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginTop: '4px' }}>
                  {confirmClearLogs ? (
                    <span className="settings-confirm-inline">
                      <span>Xác nhận xóa?</span>
                      <button
                        type="button"
                        className="settings-btn-pill is-xs is-danger"
                        onClick={handleClearLogs}
                        disabled={clearingLogs}
                      >
                        {clearingLogs ? 'Đang xóa...' : 'Xóa vĩnh viễn'}
                      </button>
                      <button
                        type="button"
                        className="settings-btn-pill is-xs"
                        onClick={() => setConfirmClearLogs(false)}
                        disabled={clearingLogs}
                      >
                        Hủy
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="settings-btn-pill is-sm is-danger"
                      onClick={() => setConfirmClearLogs(true)}
                    >
                      <Trash2 size={13} />
                      <span>Dọn dẹp Logs</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* System Diagnostics Strip */}
            <div className="settings-diag-strip">
              <div className="settings-diag-item">
                <span className="settings-field-label">Gateway Endpoint</span>
                <div className="settings-diag-value-row">
                  <code className="settings-diag-code" title={endpointUrl}>
                    {endpointUrl}
                  </code>
                  <button
                    type="button"
                    className="settings-btn-icon"
                    onClick={() => handleCopyText(endpointUrl, 'diag_endpoint', 'Đã sao chép Gateway Endpoint')}
                    title="Sao chép Endpoint URL"
                    aria-label="Sao chép Gateway Endpoint"
                  >
                    {copiedId === 'diag_endpoint' ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
              </div>

              <div className="settings-diag-item">
                <span className="settings-field-label">Phiên Bản</span>
                <div className="settings-diag-value-row">
                  <code className="settings-diag-code">
                    Brakthroonam Router v{status?.version || '1.0.2'}
                  </code>
                </div>
              </div>

              <div className="settings-diag-item">
                <span className="settings-field-label">Cơ Sở Dữ Liệu</span>
                <div className="settings-diag-value-row">
                  <code className="settings-diag-code" title={dbPathDisplay}>
                    {dbPathDisplay}
                  </code>
                  {status?.dbPath && (
                    <button
                      type="button"
                      className="settings-btn-icon"
                      onClick={() => handleCopyText(status.dbPath, 'diag_db', 'Đã sao chép đường dẫn DB')}
                      title="Sao chép đường dẫn DB"
                      aria-label="Sao chép đường dẫn cơ sở dữ liệu"
                    >
                      {copiedId === 'diag_db' ? <Check size={12} /> : <Copy size={12} />}
                    </button>
                  )}
                </div>
              </div>

              <div className="settings-diag-item">
                <span className="settings-field-label">Thư Mục Skills</span>
                <div className="settings-diag-value-row">
                  <code className="settings-diag-code" title={skillsDirDisplay}>
                    {skillsDirDisplay}
                  </code>
                </div>
              </div>
            </div>
          </section>
        )}
      </div>

      {/* Sticky Unsaved Changes Bar */}
      {hasUnsavedChanges && (
        <div className="settings-sticky-bar" role="region" aria-label="Thay đổi chưa lưu">
          <div className="settings-sticky-msg">
            <AlertTriangle size={16} />
            <span>Bạn có thay đổi chưa lưu ở cấu hình Gateway / Điều phối.</span>
          </div>

          <div className="settings-header-actions">
            <button
              type="button"
              className="settings-btn-pill is-sm"
              onClick={handleRevert}
              disabled={saving}
            >
              <RotateCcw size={13} />
              <span>Hoàn tác</span>
            </button>
            <button
              type="button"
              className="settings-btn-pill is-primary is-sm"
              onClick={handleSave}
              disabled={saving || !portValid}
            >
              <Save size={13} />
              <span>{saving ? 'Đang lưu...' : 'Lưu thay đổi'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
