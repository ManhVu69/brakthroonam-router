import React, { useState, useEffect, useCallback } from 'react';
import {
  Cpu, Plus, Trash2, Edit2, Copy, Check, ArrowRight, Layers,
  Sparkles, ShieldCheck, ChevronUp, ChevronDown, Bot, CheckCircle2,
  Brain, Code2, TestTube, Save, Terminal, CheckCircle, X, Zap,
  AlertTriangle
} from 'lucide-react';
import CustomSelect from './CustomSelect';

function buildModelOptions(catalogModels, currentValue, includeTier = false) {
  const opts = catalogModels.map((m) => ({
    value: m.id,
    label: includeTier ? `${m.id} (${m.name}) - Tier ${m.tier}` : `${m.id} (${m.name})`,
  }));
  if (currentValue && !opts.some((o) => o.value === currentValue)) {
    opts.unshift({ value: currentValue, label: currentValue });
  }
  return opts;
}

const STRATEGY_OPTIONS = [
  { value: 'fallback', label: '2-Tier Fallback (Xoay tài khoản + Trượt model dự phòng)' }
];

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

export default function CombosView() {
  const [activeSubTab, setActiveSubTab] = useState(getInitialSubTab);
  const [combos, setCombos] = useState([]);
  const [catalogModels, setCatalogModels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [comboName, setComboName] = useState('');
  const [strategy, setStrategy] = useState('fallback');
  const [comboIsActive, setComboIsActive] = useState(true);
  const [selectedModels, setSelectedModels] = useState([]);
  const [customModelInput, setCustomModelInput] = useState('');
  const [savingCombo, setSavingCombo] = useState(false);
  const [copiedId, setCopiedId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);

  // Agent Roles State
  const [agentRoles, setAgentRoles] = useState(null);
  const [savingRoles, setSavingRoles] = useState(false);
  const [rolesSavedToast, setRolesSavedToast] = useState(false);

  // Providers & Toast States
  const [providers, setProviders] = useState([]);
  const [filterConnectedOnly, setFilterConnectedOnly] = useState(false);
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

  const fetchCatalog = useCallback(async () => {
    try {
      const [catRes, provRes] = await Promise.all([
        fetch('/api/models/catalog'),
        fetch('/api/providers')
      ]);
      const data = await catRes.json();
      setCatalogModels(Array.isArray(data) ? data : []);
      if (provRes.ok) {
        const provData = await provRes.json();
        setProviders(Array.isArray(provData) ? provData : []);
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
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchCombos();
      fetchCatalog();
      fetchAgentRoles();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchCombos, fetchCatalog, fetchAgentRoles]);

  useEffect(() => {
    const onHashChange = () => {
      setActiveSubTab(getInitialSubTab());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const handleApplyPreset1Click = async (preset) => {
    try {
      const res = await fetch('/api/combos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: preset.name,
          strategy: 'fallback',
          models: preset.models,
          is_active: 1
        })
      });
      if (res.ok) {
        showToast(`Đã tạo / kích hoạt thành công combo "${preset.name}"!`);
        await fetchCombos();
      } else {
        const err = await res.json();
        showToast(`Lỗi tạo combo: ${err.error || 'Unknown'}`, true);
      }
    } catch (e) {
      showToast(`Lỗi: ${e.message}`, true);
    }
  };

  const isModelConnected = (m) => {
    if (!m) return false;
    if (m.isDiscovered || m.isReady) return true;
    if (!providers || providers.length === 0) return true;
    const p = providers.find((prov) => prov.id === m.provider);
    return p ? p.connectedCount > 0 : false;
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
        setRolesSavedToast(true);
        setTimeout(() => setRolesSavedToast(false), 3500);
        await fetchCombos();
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
  };

  const updateRolePrimary = (roleKey, modelId) => {
    if (!agentRoles) return;
    if (roleKey === 'review') {
      setAgentRoles({
        ...agentRoles,
        review_functional: { ...(agentRoles.review_functional || {}), primaryModel: modelId },
        review_architecture: { ...(agentRoles.review_architecture || {}), primaryModel: modelId },
        review_security: { ...(agentRoles.review_security || {}), primaryModel: modelId }
      });
      return;
    }
    if (!agentRoles[roleKey]) return;
    setAgentRoles({
      ...agentRoles,
      [roleKey]: {
        ...agentRoles[roleKey],
        primaryModel: modelId
      }
    });
  };

  const addRoleFallback = (roleKey, modelId) => {
    if (!agentRoles || !modelId) return;
    if (roleKey === 'review') {
      const keys = ['review_functional', 'review_architecture', 'review_security'];
      const updated = { ...agentRoles };
      keys.forEach((k) => {
        const chain = updated[k]?.fallbackChain || [];
        if (!chain.includes(modelId)) {
          updated[k] = { ...updated[k], fallbackChain: [...chain, modelId] };
        }
      });
      setAgentRoles(updated);
      return;
    }
    const currentChain = agentRoles[roleKey]?.fallbackChain || [];
    if (!currentChain.includes(modelId)) {
      setAgentRoles({
        ...agentRoles,
        [roleKey]: {
          ...agentRoles[roleKey],
          fallbackChain: [...currentChain, modelId]
        }
      });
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
  };

  const handleOpenCreate = (preset = null) => {
    setEditingId(null);
    if (preset) {
      setComboName(preset.name);
      setSelectedModels([...preset.models]);
    } else {
      setComboName('');
      setSelectedModels(['gemini-3.8-flash-high', 'gpt-4o', 'gemini-2.5-flash']);
    }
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
    setShowModal(true);
  };

  const handleAddModel = (mId) => {
    if (!mId) return;
    if (!selectedModels.includes(mId)) {
      setSelectedModels([...selectedModels, mId]);
    }
    setCustomModelInput('');
  };

  const handleRemoveModel = (index) => {
    setSelectedModels(selectedModels.filter((_, i) => i !== index));
  };

  const handleMoveModel = (index, direction) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= selectedModels.length) return;
    const updated = [...selectedModels];
    const [moved] = updated.splice(index, 1);
    updated.splice(targetIdx, 0, moved);
    setSelectedModels(updated);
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
          is_active: comboIsActive ? 1 : 0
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
      await fetchCombos();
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
      showToast(`Đã xóa combo "${deleteTarget.name}"`);
      setDeleteTarget(null);
      await fetchCombos();
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const copyComboName = (name, id) => {
    navigator.clipboard.writeText(name);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const displayedCatalogModels = filterConnectedOnly
    ? catalogModels.filter(isModelConnected)
    : catalogModels;

  const tier1Models = displayedCatalogModels.filter((m) => m.tier === 1);
  const tier2Models = displayedCatalogModels.filter((m) => m.tier === 2);
  const tier3Models = displayedCatalogModels.filter((m) => m.tier === 3);
  const connectedCount = catalogModels.filter(isModelConnected).length;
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
            <h1 className="page-title">Combos & Virtual Models</h1>
            <p className="page-subtitle">
              Quản lý các Virtual Model Combos để gom chuỗi model dự phòng, tự động xoay tua tài khoản và fallback khi chạm giới hạn quota.
            </p>
          </div>
        </div>

        <div className="combos-header-actions">
          {rolesSavedToast && (
            <span className="combos-toast-inline">
              <CheckCircle size={14} /> Đã lưu & kích hoạt cấu hình vai trò!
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

      {/* SEGMENTED TAB NAVIGATION BAR */}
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
            <span>Combos & Virtual Models</span>
            <span className="combos-tab-badge">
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
            <span>5 Vai Trò & Pipeline</span>
            <span className="combos-tab-badge">Workflow</span>
          </button>
        </div>

        <div className="combos-mode-guide">
          <span>Chế độ xem:</span>
          <strong>
            {activeSubTab === 'combos'
              ? 'Danh Sách Combos & Chuỗi Fallback'
              : 'Phân Công 5 Vai Trò Pipeline (/todo, /fix, /planning, /ask)'}
          </strong>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1 (DEFAULT): VIRTUAL COMBOS & MODEL FALLBACK CHAINS                   */}
      {/* ========================================================================= */}
      {activeSubTab === 'combos' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          {/* Explanation Banner */}
          <div className="combos-muted-banner">
            <div className="combos-muted-banner-title">
              <Zap size={16} />
              <span>Cơ chế Virtual Model Combo (Xoay Tua Tài Khoản & Fallback 2 Tầng)</span>
            </div>
            <div className="combos-muted-banner-desc">
              Mỗi <strong>Combo</strong> là một tên model ảo (ví dụ <code className="combos-inline-code">combo-code</code>) chứa chuỗi các model thật theo thứ tự ưu tiên. Khi có request gọi tới tên combo, Router sẽ xoay tua tất cả tài khoản khả dụng ở <strong>Model #1</strong>; nếu cạn quota/429 mới trượt an toàn xuống <strong>Model #2</strong>, <strong>#3</strong>.
            </div>
          </div>

          {/* ACTIVE / ALL COMBOS LIST PANEL */}
          <div className="combos-panel">
            <div className="combos-panel-head">
              <div className="combos-panel-head-left">
                <div className="combos-panel-icon">
                  <Layers size={18} />
                </div>
                <div>
                  <div className="combos-panel-title">
                    Danh Sách Combo Đã Tạo ({combos.length})
                  </div>
                  <div className="combos-panel-sub">
                    Hiển thị toàn bộ combo hiện có trong hệ thống — bật/tắt, chỉnh sửa thứ tự fallback hoặc xóa bất kỳ lúc nào.
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                <span className="combos-status-badge">
                  <CheckCircle2 size={13} /> {activeCombosCount} Đang bật
                </span>
                <button
                  type="button"
                  className="combos-btn-pill primary is-sm"
                  onClick={() => handleOpenCreate()}
                >
                  <Plus size={13} />
                  <span>Tạo Combo Mới</span>
                </button>
              </div>
            </div>

            {loading ? (
              <div style={{ textAlign: 'center', padding: 'var(--space-6)', fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
                Đang tải danh sách combo...
              </div>
            ) : combos.length === 0 ? (
              <div
                style={{
                  textAlign: 'center',
                  padding: 'var(--space-6)',
                  background: 'var(--bg-canvas)',
                  borderRadius: 'var(--radius-md)',
                  border: 'var(--border-width) solid var(--border-ink)'
                }}
              >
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
            ) : (
              <div className="combos-list-stack">
                {combos.map((combo) => {
                  const isCopied = copiedId === combo.id;
                  const isActive = combo.is_active !== 0;

                  return (
                    <div
                      key={combo.id}
                      className={`combo-card-lock ${isActive ? '' : 'is-inactive'}`}
                    >
                      <div className="combo-card-head">
                        <div className="combo-card-identity">
                          <div className="combo-card-icon">
                            <Cpu size={18} />
                          </div>
                          <div>
                            <div className="combo-card-name-row">
                              <span className="combo-card-name">{combo.name}</span>
                              <span className={`combos-status-badge ${isActive ? '' : 'is-muted'}`}>
                                {isActive ? 'Đang bật' : 'Đã tắt'}
                              </span>
                              <span className="combos-status-badge is-peach">
                                {combo.strategy === 'fallback' ? '2-Tier Fallback' : combo.strategy || 'Fallback'}
                              </span>
                            </div>
                            <div className="combo-card-meta">
                              {combo.models.length} model trong chuỗi fallback · Gọi API bằng{' '}
                              <code className="combos-inline-code">model: &quot;{combo.name}&quot;</code>
                            </div>
                          </div>
                        </div>

                        <div className="combo-card-actions">
                          <label
                            className="fleet-switch"
                            title={isActive ? 'Tắt combo này (ngưng nhận request)' : 'Bật kích hoạt combo này'}
                          >
                            <input
                              type="checkbox"
                              checked={isActive}
                              onChange={() => handleToggleCombo(combo)}
                            />
                            <span className="fleet-slider"></span>
                          </label>

                          <button
                            type="button"
                            className="combos-btn-pill secondary is-sm"
                            onClick={() => copyComboName(combo.name, combo.id)}
                            title="Sao chép tên combo"
                          >
                            {isCopied ? <Check size={13} /> : <Copy size={13} />}
                            <span>{isCopied ? 'Đã copy' : 'Copy ID'}</span>
                          </button>

                          <button
                            type="button"
                            className="combos-btn-pill secondary is-sm"
                            onClick={() => handleOpenEdit(combo)}
                            title="Chỉnh sửa combo & sắp xếp model"
                          >
                            <Edit2 size={13} />
                            <span>Sửa</span>
                          </button>

                          <button
                            type="button"
                            className="combos-btn-pill danger is-sm"
                            onClick={() => setDeleteTarget(combo)}
                            title="Xóa combo"
                          >
                            <Trash2 size={13} />
                            <span>Xóa</span>
                          </button>
                        </div>
                      </div>

                      {/* Ordered Fallback Chain Chips */}
                      <div className="combo-chain-strip">
                        {combo.models.map((m, idx) => (
                          <React.Fragment key={`${combo.id}-${m}-${idx}`}>
                            <div className="combo-chain-chip">
                              <span className="combo-chain-rank">#{idx + 1}</span>
                              <span>{m}</span>
                            </div>
                            {idx < combo.models.length - 1 && (
                              <ArrowRight size={14} style={{ color: 'var(--ink-secondary)', flexShrink: 0 }} />
                            )}
                          </React.Fragment>
                        ))}
                      </div>
                    </div>
                  );
                })}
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
                    Các tổ hợp model gợi ý cho từng tác vụ. Bấm &ldquo;Áp Dụng Nhanh&rdquo; để lưu và kích hoạt ngay, hoặc &ldquo;Tùy Biến&rdquo; trước khi lưu.
                  </div>
                </div>
              </div>
              <span className="combos-status-badge is-peach">1-Click Khởi Tạo</span>
            </div>

            <div className="combos-presets-grid">
              {PRESET_COMBOS.map((preset) => (
                <div key={preset.name} className="preset-card-lock">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span className="combo-card-name" style={{ fontSize: 'var(--text-sm)' }}>
                        {preset.name}
                      </span>
                      <span className="combos-status-badge is-muted">
                        {preset.models.length} models
                      </span>
                    </div>
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', marginTop: '4px', lineHeight: 'var(--leading-normal)' }}>
                      {preset.description}
                    </div>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
                      {preset.models.map((m) => {
                        const prov = m.startsWith('claude')
                          ? 'claude'
                          : (m.startsWith('gpt') || m.startsWith('o1') || m.startsWith('o3'))
                            ? 'codex'
                            : 'gemini';
                        const connected = isModelConnected({ provider: prov });
                        return (
                          <span
                            key={m}
                            className={`preset-model-tag ${connected ? 'is-connected' : ''}`}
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
                      onClick={() => handleApplyPreset1Click(preset)}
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
              ))}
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
                    Bảng Phân Hạng Năng Lực Model & Trạng Thái Kết Nối
                  </div>
                  <div className="combos-panel-sub">
                    Tra cứu nhanh các model theo Tier (Tier 1 Flagship → Tier 2 Coding → Tier 3 Tốc độ cao) để ghép vào Combo.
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
                    <span className="mono-text" style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>
                      {tierGroup.list.length} models
                    </span>
                  </div>

                  <div className="tier-models-wrap">
                    {tierGroup.list.map((m) => {
                      const connected = isModelConnected(m);
                      return (
                        <div
                          key={m.id}
                          className={`tier-model-pill ${connected ? '' : 'is-offline'}`}
                          title={connected ? `Khả dụng từ ${m.providerName}` : `Chưa kết nối tài khoản ${m.providerName}`}
                        >
                          <span style={{ fontWeight: 700 }}>{m.name}</span>
                          <span className="mono-text" style={{ color: 'var(--ink-secondary)' }}>{m.ctx}</span>
                          <span className={`combos-status-badge ${connected ? '' : 'is-muted'}`}>
                            {connected ? 'Sẵn sàng' : 'Chưa nối acc'}
                          </span>
                        </div>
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
                  <span className="combos-panel-title">Cấu Hình Chu Trình Pipeline (/todo) & Ngắt Mạch</span>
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
                      className="pipeline-number-input"
                      value={agentRoles.pipelinePolicy?.maxLoopRetries || 3}
                      onChange={(e) => updatePipelinePolicy('maxLoopRetries', parseInt(e.target.value, 10) || 3)}
                    />
                    <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>lần</span>
                  </div>
                </div>

                <div className="pipeline-setting-cell is-breaker">
                  <div>
                    <div className="pipeline-cell-label">Pha 4 · Circuit Breaker</div>
                    <div className="pipeline-cell-value">
                      Ngắt mạch & RCA ở lần {(agentRoles.pipelinePolicy?.maxLoopRetries || 3) + 1}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 5 AGENT ROLES & WORKFORCE CONFIGURATION */}
          {agentRoles && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
              {/* LIGHT SURFACE BANNER (1.5px border, DESIGN.md) */}
              <div className="workforce-banner-light">
                <div className="workforce-banner-left">
                  <div className="workforce-banner-icon">
                    <Bot size={20} />
                  </div>
                  <div>
                    <div className="workforce-banner-title">
                      Bảng Phân Công 5 Vai Trò Nhân Sự AI & Cơ Chế Chịu Lỗi (AI Workforce)
                    </div>
                    <div className="workforce-banner-sub">
                      Mỗi vị trí là một <strong>nhân sự AI chuyên trách</strong> gắn liền với 1 combo chuẩn (combo-plan, combo-code, combo-test, combo-review, combo-ask). Khi Model chính cạn Quota, Router tự chuyển tiếp sang danh sách dự phòng.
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
                    const chain = roleState?.fallbackChain || [];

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
                              onClick={() => copyComboName(roleCfg.comboId, `role_${roleCfg.key}`)}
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
                            options={buildModelOptions(catalogModels)}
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
                        onClick={() => copyComboName('combo-ask', 'role_ask')}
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
                        value={agentRoles.ask?.primaryModel || 'gemini-3.8-flash-high'}
                        onChange={(val) => updateRolePrimary('ask', val)}
                        options={buildModelOptions(catalogModels, agentRoles.ask?.primaryModel || 'gemini-3.8-flash-high', true)}
                      />
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <div className="role-model-label-row">
                        <label className="role-model-label">Bảo Hiểm Quota (Chuỗi Dự Phòng)</label>
                        <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--ink-secondary)' }}>
                          {(agentRoles.ask?.fallbackChain || []).length} models dự phòng
                        </span>
                      </div>

                      <div className="role-fallback-tray">
                        {(agentRoles.ask?.fallbackChain || []).map((m, idx) => (
                          <span key={`ask-${m}-${idx}`} className="role-fallback-chip">
                            <strong>#{idx + 1}</strong>
                            <span>{m}</span>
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
                        options={buildModelOptions(catalogModels)}
                      />
                    </div>
                  </div>
                </div>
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
                    Kết nối qua chuẩn OpenAI endpoint để gọi trực tiếp các Virtual Combos đã cấu hình.
                  </div>
                </div>
              </div>
            </div>

            <div className="combos-guide-grid">
              <div className="combos-guide-cell">
                <div className="combos-guide-cell-title">1. Cấu hình Endpoint OpenAI</div>
                <div>
                  URL: <code className="combos-inline-code">http://localhost:20129/v1</code>
                </div>
                <div style={{ marginTop: '6px' }}>
                  API Key: Để trống hoặc bất kỳ (<code className="combos-inline-code">sk-ai-router</code>)
                </div>
              </div>

              <div className="combos-guide-cell">
                <div className="combos-guide-cell-title">2. Gọi Theo Tên Virtual Combo</div>
                <div>• Lên Plan: <code className="combos-inline-code">combo-plan</code></div>
                <div>• Viết Code: <code className="combos-inline-code">combo-code</code></div>
                <div>• Chạy Test: <code className="combos-inline-code">combo-test</code></div>
                <div>• Review: <code className="combos-inline-code">combo-review</code></div>
              </div>

              <div className="combos-guide-cell">
                <div className="combos-guide-cell-title">3. Antigravity Orchestrator</div>
                <div>
                  Tự động đồng bộ với tệp <code className="combos-inline-code">combos.json</code>. Bấm &ldquo;Lưu &amp; Kích Hoạt Ngay&rdquo; để cập nhật đồng thời cả combos và các Global Skills đã cài.
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CREATE / EDIT COMBO MODAL */}
      {showModal && (
        <div className="combos-modal-overlay">
          <form className="combos-modal-card" onSubmit={handleSaveCombo}>
            <div className="combos-modal-head">
              <h3 className="combos-modal-title">
                {editingId ? 'Chỉnh Sửa Combo' : 'Tạo Combo Mới'}
              </h3>
              <button
                type="button"
                className="combos-btn-pill secondary is-sm"
                onClick={() => setShowModal(false)}
                aria-label="Đóng"
              >
                <X size={14} />
              </button>
            </div>

            <div className="combos-modal-body">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 'var(--space-3)' }}>
                <div>
                  <label className="combos-field-label">Tên Combo (Virtual Model ID) *</label>
                  <input
                    type="text"
                    className="combos-input mono-text"
                    placeholder="ví dụ: combo-code, my-fast-combo"
                    value={comboName}
                    onChange={(e) => setComboName(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label className="combos-field-label">Chiến Lược Định Tuyến</label>
                  <CustomSelect
                    size="md"
                    ariaLabel="Chiến lược điều phối combo"
                    value={strategy}
                    onChange={(val) => setStrategy(val)}
                    options={STRATEGY_OPTIONS}
                  />
                </div>
              </div>

              <div>
                <label className={`tier-filter-pill ${comboIsActive ? 'is-active' : ''}`}>
                  <input
                    type="checkbox"
                    checked={comboIsActive}
                    onChange={(e) => setComboIsActive(e.target.checked)}
                  />
                  <span>Kích hoạt combo ngay sau khi lưu (Bật nhận request tại /v1)</span>
                </label>
              </div>

              <div>
                <label className="combos-field-label">
                  Thứ Tự Fallback Model ({selectedModels.length} models — Dùng mũi tên để sắp xếp)
                </label>
                <div className="combos-modal-chain-box">
                  {selectedModels.length === 0 ? (
                    <div style={{ color: 'var(--ink-secondary)', fontSize: 'var(--text-xs)', textAlign: 'center', padding: 'var(--space-3)' }}>
                      Chưa chọn model nào. Hãy chọn từ Catalog hoặc nhập ID model bên dưới.
                    </div>
                  ) : (
                    selectedModels.map((m, idx) => (
                      <div key={`${m}-${idx}`} className="combos-modal-chain-item">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                          <span className="combo-chain-rank mono-text">#{idx + 1}</span>
                          <span className="mono-text" style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                            {m}
                          </span>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <button
                            type="button"
                            className="combos-btn-pill secondary is-sm"
                            onClick={() => handleMoveModel(idx, -1)}
                            disabled={idx === 0}
                            title="Đưa lên ưu tiên cao hơn"
                          >
                            <ChevronUp size={14} />
                          </button>
                          <button
                            type="button"
                            className="combos-btn-pill secondary is-sm"
                            onClick={() => handleMoveModel(idx, 1)}
                            disabled={idx === selectedModels.length - 1}
                            title="Hạ xuống ưu tiên thấp hơn"
                          >
                            <ChevronDown size={14} />
                          </button>
                          <button
                            type="button"
                            className="combos-btn-pill danger is-sm"
                            onClick={() => handleRemoveModel(idx)}
                            title="Xóa khỏi combo"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div>
                <label className="combos-field-label">Chọn Thêm Nhanh Từ Catalog</label>
                <div className="combos-catalog-chips">
                  {catalogModels.map((m) => {
                    const isSelected = selectedModels.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={isSelected}
                        onClick={() => handleAddModel(m.id)}
                        className="combos-catalog-chip"
                        title={m.isDiscovered ? `Model động từ ${m.sourceAccount || 'Node'}` : m.name}
                      >
                        <span>+ {m.id}</span>
                        {m.isDiscovered && (
                          <span className="combos-status-badge" style={{ padding: '0 5px' }}>
                            LIVE
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="combos-field-label">Hoặc Nhập ID Model Tùy Chỉnh</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    className="combos-input mono-text"
                    placeholder="Nhập ID model bất kỳ..."
                    value={customModelInput}
                    onChange={(e) => setCustomModelInput(e.target.value)}
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="combos-btn-pill secondary"
                    onClick={() => handleAddModel(customModelInput.trim())}
                  >
                    <Plus size={14} />
                    <span>Thêm</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="combos-modal-foot">
              <button
                type="button"
                className="combos-btn-pill secondary"
                onClick={() => setShowModal(false)}
              >
                Hủy
              </button>
              <button
                type="submit"
                className="combos-btn-pill primary"
                disabled={savingCombo || !comboName.trim() || selectedModels.length === 0}
              >
                <Save size={14} />
                <span>
                  {savingCombo
                    ? 'Đang lưu...'
                    : comboIsActive
                      ? 'Lưu & Kích Hoạt Ngay'
                      : 'Lưu Combo'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* DELETE COMBO CONFIRMATION MODAL */}
      {deleteTarget && (
        <div className="combos-modal-overlay">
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
