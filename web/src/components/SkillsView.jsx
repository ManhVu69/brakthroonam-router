import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Sparkles, Plus, Search, RefreshCw, ArrowUpCircle, Trash2,
  CheckCircle2, X, Edit2, Power, AlertTriangle, Layers,
  Eye, Upload, Table2, LayoutGrid, Check
} from 'lucide-react';
import CustomSelect from './CustomSelect';

function AntigravityIcon({ size = 16 }) {
  return (
    <img
      src="/brand/antigravity-icon.png"
      width={size}
      height={size}
      alt="Antigravity"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        objectFit: 'contain',
        flexShrink: 0,
        borderRadius: '4px'
      }}
    />
  );
}

function OpenAIIcon({ size = 16 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      style={{ flexShrink: 0, display: 'inline-block', color: 'var(--ink-primary)' }}
      aria-hidden="true"
    >
      <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.08 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.493zm-9.66-4.22a4.47 4.47 0 0 1-.534-3.037l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062l-4.832 2.79a4.5 4.5 0 0 1-6.15-1.622zm-1.89-9.52a4.484 4.484 0 0 1 2.34-1.996v5.665a.792.792 0 0 0 .39.681l5.84 3.37-2.02 1.168a.082.082 0 0 1-.071 0l-4.83-2.79a4.508 4.508 0 0 1-1.65-6.098zm15.908 3.73-5.84-3.37 2.02-1.168a.082.082 0 0 1 .071 0l4.83 2.79a4.5 4.5 0 0 1 1.65 6.098 4.494 4.494 0 0 1-2.34 2v-5.669a.783.783 0 0 0-.391-.681zm2.01-3.69a4.47 4.47 0 0 1 .533 3.037l-.142-.085-4.783-2.759a.771.771 0 0 0-.78 0l-5.843 3.369v-2.332a.08.08 0 0 1 .033-.062l4.832-2.79a4.5 4.5 0 0 1 6.15 1.632zM8.307 8.328l2.02-1.168a.076.076 0 0 1 .077 0l4.832 2.79a4.495 4.495 0 0 1 1.65 6.098 4.48 4.48 0 0 1-2.34 2v-5.665a.792.792 0 0 0-.39-.681zm.996 3.12 2.697-1.558 2.698 1.558v3.114l-2.698 1.558-2.697-1.558z" />
    </svg>
  );
}

function ClaudeIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={{ flexShrink: 0, color: 'var(--ink-primary)' }} aria-hidden="true">
      <circle cx="12" cy="12" r="3.5" fill="currentColor" />
      <path
        d="M12 2.5v5.2m0 8.6v5.2M2.5 12h5.2m8.6 0h5.2M5.28 5.28l3.68 3.68m6.08 6.08l3.68 3.68M5.28 18.72l3.68-3.68m6.08-6.08l3.68-3.68"
        stroke="currentColor"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function renderAppIcon(appId, size = 16) {
  if (appId === 'antigravity') return <AntigravityIcon size={size} />;
  if (appId === 'codex') return <OpenAIIcon size={size} />;
  return <ClaudeIcon size={size} />;
}

function stripQuotes(val) {
  const s = String(val || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function parseUploadedSkillMd(rawText, fallbackName = '') {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  let name = '';
  let description = '';
  let version = '';
  let body = normalized;

  if (normalized.startsWith('---\n')) {
    const endIdx = normalized.indexOf('\n---', 4);
    if (endIdx !== -1) {
      const fm = normalized.slice(4, endIdx);
      body = normalized.slice(endIdx + 4).replace(/^\n+/, '');
      const lines = fm.split('\n');
      let inMeta = false;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^metadata:\s*$/.test(line)) {
          inMeta = true;
          continue;
        }
        if (/^[a-zA-Z0-9_-]+:/.test(line)) inMeta = false;
        if (inMeta) {
          const vm = line.match(/^\s{2,}version:\s*(.+)$/);
          if (vm && !version) version = stripQuotes(vm[1]);
          continue;
        }
        const m = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
        if (!m) continue;
        const key = m[1];
        const val = m[2].trim();
        if (key === 'name' && val) name = stripQuotes(val);
        else if (key === 'version' && val) version = stripQuotes(val);
        else if (key === 'description') {
          if (val === '>-' || val === '>' || val === '|-' || val === '|') {
            const parts = [];
            let j = i + 1;
            while (j < lines.length && (/^\s+/.test(lines[j]) || lines[j].trim() === '')) {
              parts.push(lines[j].trim());
              j++;
            }
            description = parts.filter(Boolean).join(val.startsWith('>') ? ' ' : '\n').trim();
            i = j - 1;
          } else {
            description = stripQuotes(val);
          }
        }
      }
    }
  }

  return {
    name: name || fallbackName,
    description,
    version,
    body,
    rawContent: normalized
  };
}

const APP_LIST = [
  {
    id: 'antigravity',
    label: 'Antigravity',
    fullLabel: 'Google Antigravity / Gemini',
    pathHint: '~/.gemini/config/skills/',
    note: 'IDE & Agent cục bộ'
  },
  {
    id: 'codex',
    label: 'Codex / GPT',
    fullLabel: 'OpenAI Codex / ChatGPT',
    pathHint: '~/.codex/skills/',
    note: 'Codex CLI & Codex App (không dùng cho Web)'
  },
  {
    id: 'claude',
    label: 'Claude Code',
    fullLabel: 'Anthropic Claude Code',
    pathHint: '~/.claude/skills/',
    note: 'Claude Code CLI & Desktop'
  }
];

const APP_FILTER_OPTIONS = [
  { value: 'all', label: 'Tất cả ứng dụng' },
  { value: 'installed:antigravity', label: 'Đã cài trên Antigravity' },
  { value: 'missing:antigravity', label: 'Chưa cài trên Antigravity' },
  { value: 'installed:codex', label: 'Đã cài trên Codex / GPT' },
  { value: 'missing:codex', label: 'Chưa cài trên Codex / GPT' },
  { value: 'installed:claude', label: 'Đã cài trên Claude Code' },
  { value: 'missing:claude', label: 'Chưa cài trên Claude Code' }
];

export default function SkillsView() {
  const [catalog, setCatalog] = useState({ summary: null, targets: null, skills: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [busyKey, setBusyKey] = useState(null);
  const [toast, setToast] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [appFilter, setAppFilter] = useState('all');
  const [viewMode, setViewMode] = useState('table'); // 'table' | 'cards'
  const [selectedIds, setSelectedIds] = useState([]);

  // Modals
  const [formModal, setFormModal] = useState(null);
  const [savingForm, setSavingForm] = useState(false);
  const [previewModal, setPreviewModal] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const mdFileInputRef = useRef(null);

  const showToast = useCallback((message, isError = false) => {
    setToast({ message, isError });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3500);
  }, []);

  const fetchSkills = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const res = await fetch(`/api/skills?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);

      if (!res.ok || !data || !Array.isArray(data.skills)) {
        // Fallback read /api/skills/status so app detection cards remain accurate if /api/skills is unavailable
        try {
          const stRes = await fetch(`/api/skills/status?_t=${Date.now()}`, { cache: 'no-store' });
          if (stRes.ok) {
            const stData = await stRes.json();
            if (stData?.targets) {
              setCatalog((prev) => ({ ...prev, targets: stData.targets }));
            }
          }
        } catch {}

        const reason = data?.error || `HTTP ${res.status}`;
        throw new Error(
          res.status === 404
            ? `Backend cổng 20129 chưa có API /api/skills (${reason}). Hãy khởi động lại server Router để cập nhật backend mới.`
            : `Không thể tải danh sách Global Skills (${reason}).`
        );
      }

      setCatalog({
        summary: data.summary || null,
        targets: data.targets || null,
        skills: data.skills
      });
    } catch (err) {
      setLoadError(err.message);
      showToast(err.message, true);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchSkills();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchSkills]);

  const handleBulkCoreSyncTarget = async (targetKey) => {
    try {
      setBusyKey(`bulk-core:${targetKey}`);
      const res = await fetch('/api/skills/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: targetKey })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Đồng bộ Core thất bại');
      showToast(data.message || 'Đã đồng bộ 4 Core Skills thành công!');
      await fetchSkills();
    } catch (err) {
      showToast(`Lỗi đồng bộ: ${err.message}`, true);
    } finally {
      setBusyKey(null);
    }
  };

  const handleBulkSyncAllToTarget = async (targetKey, skillIds = null) => {
    try {
      setBusyKey(`bulk-all:${targetKey}`);
      const res = await fetch('/api/skills/sync-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: targetKey, skillIds })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Đồng bộ hàng loạt thất bại');
      showToast(data.message);
      if (skillIds) setSelectedIds([]);
      await fetchSkills();
    } catch (err) {
      showToast(`Lỗi đồng bộ: ${err.message}`, true);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSyncSingleSkill = async (skillId, targetKey, action) => {
    try {
      setBusyKey(`${skillId}:${targetKey}`);
      const res = await fetch(`/api/skills/${encodeURIComponent(skillId)}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: targetKey, action })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Thao tác thất bại');
      showToast(data.message);
      await fetchSkills();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleSkill = async (skill) => {
    const nextEnabled = skill.status !== 'active';
    try {
      setBusyKey(`toggle:${skill.id}`);
      const res = await fetch(`/api/skills/${encodeURIComponent(skill.id)}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể đổi trạng thái skill');
      showToast(data.message || `Đã ${nextEnabled ? 'bật' : 'tắt'} skill "${skill.id}"`);
      await fetchSkills();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setBusyKey(null);
    }
  };

  const handleQuickUpgrade = async (skillId) => {
    try {
      setBusyKey(`upgrade:${skillId}`);
      const res = await fetch(`/api/skills/${encodeURIComponent(skillId)}/upgrade`, {
        method: 'POST'
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Nâng cấp thất bại');
      showToast(data.message || `Đã nâng cấp skill "${skillId}"!`);
      await fetchSkills();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setBusyKey(null);
    }
  };

  const handleOpenPreviewModal = async (skillId) => {
    try {
      setBusyKey(`preview:${skillId}`);
      const res = await fetch(`/api/skills/${encodeURIComponent(skillId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không đọc được nội dung SKILL.md');
      setPreviewModal(data);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setBusyKey(null);
    }
  };

  const handleOpenCreateModal = () => {
    setFormModal({
      mode: 'create',
      id: '',
      name: '',
      description: '',
      version: '1.0.0',
      body: '# Hướng Dẫn Skill Mới\n\nMô tả các bước quy trình và quy tắc thực thi cho AI Agent tại đây.\n',
      rawContent: '',
      targets: ['antigravity'],
      syncToInstalledApps: true
    });
  };

  const handleOpenEditModal = async (skillId) => {
    try {
      setBusyKey(`detail:${skillId}`);
      const res = await fetch(`/api/skills/${encodeURIComponent(skillId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không đọc được chi tiết skill');
      setPreviewModal(null);
      setFormModal({
        mode: 'edit',
        id: data.id,
        name: data.name || data.id,
        description: data.description || '',
        version: data.version || '1.0.0',
        body: data.body || '',
        rawContent: data.content || '',
        isCore: Boolean(data.isCore),
        hasUpdate: Boolean(data.hasUpdate),
        hasDrift: Boolean(data.hasDrift),
        installedTargets: data.installedTargets || {},
        latestCoreTemplate: data.latestCoreTemplate || null,
        syncToInstalledApps: true
      });
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setBusyKey(null);
    }
  };

  const handleImportMdFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !formModal) return;

    try {
      const text = await file.text();
      const baseSlug = file.name.replace(/\.md$/i, '').replace(/[^a-zA-Z0-9._-]/g, '-').toLowerCase();
      const parsed = parseUploadedSkillMd(text, formModal.name || baseSlug);

      setFormModal((prev) => ({
        ...prev,
        id: prev.mode === 'create' && !prev.id ? (parsed.name || baseSlug) : prev.id,
        name: parsed.name || prev.name,
        description: parsed.description || prev.description,
        version: parsed.version || prev.version || '1.0.0',
        body: parsed.body,
        rawContent: parsed.rawContent
      }));
      showToast(`Đã nạp nội dung từ "${file.name}" vào biểu mẫu!`);
    } catch (err) {
      showToast(`Không đọc được file: ${err.message}`, true);
    }
  };

  const handleSubmitForm = async (e) => {
    e.preventDefault();
    if (!formModal) return;

    try {
      setSavingForm(true);
      if (formModal.mode === 'create') {
        const res = await fetch('/api/skills', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: formModal.id.trim(),
            name: formModal.name.trim() || formModal.id.trim(),
            description: formModal.description.trim(),
            version: formModal.version.trim() || '1.0.0',
            body: formModal.body,
            content: formModal.rawContent || undefined,
            targets: formModal.targets
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Tạo skill thất bại');
        showToast(data.message);
      } else {
        const res = await fetch(`/api/skills/${encodeURIComponent(formModal.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: formModal.name.trim() || formModal.id,
            description: formModal.description.trim(),
            version: formModal.version.trim(),
            body: formModal.body,
            content: formModal.rawContent,
            syncToInstalledApps: formModal.syncToInstalledApps
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Cập nhật skill thất bại');
        showToast(data.message);
      }
      setFormModal(null);
      await fetchSkills();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setSavingForm(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setBusyKey(`delete:${deleteTarget.id}`);
      const res = await fetch(`/api/skills/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Xóa skill thất bại');
      showToast(data.message);
      setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      setDeleteTarget(null);
      await fetchSkills();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setBusyKey(null);
    }
  };

  const toggleCreateTarget = (appId) => {
    if (!formModal) return;
    const current = formModal.targets || [];
    const next = current.includes(appId)
      ? current.filter((t) => t !== appId)
      : [...current, appId];
    setFormModal({ ...formModal, targets: next });
  };

  const bumpPatchVersion = (ver) => {
    const parts = String(ver || '1.0.0').split('.').map((n) => parseInt(n, 10));
    if (parts.length === 3 && parts.every((n) => !Number.isNaN(n))) {
      return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
    }
    return '1.0.1';
  };

  const filteredSkills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalog.skills.filter((skill) => {
      if (q) {
        const hay = `${skill.id} ${skill.name} ${skill.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (statusFilter === 'active' && skill.status !== 'active') return false;
      if (statusFilter === 'disabled' && skill.status !== 'disabled') return false;
      if (statusFilter === 'core' && !skill.isCore) return false;
      if (statusFilter === 'upgrade' && !skill.hasUpdate && !skill.hasDrift) return false;

      if (appFilter !== 'all') {
        const [mode, targetId] = appFilter.split(':');
        const isInstalled = Boolean(skill.installedTargets?.[targetId]);
        if (mode === 'installed' && !isInstalled) return false;
        if (mode === 'missing' && isInstalled) return false;
      }
      return true;
    });
  }, [catalog.skills, searchQuery, statusFilter, appFilter]);

  const allFilteredSelected =
    filteredSkills.length > 0 && filteredSkills.every((s) => selectedIds.includes(s.id));

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const filteredSet = new Set(filteredSkills.map((s) => s.id));
      setSelectedIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...filteredSkills.map((s) => s.id)]);
      setSelectedIds(Array.from(merged));
    }
  };

  const toggleSelectOne = (skillId) => {
    setSelectedIds((prev) =>
      prev.includes(skillId) ? prev.filter((id) => id !== skillId) : [...prev, skillId]
    );
  };

  const summary = catalog.summary || {
    total: catalog.skills.length,
    active: 0,
    disabled: 0,
    coreCount: 0,
    customCount: 0,
    needsUpgradeCount: 0,
    syncedByTarget: { antigravity: 0, codex: 0, claude: 0 }
  };

  const hasActiveFilter = Boolean(searchQuery.trim()) || statusFilter !== 'all' || appFilter !== 'all';

  return (
    <div className="skills-shell">
      {toast && (
        <div className={`skills-toast ${toast.isError ? 'is-error' : ''}`}>
          {toast.isError ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header */}
      <div className="skills-page-header">
        <div className="skills-title-group">
          <div className="skills-title-badge">
            <Sparkles size={20} />
          </div>
          <div>
            <h1 className="skills-page-title">Quản Lý Global Skills</h1>
            <p className="skills-page-subtitle">
              Danh mục toàn bộ Global Skills trên hệ thống — thêm mới, xem/nâng cấp SKILL.md, tắt/bật, xóa và đồng bộ sang từng ứng dụng AI.
            </p>
          </div>
        </div>

        <div className="skills-header-actions">
          <button
            type="button"
            className="skills-btn-pill is-secondary"
            onClick={() => fetchSkills()}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span>Làm mới</span>
          </button>

          <button
            type="button"
            className="skills-btn-pill is-secondary"
            onClick={() => handleBulkCoreSyncTarget('all')}
            disabled={Boolean(busyKey)}
            title="Đồng bộ 4 Router Core Skills (/todo, /fix, /planning, /ask) cho cả 3 ứng dụng"
          >
            <Layers size={14} />
            <span>{busyKey === 'bulk-core:all' ? 'Đang đồng bộ...' : 'Đồng Bộ Core Tất Cả'}</span>
          </button>

          <button
            type="button"
            className="skills-btn-pill is-primary"
            onClick={handleOpenCreateModal}
          >
            <Plus size={14} />
            <span>Thêm Skill Mới</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="skills-kpi-grid">
        <div className="skills-kpi-card card--mint">
          <span className="skills-kpi-label">Tổng Global Skills</span>
          <span className="skills-kpi-value">{summary.total}</span>
          <span className="skills-kpi-sub">
            {summary.coreCount} Router Core · {summary.customCount} System & Custom
          </span>
        </div>

        <div className="skills-kpi-card">
          <span className="skills-kpi-label">Trạng Thái Hoạt Động</span>
          <span className="skills-kpi-value">
            {summary.active} / {summary.total}
          </span>
          <span className="skills-kpi-sub">
            {summary.active} Đang bật · {summary.disabled} Đã tắt (lưu trữ an toàn)
          </span>
        </div>

        <div className="skills-kpi-card card--inverse">
          <span className="skills-kpi-label">Cần Nâng Cấp / Lệch App</span>
          <span className="skills-kpi-value">{summary.needsUpgradeCount}</span>
          <span className="skills-kpi-sub">
            Khác bản mẫu Router hoặc lệch phiên bản giữa các app
          </span>
        </div>

        <div className="skills-kpi-card">
          <span className="skills-kpi-label">Phân Bố Theo App</span>
          <span className="skills-kpi-value">
            {summary.syncedByTarget.antigravity} / {summary.syncedByTarget.codex} / {summary.syncedByTarget.claude}
          </span>
          <span className="skills-kpi-sub">Antigravity · Codex CLI/App · Claude Code</span>
        </div>
      </div>

      {/* Muted Banner: App Directory Mapping & Bulk Sync */}
      <div className="skills-targets-panel">
        <div className="skills-targets-head">
          <div>
            <div className="skills-targets-title">
              Thư Mục Global Theo Ứng Dụng AI (Agent Sync Targets)
            </div>
            <div className="skills-targets-sub">
              Hỗ trợ đồng bộ 4 Router Core hoặc đồng bộ toàn bộ Global Skills đang bật sang từng ứng dụng cục bộ.
            </div>
          </div>
          <span className="skills-count-pill is-peach">
            3 Ứng Dụng Đã Map Global
          </span>
        </div>

        <div className="skills-targets-grid">
          {APP_LIST.map((app) => {
            const meta = catalog.targets?.[app.id];
            const count = summary.syncedByTarget?.[app.id] ?? meta?.installedCount ?? 0;
            const isSyncingCore = busyKey === `bulk-core:${app.id}`;
            const isSyncingAll = busyKey === `bulk-all:${app.id}`;
            return (
              <div key={app.id} className="skills-target-card">
                <div className="skills-target-top">
                  <div className="skills-target-brand">
                    <div className="skills-target-icon-box">
                      {renderAppIcon(app.id, 18)}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div className="skills-target-name">{meta?.name || app.fullLabel}</div>
                      <div className="skills-target-path" title={`${meta?.path || app.pathHint} (${app.note})`}>
                        {meta?.displayPath || app.pathHint} · {app.note}
                      </div>
                    </div>
                  </div>
                  <span className={`skills-count-pill ${meta?.detected ? '' : 'is-muted'}`}>
                    {meta?.detected ? 'Có trên máy' : 'Chưa phát hiện'}
                  </span>
                </div>

                <div className="skills-target-bottom">
                  <span className={`skills-count-pill ${count > 0 ? '' : 'is-muted'}`}>
                    {count} skills đã cài
                  </span>
                  <div className="skills-target-actions">
                    <button
                      type="button"
                      className="skills-btn-pill is-secondary is-xs"
                      onClick={() => handleBulkCoreSyncTarget(app.id)}
                      disabled={Boolean(busyKey)}
                      title="Đồng bộ 4 Router Core Skills (/todo, /fix, /planning, /ask)"
                    >
                      <RefreshCw size={12} className={isSyncingCore ? 'animate-spin' : ''} />
                      <span>{isSyncingCore ? 'Đang nạp...' : 'Đồng bộ Core'}</span>
                    </button>
                    <button
                      type="button"
                      className="skills-btn-pill is-primary is-xs"
                      onClick={() => handleBulkSyncAllToTarget(app.id)}
                      disabled={Boolean(busyKey) || summary.active === 0}
                      title={`Đồng bộ toàn bộ ${summary.active} Global Skills đang bật sang ${app.fullLabel}`}
                    >
                      <Layers size={12} />
                      <span>{isSyncingAll ? 'Đang chép...' : 'Đồng bộ tất cả'}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Quick Filter Tabs & Toolbar */}
      <div className="skills-controls-panel">
        <div className="skills-quick-tabs">
          {[
            { id: 'all', label: `Tất cả (${summary.total})` },
            { id: 'core', label: `Router Core (${summary.coreCount})` },
            { id: 'active', label: `Đang bật (${summary.active})` },
            { id: 'disabled', label: `Đã tắt (${summary.disabled})` },
            { id: 'upgrade', label: `Cần nâng cấp (${summary.needsUpgradeCount})` }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`skills-quick-tab ${statusFilter === tab.id ? 'is-active' : ''}`}
              onClick={() => setStatusFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="skills-toolbar-row">
          <div className="skills-search-wrap">
            <Search size={15} className="skills-search-icon" />
            <input
              type="text"
              className="skills-input has-icon"
              placeholder="Tìm nhanh theo tên skill, ID hoặc mô tả..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Tìm kiếm Global Skills"
            />
          </div>

          <div className="skills-toolbar-filters">
            <CustomSelect
              size="sm"
              ariaLabel="Lọc theo ứng dụng đã cài"
              value={appFilter}
              onChange={(val) => setAppFilter(val)}
              options={APP_FILTER_OPTIONS}
            />

            <div className="skills-view-switcher" role="group" aria-label="Chế độ hiển thị">
              <button
                type="button"
                className={`skills-view-btn ${viewMode === 'table' ? 'is-active' : ''}`}
                onClick={() => setViewMode('table')}
              >
                <Table2 size={13} />
                <span>Bảng gọn</span>
              </button>
              <button
                type="button"
                className={`skills-view-btn ${viewMode === 'cards' ? 'is-active' : ''}`}
                onClick={() => setViewMode('cards')}
              >
                <LayoutGrid size={13} />
                <span>Thẻ</span>
              </button>
            </div>

            <span className="skills-results-count">
              {filteredSkills.length}/{catalog.skills.length}
            </span>
          </div>
        </div>
      </div>

      {/* Multi-Select Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="skills-bulk-bar">
          <span style={{ fontSize: 'var(--text-sm)', fontWeight: 700 }}>
            Đã chọn {selectedIds.length} skill(s) — Nạp nhanh sang ứng dụng:
          </span>
          <div className="skills-bulk-actions">
            {APP_LIST.map((app) => (
              <button
                key={app.id}
                type="button"
                className="skills-btn-pill is-secondary is-xs"
                disabled={Boolean(busyKey)}
                onClick={() => handleBulkSyncAllToTarget(app.id, selectedIds)}
              >
                {renderAppIcon(app.id, 13)}
                <span>Nạp sang {app.label}</span>
              </button>
            ))}
            <button
              type="button"
              className="skills-btn-pill is-secondary is-xs"
              onClick={() => setSelectedIds([])}
            >
              Bỏ chọn
            </button>
          </div>
        </div>
      )}

      {/* Main Content: Error State / Loading / Empty / Table or Cards */}
      {loadError ? (
        <div className="skills-error-card">
          <AlertTriangle size={28} style={{ color: 'var(--status-danger)' }} />
          <div style={{ fontSize: 'var(--text-base)', fontWeight: 700, color: 'var(--status-danger)' }}>
            Không Tải Được Danh Sách Global Skills
          </div>
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)', maxWidth: '640px' }}>
            {loadError}
          </p>
          <button type="button" className="skills-btn-pill is-primary" onClick={() => fetchSkills()}>
            <RefreshCw size={14} />
            <span>Thử Lại</span>
          </button>
        </div>
      ) : loading && catalog.skills.length === 0 ? (
        <div className="skills-empty-box">
          <RefreshCw size={24} className="animate-spin" />
          <div style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>
            Đang quét toàn bộ Global Skills trên hệ thống...
          </div>
        </div>
      ) : filteredSkills.length === 0 ? (
        <div className="skills-empty-box">
          <Sparkles size={28} />
          <div style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>
            Không có Global Skill nào khớp điều kiện lọc
          </div>
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
            {hasActiveFilter
              ? 'Hãy xóa từ khóa tìm kiếm hoặc đặt lại bộ lọc để xem toàn bộ danh sách.'
              : 'Thư mục global hiện chưa có skill nào. Dùng nút "+ Thêm Skill Mới" ở góc trên để tạo.'}
          </p>
          {hasActiveFilter && (
            <button
              type="button"
              className="skills-btn-pill is-secondary"
              onClick={() => {
                setSearchQuery('');
                setStatusFilter('all');
                setAppFilter('all');
              }}
            >
              Xóa bộ lọc
            </button>
          )}
        </div>
      ) : viewMode === 'table' ? (
        <div className="skills-table-card">
          <div className="skills-table-scroll">
            <table className="skills-table">
              <thead>
                <tr>
                  <th className="skills-table-check-col">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      aria-label="Chọn tất cả skills đang hiển thị"
                    />
                  </th>
                  <th>Skill &amp; Mô tả ngắn</th>
                  <th>Antigravity</th>
                  <th>Codex / GPT</th>
                  <th>Claude Code</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filteredSkills.map((skill) => {
                  const isDisabled = skill.status === 'disabled';
                  const needsUpgrade = skill.hasUpdate || skill.hasDrift;
                  const isChecked = selectedIds.includes(skill.id);

                  return (
                    <tr key={skill.id} className={isDisabled ? 'is-disabled' : ''}>
                      <td className="skills-table-check-col">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectOne(skill.id)}
                          aria-label={`Chọn ${skill.id}`}
                        />
                      </td>

                      <td className="skills-table-skill-cell">
                        <div className="skills-table-title-row">
                          <span className={`skill-id-badge ${skill.isCore ? 'is-core' : ''}`}>
                            {skill.isCore ? `/${skill.id}` : skill.id}
                          </span>
                          <span className="skills-table-name">{skill.name}</span>
                          {skill.version && (
                            <span className="skill-meta-badge mono-text">v{skill.version}</span>
                          )}
                          <span className={`skill-meta-badge ${isDisabled ? 'is-disabled' : 'is-active'}`}>
                            {isDisabled ? 'Đã tắt' : 'Đang bật'}
                          </span>
                          {needsUpgrade && (
                            <span className="skill-meta-badge is-upgrade">
                              {skill.hasUpdate ? 'Có bản mới' : 'Lệch app'}
                            </span>
                          )}
                        </div>
                        <div className="skills-table-desc" title={skill.description}>
                          {skill.description || 'Chưa có mô tả ngắn trong SKILL.md.'}
                        </div>
                      </td>

                      {APP_LIST.map((app) => {
                        const isInstalled = Boolean(skill.installedTargets?.[app.id]);
                        const cellBusy = busyKey === `${skill.id}:${app.id}`;
                        return (
                          <td key={app.id} className="skills-table-app-col">
                            <button
                              type="button"
                              className={`skills-app-toggle-pill ${isInstalled ? 'is-installed' : ''}`}
                              disabled={Boolean(busyKey)}
                              onClick={() =>
                                handleSyncSingleSkill(skill.id, app.id, isInstalled ? 'uninstall' : 'install')
                              }
                              title={
                                isInstalled
                                  ? `Bấm để gỡ ${skill.id} khỏi ${app.fullLabel}`
                                  : `Bấm để cài đặt ${skill.id} vào ${app.pathHint}`
                              }
                            >
                              {isInstalled ? <Check size={12} /> : <Plus size={12} />}
                              <span>{cellBusy ? '...' : isInstalled ? 'Đã cài' : 'Cài'}</span>
                            </button>
                          </td>
                        );
                      })}

                      <td className="skills-table-actions-col">
                        <div className="skills-row-actions">
                          <button
                            type="button"
                            className="skills-icon-action-btn"
                            disabled={Boolean(busyKey)}
                            onClick={() => handleOpenPreviewModal(skill.id)}
                            title="Xem nhanh nội dung SKILL.md"
                          >
                            <Eye size={13} />
                            <span>Xem</span>
                          </button>

                          <button
                            type="button"
                            className={`skills-icon-action-btn ${isDisabled ? 'is-primary' : ''}`}
                            disabled={Boolean(busyKey)}
                            onClick={() => handleToggleSkill(skill)}
                            title={isDisabled ? 'Bật lại skill' : 'Tắt tạm thời (vẫn giữ bản lưu)'}
                          >
                            <Power size={13} />
                            <span>{isDisabled ? 'Bật' : 'Tắt'}</span>
                          </button>

                          {needsUpgrade && (
                            <button
                              type="button"
                              className="skills-icon-action-btn is-peach"
                              disabled={Boolean(busyKey)}
                              onClick={() => handleQuickUpgrade(skill.id)}
                              title="Nâng cấp / đồng bộ phiên bản mới nhất"
                            >
                              <ArrowUpCircle size={13} />
                              <span>Nâng cấp</span>
                            </button>
                          )}

                          <button
                            type="button"
                            className="skills-icon-action-btn"
                            disabled={Boolean(busyKey)}
                            onClick={() => handleOpenEditModal(skill.id)}
                            title="Sửa / Import file .md để nâng cấp"
                          >
                            <Edit2 size={13} />
                            <span>Sửa</span>
                          </button>

                          <button
                            type="button"
                            className="skills-icon-action-btn is-danger"
                            disabled={Boolean(busyKey)}
                            onClick={() => setDeleteTarget(skill)}
                            title="Xóa vĩnh viễn skill"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="skills-cards-grid">
          {filteredSkills.map((skill) => {
            const isDisabled = skill.status === 'disabled';
            const needsUpgrade = skill.hasUpdate || skill.hasDrift;

            return (
              <div
                key={skill.id}
                className={`skill-item-card ${skill.isCore ? 'is-core' : ''} ${isDisabled ? 'is-disabled' : ''}`}
              >
                <div className="skill-item-head">
                  <div className="skill-item-title-block">
                    <div className="skill-item-badges">
                      <span className={`skill-id-badge ${skill.isCore ? 'is-core' : ''}`}>
                        {skill.isCore ? `/${skill.id}` : skill.id}
                      </span>
                      <span className="skill-meta-badge">
                        {skill.isCore ? 'Router Core' : 'Global Skill'}
                      </span>
                      {skill.version && (
                        <span className="skill-meta-badge mono-text">v{skill.version}</span>
                      )}
                      <span className={`skill-meta-badge ${isDisabled ? 'is-disabled' : 'is-active'}`}>
                        {isDisabled ? 'Đã tắt' : 'Đang bật'}
                      </span>
                      {needsUpgrade && (
                        <span className="skill-meta-badge is-upgrade">
                          {skill.hasUpdate ? 'Có bản nâng cấp' : 'Lệch giữa app'}
                        </span>
                      )}
                    </div>
                    <div className="skill-item-name">{skill.name}</div>
                  </div>
                </div>

                <div className="skill-item-desc" title={skill.description}>
                  {skill.description || 'Chưa có mô tả ngắn trong SKILL.md.'}
                </div>

                <div className="skill-apps-box">
                  <div className="skill-apps-heading">Ứng dụng hỗ trợ &amp; Trạng thái cài đặt</div>
                  {APP_LIST.map((app) => {
                    const isInstalled = Boolean(skill.installedTargets?.[app.id]);
                    const appVersion = skill.targetVersions?.[app.id];
                    const rowBusy = busyKey === `${skill.id}:${app.id}`;
                    return (
                      <div key={app.id} className="skill-app-row">
                        <div className="skill-app-left">
                          {renderAppIcon(app.id, 15)}
                          <span className="skill-app-label">{app.label}</span>
                          {appVersion && (
                            <span className="mono-text" style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                              v{appVersion}
                            </span>
                          )}
                        </div>
                        <div className="skill-app-right">
                          <span className={`skill-app-status ${isInstalled ? 'is-installed' : 'is-missing'}`}>
                            {isInstalled ? 'Đã cài' : 'Chưa cài'}
                          </span>
                          <button
                            type="button"
                            className={`skill-app-action-btn ${isInstalled ? 'is-uninstall' : ''}`}
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              handleSyncSingleSkill(skill.id, app.id, isInstalled ? 'uninstall' : 'install')
                            }
                          >
                            {rowBusy ? 'Đang xử lý...' : isInstalled ? 'Gỡ khỏi app' : 'Cài đặt'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="skill-item-footer">
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      className="skills-btn-pill is-secondary is-xs"
                      disabled={Boolean(busyKey)}
                      onClick={() => handleOpenPreviewModal(skill.id)}
                    >
                      <Eye size={12} />
                      <span>Xem</span>
                    </button>
                    <button
                      type="button"
                      className={`skills-btn-pill is-xs ${isDisabled ? 'is-primary' : 'is-secondary'}`}
                      disabled={Boolean(busyKey)}
                      onClick={() => handleToggleSkill(skill)}
                    >
                      <Power size={12} />
                      <span>{isDisabled ? 'Bật lại' : 'Tắt skill'}</span>
                    </button>
                  </div>

                  <div className="skill-footer-actions">
                    {needsUpgrade && (
                      <button
                        type="button"
                        className="skills-btn-pill is-primary is-xs"
                        disabled={Boolean(busyKey)}
                        onClick={() => handleQuickUpgrade(skill.id)}
                      >
                        <ArrowUpCircle size={12} />
                        <span>Nâng cấp</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="skills-btn-pill is-secondary is-xs"
                      disabled={Boolean(busyKey)}
                      onClick={() => handleOpenEditModal(skill.id)}
                    >
                      <Edit2 size={12} />
                      <span>Sửa</span>
                    </button>

                    <button
                      type="button"
                      className="skills-btn-pill is-danger is-xs"
                      disabled={Boolean(busyKey)}
                      onClick={() => setDeleteTarget(skill)}
                    >
                      <Trash2 size={12} />
                      <span>Xóa</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* PREVIEW SKILL.MD MODAL */}
      {previewModal && (
        <div className="skills-modal-overlay">
          <div className="skills-modal-card">
            <div className="skills-modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span className={`skill-id-badge ${previewModal.isCore ? 'is-core' : ''}`}>
                  {previewModal.id}
                </span>
                <h3 className="skills-modal-title">{previewModal.name}</h3>
                {previewModal.version && (
                  <span className="skill-meta-badge mono-text">v{previewModal.version}</span>
                )}
              </div>
              <button
                type="button"
                className="skills-btn-pill is-secondary is-sm"
                onClick={() => setPreviewModal(null)}
                aria-label="Đóng xem trước"
              >
                <X size={14} />
              </button>
            </div>

            <div className="skills-modal-body">
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                Nguồn đọc: <code className="mono-text">{previewModal.sourceLocation}</code>
              </div>
              <pre className="skills-preview-pre">{previewModal.content}</pre>
            </div>

            <div className="skills-modal-foot">
              <button
                type="button"
                className="skills-btn-pill is-secondary"
                onClick={() => setPreviewModal(null)}
              >
                Đóng
              </button>
              <button
                type="button"
                className="skills-btn-pill is-primary"
                onClick={() => handleOpenEditModal(previewModal.id)}
              >
                <Edit2 size={14} />
                <span>Sửa / Nâng Cấp Skill Này</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CREATE / EDIT & UPGRADE SKILL MODAL */}
      {formModal && (
        <div className="skills-modal-overlay">
          <form className="skills-modal-card" onSubmit={handleSubmitForm}>
            <div className="skills-modal-head">
              <h3 className="skills-modal-title">
                {formModal.mode === 'create'
                  ? 'Thêm Global Skill Mới'
                  : `Sửa / Nâng Cấp Skill: ${formModal.id}`}
              </h3>
              <button
                type="button"
                className="skills-btn-pill is-secondary is-sm"
                onClick={() => setFormModal(null)}
                aria-label="Đóng"
              >
                <X size={14} />
              </button>
            </div>

            <div className="skills-modal-body">
              <div className="skills-import-bar">
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                  Có sẵn file <code className="mono-text">SKILL.md</code> mới? Nạp trực tiếp từ máy để tạo hoặc nâng cấp:
                </span>
                <input
                  ref={mdFileInputRef}
                  type="file"
                  accept=".md,.markdown,.txt"
                  style={{ display: 'none' }}
                  onChange={handleImportMdFile}
                />
                <button
                  type="button"
                  className="skills-btn-pill is-secondary is-xs"
                  onClick={() => mdFileInputRef.current?.click()}
                >
                  <Upload size={13} />
                  <span>Import file .md</span>
                </button>
              </div>

              {formModal.mode === 'edit' && (formModal.hasUpdate || formModal.hasDrift) && (
                <div className="skills-diff-banner">
                  <span>
                    {formModal.hasUpdate
                      ? 'Skill lõi này đang khác với cấu hình Router mới nhất.'
                      : 'Nội dung SKILL.md đang có sự khác biệt giữa các ứng dụng đã cài.'}
                  </span>
                  {formModal.latestCoreTemplate && (
                    <button
                      type="button"
                      className="skills-btn-pill is-primary is-xs"
                      onClick={() => {
                        setFormModal((prev) => ({
                          ...prev,
                          rawContent: prev.latestCoreTemplate,
                          body: prev.latestCoreTemplate.replace(/^---\n[\s\S]*?\n---\n*/, '')
                        }));
                      }}
                    >
                      Nạp bản mẫu Router mới nhất
                    </button>
                  )}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 'var(--space-3)' }}>
                <div>
                  <label className="skills-field-label">ID Thư Mục Skill *</label>
                  <input
                    type="text"
                    className="skills-input mono-text"
                    placeholder="vi-du: my-code-reviewer"
                    value={formModal.id}
                    disabled={formModal.mode === 'edit'}
                    onChange={(e) => setFormModal({ ...formModal, id: e.target.value })}
                    required
                  />
                  <div className="skills-field-hint">
                    Chỉ dùng chữ, số, dấu gạch ngang `-` hoặc `_`.
                  </div>
                </div>

                <div>
                  <label className="skills-field-label">Tên Hiển Thị</label>
                  <input
                    type="text"
                    className="skills-input"
                    placeholder="Tên hiển thị trong SKILL.md"
                    value={formModal.name}
                    onChange={(e) => setFormModal({ ...formModal, name: e.target.value })}
                  />
                </div>

                <div>
                  <label className="skills-field-label">Phiên Bản (Version)</label>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <input
                      type="text"
                      className="skills-input mono-text"
                      placeholder="1.0.0"
                      value={formModal.version}
                      onChange={(e) => setFormModal({ ...formModal, version: e.target.value })}
                    />
                    {formModal.mode === 'edit' && (
                      <button
                        type="button"
                        className="skills-btn-pill is-secondary is-sm"
                        style={{ height: '36px' }}
                        onClick={() =>
                          setFormModal((prev) => ({ ...prev, version: bumpPatchVersion(prev.version) }))
                        }
                        title="Tăng version patch (+0.0.1)"
                      >
                        +0.0.1
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="skills-field-label">Mô Tả Ngắn (Description)</label>
                <input
                  type="text"
                  className="skills-input"
                  placeholder="Mô tả ngắn gọn khi nào AI Agent nên kích hoạt skill này..."
                  value={formModal.description}
                  onChange={(e) => setFormModal({ ...formModal, description: e.target.value })}
                />
              </div>

              {formModal.mode === 'create' ? (
                <div>
                  <label className="skills-field-label">Cài Đặt Cho Ứng Dụng</label>
                  <div className="skills-checkbox-row">
                    {APP_LIST.map((app) => {
                      const checked = formModal.targets.includes(app.id);
                      return (
                        <label
                          key={app.id}
                          className={`skills-checkbox-pill ${checked ? 'is-checked' : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCreateTarget(app.id)}
                          />
                          {renderAppIcon(app.id, 14)}
                          <span>{app.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div>
                  <label className={`skills-checkbox-pill ${formModal.syncToInstalledApps ? 'is-checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={Boolean(formModal.syncToInstalledApps)}
                      onChange={(e) =>
                        setFormModal({ ...formModal, syncToInstalledApps: e.target.checked })
                      }
                    />
                    <span>Đồng bộ bản nâng cấp này sang tất cả các ứng dụng đang cài skill</span>
                  </label>
                </div>
              )}

              <div>
                <label className="skills-field-label">Nội Dung Hướng Dẫn (Markdown Body)</label>
                <textarea
                  className="skills-textarea"
                  value={formModal.body}
                  onChange={(e) => setFormModal({ ...formModal, body: e.target.value })}
                  placeholder="# Hướng dẫn thực thi skill..."
                />
              </div>
            </div>

            <div className="skills-modal-foot">
              <button
                type="button"
                className="skills-btn-pill is-secondary"
                onClick={() => setFormModal(null)}
              >
                Hủy
              </button>
              <button
                type="submit"
                className="skills-btn-pill is-primary"
                disabled={savingForm || (formModal.mode === 'create' && formModal.targets.length === 0)}
              >
                <CheckCircle2 size={14} />
                <span>
                  {savingForm
                    ? 'Đang lưu...'
                    : formModal.mode === 'create'
                      ? 'Tạo & Cài Đặt Skill'
                      : 'Lưu & Nâng Cấp'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div className="skills-modal-overlay">
          <div className="skills-modal-card is-compact">
            <div className="skills-modal-head">
              <h3 className="skills-modal-title">Xác Nhận Xóa Skill</h3>
              <button
                type="button"
                className="skills-btn-pill is-secondary is-sm"
                onClick={() => setDeleteTarget(null)}
              >
                <X size={14} />
              </button>
            </div>

            <div className="skills-modal-body">
              <p style={{ fontSize: 'var(--text-sm)', lineHeight: 'var(--leading-normal)' }}>
                Bạn đang yêu cầu <strong>xóa vĩnh viễn</strong> skill{' '}
                <code className="skill-id-badge">{deleteTarget.id}</code> khỏi toàn bộ thư mục global
                (Antigravity, Codex / GPT, Claude Code) và kho lưu trữ.
              </p>
              <div
                style={{
                  background: 'var(--bg-surface-muted)',
                  borderRadius: 'var(--radius-sm)',
                  padding: 'var(--space-3)',
                  fontSize: 'var(--text-xs)',
                  color: 'var(--ink-secondary)',
                  lineHeight: 'var(--leading-normal)'
                }}
              >
                <strong>Lưu ý:</strong> Nếu bạn chỉ muốn tạm ngưng sử dụng mà vẫn giữ lại nội dung để
                bật lại sau, hãy chọn <strong>Tắt skill</strong> thay vì Xóa.
              </div>
            </div>

            <div className="skills-modal-foot">
              <button
                type="button"
                className="skills-btn-pill is-secondary"
                onClick={() => setDeleteTarget(null)}
              >
                Hủy
              </button>
              <button
                type="button"
                className="skills-btn-pill is-danger"
                disabled={Boolean(busyKey)}
                onClick={handleConfirmDelete}
              >
                <Trash2 size={14} />
                <span>{busyKey ? 'Đang xóa...' : 'Xóa Vĩnh Viễn'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
