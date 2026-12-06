import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Cpu, Plus, Trash2, ArrowRight, Layers, Sparkles, ShieldCheck,
  ChevronLeft, ChevronRight, ChevronUp, Bot, CheckCircle2,
  Brain, Code2, TestTube, Save, Terminal, X, Zap, AlertTriangle,
  Search, Radio, HelpCircle
} from 'lucide-react';
import CustomSelect from './CustomSelect';
import ComboCard from './combos/ComboCard';
import ComboEditorModal from './combos/ComboEditorModal';
import { inferClientProvider, isCatalogModelConnected } from './combos/comboUtils';

function buildModelOptions(catalogModels, currentValue, includeTier = false, excludeIds = []) {
  const excluded = new Set(excludeIds);
  const opts = catalogModels
    .filter((m) => !excluded.has(m.id))
    .map((m) => ({
      value: m.id,
      label: includeTier ? `${m.id} (${m.name}) - Tier ${m.tier}` : `${m.id} (${m.name})`
    }));
  if (currentValue && !excluded.has(currentValue) && !opts.some((o) => o.value === currentValue)) {
    opts.unshift({ value: currentValue, label: currentValue });
  }
  return opts;
}

const PRESET_COMBOS = [
  {
    name: 'combo-plan',
    description: 'Dành cho Planning & Architecture (Mô hình suy luận sâu nhất cho /planning)',
    models: ['gemini-3.8-flash-high', 'o3-mini', 'gemini-3.8-flash', 'gemini-2.5-pro']
  },
  {
    name: 'combo-code',
    description: 'Dành cho Coding & Implementation (Mạnh về code, throughput cao cho /todo, /fix)',
    models: ['gemini-3.8-flash-high', 'gpt-4o', 'gemini-3.8-flash', 'gemini-3.8-flash-medium']
  },
  {
    name: 'combo-test',
    description: 'Dành cho Unit Test & Validation (Tốc độ phản hồi tức thì, tiết kiệm quota cho /todo, /fix)',
    models: ['gemini-3.8-flash', 'gpt-4o-mini', 'gemini-3.8-flash-medium', 'gemini-3.8-flash-low']
  },
  {
    name: 'combo-review',
    description: 'Dành cho Security & Architecture Review (Phân tích lỗi đa góc nhìn cho /todo, /fix)',
    models: ['gemini-3.8-flash-high', 'gemini-3.8-flash-medium', 'o1', 'gemini-3.8-flash']
  },
  {
    name: 'combo-ask',
    description: 'Dành cho Technical Consultation & 4-Persona Analysis (Tranh luận kiến trúc đa chiều cho /ask)',
    models: ['gemini-3.8-flash-high', 'o3-mini', 'gpt-4o', 'gemini-3.8-flash', 'gemini-2.5-pro']
  }
];

function getInitialSubTab() {
  const hash = window.location.hash.toLowerCase();
  if (hash.includes('combos/roles')) {
    return 'roles';
  }
  return 'combos';
}

const GUIDE_COLLAPSE_KEY = 'ai_router_combos_guide_collapsed';

export default function CombosView() {
  const [activeSubTab, setActiveSubTab] = useState(getInitialSubTab);
  const [combos, setCombos] = useState([]);
  const [catalogModels, setCatalogModels] = useState([]);
  const [providers, setProviders] = useState([]);
  const [loading, setLoading] = useState(true);

  // Search & Filter State (Tab 1)
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'active' | 'inactive'
  const [filterConnectedOnly, setFilterConnectedOnly] = useState(false);
  const [guideCollapsed, setGuideCollapsed] = useState(() => {
    try {
      return localStorage.getItem(GUIDE_COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  });

  // MITM Binding State
  const [mitmStatus, setMitmStatus] = useState(null);
  const [mitmFallbackCombo, setMitmFallbackCombo] = useState('');
  const [savingMitmCombo, setSavingMitmCombo] = useState(false);

  // Modal & Editor State
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [comboName, setComboName] = useState('');
  const [strategy, setStrategy] = useState('fallback');
  const [comboIsActive, setComboIsActive] = useState(true);
  const [selectedModels, setSelectedModels] = useState([]);
  const [weights, setWeights] = useState({});
  const [savingCombo, setSavingCombo] = useState(false);

  // Actions / Confirmation / Diagnostics State
  const [copiedId, setCopiedId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [overwriteTarget, setOverwriteTarget] = useState(null);
  const [testingComboId, setTestingComboId] = useState(null);
  const [testResults, setTestResults] = useState({});

  // Agent Roles State (Tab 2)
  const [agentRoles, setAgentRoles] = useState(null);
  const [rolesDirty, setRolesDirty] = useState(false);
  const [savingRoles, setSavingRoles] = useState(false);

  // Unified Toast
  const [toast, setToast] = useState(null);

  const showToast = useCallback((message, isError = false) => {
    setToast({ message, isError });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3500);
  }, []);

  const fetchCombos = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/combos?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json();
      setCombos(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchCatalogAndSettings = useCallback(async () => {
    try {
      const [catRes, provRes, setRes, mitmRes] = await Promise.all([
        fetch('/api/models/catalog'),
        fetch('/api/providers'),
        fetch('/api/settings'),
        fetch('/api/antigravity/mitm/status')
      ]);
      if (catRes.ok) {
        const data = await catRes.json();
        setCatalogModels(Array.isArray(data) ? data : []);
      }
      if (provRes.ok) {
        const provData = await provRes.json();
        setProviders(Array.isArray(provData) ? provData : []);
      }
      if (setRes.ok) {
        const cfg = await setRes.json();
        setMitmFallbackCombo(cfg?.mitmFallbackCombo || '');
      }
      if (mitmRes.ok) {
        const st = await mitmRes.json();
        setMitmStatus(st);
      }
    } catch (e) {
      console.error(e);
    }
  }, []);

  const fetchAgentRoles = useCallback(async () => {
    try {
      const res = await fetch('/api/agent-roles');
      const data = await res.json();
      setAgentRoles(data);
      setRolesDirty(false);
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchCombos();
      fetchCatalogAndSettings();
      fetchAgentRoles();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchCombos, fetchCatalogAndSettings, fetchAgentRoles]);

  useEffect(() => {
    const onHashChange = () => {
      setActiveSubTab(getInitialSubTab());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const toggleGuideCollapsed = () => {
    const next = !guideCollapsed;
    setGuideCollapsed(next);
    try {
      localStorage.setItem(GUIDE_COLLAPSE_KEY, next ? '1' : '0');
    } catch {}
  };

  const handleMitmComboChange = async (nextComboName) => {
    setMitmFallbackCombo(nextComboName);
    try {
      setSavingMitmCombo(true);
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mitmFallbackCombo: nextComboName })
      });
      if (!res.ok) throw new Error('Không thể cập nhật cấu hình MITM Fallback Combo');
      showToast(
        nextComboName
          ? `Đã gắn "${nextComboName}" làm chuỗi dự phòng cho Antigravity MITM!`
          : 'Đã chuyển Antigravity MITM về chế độ Smart Downgrade mặc định.'
      );
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setSavingMitmCombo(false);
    }
  };

  const executeApplyPreset = async (preset, overwrite = false) => {
    try {
      const res = await fetch('/api/combos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: preset.name,
          strategy: 'fallback',
          models: preset.models,
          is_active: 1,
          overwrite
        })
      });
      const data = await res.json();
      if (res.status === 409 && data.code === 'COMBO_EXISTS') {
        const existing = combos.find((c) => c.name === preset.name);
        setOverwriteTarget({ preset, existing });
        return;
      }
      if (!res.ok) {
        showToast(`Lỗi tạo combo: ${data.error || 'Unknown'}`, true);
        return;
      }
      showToast(`Đã tạo / kích hoạt thành công combo "${preset.name}"!`);
      setOverwriteTarget(null);
      await Promise.all([fetchCombos(), fetchAgentRoles()]);
    } catch (e) {
      showToast(`Lỗi: ${e.message}`, true);
    }
  };

  const handleApplyPresetClick = (preset) => {
    const existing = combos.find((c) => c.name === preset.name);
    if (existing) {
      setOverwriteTarget({ preset, existing });
      return;
    }
    executeApplyPreset(preset, false);
  };

  const handleSaveAgentRoles = async () => {
    if (!agentRoles) return;
    try {
      setSavingRoles(true);
      const res = await fetch('/api/agent-roles', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(agentRoles)
      });
      if (res.ok) {
        showToast('Đã lưu & đồng bộ cấu hình 5 vai trò sang Combos & Skills!');
        await Promise.all([fetchCombos(), fetchAgentRoles()]);
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(`Lỗi lưu cấu hình vai trò: ${err.error || 'Unknown'}`, true);
      }
    } catch (e) {
      showToast(`Lỗi lưu cấu hình vai trò: ${e.message}`, true);
    } finally {
      setSavingRoles(false);
    }
  };

  const updatePipelinePolicy = (field, value) => {
    if (!agentRoles) return;
    const currentPolicy = agentRoles.pipelinePolicy || {
      requirePlanApproval: true,
      autoFixLoop: true,
      maxLoopRetries: 3,
      circuitBreakerOn4th: true,
      circuitBreakerAction: 'stop_and_report_rca',
      reviewersCount: 3
    };
    setAgentRoles({
      ...agentRoles,
      pipelinePolicy: {
        ...currentPolicy,
        [field]: value
      }
    });
    setRolesDirty(true);
  };

  const updateRolePrimary = (roleKey, modelId) => {
    if (!agentRoles) return;
    if (roleKey === 'review') {
      const cleanChain = (agentRoles.review_functional?.fallbackChain || []).filter((m) => m !== modelId);
      setAgentRoles({
        ...agentRoles,
        review_functional: { ...(agentRoles.review_functional || {}), primaryModel: modelId, fallbackChain: cleanChain },
        review_architecture: { ...(agentRoles.review_architecture || {}), primaryModel: modelId, fallbackChain: cleanChain },
        review_security: { ...(agentRoles.review_security || {}), primaryModel: modelId, fallbackChain: cleanChain }
      });
      setRolesDirty(true);
      return;
    }
    if (!agentRoles[roleKey]) return;
    const cleanChain = (agentRoles[roleKey].fallbackChain || []).filter((m) => m !== modelId);
    const updated = {
      ...agentRoles,
      [roleKey]: {
        ...agentRoles[roleKey],
        primaryModel: modelId,
        fallbackChain: cleanChain
      }
    };
    if (roleKey === 'planner') {
      updated.pipelinePolicy = { ...(updated.pipelinePolicy || {}), planningModel: modelId };
    } else if (roleKey === 'ask') {
      updated.pipelinePolicy = { ...(updated.pipelinePolicy || {}), askModel: modelId };
    }
    setAgentRoles(updated);
    setRolesDirty(true);
  };

  const addRoleFallback = (roleKey, modelId) => {
    if (!agentRoles || !modelId) return;
    if (roleKey === 'review') {
      const primary = agentRoles.review_functional?.primaryModel;
      if (modelId === primary) return;
      const keys = ['review_functional', 'review_architecture', 'review_security'];
      const updated = { ...agentRoles };
      keys.forEach((k) => {
        const chain = updated[k]?.fallbackChain || [];
        if (!chain.includes(modelId)) {
          updated[k] = { ...updated[k], fallbackChain: [...chain, modelId] };
        }
      });
      setAgentRoles(updated);
      setRolesDirty(true);
      return;
    }
    const primary = agentRoles[roleKey]?.primaryModel;
    if (modelId === primary) return;
    const currentChain = agentRoles[roleKey]?.fallbackChain || [];
    if (!currentChain.includes(modelId)) {
      setAgentRoles({
        ...agentRoles,
        [roleKey]: {
          ...agentRoles[roleKey],
          fallbackChain: [...currentChain, modelId]
        }
      });
      setRolesDirty(true);
    }
  };

  const removeRoleFallback = (roleKey, modelIdx) => {
    if (!agentRoles) return;
    if (roleKey === 'review') {
      const keys = ['review_functional', 'review_architecture', 'review_security'];
      const updated = { ...agentRoles };
      keys.forEach((k) => {
        const chain = updated[k]?.fallbackChain || [];
        updated[k] = { ...updated[k], fallbackChain: chain.filter((_, idx) => idx !== modelIdx) };
      });
      setAgentRoles(updated);
      setRolesDirty(true);
      return;
    }
    const currentChain = agentRoles[roleKey]?.fallbackChain || [];
    setAgentRoles({
      ...agentRoles,
      [roleKey]: {
        ...agentRoles[roleKey],
        fallbackChain: currentChain.filter((_, idx) => idx !== modelIdx)
      }
    });
    setRolesDirty(true);
  };

  const moveRoleFallback = (roleKey, modelIdx, direction) => {
    if (!agentRoles) return;
    const targetIdx = modelIdx + direction;
    if (roleKey === 'review') {
      const baseChain = agentRoles.review_functional?.fallbackChain || [];
      if (targetIdx < 0 || targetIdx >= baseChain.length) return;
      const keys = ['review_functional', 'review_architecture', 'review_security'];
      const updated = { ...agentRoles };
      keys.forEach((k) => {
        const chain = [...(updated[k]?.fallbackChain || [])];
        if (targetIdx < chain.length) {
          const [moved] = chain.splice(modelIdx, 1);
          chain.splice(targetIdx, 0, moved);
          updated[k] = { ...updated[k], fallbackChain: chain };
        }
      });
      setAgentRoles(updated);
      setRolesDirty(true);
      return;
    }
    const currentChain = [...(agentRoles[roleKey]?.fallbackChain || [])];
    if (targetIdx < 0 || targetIdx >= currentChain.length) return;
    const [moved] = currentChain.splice(modelIdx, 1);
    currentChain.splice(targetIdx, 0, moved);
    setAgentRoles({
      ...agentRoles,
      [roleKey]: {
        ...agentRoles[roleKey],
        fallbackChain: currentChain
      }
    });
    setRolesDirty(true);
  };

  const handleOpenCreate = (preset = null) => {
    const existing = preset ? combos.find((c) => c.name === preset.name) : null;
    if (existing) {
      setEditingId(existing.id);
      setComboName(existing.name);
      setStrategy(existing.strategy || 'fallback');
      setComboIsActive(existing.is_active !== 0);
      setSelectedModels([...preset.models]);
      setWeights(existing.weights || {});
      setShowModal(true);
      return;
    }

    setEditingId(null);
    const initialModels = preset
      ? [...preset.models]
      : ['gemini-3.8-flash-high', 'gpt-4o', 'gemini-2.5-flash'];
    setComboName(preset ? preset.name : '');
    setSelectedModels(initialModels);
    setWeights(initialModels.reduce((acc, m) => ({ ...acc, [m]: 1 }), {}));
    setStrategy('fallback');
    setComboIsActive(true);
    setShowModal(true);
  };

  const handleOpenEdit = (combo) => {
    setEditingId(combo.id);
    setComboName(combo.name);
    setStrategy(combo.strategy || 'fallback');
    setComboIsActive(combo.is_active !== 0);
    setSelectedModels(Array.isArray(combo.models) ? [...combo.models] : []);
    setWeights(combo.weights && typeof combo.weights === 'object' ? { ...combo.weights } : {});
    setShowModal(true);
  };

  const handleSaveCombo = async (e) => {
    e.preventDefault();
    if (!comboName.trim() || selectedModels.length === 0) return;

    try {
      setSavingCombo(true);
      const url = editingId ? `/api/combos/${editingId}` : '/api/combos';
      const method = editingId ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: comboName.trim(),
          strategy,
          models: selectedModels,
          weights,
          is_active: comboIsActive ? 1 : 0,
          overwrite: false
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Lưu combo thất bại');
      setShowModal(false);
      showToast(
        editingId
          ? `Đã cập nhật combo "${data.name}"!`
          : `Đã tạo và ${comboIsActive ? 'kích hoạt' : 'lưu'} combo "${data.name}"!`
      );
      await Promise.all([fetchCombos(), fetchAgentRoles()]);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setSavingCombo(false);
    }
  };

  const handleToggleCombo = async (combo) => {
    const nextActive = combo.is_active === 0 ? 1 : 0;
    try {
      const res = await fetch(`/api/combos/${combo.id}/toggle`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: nextActive })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể đổi trạng thái combo');
      showToast(`Đã ${nextActive ? 'bật' : 'tắt'} combo "${combo.name}"!`);
      await fetchCombos();
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const handleConfirmDeleteCombo = async () => {
    if (!deleteTarget) return;
    try {
      const res = await fetch(`/api/combos/${deleteTarget.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Xóa combo thất bại');
      if (mitmFallbackCombo === deleteTarget.name) {
        await handleMitmComboChange('');
      }
      showToast(`Đã xóa combo "${deleteTarget.name}"`);
      setDeleteTarget(null);
      await fetchCombos();
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const handleRunComboTest = async (combo, mode = 'live') => {
    try {
      setTestingComboId(combo.id);
      const res = await fetch(`/api/combos/${combo.id}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Kiểm tra combo thất bại');
      setTestResults((prev) => ({ ...prev, [combo.id]: data }));
      if (!data.ok) {
        showToast(`Test "${combo.name}" thất bại: ${data.error || 'Kiểm tra chi tiết bên dưới'}`, true);
      } else {
        showToast(`Test "${combo.name}" thành công (${data.selectedModel})!`);
      }
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setTestingComboId(null);
    }
  };

  const copyText = (text, key, label = null) => {
    navigator.clipboard.writeText(text);
    setCopiedId(key);
    if (label) showToast(`Đã copy "${label}"!`);
    setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 2000);
  };

  const providerConnectedMap = useMemo(() => {
    const map = {};
    for (const p of providers) {
      map[p.id] = p.connectedCount > 0;
    }
    return map;
  }, [providers]);

  const filteredCombos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return combos.filter((c) => {
      const isActive = c.is_active !== 0;
      if (statusFilter === 'active' && !isActive) return false;
      if (statusFilter === 'inactive' && isActive) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.models || []).some((m) => m.toLowerCase().includes(q))
      );
    });
  }, [combos, searchQuery, statusFilter]);

  const mitmComboOptions = useMemo(() => {
    const opts = [{ value: '', label: 'Tự động (Smart Downgrade mặc định)' }];
    for (const c of combos) {
      if (c.is_active !== 0) {
        opts.push({
          value: c.name,
          label: `${c.name} (${c.models?.length || 0} models)`
        });
      }
    }
    if (mitmFallbackCombo && !opts.some((o) => o.value === mitmFallbackCombo)) {
      opts.push({ value: mitmFallbackCombo, label: `${mitmFallbackCombo} (Không hoạt động)` });
    }
    return opts;
  }, [combos, mitmFallbackCombo]);

  const displayedCatalogModels = filterConnectedOnly
    ? catalogModels.filter((m) => isCatalogModelConnected(m, providers))
    : catalogModels;

  const tier1Models = displayedCatalogModels.filter((m) => m.tier === 1);
  const tier2Models = displayedCatalogModels.filter((m) => m.tier === 2);
  const tier3Models = displayedCatalogModels.filter((m) => m.tier === 3);
  const connectedCount = catalogModels.filter((m) => isCatalogModelConnected(m, providers)).length;
  const activeCombosCount = combos.filter((c) => c.is_active !== 0).length;

  return (
    <div className="combos-shell">
      {toast && (
        <div className={`combos-toast-fixed ${toast.isError ? 'is-error' : ''}`}>
          {toast.isError ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
          <span>{toast.message}</span>
        </div>
      )}

      <div className="combos-page-header">
        <div className="combos-title-group">
          <div className="combos-title-badge">
            <Cpu size={20} />
          </div>
          <div>
            <h1 className="page-title">Combos &amp; Virtual Models</h1>
            <p className="page-subtitle">
              Quản lý các Virtual Model Combos để gom chuỗi model dự phòng, tự động xoay tua tài khoản và fallback khi chạm giới hạn quota.
            </p>
          </div>
        </div>

        <div className="combos-header-actions">
          {activeSubTab === 'roles' && rolesDirty && (
            <span className="combos-status-badge is-peach">
              <AlertTriangle size={12} /> Có thay đổi chưa lưu
            </span>
          )}

          {activeSubTab === 'combos' ? (
            <button
              type="button"
              className="combos-btn-pill primary"
              onClick={() => handleOpenCreate()}
            >
              <Plus size={14} />
              <span>Tạo Combo Mới</span>
            </button>
          ) : (
            <button
              type="button"
              className="combos-btn-pill primary"
              onClick={handleSaveAgentRoles}
              disabled={savingRoles}
            >
              <Save size={14} />
              <span>{savingRoles ? 'Đang lưu...' : 'Lưu & Kích Hoạt Ngay'}</span>
            </button>
          )}
        </div>
      </div>

      {/* SEGMENTED TAB NAVIGATION BAR + INLINE SEARCH/FILTER */}
      <div className="combos-tabs-bar">
        <div className="combos-tab-group">
          <button
            type="button"
            className={`combos-tab-btn ${activeSubTab === 'combos' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveSubTab('combos');
              window.location.hash = '#combos';
            }}
          >
            <Layers size={15} />
            <span>Combos &amp; Virtual Models</span>
            <span className="combos-tab-badge tnum">
              {activeCombosCount}/{combos.length}
            </span>
          </button>

          <button
            type="button"
            className={`combos-tab-btn ${activeSubTab === 'roles' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveSubTab('roles');
              window.location.hash = '#combos/roles';
            }}
          >
            <Bot size={15} />
            <span>5 Vai Trò &amp; Pipeline</span>
            <span className="combos-tab-badge">Workflow</span>
          </button>
        </div>

        {activeSubTab === 'combos' ? (
          <div className="combos-filter-bar">
            <div className="combos-search-wrap">
              <Search size={13} className="combos-search-icon" />
              <input
                type="text"
                className="combos-input combos-search-input mono-text"
                placeholder="Tìm combo hoặc model..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div className="combos-filter-pills">
              {[
                { id: 'all', label: 'Tất cả' },
                { id: 'active', label: 'Đang bật' },
                { id: 'inactive', label: 'Đã tắt' }
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`combos-filter-pill ${statusFilter === opt.id ? 'is-active' : ''}`}
                  onClick={() => setStatusFilter(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="combos-mode-guide">
            <span>Đồng bộ 2 chiều:</span>
            <strong>SQLite Combos ↔ combos.json ↔ Global Skills</strong>
          </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* TAB 1 (DEFAULT): VIRTUAL COMBOS & MODEL FALLBACK CHAINS                   */}
      {/* ========================================================================= */}
      {activeSubTab === 'combos' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          {/* Collapsible Explanation Banner */}
          {guideCollapsed ? (
            <div className="combos-guide-collapsed-row">
              <button
                type="button"
                className="combos-guide-collapsed-pill"
                onClick={toggleGuideCollapsed}
              >
                <HelpCircle size={14} />
                <span>Cơ chế Virtual Model Combo (Xoay tua tài khoản &amp; Fallback 2 tầng)</span>
                <span className="combos-status-badge is-muted" style={{ padding: '1px 8px' }}>Mở rộng</span>
              </button>
            </div>
          ) : (
            <div className="combos-muted-banner">
              <div className="combos-muted-banner-head">
                <div className="combos-muted-banner-title">
                  <Zap size={16} />
                  <span>Cơ chế Virtual Model Combo (Xoay Tua Tài Khoản &amp; Fallback 2 Tầng)</span>
                </div>
                <button
                  type="button"
                  className="combos-btn-pill secondary is-sm"
                  onClick={toggleGuideCollapsed}
                >
                  <ChevronUp size={13} />
                  <span>Thu gọn</span>
                </button>
              </div>
              <div className="combos-muted-banner-desc">
                Mỗi <strong>Combo</strong> là một tên model ảo (ví dụ <code className="combos-inline-code">combo-code</code>) chứa chuỗi các model thật theo thứ tự ưu tiên. Khi có request gọi tới tên combo, Router sẽ xoay tua tất cả tài khoản khả dụng ở <strong>Model #1</strong>; nếu cạn quota/429 mới trượt an toàn xuống <strong>Model #2</strong>, <strong>#3</strong>.
              </div>
            </div>
          )}

          {/* MITM ANTIGRAVITY FALLBACK COMBO BINDING */}
          <div className="combos-mitm-bar">
            <div className="combos-mitm-info">
              <div className="combos-mitm-title-row">
                <Radio size={15} />
                <span style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                  Chuỗi Dự Phòng cho Antigravity MITM
                </span>
                <span className={`combos-status-badge ${mitmStatus?.isRunning ? '' : 'is-muted'}`}>
                  {mitmStatus?.isRunning ? 'MITM Live' : 'MITM Đang tắt'}
                </span>
              </div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                Khi tài khoản chính trong Antigravity IDE không đủ quyền hoặc cạn quota, MITM sẽ ưu tiên chọn model Gemini tiếp theo từ Combo đã gắn thay vì downgrade mặc định.
              </div>
            </div>

            <div className="combos-mitm-control">
              <CustomSelect
                size="sm"
                className="mono-text"
                ariaLabel="Chọn Combo Fallback cho Antigravity MITM"
                value={mitmFallbackCombo}
                disabled={savingMitmCombo}
                onChange={handleMitmComboChange}
                options={mitmComboOptions}
              />
            </div>
          </div>

          {/* ACTIVE / ALL COMBOS LIST SECTION (FLAT — NO DOUBLE SHADOW) */}
          <div className="combos-list-section">
            <div className="combos-list-section-head">
              <div className="combos-panel-head-left">
                <div className="combos-panel-icon">
                  <Layers size={18} />
                </div>
                <div>
                  <div className="combos-panel-title">
                    Danh Sách Combo Đã Tạo ({filteredCombos.length}
                    {filteredCombos.length !== combos.length ? ` / ${combos.length}` : ''})
                  </div>
                  <div className="combos-panel-sub">
                    Hiển thị trạng thái sẵn sàng của từng model, lưu lượng 24h và kiểm thử thực tế ngay trên mỗi combo.
                  </div>
                </div>
              </div>

              <span className="combos-status-badge tnum">
                <CheckCircle2 size={13} /> {activeCombosCount} Đang bật
              </span>
            </div>

            {loading ? (
              <div style={{ textAlign: 'center', padding: 'var(--space-6)', fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
                Đang tải danh sách combo...
              </div>
            ) : combos.length === 0 ? (
              <div className="combos-empty-box">
                <Cpu size={32} style={{ marginBottom: 'var(--space-2)' }} />
                <div style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: '4px' }}>
                  Chưa có combo nào được tạo
                </div>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)', marginBottom: 'var(--space-3)' }}>
                  Bấm &ldquo;Tạo Combo Mới&rdquo; hoặc áp dụng nhanh một Preset mẫu bên dưới.
                </p>
                <button type="button" className="combos-btn-pill primary" onClick={() => handleOpenCreate()}>
                  <Plus size={14} />
                  <span>Tạo Combo Ngay</span>
                </button>
              </div>
            ) : filteredCombos.length === 0 ? (
              <div className="combos-empty-box">
                <Search size={28} style={{ marginBottom: 'var(--space-2)' }} />
                <div style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: '4px' }}>
                  Không tìm thấy combo khớp bộ lọc
                </div>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)', marginBottom: 'var(--space-3)' }}>
                  Thử xóa từ khóa tìm kiếm hoặc chuyển trạng thái về &ldquo;Tất cả&rdquo;.
                </p>
                <button
                  type="button"
                  className="combos-btn-pill secondary"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('all');
                  }}
                >
                  Xóa bộ lọc
                </button>
              </div>
            ) : (
              <div className="combos-list-stack">
                {filteredCombos.map((combo) => (
                  <ComboCard
                    key={combo.id}
                    combo={combo}
                    catalogModels={catalogModels}
                    isCopied={copiedId === combo.id}
                    testingComboId={testingComboId}
                    testResult={testResults[combo.id]}
                    onToggle={handleToggleCombo}
                    onCopy={(name, id) => copyText(name, id)}
                    onEdit={handleOpenEdit}
                    onDelete={setDeleteTarget}
                    onRunTest={handleRunComboTest}
                    onDismissTest={(id) =>
                      setTestResults((prev) => {
                        const next = { ...prev };
                        delete next[id];
                        return next;
                      })
                    }
                  />
                ))}
              </div>
            )}
          </div>

          {/* QUICK PRESETS FOR MULTI-AGENT TEAMS */}
          <div className="combos-panel is-peach">
            <div className="combos-panel-head">
              <div className="combos-panel-head-left">
                <div className="combos-panel-icon">
                  <Bot size={18} />
                </div>
                <div>
                  <div className="combos-panel-title">
                    Thư Viện Preset Combo Mẫu (Multi-Agent Fast Presets)
                  </div>
                  <div className="combos-panel-sub">
                    Các tổ hợp model gợi ý cho từng tác vụ. Bấm &ldquo;Áp Dụng Nhanh&rdquo; (sẽ hỏi xác nhận nếu trùng tên) hoặc &ldquo;Tùy Biến&rdquo; trước khi lưu.
                  </div>
                </div>
              </div>
              <span className="combos-status-badge is-peach">1-Click Khởi Tạo</span>
            </div>

            <div className="combos-presets-grid">
              {PRESET_COMBOS.map((preset) => {
                const exists = combos.some((c) => c.name === preset.name);
                return (
                  <div key={preset.name} className="preset-card-lock">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span className="combo-card-name" style={{ fontSize: 'var(--text-sm)' }}>
                          {preset.name}
                        </span>
                        <span className="combos-status-badge is-muted">
                          {preset.models.length} models
                        </span>
                        {exists && (
                          <span className="combos-status-badge">Đã có</span>
                        )}
                      </div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', marginTop: '4px', lineHeight: 'var(--leading-normal)' }}>
                        {preset.description}
                      </div>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
                        {preset.models.map((m) => {
                          const prov = inferClientProvider(m, catalogModels);
                          const connected = providerConnectedMap[prov] ?? false;
                          return (
                            <span
                              key={m}
                              className={`preset-model-tag ${connected ? 'is-connected' : ''}`}
                              title={`${prov.toUpperCase()} • ${connected ? 'Đã nối tài khoản' : 'Chưa nối tài khoản'}`}
                            >
                              {connected ? '● ' : '○ '}
                              {m}
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flexShrink: 0 }}>
                      <button
                        type="button"
                        className="combos-btn-pill primary is-sm"
                        onClick={() => handleApplyPresetClick(preset)}
                      >
                        <Zap size={12} />
                        <span>Áp Dụng Nhanh</span>
                      </button>
                      <button
                        type="button"
                        className="combos-btn-pill secondary is-sm"
                        onClick={() => handleOpenCreate(preset)}
                      >
                        <span>Tùy Biến</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* MODEL CATALOG HIERARCHY */}
          <div className="combos-panel is-sky">
            <div className="combos-panel-head">
              <div className="combos-panel-head-left">
                <div className="combos-panel-icon">
                  <Sparkles size={18} />
                </div>
                <div>
                  <div className="combos-panel-title">
                    Bảng Phân Hạng Năng Lực Model &amp; Trạng Thái Kết Nối
                  </div>
                  <div className="combos-panel-sub">
                    Tra cứu nhanh các model theo Tier (bấm vào bất kỳ model nào để copy ID vào clipboard).
                  </div>
                </div>
              </div>

              <label className={`tier-filter-pill ${filterConnectedOnly ? 'is-active' : ''}`}>
                <input
                  type="checkbox"
                  checked={filterConnectedOnly}
                  onChange={(e) => setFilterConnectedOnly(e.target.checked)}
                />
                <span>Chỉ hiện model đã kết nối ({connectedCount})</span>
              </label>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              {[
                { title: 'Tier 1: Flagship & Deep Reasoning', desc: 'Plan, Architecture, Tư vấn chuyên sâu, Security Audit', list: tier1Models, badgeCls: 'is-peach' },
                { title: 'Tier 2: Standard Production & Coding', desc: 'Coding hằng ngày, refactoring đa file, subagents', list: tier2Models, badgeCls: '' },
                { title: 'Tier 3: Economy & High Throughput', desc: 'Unit test, linter, kiểm thử nhanh, batch tốc độ cao', list: tier3Models, badgeCls: 'is-muted' }
              ].map((tierGroup) => (
                <div key={tierGroup.title} className="tier-block-lock">
                  <div className="tier-block-head">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span className={`combos-status-badge ${tierGroup.badgeCls}`}>{tierGroup.title}</span>
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                        {tierGroup.desc}
                      </span>
                    </div>
                    <span className="mono-text tnum" style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>
                      {tierGroup.list.length} models
                    </span>
                  </div>

                  <div className="tier-models-wrap">
                    {tierGroup.list.map((m) => {
                      const connected = isCatalogModelConnected(m, providers);
                      return (
                        <button
                          type="button"
                          key={m.id}
                          onClick={() => copyText(m.id, `cat_${m.id}`, m.id)}
                          className={`tier-model-pill ${connected ? '' : 'is-offline'}`}
                          title={`${connected ? `Khả dụng từ ${m.providerName}` : `Chưa kết nối tài khoản ${m.providerName}`} — Click để copy ID "${m.id}"`}
                        >
                          <span style={{ fontWeight: 700 }}>{m.name}</span>
                          <span className="mono-text" style={{ color: 'var(--ink-secondary)' }}>{m.ctx}</span>
                          <span className={`combos-status-badge ${connected ? '' : 'is-muted'}`}>
                            {copiedId === `cat_${m.id}` ? 'Đã copy' : (connected ? 'Sẵn sàng' : 'Chưa nối acc')}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2 (SECONDARY): 5 AGENT ROLES & PIPELINE CONFIGURATION                 */}
      {/* ========================================================================= */}
      {activeSubTab === 'roles' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          {agentRoles && (
            <div className="combos-pipeline-strip">
              <div className="pipeline-step-node">
                <div className="pipeline-step-icon"><Brain size={16} /></div>
                <div>
                  <div className="pipeline-step-kicker">Pha 1: Lên Plan</div>
                  <div className="pipeline-step-title">Architect Planner</div>
                  <div className="pipeline-step-model">{agentRoles.planner?.primaryModel}</div>
                </div>
              </div>

              <ArrowRight size={15} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />

              <div className="pipeline-step-node">
                <div className="pipeline-step-icon"><Code2 size={16} /></div>
                <div>
                  <div className="pipeline-step-kicker">Pha 2: Viết Code</div>
                  <div className="pipeline-step-title">Lead Coder</div>
                  <div className="pipeline-step-model">{agentRoles.coder?.primaryModel}</div>
                </div>
              </div>

              <ArrowRight size={15} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />

              <div className="pipeline-step-node">
                <div className="pipeline-step-icon"><TestTube size={16} /></div>
                <div>
                  <div className="pipeline-step-kicker">Pha 3: Viết Test</div>
                  <div className="pipeline-step-title">Automated Tester</div>
                  <div className="pipeline-step-model">{agentRoles.tester?.primaryModel}</div>
                </div>
              </div>

              <ArrowRight size={15} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />

              <div className="pipeline-step-node">
                <div className="pipeline-step-icon"><ShieldCheck size={16} /></div>
                <div>
                  <div className="pipeline-step-kicker">Pha 4: Thẩm định</div>
                  <div className="pipeline-step-title">Parallel Review</div>
                  <div className="pipeline-step-model">3 Reviewers song song</div>
                </div>
              </div>

              <div style={{ width: '1px', height: '32px', background: 'var(--border-subtle)', flexShrink: 0 }} />

              <div className="pipeline-step-node">
                <div className="pipeline-step-icon"><Sparkles size={16} /></div>
                <div>
                  <div className="pipeline-step-kicker">Cố Vấn (/ask)</div>
                  <div className="pipeline-step-title">Principal Advisor</div>
                  <div className="pipeline-step-model">{agentRoles.ask?.primaryModel || 'gemini-3.8-flash-high'}</div>
                </div>
              </div>
            </div>
          )}

          {/* COMPACT PIPELINE SETTINGS BAR */}
          {agentRoles && (
            <div className="pipeline-settings-bar">
              <div className="pipeline-settings-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Zap size={16} />
                  <span className="combos-panel-title">Cấu Hình Chu Trình Pipeline (/todo) &amp; Ngắt Mạch</span>
                </div>
                <span className="combos-status-badge">
                  <Sparkles size={12} /> Áp dụng toàn cục
                </span>
              </div>

              <div className="pipeline-settings-grid">
                <div className="pipeline-setting-cell">
                  <div>
                    <div className="pipeline-cell-label">Pha 1 · Model Plan</div>
                    <div className="pipeline-cell-value">{agentRoles.planner?.primaryModel || 'gemini-3.8-flash-high'}</div>
                  </div>
                </div>

                <div className="pipeline-setting-cell">
                  <div>
                    <div className="pipeline-cell-label">Pha 2 · Cổng Duyệt</div>
                    <div className="pipeline-cell-value">
                      {agentRoles.pipelinePolicy?.requirePlanApproval !== false ? 'Bắt buộc dừng duyệt' : 'Tự động duyệt'}
                    </div>
                  </div>
                  <label className="fleet-switch" title="Bật/Tắt cổng duyệt kế hoạch">
                    <input
                      type="checkbox"
                      checked={agentRoles.pipelinePolicy?.requirePlanApproval !== false}
                      onChange={(e) => updatePipelinePolicy('requirePlanApproval', e.target.checked)}
                    />
                    <span className="fleet-slider"></span>
                  </label>
                </div>

                <div className="pipeline-setting-cell">
                  <div>
                    <div className="pipeline-cell-label">Pha 3 · Lặp Tối Đa</div>
                    <div className="pipeline-cell-value">Code → Test → Review</div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <input
                      type="number"
                      min="1"
                      max="5"
                      className="pipeline-number-input tnum"
                      value={agentRoles.pipelinePolicy?.maxLoopRetries || 3}
                      onChange={(e) => updatePipelinePolicy('maxLoopRetries', parseInt(e.target.value, 10) || 3)}
                    />
                    <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>lần</span>
                  </div>
                </div>

                <div className="pipeline-setting-cell is-breaker">
                  <div>
                    <div className="pipeline-cell-label">Pha 4 · Circuit Breaker</div>
                    <div className="pipeline-cell-value tnum">
                      Ngắt mạch &amp; RCA ở lần {(agentRoles.pipelinePolicy?.maxLoopRetries || 3) + 1}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 5 AGENT ROLES & WORKFORCE CONFIGURATION */}
          {agentRoles && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
              <div className="workforce-banner-light">
                <div className="workforce-banner-left">
                  <div className="workforce-banner-icon">
                    <Bot size={20} />
                  </div>
                  <div>
                    <div className="workforce-banner-title">
                      Bảng Phân Công 5 Vai Trò Nhân Sự AI &amp; Cơ Chế Chịu Lỗi (AI Workforce)
                    </div>
                    <div className="workforce-banner-sub">
                      Mỗi vị trí gắn liền với 1 combo chuẩn (combo-plan, combo-code, combo-test, combo-review, combo-ask). Sửa ở đây hoặc ở Tab 1 đều đồng bộ 2 chiều và bảo toàn trạng thái bật/tắt &amp; chiến lược định tuyến.
                    </div>
                  </div>
                </div>

                <span className="combos-status-badge">
                  <CheckCircle2 size={13} /> 5/5 Vai Trò Sẵn Sàng
                </span>
              </div>

              {/* GROUP 1: PIPELINE 4-STEP WORKFORCE */}
              <div>
                <div className="role-group-heading">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <Zap size={14} />
                    Dây Chuyền Thực Thi 4 Bước Chính (Plan → Code → Test → Review)
                  </span>
                </div>

                <div className="role-cards-grid">
                  {[
                    {
                      key: 'planner',
                      kicker: 'Trạm 1: Lên Plan',
                      title: 'Architect Planner (Lên Kế Hoạch)',
                      cmd: '/todo, /planning',
                      comboId: 'combo-plan',
                      desc: 'Phân tích yêu cầu, bóc tách luồng dữ liệu, lập task list kiến trúc & phản biện ngược.',
                      icon: Brain,
                      cardVariant: ''
                    },
                    {
                      key: 'coder',
                      kicker: 'Trạm 2: Viết Code',
                      title: 'Lead Coder (Lập Trình & Sinh Mã)',
                      cmd: '/todo, /fix',
                      comboId: 'combo-code',
                      desc: 'Viết mã nguồn nghiệp vụ, service, controller, component theo chuẩn Clean Code.',
                      icon: Code2,
                      cardVariant: 'is-sky'
                    },
                    {
                      key: 'tester',
                      kicker: 'Trạm 3: Kiểm Thử & Test',
                      title: 'Automated Tester (Kiểm Thử)',
                      cmd: '/todo, /fix',
                      comboId: 'combo-test',
                      desc: 'Viết unit/integration test, chạy linter, kiểm tra build và xác minh lỗi.',
                      icon: TestTube,
                      cardVariant: ''
                    },
                    {
                      key: 'review',
                      kicker: 'Trạm 4: Thẩm Định Đa Chiều',
                      title: 'Parallel Reviewer (Thẩm Định Mã Nguồn)',
                      cmd: '/todo, /fix',
                      comboId: 'combo-review',
                      desc: 'Thẩm định song song 3 góc nhìn: Chức năng & Nghiệp vụ, Kiến trúc Clean Code và Bảo mật OWASP.',
                      icon: ShieldCheck,
                      cardVariant: 'is-peach',
                      note: 'Áp dụng đồng bộ cho cả 3 chuyên gia thẩm định song song (Chức năng, Kiến trúc & Bảo mật).'
                    }
                  ].map((roleCfg) => {
                    const RoleIcon = roleCfg.icon;
                    const roleState = roleCfg.key === 'review' ? agentRoles.review_functional : agentRoles[roleCfg.key];
                    const primaryVal = roleState?.primaryModel || 'gemini-3.8-flash-high';
                    const chain = (roleState?.fallbackChain || []).filter((m) => m !== primaryVal);

                    return (
                      <div key={roleCfg.key} className={`role-card-lock ${roleCfg.cardVariant}`}>
                        <div className="role-card-head">
                          <div className="role-card-left">
                            <div className="role-card-icon">
                              <RoleIcon size={20} />
                            </div>
                            <div>
                              <span className={`role-kicker-pill ${roleCfg.cardVariant === 'is-peach' ? 'is-peach' : ''}`}>
                                {roleCfg.kicker}
                              </span>
                              <div className="role-card-title">{roleCfg.title}</div>
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span className="combos-inline-code">{roleCfg.cmd}</span>
                            <button
                              type="button"
                              className="badge badge-primary mono-text"
                              style={{ cursor: 'pointer' }}
                              onClick={() => copyText(roleCfg.comboId, `role_${roleCfg.key}`)}
                              title="Click để copy ID combo ảo"
                            >
                              {copiedId === `role_${roleCfg.key}` ? 'Đã copy' : roleCfg.comboId}
                            </button>
                          </div>
                        </div>

                        <div className="role-card-desc">
                          <strong>Nhiệm vụ:</strong> {roleCfg.desc}
                        </div>

                        <div className="role-model-box">
                          <div className="role-model-label-row">
                            <label className="role-model-label">Model Đảm Nhiệm Chính (Primary)</label>
                            <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>Ưu tiên #1</span>
                          </div>
                          <CustomSelect
                            size="sm"
                            className="mono-text"
                            ariaLabel={`Primary Model ${roleCfg.title}`}
                            value={primaryVal}
                            onChange={(val) => updateRolePrimary(roleCfg.key, val)}
                            options={buildModelOptions(catalogModels, primaryVal, true)}
                          />
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          <div className="role-model-label-row">
                            <label className="role-model-label">Bảo Hiểm Quota (Chuỗi Dự Phòng)</label>
                            <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--ink-secondary)' }}>
                              {chain.length} models dự phòng
                            </span>
                          </div>

                          <div className="role-fallback-tray">
                            {chain.map((m, idx) => (
                              <span key={`${roleCfg.key}-${m}-${idx}`} className="role-fallback-chip">
                                <strong>#{idx + 1}</strong>
                                <span>{m}</span>
                                <button
                                  type="button"
                                  className="role-chip-move"
                                  onClick={() => moveRoleFallback(roleCfg.key, idx, -1)}
                                  disabled={idx === 0}
                                  title="Đưa lên ưu tiên trước"
                                >
                                  <ChevronLeft size={12} />
                                </button>
                                <button
                                  type="button"
                                  className="role-chip-move"
                                  onClick={() => moveRoleFallback(roleCfg.key, idx, 1)}
                                  disabled={idx === chain.length - 1}
                                  title="Đưa xuống ưu tiên sau"
                                >
                                  <ChevronRight size={12} />
                                </button>
                                <button
                                  type="button"
                                  className="role-chip-remove"
                                  onClick={() => removeRoleFallback(roleCfg.key, idx)}
                                  title="Xóa model khỏi chuỗi"
                                >
                                  <X size={12} />
                                </button>
                              </span>
                            ))}
                          </div>

                          <CustomSelect
                            size="sm"
                            className="mono-text"
                            ariaLabel={`Thêm model bảo hiểm Quota ${roleCfg.title}`}
                            value=""
                            placeholder="+ Thêm model vào danh sách bảo hiểm Quota..."
                            onChange={(val) => {
                              if (val) addRoleFallback(roleCfg.key, val);
                            }}
                            options={buildModelOptions(catalogModels, '', false, [primaryVal, ...chain])}
                          />
                        </div>

                        {roleCfg.note && (
                          <div className="role-note-box">
                            <ShieldCheck size={14} style={{ flexShrink: 0 }} />
                            <span>{roleCfg.note}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* GROUP 2: STRATEGIC ADVISORY WORKFORCE (/ask) */}
              <div>
                <div className="role-group-heading">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <Sparkles size={14} />
                    Nhóm 2: Ban Cố Vấn Kỹ Thuật Độc Lập (/ask — Read-Only)
                  </span>
                </div>

                {(() => {
                  const askPrimary = agentRoles.ask?.primaryModel || 'gemini-3.8-flash-high';
                  const askChain = (agentRoles.ask?.fallbackChain || []).filter((m) => m !== askPrimary);
                  return (
                    <div className="role-card-lock is-peach">
                      <div className="role-card-head">
                        <div className="role-card-left">
                          <div className="role-card-icon">
                            <Sparkles size={20} />
                          </div>
                          <div>
                            <span className="role-kicker-pill is-peach">Ban Cố Vấn Chiến Lược • Read-Only</span>
                            <div className="role-card-title">Principal Advisor (Cố Vấn Kỹ Thuật Trưởng)</div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span className="combos-inline-code">/ask</span>
                          <button
                            type="button"
                            className="badge badge-primary mono-text"
                            style={{ cursor: 'pointer' }}
                            onClick={() => copyText('combo-ask', 'role_ask')}
                            title="Click để copy ID combo ảo"
                          >
                            {copiedId === 'role_ask' ? 'Đã copy' : 'combo-ask'}
                          </button>
                        </div>
                      </div>

                      <div className="role-card-desc">
                        <strong>Nhiệm vụ:</strong> Tư vấn kiến trúc chuyên sâu, đánh giá trade-off giải pháp qua 4 góc nhìn chuyên gia (Systems Designer, Tech Strategist, Scalability Consultant, Risk Analyst), tuyệt đối không sửa code.
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 'var(--space-3)' }}>
                        <div className="role-model-box">
                          <div className="role-model-label-row">
                            <label className="role-model-label">Model Đảm Nhiệm Chính (Primary)</label>
                            <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>Ưu tiên #1</span>
                          </div>
                          <CustomSelect
                            size="sm"
                            className="mono-text"
                            ariaLabel="Primary Model Advisor"
                            value={askPrimary}
                            onChange={(val) => updateRolePrimary('ask', val)}
                            options={buildModelOptions(catalogModels, askPrimary, true)}
                          />
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          <div className="role-model-label-row">
                            <label className="role-model-label">Bảo Hiểm Quota (Chuỗi Dự Phòng)</label>
                            <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--ink-secondary)' }}>
                              {askChain.length} models dự phòng
                            </span>
                          </div>

                          <div className="role-fallback-tray">
                            {askChain.map((m, idx) => (
                              <span key={`ask-${m}-${idx}`} className="role-fallback-chip">
                                <strong>#{idx + 1}</strong>
                                <span>{m}</span>
                                <button
                                  type="button"
                                  className="role-chip-move"
                                  onClick={() => moveRoleFallback('ask', idx, -1)}
                                  disabled={idx === 0}
                                  title="Đưa lên ưu tiên trước"
                                >
                                  <ChevronLeft size={12} />
                                </button>
                                <button
                                  type="button"
                                  className="role-chip-move"
                                  onClick={() => moveRoleFallback('ask', idx, 1)}
                                  disabled={idx === askChain.length - 1}
                                  title="Đưa xuống ưu tiên sau"
                                >
                                  <ChevronRight size={12} />
                                </button>
                                <button
                                  type="button"
                                  className="role-chip-remove"
                                  onClick={() => removeRoleFallback('ask', idx)}
                                  title="Xóa model khỏi chuỗi"
                                >
                                  <X size={12} />
                                </button>
                              </span>
                            ))}
                          </div>

                          <CustomSelect
                            size="sm"
                            className="mono-text"
                            ariaLabel="Thêm model bảo hiểm Quota Advisor"
                            value=""
                            placeholder="+ Thêm model vào danh sách bảo hiểm Quota..."
                            onChange={(val) => {
                              if (val) addRoleFallback('ask', val);
                            }}
                            options={buildModelOptions(catalogModels, '', false, [askPrimary, ...askChain])}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {/* INTEGRATION GUIDE BOX */}
          <div className="combos-panel is-sky">
            <div className="combos-panel-head">
              <div className="combos-panel-head-left">
                <div className="combos-panel-icon">
                  <Terminal size={18} />
                </div>
                <div>
                  <div className="combos-panel-title">
                    Hướng Dẫn Tích Hợp Vào AI Client / Agent (Cursor, Cline, Claude Code, Antigravity)
                  </div>
                  <div className="combos-panel-sub">
                    Hỗ trợ song song cả chuẩn OpenAI (<code className="combos-inline-code">/v1/chat/completions</code>, <code className="combos-inline-code">/v1/responses</code>) và Anthropic Claude Code (<code className="combos-inline-code">/v1/messages</code>).
                  </div>
                </div>
              </div>
            </div>

            <div className="combos-guide-grid">
              <div className="combos-guide-cell">
                <div className="combos-guide-cell-title">1. OpenAI &amp; Codex Endpoint</div>
                <div>
                  Base URL: <code className="combos-inline-code">http://localhost:20129/v1</code>
                </div>
                <div style={{ marginTop: '6px' }}>
                  Header: <code className="combos-inline-code">Authorization: Bearer sk-airouter</code>
                </div>
              </div>

              <div className="combos-guide-cell">
                <div className="combos-guide-cell-title">2. Anthropic Claude Code Endpoint</div>
                <div>
                  <code className="combos-inline-code">ANTHROPIC_BASE_URL=http://localhost:20129</code>
                </div>
                <div style={{ marginTop: '6px' }}>
                  Route: <code className="combos-inline-code">POST /v1/messages</code> (nhận <code className="combos-inline-code">x-api-key</code>)
                </div>
              </div>

              <div className="combos-guide-cell">
                <div className="combos-guide-cell-title">3. Gọi Theo Tên Virtual Combo</div>
                <div>• Plan: <code className="combos-inline-code">combo-plan</code> · Code: <code className="combos-inline-code">combo-code</code></div>
                <div style={{ marginTop: '4px' }}>
                  • Test: <code className="combos-inline-code">combo-test</code> · Review: <code className="combos-inline-code">combo-review</code> · Ask: <code className="combos-inline-code">combo-ask</code>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CREATE / EDIT COMBO MODAL */}
      {showModal && (
        <ComboEditorModal
          isOpen={showModal}
          editingId={editingId}
          comboName={comboName}
          setComboName={setComboName}
          strategy={strategy}
          setStrategy={setStrategy}
          comboIsActive={comboIsActive}
          setComboIsActive={setComboIsActive}
          selectedModels={selectedModels}
          setSelectedModels={setSelectedModels}
          weights={weights}
          setWeights={setWeights}
          catalogModels={catalogModels}
          providers={providers}
          savingCombo={savingCombo}
          onClose={() => setShowModal(false)}
          onSave={handleSaveCombo}
        />
      )}

      {/* PRESET OVERWRITE CONFIRMATION MODAL */}
      {overwriteTarget && (
        <div
          className="combos-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOverwriteTarget(null);
          }}
        >
          <div className="combos-modal-card is-compact">
            <div className="combos-modal-head">
              <h3 className="combos-modal-title">Xác Nhận Ghi Đè Combo</h3>
              <button
                type="button"
                className="combos-btn-pill secondary is-sm"
                onClick={() => setOverwriteTarget(null)}
              >
                <X size={14} />
              </button>
            </div>

            <div className="combos-modal-body">
              <p style={{ fontSize: 'var(--text-sm)', lineHeight: 'var(--leading-normal)' }}>
                Combo <code className="combos-inline-code">{overwriteTarget.preset.name}</code> đã tồn tại với{' '}
                <strong>{overwriteTarget.existing?.models?.length || 0} models</strong>. Bạn có muốn ghi đè bằng mẫu Preset (
                <strong>{overwriteTarget.preset.models.length} models</strong>) không?
              </p>
            </div>

            <div className="combos-modal-foot">
              <button
                type="button"
                className="combos-btn-pill secondary"
                onClick={() => setOverwriteTarget(null)}
              >
                Hủy
              </button>
              <button
                type="button"
                className="combos-btn-pill primary"
                onClick={() => executeApplyPreset(overwriteTarget.preset, true)}
              >
                <Zap size={14} />
                <span>Ghi Đè &amp; Áp Dụng</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE COMBO CONFIRMATION MODAL */}
      {deleteTarget && (
        <div
          className="combos-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeleteTarget(null);
          }}
        >
          <div className="combos-modal-card is-compact">
            <div className="combos-modal-head">
              <h3 className="combos-modal-title">Xác Nhận Xóa Combo</h3>
              <button
                type="button"
                className="combos-btn-pill secondary is-sm"
                onClick={() => setDeleteTarget(null)}
              >
                <X size={14} />
              </button>
            </div>

            <div className="combos-modal-body">
              <p style={{ fontSize: 'var(--text-sm)', lineHeight: 'var(--leading-normal)' }}>
                Bạn có chắc chắn muốn xóa combo{' '}
                <code className="combos-inline-code">{deleteTarget.name}</code> khỏi danh sách? Các client đang gọi model{' '}
                <code className="combos-inline-code">{deleteTarget.name}</code> sẽ không thể định tuyến qua chuỗi fallback này nữa.
              </p>
            </div>

            <div className="combos-modal-foot">
              <button
                type="button"
                className="combos-btn-pill secondary"
                onClick={() => setDeleteTarget(null)}
              >
                Hủy
              </button>
              <button
                type="button"
                className="combos-btn-pill danger"
                onClick={handleConfirmDeleteCombo}
              >
                <Trash2 size={14} />
                <span>Xóa Combo</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
