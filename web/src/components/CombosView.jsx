import React, { useState, useEffect } from 'react';
import {
  Cpu, Plus, Trash2, Edit2, Copy, Check, ArrowRight, Layers,
  Sparkles, ShieldCheck, ChevronUp, ChevronDown, Flame, Bot, CheckCircle2,
  Brain, Code2, TestTube, Save, Terminal, ShieldAlert, CheckCircle, X, Zap,
  RefreshCw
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

const getInitialSubTab = () => {
  const hash = window.location.hash.toLowerCase();
  if (hash.includes('combos/custom') || hash.includes('combos/list') || hash.includes('custom') || hash.includes('list')) {
    return 'combos';
  }
  return 'roles';
};


// Brand Icons for Skills Hub
function AntigravityIcon({ size = 18 }) {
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
        borderRadius: '4px'
      }}
    />
  );
}

function OpenAIIcon({ size = 18, color = '#10b981' }) {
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

function ClaudeIcon({ size = 18, color = '#D97757' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={{ flexShrink: 0 }}>
      <circle cx="12" cy="12" r="3.5" fill={color} />
      <path
        d="M12 2.5v5.2m0 8.6v5.2M2.5 12h5.2m8.6 0h5.2M5.28 5.28l3.68 3.68m6.08 6.08l3.68 3.68M5.28 18.72l3.68-3.68m6.08-6.08l3.68-3.68"
        stroke={color}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
    </svg>
  );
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
  const [selectedModels, setSelectedModels] = useState([]);
  const [customModelInput, setCustomModelInput] = useState('');
  const [copiedId, setCopiedId] = useState(null);

  // Agent Roles State
  const [agentRoles, setAgentRoles] = useState(null);
  const [savingRoles, setSavingRoles] = useState(false);
  const [rolesSavedToast, setRolesSavedToast] = useState(false);
  const [skillsStatus, setSkillsStatus] = useState(null);
  const [syncingSkills, setSyncingSkills] = useState(false);
  const [syncToast, setSyncToast] = useState(null);
  const [isSkillsModalOpen, setIsSkillsModalOpen] = useState(false);
  const [activeSyncTarget, setActiveSyncTarget] = useState(null);

  // Providers & 1-Click Preset States
  const [providers, setProviders] = useState([]);
  const [filterConnectedOnly, setFilterConnectedOnly] = useState(false);
  const [presetToast, setPresetToast] = useState(null);

  useEffect(() => {
    fetchCombos();
    fetchCatalog();
    fetchAgentRoles();
    fetchSkillsStatus();
  }, []);

  const fetchCombos = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/combos');
      const data = await res.json();
      setCombos(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const fetchCatalog = async () => {
    try {
      const [catRes, provRes] = await Promise.all([
        fetch('/api/models/catalog'),
        fetch('/api/providers')
      ]);
      const data = await catRes.json();
      setCatalogModels(data);
      if (provRes.ok) {
        const provData = await provRes.json();
        setProviders(provData);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleApplyPreset1Click = async (preset) => {
    try {
      const res = await fetch('/api/combos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: preset.name,
          strategy: 'fallback',
          models: preset.models
        })
      });
      if (res.ok) {
        setPresetToast(`Đã tạo / cập nhật thành công combo "${preset.name}"!`);
        setTimeout(() => setPresetToast(null), 3500);
        await fetchCombos();
      } else {
        const err = await res.json();
        alert('Lỗi tạo combo: ' + (err.error || 'Unknown'));
      }
    } catch (e) {
      alert('Lỗi: ' + e.message);
    }
  };

  const isModelConnected = (m) => {
    if (!m) return false;
    if (m.isDiscovered || m.isReady) return true;
    if (!providers || providers.length === 0) return true;
    const p = providers.find(prov => prov.id === m.provider);
    return p ? (p.connectedCount > 0) : false;
  };

  const fetchAgentRoles = async () => {
    try {
      const res = await fetch('/api/agent-roles');
      const data = await res.json();
      setAgentRoles(data);
    } catch (e) {
      console.error(e);
    }
  };

  const fetchSkillsStatus = async () => {
    try {
      const res = await fetch('/api/skills/status');
      if (res.ok) {
        const data = await res.json();
        setSkillsStatus(data);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleSyncGlobalSkills = async (target = 'antigravity') => {
    try {
      setSyncingSkills(true);
      setActiveSyncTarget(target);
      const res = await fetch('/api/skills/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setSyncToast(data.message);
        setTimeout(() => setSyncToast(null), 4000);
        await fetchSkillsStatus();
      } else {
        throw new Error(data.error || 'Sync failed');
      }
    } catch (e) {
      alert('Lỗi đồng bộ skills: ' + e.message);
    } finally {
      setSyncingSkills(false);
      setActiveSyncTarget(null);
    }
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
        await fetchSkillsStatus();
      }
    } catch (e) {
      alert('Lỗi lưu cấu hình vai trò: ' + e.message);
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
      keys.forEach(k => {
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
      keys.forEach(k => {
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
    setShowModal(true);
  };

  const handleOpenEdit = (combo) => {
    setEditingId(combo.id);
    setComboName(combo.name);
    setStrategy(combo.strategy || 'fallback');
    setSelectedModels(combo.models || []);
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
      if (editingId) {
        await fetch(`/api/combos/${editingId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: comboName.trim(),
            strategy,
            models: selectedModels
          })
        });
      } else {
        await fetch('/api/combos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: comboName.trim(),
            strategy,
            models: selectedModels
          })
        });
      }
      setShowModal(false);
      fetchCombos();
    } catch (e) {
      console.error(e);
    }
  };

  const handleDeleteCombo = async (id) => {
    if (!confirm('Xác nhận xóa combo này?')) return;
    try {
      await fetch(`/api/combos/${id}`, { method: 'DELETE' });
      fetchCombos();
    } catch (e) {
      console.error(e);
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

  const tier1Models = displayedCatalogModels.filter(m => m.tier === 1);
  const tier2Models = displayedCatalogModels.filter(m => m.tier === 2);
  const tier3Models = displayedCatalogModels.filter(m => m.tier === 3);

  const connectedCount = catalogModels.filter(isModelConnected).length;

  return (
    <div className="combos-shell">
      <div className="combos-page-header">
        <div>
          <h1 className="page-title">
            <Cpu size={24} />
            Điều Phối Agent & Combos Ảo
          </h1>
          <p className="page-subtitle">
            Cấu hình mô hình AI theo vai trò (Plan, Code, Test, Review, Ask) & Cơ chế xoay tua 2 tầng.
          </p>
        </div>

        {activeSubTab === 'roles' && (
          <div className="combos-header-actions">
            {syncToast && (
              <span className="combos-toast-inline">
                <CheckCircle size={14} /> {syncToast}
              </span>
            )}
            {rolesSavedToast && (
              <span className="combos-toast-inline">
                <CheckCircle size={14} /> Đã kích hoạt thành công!
              </span>
            )}
            <button
              type="button"
              className="combos-btn-pill secondary"
              onClick={() => setIsSkillsModalOpen(true)}
              title="Mở Trung Tâm Cài Đặt Skills & Rules cho từng nền tảng AI Agent"
            >
              <Zap size={14} className={syncingSkills ? 'animate-spin' : ''} />
              <span>Cài Đặt Skills Theo Agent</span>
            </button>
            <button
              type="button"
              className="combos-btn-pill primary"
              onClick={handleSaveAgentRoles}
              disabled={savingRoles}
            >
              <Save size={14} />
              <span>{savingRoles ? 'Đang lưu...' : 'Lưu & Kích Hoạt Ngay'}</span>
            </button>
          </div>
        )}
      </div>

      {/* TOAST NOTIFICATION CHO 1-CLICK PRESET */}
      {presetToast && (
        <div style={{
          position: 'fixed',
          top: '24px',
          right: '24px',
          background: 'var(--bg-surface)',
          color: 'var(--ink-primary)',
          border: 'var(--border-width) solid var(--border-ink)',
          padding: '10px 18px',
          borderRadius: 'var(--radius-md)',
          boxShadow: 'var(--shadow-mint)',
          zIndex: 9999,
          fontWeight: 700,
          fontSize: 'var(--text-sm)',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
        }}>
          <CheckCircle2 size={16} />
          {presetToast}
        </div>
      )}

      {/* SEGMENTED TAB NAVIGATION BAR */}
      <div className="combos-tabs-bar">
        <div className="combos-tab-group">
          <button
            type="button"
            className={`combos-tab-btn ${activeSubTab === 'roles' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveSubTab('roles');
              window.location.hash = '#combos';
            }}
          >
            <Bot size={15} />
            <span>Điều Phối Vai Trò & 4 Global Skills</span>
            <span className="combos-tab-badge">Active</span>
          </button>

          <button
            type="button"
            className={`combos-tab-btn ${activeSubTab === 'combos' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveSubTab('combos');
              window.location.hash = '#combos/custom';
            }}
          >
            <Layers size={15} />
            <span>Quản Lý Combos & Virtual Models</span>
            <span className="combos-tab-badge">{combos.length} Combos</span>
          </button>
        </div>

        <div className="combos-mode-guide">
          <span>Chế độ xem:</span>
          <strong>
            {activeSubTab === 'roles' ? 'Phân Công Vai Trò Multi-Agent' : 'Danh Sách Combos & Tra Cứu Model'}
          </strong>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: AGENT ROLES & TASK ROUTING                                        */}
      {/* ========================================================================= */}
      {activeSubTab === 'roles' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          {/* VISUAL PIPELINE WORKFLOW */}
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

          {/* 4 GLOBAL SKILLS DIRECTORY & STATUS (COMPACT) */}
          {agentRoles && (() => {
            const planningModelVal = agentRoles.pipelinePolicy?.planningModel || agentRoles.planner?.primaryModel || catalogModels[0]?.id || 'gemini-3.8-flash-high';
            const askModelVal = agentRoles.pipelinePolicy?.askModel || agentRoles.ask?.primaryModel || agentRoles.planner?.primaryModel || catalogModels[0]?.id || 'gemini-3.8-flash-high';

            return (
              <div className="combos-panel">
                <div className="combos-panel-head">
                  <div className="combos-panel-head-left">
                    <div className="combos-panel-icon"><Terminal size={18} /></div>
                    <div>
                      <div className="combos-panel-title">
                        4 Kỹ Năng Toàn Cục (/todo, /fix, /planning, /ask)
                      </div>
                      <div className="combos-panel-sub">
                        Đồng bộ tự động sang <code>~/.gemini/config/skills/</code>
                      </div>
                    </div>
                  </div>
                  <span className="combos-status-badge">
                    <CheckCircle2 size={13} /> 4/4 Skills Sẵn Sàng
                  </span>
                </div>

                <div className="global-skills-grid">
                  {/* Skill /todo */}
                  <div className="skill-card-lock">
                    <div className="skill-card-top">
                      <span className="skill-cmd-pill">/todo</span>
                      <span className="skill-active-tag"><CheckCircle2 size={12} /> Global Active</span>
                    </div>
                    <div className="skill-card-title">Chu Trình Toàn Diện</div>
                    <div className="skill-card-desc">
                      Plan → Duyệt → Vòng lặp Code/Test/Review (tối đa {agentRoles.pipelinePolicy?.maxLoopRetries || 3} lần).
                    </div>
                    <div className="skill-models-list">
                      <div><strong>Plan:</strong> <span className="skill-model-mono">{agentRoles.planner?.primaryModel}</span></div>
                      <div><strong>Code:</strong> <span className="skill-model-mono">{agentRoles.coder?.primaryModel}</span></div>
                      <div><strong>Test:</strong> <span className="skill-model-mono">{agentRoles.tester?.primaryModel}</span></div>
                    </div>
                  </div>

                  {/* Skill /fix */}
                  <div className="skill-card-lock">
                    <div className="skill-card-top">
                      <span className="skill-cmd-pill">/fix</span>
                      <span className="skill-active-tag"><CheckCircle2 size={12} /> Global Active</span>
                    </div>
                    <div className="skill-card-title">Sửa Lỗi Theo Vết</div>
                    <div className="skill-card-desc">
                      Bỏ qua plan mới, đi thẳng vào vòng lặp Code → Test → Review tối đa {agentRoles.pipelinePolicy?.maxLoopRetries || 3} lần.
                    </div>
                    <div className="skill-models-list">
                      <div><strong>Code:</strong> <span className="skill-model-mono">{agentRoles.coder?.primaryModel}</span></div>
                      <div><strong>Test:</strong> <span className="skill-model-mono">{agentRoles.tester?.primaryModel}</span></div>
                      <div><strong>Review:</strong> <span className="skill-model-mono">3 Reviewers</span></div>
                    </div>
                  </div>

                  {/* Skill /planning */}
                  <div className="skill-card-lock">
                    <div className="skill-card-top">
                      <span className="skill-cmd-pill is-peach">/planning</span>
                      <span className="skill-active-tag"><CheckCircle2 size={12} /> Global Active</span>
                    </div>
                    <div className="skill-card-title">Kiến Trúc & Phân Rã Task</div>
                    <div className="skill-card-desc">
                      Phân tích luồng dữ liệu, lập task list và phản biện ngược (không viết code).
                    </div>
                    <div className="skill-models-list">
                      <label className="skill-select-label">Model Điều Phối Planning:</label>
                      <CustomSelect
                        size="sm"
                        className="mono-text"
                        ariaLabel="Model Điều Phối Planning"
                        value={planningModelVal}
                        onChange={(val) => updatePipelinePolicy('planningModel', val)}
                        options={buildModelOptions(catalogModels, planningModelVal)}
                      />
                    </div>
                  </div>

                  {/* Skill /ask */}
                  <div className="skill-card-lock">
                    <div className="skill-card-top">
                      <span className="skill-cmd-pill is-peach">/ask</span>
                      <span className="skill-active-tag"><CheckCircle2 size={12} /> Global Active</span>
                    </div>
                    <div className="skill-card-title">Tham Vấn Đa Chiều</div>
                    <div className="skill-card-desc">
                      Phản biện kiến trúc qua 4 chuyên gia ở chế độ Read-only (không sửa file).
                    </div>
                    <div className="skill-models-list">
                      <label className="skill-select-label">Model Điều Phối Ask:</label>
                      <CustomSelect
                        size="sm"
                        className="mono-text"
                        ariaLabel="Model Điều Phối Ask"
                        value={askModelVal}
                        onChange={(val) => updatePipelinePolicy('askModel', val)}
                        options={buildModelOptions(catalogModels, askModelVal)}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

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
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              {/* Section Header with Contextual Guidance */}
              <div style={{
                background: 'linear-gradient(135deg, rgba(20, 24, 38, 0.95), rgba(15, 17, 26, 0.95))',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                borderRadius: 'var(--radius-lg)',
                padding: '18px 22px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '12px',
                boxShadow: 'var(--shadow-card)'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div style={{
                    width: '38px', height: '38px', borderRadius: '10px',
                    background: 'linear-gradient(135deg, #10b981, #0ea5e9)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff',
                    boxShadow: '0 4px 12px rgba(16, 185, 129, 0.35)'
                  }}>
                    <Bot size={20} />
                  </div>
                  <div>
                    <div style={{ fontSize: '15.5px', fontWeight: '800', color: '#fff' }}>
                      Bảng Phân Công 5 Vai Trò Nhân Sự AI & Cơ Chế Chịu Lỗi (AI Workforce)
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px', lineHeight: 1.5 }}>
                      Mỗi vị trí là một <strong>nhân sự AI chuyên trách</strong> cho từng khâu trong quy trình. Khi Model chính cạn Quota hoặc rate-limit, Router tự động chuyển tiếp sang <strong>danh sách bảo hiểm Quota</strong> để công việc không bị dừng.
                    </div>
                  </div>
                </div>

                <span className="badge badge-success" style={{ fontSize: '11px', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <CheckCircle2 size={13} /> 5/5 Vai Trò Sẵn Sàng
                </span>
              </div>

              {/* GROUP 1: PIPELINE 4-STEP WORKFORCE (/todo, /fix) */}
              <div>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: '8px',
                  fontSize: '12px', fontWeight: '800', color: '#a5b4fc',
                  textTransform: 'uppercase', letterSpacing: '0.6px',
                  marginBottom: '12px', paddingLeft: '4px'
                }}>
                  <Zap size={14} style={{ color: '#6366f1' }} />
                  Dây Chuyền Thực Thi 4 Bước Chính (Pipeline: Lập Plan ➔ Viết Code ➔ Kiểm Thử ➔ Thẩm Định)
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: '16px' }}>
                  {/* 1. PLANNER */}
                  <div className="account-card-v2" style={{ display: 'flex', flexDirection: 'column', gap: '14px', border: '1px solid rgba(168, 85, 247, 0.3)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{
                          width: '42px', height: '42px', borderRadius: '12px',
                          background: 'rgba(168, 85, 247, 0.14)', color: '#c084fc',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          border: '1px solid rgba(168, 85, 247, 0.25)'
                        }}>
                          <Brain size={22} />
                        </div>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '10px', background: 'rgba(168, 85, 247, 0.15)', color: '#c084fc', padding: '1px 6px', borderRadius: '4px', fontWeight: '800', textTransform: 'uppercase' }}>
                              Trạm 1: Lên Plan
                            </span>
                          </div>
                          <div style={{ fontSize: '15px', fontWeight: '800', color: '#fff', marginTop: '2px' }}>
                            Architect Planner (Lên Kế Hoạch)
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '10.5px', background: 'rgba(255,255,255,0.05)', color: '#a5b4fc', padding: '2px 8px', borderRadius: '4px', fontWeight: '700' }} title="Lệnh kích hoạt vai trò này">
                          /todo, /planning
                        </span>
                        <span className="badge badge-primary" style={{ fontFamily: 'JetBrains Mono', fontSize: '11px', cursor: 'pointer' }} onClick={() => copyComboName('combo-plan', 'role_planner')} title="Click để copy ID combo ảo">
                          combo-plan
                        </span>
                      </div>
                    </div>

                    <div style={{ fontSize: '12px', color: 'var(--text-muted)', lineHeight: 1.45, padding: '0 2px' }}>
                      <strong>Nhiệm vụ:</strong> Phân tích yêu cầu, bóc tách luồng dữ liệu, lập task list kiến trúc 5 tầng & phản biện ngược (Devil's Advocate).
                    </div>

                    <div style={{ background: 'var(--bg-input)', borderRadius: '10px', padding: '12px 14px', border: '1px solid var(--border)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '700', color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                          Model Đảm Nhiệm Chính (Primary Model)
                        </label>
                        <span style={{ fontSize: '10px', color: '#c084fc', fontWeight: '600' }}>Ưu tiên số 1</span>
                      </div>
                      <CustomSelect
                        size="sm"
                        className="mono-text"
                        ariaLabel="Primary Model Planner"
                        value={agentRoles.planner?.primaryModel || 'gemini-3.8-flash-high'}
                        onChange={(val) => updateRolePrimary('planner', val)}
                        options={buildModelOptions(catalogModels, agentRoles.planner?.primaryModel || 'gemini-3.8-flash-high', true)}
                      />
                    </div>

                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          🛡️ Bảo Hiểm Quota (Tự động chuyển tiếp khi cạn Quota)
                        </label>
                        <span style={{ fontSize: '11px', color: 'var(--accent-light)', fontWeight: '600' }}>
                          {(agentRoles.planner?.fallbackChain || []).length} models dự phòng
                        </span>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', background: 'var(--bg-input)', padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--border)', minHeight: '44px' }}>
                        {(agentRoles.planner?.fallbackChain || []).map((m, idx) => (
                          <span key={idx} style={{
                            display: 'flex', alignItems: 'center', gap: '6px',
                            background: '#13141a', border: '1px solid var(--border)',
                            padding: '4px 10px', borderRadius: '6px', fontSize: '11px', color: '#fff', fontFamily: 'JetBrains Mono'
                          }}>
                            <span style={{ color: 'var(--accent-light)', fontWeight: '700' }}>#{idx + 1}</span>
                            {m}
                            <button
                              type="button"
                              onClick={() => removeRoleFallback('planner', idx)}
                              style={{ background: 'none', border: 'none', color: '#f43f5e', cursor: 'pointer', padding: '0 2px', display: 'flex', alignItems: 'center' }}
                              title="Xóa model khỏi chuỗi"
                            >
                              <X size={12} />
                            </button>
                          </span>
                        ))}
                      </div>

                      <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                        <CustomSelect
                          size="sm"
                          className="mono-text"
                          ariaLabel="Thêm model bảo hiểm Quota Planner"
                          value=""
                          placeholder="+ Thêm model vào danh sách bảo hiểm Quota..."
                          onChange={(val) => {
                            if (val) addRoleFallback('planner', val);
                          }}
                          options={buildModelOptions(catalogModels)}
                        />
                      </div>
                    </div>
                  </div>

                  {/* 2. CODER */}
                  <div className="account-card-v2" style={{ display: 'flex', flexDirection: 'column', gap: '14px', border: '1px solid rgba(56, 189, 248, 0.3)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{
                          width: '42px', height: '42px', borderRadius: '12px',
                          background: 'rgba(56, 189, 248, 0.14)', color: '#38bdf8',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          border: '1px solid rgba(56, 189, 248, 0.25)'
                        }}>
                          <Code2 size={22} />
                        </div>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '10px', background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', padding: '1px 6px', borderRadius: '4px', fontWeight: '800', textTransform: 'uppercase' }}>
                              Trạm 2: Viết Code
                            </span>
                          </div>
                          <div style={{ fontSize: '15px', fontWeight: '800', color: '#fff', marginTop: '2px' }}>
                            Lead Coder (Lập Trình & Sinh Mã)
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '10.5px', background: 'rgba(255,255,255,0.05)', color: '#38bdf8', padding: '2px 8px', borderRadius: '4px', fontWeight: '700' }} title="Lệnh kích hoạt vai trò này">
                          /todo, /fix
                        </span>
                        <span className="badge badge-primary" style={{ fontFamily: 'JetBrains Mono', fontSize: '11px', cursor: 'pointer' }} onClick={() => copyComboName('combo-code', 'role_coder')} title="Click để copy ID combo ảo">
                          combo-code
                        </span>
                      </div>
                    </div>

                    <div style={{ fontSize: '12px', color: 'var(--text-muted)', lineHeight: 1.45, padding: '0 2px' }}>
                      <strong>Nhiệm vụ:</strong> Viết mã nguồn nghiệp vụ, service, controller, repository, component theo chuẩn Clean Code.
                    </div>

                    <div style={{ background: 'var(--bg-input)', borderRadius: '10px', padding: '12px 14px', border: '1px solid var(--border)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '700', color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                          Model Đảm Nhiệm Chính (Primary Model)
                        </label>
                        <span style={{ fontSize: '10px', color: '#38bdf8', fontWeight: '600' }}>Ưu tiên số 1</span>
                      </div>
                      <CustomSelect
                        size="sm"
                        className="mono-text"
                        ariaLabel="Primary Model Coder"
                        value={agentRoles.coder?.primaryModel || 'gemini-3.8-flash-high'}
                        onChange={(val) => updateRolePrimary('coder', val)}
                        options={buildModelOptions(catalogModels, agentRoles.coder?.primaryModel || 'gemini-3.8-flash-high', true)}
                      />
                    </div>

                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          🛡️ Bảo Hiểm Quota (Tự động chuyển tiếp khi cạn Quota)
                        </label>
                        <span style={{ fontSize: '11px', color: 'var(--accent-light)', fontWeight: '600' }}>
                          {(agentRoles.coder?.fallbackChain || []).length} models dự phòng
                        </span>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', background: 'var(--bg-input)', padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--border)', minHeight: '44px' }}>
                        {(agentRoles.coder?.fallbackChain || []).map((m, idx) => (
                          <span key={idx} style={{
                            display: 'flex', alignItems: 'center', gap: '6px',
                            background: '#13141a', border: '1px solid var(--border)',
                            padding: '4px 10px', borderRadius: '6px', fontSize: '11px', color: '#fff', fontFamily: 'JetBrains Mono'
                          }}>
                            <span style={{ color: 'var(--accent-light)', fontWeight: '700' }}>#{idx + 1}</span>
                            {m}
                            <button
                              type="button"
                              onClick={() => removeRoleFallback('coder', idx)}
                              style={{ background: 'none', border: 'none', color: '#f43f5e', cursor: 'pointer', padding: '0 2px', display: 'flex', alignItems: 'center' }}
                            >
                              <X size={12} />
                            </button>
                          </span>
                        ))}
                      </div>

                      <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                        <CustomSelect
                          size="sm"
                          className="mono-text"
                          ariaLabel="Thêm model bảo hiểm Quota Coder"
                          value=""
                          placeholder="+ Thêm model vào danh sách bảo hiểm Quota..."
                          onChange={(val) => {
                            if (val) addRoleFallback('coder', val);
                          }}
                          options={buildModelOptions(catalogModels)}
                        />
                      </div>
                    </div>
                  </div>

              {/* 3. TESTER */}
              <div className="account-card-v2" style={{ display: 'flex', flexDirection: 'column', gap: '14px', border: '1px solid rgba(16, 185, 129, 0.3)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{
                      width: '42px', height: '42px', borderRadius: '12px',
                      background: 'rgba(16, 185, 129, 0.14)', color: '#34d399',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      border: '1px solid rgba(16, 185, 129, 0.25)'
                    }}>
                      <TestTube size={22} />
                    </div>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '10px', background: 'rgba(16, 185, 129, 0.15)', color: '#34d399', padding: '1px 6px', borderRadius: '4px', fontWeight: '800', textTransform: 'uppercase' }}>
                          Trạm 3: Kiểm Thử & Test
                        </span>
                      </div>
                      <div style={{ fontSize: '15px', fontWeight: '800', color: '#fff', marginTop: '2px' }}>
                        Automated Tester (Kiểm Thử & Test)
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: '10.5px', background: 'rgba(255,255,255,0.05)', color: '#34d399', padding: '2px 8px', borderRadius: '4px', fontWeight: '700' }} title="Lệnh kích hoạt vai trò này">
                      /todo, /fix
                    </span>
                    <span className="badge badge-primary" style={{ fontFamily: 'JetBrains Mono', fontSize: '11px', cursor: 'pointer' }} onClick={() => copyComboName('combo-test', 'role_tester')} title="Click để copy ID combo ảo">
                      combo-test
                    </span>
                  </div>
                </div>

                <div style={{ fontSize: '12px', color: 'var(--text-muted)', lineHeight: 1.45, padding: '0 2px' }}>
                  <strong>Nhiệm vụ:</strong> Viết unit/integration test, chạy linter, kiểm tra coverage, tự động phát hiện và vá lỗi biên dịch.
                </div>

                <div style={{ background: 'var(--bg-input)', borderRadius: '10px', padding: '12px 14px', border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <label style={{ fontSize: '11px', fontWeight: '700', color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                      Model Đảm Nhiệm Chính (Primary Model)
                    </label>
                    <span style={{ fontSize: '10px', color: '#34d399', fontWeight: '600' }}>Ưu tiên số 1</span>
                  </div>
                  <CustomSelect
                    size="sm"
                    className="mono-text"
                    ariaLabel="Primary Model Tester"
                    value={agentRoles.tester?.primaryModel || 'gemini-3.8-flash'}
                    onChange={(val) => updateRolePrimary('tester', val)}
                    options={buildModelOptions(catalogModels, agentRoles.tester?.primaryModel || 'gemini-3.8-flash', true)}
                  />
                </div>

                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <label style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      🛡️ Bảo Hiểm Quota (Tự động chuyển tiếp khi cạn Quota)
                    </label>
                    <span style={{ fontSize: '11px', color: 'var(--accent-light)', fontWeight: '600' }}>
                      {(agentRoles.tester?.fallbackChain || []).length} models dự phòng
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', background: 'var(--bg-input)', padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--border)', minHeight: '44px' }}>
                    {(agentRoles.tester?.fallbackChain || []).map((m, idx) => (
                      <span key={idx} style={{
                        display: 'flex', alignItems: 'center', gap: '6px',
                        background: '#13141a', border: '1px solid var(--border)',
                        padding: '4px 10px', borderRadius: '6px', fontSize: '11px', color: '#fff', fontFamily: 'JetBrains Mono'
                      }}>
                        <span style={{ color: 'var(--accent-light)', fontWeight: '700' }}>#{idx + 1}</span>
                        {m}
                        <button
                          type="button"
                          onClick={() => removeRoleFallback('tester', idx)}
                          style={{ background: 'none', border: 'none', color: '#f43f5e', cursor: 'pointer', padding: '0 2px', display: 'flex', alignItems: 'center' }}
                          title="Xóa model khỏi chuỗi"
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>

                  <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                    <CustomSelect
                      size="sm"
                      className="mono-text"
                      ariaLabel="Thêm model bảo hiểm Quota Tester"
                      value=""
                      placeholder="+ Thêm model vào danh sách bảo hiểm Quota..."
                      onChange={(val) => {
                        if (val) addRoleFallback('tester', val);
                      }}
                      options={buildModelOptions(catalogModels)}
                    />
                  </div>
                </div>
              </div>

              {/* 4. REVIEWERS */}
              <div className="account-card-v2" style={{ display: 'flex', flexDirection: 'column', gap: '14px', border: '1px solid rgba(244, 63, 94, 0.3)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{
                      width: '42px', height: '42px', borderRadius: '12px',
                      background: 'rgba(244, 63, 94, 0.14)', color: '#f87171',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      border: '1px solid rgba(244, 63, 94, 0.25)'
                    }}>
                      <ShieldCheck size={22} />
                    </div>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '10px', background: 'rgba(244, 63, 94, 0.15)', color: '#f87171', padding: '1px 6px', borderRadius: '4px', fontWeight: '800', textTransform: 'uppercase' }}>
                          Trạm 4: Thẩm Định Đa Chiều
                        </span>
                      </div>
                      <div style={{ fontSize: '15px', fontWeight: '800', color: '#fff', marginTop: '2px' }}>
                        Parallel Reviewer (Thẩm Định Mã Nguồn)
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: '10.5px', background: 'rgba(255,255,255,0.05)', color: '#f87171', padding: '2px 8px', borderRadius: '4px', fontWeight: '700' }} title="Lệnh kích hoạt vai trò này">
                      /todo, /fix
                    </span>
                    <span className="badge badge-primary" style={{ fontFamily: 'JetBrains Mono', fontSize: '11px', cursor: 'pointer' }} onClick={() => copyComboName('combo-review', 'role_review')} title="Click để copy ID combo ảo">
                      combo-review
                    </span>
                  </div>
                </div>

                <div style={{ fontSize: '12px', color: 'var(--text-muted)', lineHeight: 1.45, padding: '0 2px' }}>
                  <strong>Nhiệm vụ:</strong> Thẩm định song song 3 góc nhìn: Chức năng & Nghiệp vụ, Kiến trúc Clean Code và Bảo mật OWASP.
                </div>

                <div style={{ background: 'var(--bg-input)', borderRadius: '10px', padding: '12px 14px', border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <label style={{ fontSize: '11px', fontWeight: '700', color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                      Model Đảm Nhiệm Chính (Primary Model)
                    </label>
                    <span style={{ fontSize: '10px', color: '#f87171', fontWeight: '600' }}>Ưu tiên số 1</span>
                  </div>
                  <CustomSelect
                    size="sm"
                    className="mono-text"
                    ariaLabel="Primary Model Reviewer"
                    value={agentRoles.review_functional?.primaryModel || 'gemini-3.8-flash-high'}
                    onChange={(val) => updateRolePrimary('review', val)}
                    options={buildModelOptions(catalogModels, agentRoles.review_functional?.primaryModel || 'gemini-3.8-flash-high', true)}
                  />
                </div>

                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <label style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      🛡️ Bảo Hiểm Quota (Tự động chuyển tiếp khi cạn Quota)
                    </label>
                    <span style={{ fontSize: '11px', color: 'var(--accent-light)', fontWeight: '600' }}>
                      {(agentRoles.review_functional?.fallbackChain || []).length} models dự phòng
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', background: 'var(--bg-input)', padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--border)', minHeight: '44px' }}>
                    {(agentRoles.review_functional?.fallbackChain || []).map((m, idx) => (
                      <span key={idx} style={{
                        display: 'flex', alignItems: 'center', gap: '6px',
                        background: '#13141a', border: '1px solid var(--border)',
                        padding: '4px 10px', borderRadius: '6px', fontSize: '11px', color: '#fff', fontFamily: 'JetBrains Mono'
                      }}>
                        <span style={{ color: 'var(--accent-light)', fontWeight: '700' }}>#{idx + 1}</span>
                        {m}
                        <button
                          type="button"
                          onClick={() => removeRoleFallback('review', idx)}
                          style={{ background: 'none', border: 'none', color: '#f43f5e', cursor: 'pointer', padding: '0 2px', display: 'flex', alignItems: 'center' }}
                          title="Xóa model khỏi chuỗi"
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>

                  <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                    <CustomSelect
                      size="sm"
                      className="mono-text"
                      ariaLabel="Thêm model bảo hiểm Quota Reviewer"
                      value=""
                      placeholder="+ Thêm model vào danh sách bảo hiểm Quota..."
                      onChange={(val) => {
                        if (val) addRoleFallback('review', val);
                      }}
                      options={buildModelOptions(catalogModels)}
                    />
                  </div>
                </div>

                <div style={{
                  fontSize: '11px',
                  color: 'var(--text-dim)',
                  padding: '8px 12px',
                  background: 'rgba(255, 255, 255, 0.02)',
                  borderRadius: '8px',
                  border: '1px solid rgba(255, 255, 255, 0.04)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <ShieldCheck size={13} style={{ color: '#f87171', flexShrink: 0 }} />
                  <span>Áp dụng đồng bộ cho cả 3 chuyên gia thẩm định song song (Chức năng, Kiến trúc & Bảo mật).</span>
                </div>
              </div>
            </div>
          </div>

          {/* GROUP 2: STRATEGIC ADVISORY WORKFORCE (/ask) */}
          <div style={{ marginTop: '8px' }}>
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              flexWrap: 'wrap', gap: '8px',
              marginBottom: '12px', paddingLeft: '4px'
            }}>
              <div style={{
                display: 'flex', alignItems: 'center', gap: '8px',
                fontSize: '12px', fontWeight: '800', color: '#fbbf24',
                textTransform: 'uppercase', letterSpacing: '0.6px'
              }}>
                <Sparkles size={14} style={{ color: '#f59e0b' }} />
                Nhóm 2: Ban Cố Vấn Kỹ Thuật Độc Lập (Strategic Advisory & 4-Persona Analysis)
              </div>
              <span style={{ fontSize: '11px', color: 'var(--text-dim)', fontStyle: 'italic' }}>
                Tách biệt độc lập khỏi luồng sửa code • Phục vụ /ask ở chế độ Read-Only
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '16px' }}>
              {/* 5. PRINCIPAL ADVISOR */}
              <div className="account-card-v2" style={{
                display: 'flex', flexDirection: 'column', gap: '14px',
                border: '1px solid rgba(245, 158, 11, 0.35)',
                background: 'linear-gradient(180deg, rgba(245, 158, 11, 0.04) 0%, rgba(20, 21, 29, 0.6) 100%)'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{
                      width: '42px', height: '42px', borderRadius: '12px',
                      background: 'rgba(245, 158, 11, 0.14)', color: '#fbbf24',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      border: '1px solid rgba(245, 158, 11, 0.3)'
                    }}>
                      <Sparkles size={22} />
                    </div>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '10px', background: 'rgba(245, 158, 11, 0.15)', color: '#fbbf24', padding: '1px 6px', borderRadius: '4px', fontWeight: '800', textTransform: 'uppercase' }}>
                          Ban Cố Vấn Chiến Lược • Read-Only
                        </span>
                      </div>
                      <div style={{ fontSize: '15.5px', fontWeight: '800', color: '#fff', marginTop: '2px' }}>
                        Principal Advisor (Cố Vấn Kỹ Thuật Trưởng)
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: '10.5px', background: 'rgba(245, 158, 11, 0.12)', color: '#fbbf24', padding: '2px 8px', borderRadius: '4px', fontWeight: '700', border: '1px solid rgba(245, 158, 11, 0.25)' }} title="Lệnh kích hoạt vai trò này">
                      /ask
                    </span>
                    <span className="badge badge-primary" style={{ fontFamily: 'JetBrains Mono', fontSize: '11px', cursor: 'pointer' }} onClick={() => copyComboName('combo-ask', 'role_ask')} title="Click để copy ID combo ảo">
                      combo-ask
                    </span>
                  </div>
                </div>

                <div style={{ fontSize: '12px', color: 'var(--text-muted)', lineHeight: 1.5, padding: '0 2px' }}>
                  <strong>Nhiệm vụ:</strong> Tư vấn kiến trúc chuyên sâu, đánh giá trade-off giải pháp, điều phối tranh luận 4 góc nhìn chuyên gia (Systems Designer, Tech Strategist, Scalability Consultant, Risk Analyst) phản hồi thẳng thắn, không sửa code.
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '14px' }}>
                  <div style={{ background: 'var(--bg-input)', borderRadius: '10px', padding: '12px 14px', border: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                      <label style={{ fontSize: '11px', fontWeight: '700', color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                        Model Đảm Nhiệm Chính (Primary Model)
                      </label>
                      <span style={{ fontSize: '10px', color: '#fbbf24', fontWeight: '600' }}>Ưu tiên số 1</span>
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

                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                      <label style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        🛡️ Bảo Hiểm Quota (Tự động chuyển tiếp khi cạn Quota)
                      </label>
                      <span style={{ fontSize: '11px', color: '#fbbf24', fontWeight: '600' }}>
                        {(agentRoles.ask?.fallbackChain || []).length} models dự phòng
                      </span>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', background: 'var(--bg-input)', padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--border)', minHeight: '44px' }}>
                      {(agentRoles.ask?.fallbackChain || []).map((m, idx) => (
                        <span key={idx} style={{
                          display: 'flex', alignItems: 'center', gap: '6px',
                          background: '#13141a', border: '1px solid var(--border)',
                          padding: '4px 10px', borderRadius: '6px', fontSize: '11px', color: '#fff', fontFamily: 'JetBrains Mono'
                        }}>
                          <span style={{ color: '#fbbf24', fontWeight: '700' }}>#{idx + 1}</span>
                          {m}
                          <button
                            type="button"
                            onClick={() => removeRoleFallback('ask', idx)}
                            style={{ background: 'none', border: 'none', color: '#f43f5e', cursor: 'pointer', padding: '0 2px', display: 'flex', alignItems: 'center' }}
                            title="Xóa model khỏi chuỗi"
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                    </div>

                    <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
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

                <div style={{
                  fontSize: '11px',
                  color: 'var(--text-dim)',
                  padding: '8px 12px',
                  background: 'rgba(245, 158, 11, 0.05)',
                  borderRadius: '8px',
                  border: '1px solid rgba(245, 158, 11, 0.1)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <Sparkles size={13} style={{ color: '#fbbf24', flexShrink: 0 }} />
                  <span>Tích hợp sẵn kỹ thuật Internal Multi-Persona Debate 4 chiều (Systems, Strategy, Scalability, Risk) phản biện triệt để trước khi chốt giải pháp.</span>
                </div>
              </div>
            </div>
          </div>
        </div>
          )}

          {/* INTEGRATION GUIDE BOX */}
          <div style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-lg)',
            padding: '20px 24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
            boxShadow: 'var(--shadow-card)'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#fff', fontWeight: '800', fontSize: '14px' }}>
              <Terminal size={17} style={{ color: 'var(--accent-light)' }} />
              Hướng Dẫn Tích Hợp Vào Bất Kỳ Client / AI Agent Nào (Cursor, Cline, Claude Code, Antigravity)
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '14px', fontSize: '12px' }}>
              <div style={{ background: 'var(--bg-input)', padding: '14px 16px', borderRadius: '10px', border: '1px solid var(--border)' }}>
                <div style={{ color: '#a5b4fc', fontWeight: '700', marginBottom: '6px' }}>1. Cấu hình Endpoint OpenAI</div>
                <div style={{ color: 'var(--text-muted)' }}>URL: <code style={{ color: '#fff', background: '#12131a', padding: '2px 6px', borderRadius: '4px' }}>http://localhost:20129/v1</code></div>
                <div style={{ color: 'var(--text-muted)', marginTop: '4px' }}>API Key: Để trống hoặc bất kỳ (<code style={{ color: '#fff' }}>sk-ai-router</code>)</div>
              </div>

              <div style={{ background: 'var(--bg-input)', padding: '14px 16px', borderRadius: '10px', border: '1px solid var(--border)' }}>
                <div style={{ color: '#38bdf8', fontWeight: '700', marginBottom: '6px' }}>2. Gọi Theo Tên Virtual Combo</div>
                <div style={{ color: 'var(--text-muted)', lineHeight: 1.6 }}>
                  • Khi Lên Plan: <code style={{ color: 'var(--accent-light)', fontWeight: '700' }}>model: "combo-plan"</code><br/>
                  • Khi Viết Code: <code style={{ color: 'var(--accent-light)', fontWeight: '700' }}>model: "combo-code"</code><br/>
                  • Khi Chạy Test: <code style={{ color: 'var(--accent-light)', fontWeight: '700' }}>model: "combo-test"</code><br/>
                  • Khi Review: <code style={{ color: 'var(--accent-light)', fontWeight: '700' }}>model: "combo-review"</code>
                </div>
              </div>

              <div style={{ background: 'var(--bg-input)', padding: '14px 16px', borderRadius: '10px', border: '1px solid var(--border)' }}>
                <div style={{ color: '#34d399', fontWeight: '700', marginBottom: '6px' }}>3. Antigravity Orchestrator</div>
                <div style={{ color: 'var(--text-muted)', lineHeight: 1.6 }}>
                  Tự động đồng bộ 100% với tệp <code style={{ color: '#fff', background: '#12131a', padding: '2px 6px', borderRadius: '4px' }}>combos.json</code>. Các agent planner / coder / tester trong Antigravity nhận ngay tức thì mà không cần gõ lệnh cấu hình!
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: VIRTUAL COMBOS & CUSTOM MODEL CHAINS                               */}
      {/* ========================================================================= */}
      {activeSubTab === 'combos' && (
        <div>
      {/* 2-TIER FALLBACK VISUAL ARCHITECTURE BANNER */}
      <div style={{
        background: 'linear-gradient(135deg, rgba(249, 115, 22, 0.1), rgba(13, 13, 16, 0.8))',
        border: '1px solid rgba(249, 115, 22, 0.3)',
        borderRadius: '12px',
        padding: '16px 20px',
        marginBottom: '24px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#f59e0b', fontWeight: '700', fontSize: '14px' }}>
          <Zap size={18} /> Cơ chế Fallback Đa Tầng (Multi-Account & Multi-Tier Failover)
        </div>
        <div style={{ fontSize: '13px', color: '#cbd5e1', lineHeight: 1.6 }}>
          Khi Agent AI gửi yêu cầu đến Combo (ví dụ <code style={{ color: '#6366f1' }}>combo-code</code>), Brakthroonam Router sẽ thử gọi <strong>Model #1</strong> qua các tài khoản kết nối lần lượt (Account 1, Account 2...). Nếu tất cả tài khoản chạm giới hạn 429 hoặc cạn quota, hệ thống tự động failover an toàn xuống <strong>Model #2</strong> và tiếp tục vòng xoay tua tài khoản.
        </div>
      </div>

      {/* ACTIVE COMBOS LIST SECTION */}
      <div style={{ marginBottom: '28px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <div>
            <h2 style={{ fontSize: '18px', fontWeight: '700', color: '#fff' }}>
              Danh Sách Combo Đang Hoạt Động ({combos.length})
            </h2>
            <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
              Có thể gọi combo như một model name OpenAI chuẩn (ví dụ: <code style={{ color: 'var(--accent)' }}>model: "combo-code"</code>)
            </p>
          </div>

          <button className="btn btn-primary" onClick={() => handleOpenCreate()}>
            <Plus size={16} /> Tạo Combo Mới
          </button>
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
            Đang tải danh sách combo...
          </div>
        ) : combos.length === 0 ? (
          <div style={{
            textAlign: 'center',
            padding: '48px 24px',
            background: 'var(--bg-card)',
            borderRadius: '10px',
            border: '1px dashed var(--border)'
          }}>
            <Cpu size={36} style={{ color: 'var(--text-dim)', marginBottom: '12px' }} />
            <div style={{ color: '#fff', fontWeight: '600', marginBottom: '6px' }}>
              Chưa có combo nào được tạo
            </div>
            <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '16px' }}>
              Bấm nút "Tạo Combo Mới" hoặc chọn một preset bên dưới.
            </p>
            <button className="btn btn-primary" onClick={() => handleOpenCreate()}>
              <Plus size={15} /> Tạo Combo Ngay
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {combos.map((combo) => {
              const isCopied = copiedId === combo.id;
              return (
                <div
                  key={combo.id}
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border)',
                    borderRadius: '10px',
                    padding: '16px 20px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <div style={{
                        width: '36px',
                        height: '36px',
                        borderRadius: '8px',
                        background: 'rgba(249, 115, 22, 0.15)',
                        color: 'var(--accent)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}>
                        <Cpu size={18} />
                      </div>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '16px', fontWeight: '700', color: '#fff' }}>
                            {combo.name}
                          </span>
                          <span className="badge badge-primary">2-Tier Fallback</span>
                        </div>
                        <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                          {combo.models.length} model(s) trong chuỗi xoay tua
                        </span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <button
                        className="btn btn-secondary"
                        style={{ padding: '6px 10px', fontSize: '12px' }}
                        onClick={() => copyComboName(combo.name, combo.id)}
                        title="Copy combo model ID"
                      >
                        {isCopied ? <Check size={14} style={{ color: 'var(--success)' }} /> : <Copy size={14} />}
                        {isCopied ? 'Copied' : 'Copy ID'}
                      </button>
                      <button
                        className="btn-icon"
                        onClick={() => handleOpenEdit(combo)}
                        title="Chỉnh sửa combo"
                      >
                        <Edit2 size={15} />
                      </button>
                      <button
                        className="btn-icon"
                        onClick={() => handleDeleteCombo(combo.id)}
                        title="Xóa combo"
                      >
                        <Trash2 size={15} style={{ color: 'var(--error)' }} />
                      </button>
                    </div>
                  </div>

                  {/* Fallback chain visual chips */}
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    flexWrap: 'wrap',
                    padding: '10px 14px',
                    background: 'var(--bg-input)',
                    borderRadius: '8px'
                  }}>
                    {combo.models.map((m, idx) => (
                      <React.Fragment key={idx}>
                        <div style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          background: 'rgba(255, 255, 255, 0.05)',
                          padding: '4px 10px',
                          borderRadius: '6px',
                          fontSize: '12px',
                          color: '#fff',
                          border: '1px solid var(--border)'
                        }}>
                          <span style={{ color: 'var(--accent)', fontWeight: '700', fontSize: '11px' }}>
                            #{idx + 1}
                          </span>
                          <span>{m}</span>
                        </div>
                        {idx < combo.models.length - 1 && (
                          <ArrowRight size={13} style={{ color: 'var(--text-dim)' }} />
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

      {/* SECTION 2: QUICK PRESETS FOR AGENT TEAMS */}
      <div style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border)',
        borderRadius: '12px',
        padding: '20px',
        marginBottom: '28px',
        boxShadow: 'var(--shadow-card)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
          <div>
            <div style={{ fontSize: '15px', fontWeight: '800', color: '#fff', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Bot size={18} style={{ color: 'var(--accent)' }} />
              Thư Viện Preset Combo Mẫu (Multi-Agent Fast Presets)
              <span className="badge badge-primary" style={{ fontSize: '10px' }}>1-Click Tạo Nhanh</span>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
              Các tổ hợp mô hình chuẩn cho từng vai trò. Bấm <strong>"Áp Dụng Nhanh"</strong> để khởi tạo ngay vào danh sách, hoặc bấm "Tùy Biến" để điều chỉnh thứ tự model.
            </p>
          </div>
        </div>

        <div className="grid-2" style={{ gap: '14px' }}>
          {PRESET_COMBOS.map((preset) => (
            <div
              key={preset.name}
              style={{
                background: 'var(--bg-input)',
                border: '1px solid var(--border)',
                borderRadius: '10px',
                padding: '14px 16px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px'
              }}
            >
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontWeight: '800', fontSize: '13px', color: '#fff' }}>
                    {preset.name}
                  </span>
                  <span style={{
                    fontSize: '10px',
                    padding: '2px 6px',
                    borderRadius: '4px',
                    background: 'rgba(99, 102, 241, 0.15)',
                    color: '#818cf8',
                    fontWeight: '700'
                  }}>
                    {preset.models.length} models
                  </span>
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '3px', lineHeight: 1.4 }}>
                  {preset.description}
                </div>
                <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '8px' }}>
                  {preset.models.map((m) => {
                    const connected = isModelConnected({ provider: m.startsWith('claude') ? 'claude' : (m.startsWith('gpt') || m.startsWith('o1') || m.startsWith('o3')) ? 'codex' : 'gemini' });
                    return (
                      <span
                        key={m}
                        style={{
                          fontSize: '10px',
                          background: connected ? 'rgba(16, 185, 129, 0.1)' : 'rgba(255, 255, 255, 0.05)',
                          border: connected ? '1px solid rgba(16, 185, 129, 0.25)' : '1px solid rgba(255, 255, 255, 0.08)',
                          padding: '2px 6px',
                          borderRadius: '4px',
                          color: connected ? '#a7f3d0' : '#94a3b8'
                        }}
                      >
                        {connected ? '● ' : '○ '}{m}
                      </span>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ fontSize: '11px', padding: '6px 12px', whiteSpace: 'nowrap', gap: '4px' }}
                  onClick={() => handleApplyPreset1Click(preset)}
                  title="Tạo / Áp dụng ngay combo này vào database mà không cần mở modal"
                >
                  <Zap size={12} />
                  Áp Dụng Nhanh
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ fontSize: '11px', padding: '5px 10px', whiteSpace: 'nowrap' }}
                  onClick={() => handleOpenCreate(preset)}
                  title="Tùy biến các model trước khi lưu"
                >
                  Tùy biến
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* SECTION 3: MODEL HIERARCHY / CATALOG SECTION */}
      <div style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border)',
        borderRadius: '12px',
        padding: '20px',
        marginBottom: '28px',
        boxShadow: 'var(--shadow-card)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <div style={{ fontSize: '15px', fontWeight: '800', color: '#fff', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Layers size={18} style={{ color: 'var(--accent)' }} />
              Bảng Phân Hạng Năng Lực Model & Trạng Thái Kết Nối
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
              Xếp hạng theo sức mạnh suy luận logic (Tier 1 Flagship ➔ Tier 2 Coding ➔ Tier 3 Tốc độ cao).
            </p>
          </div>

          {/* Connected Filter Toggle */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <label style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '12px',
              fontWeight: '600',
              color: filterConnectedOnly ? '#34d399' : 'var(--text-secondary)',
              cursor: 'pointer',
              background: 'var(--bg-input)',
              padding: '6px 12px',
              borderRadius: '8px',
              border: filterConnectedOnly ? '1px solid rgba(52, 211, 153, 0.4)' : '1px solid var(--border)'
            }}>
              <input
                type="checkbox"
                checked={filterConnectedOnly}
                onChange={(e) => setFilterConnectedOnly(e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              <span>Chỉ hiện model của tài khoản đã kết nối ({connectedCount})</span>
            </label>

            <span style={{ fontSize: '11px', color: 'var(--text-dim)' }}>
              Đã kết nối: 3 Google Gemini, 1 OpenAI Codex
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {/* Tier 1 */}
          <div style={{ background: 'var(--bg-input)', border: '1px solid rgba(249, 115, 22, 0.3)', borderRadius: '8px', padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span className="badge badge-primary">Tier 1: Flagship & Deep Reasoning</span>
                <span style={{ fontSize: '11px', color: 'var(--text-dim)' }}>Tác vụ nặng: Plan (/planning), Architecture, Technical Consult (/ask), Security Audit</span>
              </div>
              <span style={{ fontSize: '11px', color: '#f59e0b', fontWeight: '600' }}>
                {tier1Models.length} models
              </span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {tier1Models.map(m => {
                const connected = isModelConnected(m);
                return (
                  <div
                    key={m.id}
                    style={{
                      background: connected ? 'rgba(255, 255, 255, 0.05)' : 'rgba(255, 255, 255, 0.02)',
                      border: connected ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid rgba(255, 255, 255, 0.06)',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      fontSize: '12px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      opacity: connected ? 1 : 0.55
                    }}
                    title={connected ? `Khả dụng từ ${m.providerName}` : `Chưa kết nối tài khoản ${m.providerName}`}
                  >
                    <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: connected ? '#10b981' : '#64748b' }} />
                    <span style={{ fontWeight: '600', color: connected ? '#fff' : 'var(--text-muted)' }}>{m.name}</span>
                    <span style={{ fontSize: '10px', color: 'var(--text-dim)' }}>{m.ctx}</span>
                    {connected ? (
                      <span style={{ fontSize: '9px', background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', padding: '1px 5px', borderRadius: '4px', fontWeight: '700' }}>
                        Sẵn sàng
                      </span>
                    ) : (
                      <span style={{ fontSize: '9px', background: 'rgba(255, 255, 255, 0.06)', color: 'var(--text-dim)', padding: '1px 5px', borderRadius: '4px' }}>
                        Chưa nối acc
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tier 2 */}
          <div style={{ background: 'var(--bg-input)', border: '1px solid var(--border)', borderRadius: '8px', padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span className="badge badge-success">Tier 2: Standard Production & Coding</span>
                <span style={{ fontSize: '11px', color: 'var(--text-dim)' }}>Coding hằng ngày (/todo, /fix), multi-file refactoring, subagents</span>
              </div>
              <span style={{ fontSize: '11px', color: '#10b981', fontWeight: '600' }}>
                {tier2Models.length} models
              </span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {tier2Models.map(m => {
                const connected = isModelConnected(m);
                return (
                  <div
                    key={m.id}
                    style={{
                      background: connected ? 'rgba(255, 255, 255, 0.05)' : 'rgba(255, 255, 255, 0.02)',
                      border: connected ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid rgba(255, 255, 255, 0.06)',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      fontSize: '12px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      opacity: connected ? 1 : 0.55
                    }}
                    title={connected ? `Khả dụng từ ${m.providerName}` : `Chưa kết nối tài khoản ${m.providerName}`}
                  >
                    <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: connected ? '#10b981' : '#64748b' }} />
                    <span style={{ fontWeight: '600', color: connected ? '#fff' : 'var(--text-muted)' }}>{m.name}</span>
                    <span style={{ fontSize: '10px', color: 'var(--text-dim)' }}>{m.ctx}</span>
                    {connected ? (
                      <span style={{ fontSize: '9px', background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', padding: '1px 5px', borderRadius: '4px', fontWeight: '700' }}>
                        Sẵn sàng
                      </span>
                    ) : (
                      <span style={{ fontSize: '9px', background: 'rgba(255, 255, 255, 0.06)', color: 'var(--text-dim)', padding: '1px 5px', borderRadius: '4px' }}>
                        Chưa nối acc
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tier 3 */}
          <div style={{ background: 'var(--bg-input)', border: '1px solid var(--border)', borderRadius: '8px', padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span className="badge badge-dim">Tier 3: Economy & High Throughput</span>
                <span style={{ fontSize: '11px', color: 'var(--text-dim)' }}>Unit test, linter, validation nhanh, high-volume batch</span>
              </div>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: '600' }}>
                {tier3Models.length} models
              </span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {tier3Models.map(m => {
                const connected = isModelConnected(m);
                return (
                  <div
                    key={m.id}
                    style={{
                      background: connected ? 'rgba(255, 255, 255, 0.05)' : 'rgba(255, 255, 255, 0.02)',
                      border: connected ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid rgba(255, 255, 255, 0.06)',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      fontSize: '12px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      opacity: connected ? 1 : 0.55
                    }}
                    title={connected ? `Khả dụng từ ${m.providerName}` : `Chưa kết nối tài khoản ${m.providerName}`}
                  >
                    <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: connected ? '#10b981' : '#64748b' }} />
                    <span style={{ fontWeight: '600', color: connected ? '#fff' : 'var(--text-muted)' }}>{m.name}</span>
                    <span style={{ fontSize: '10px', color: 'var(--text-dim)' }}>{m.ctx}</span>
                    {connected ? (
                      <span style={{ fontSize: '9px', background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', padding: '1px 5px', borderRadius: '4px', fontWeight: '700' }}>
                        Sẵn sàng
                      </span>
                    ) : (
                      <span style={{ fontSize: '9px', background: 'rgba(255, 255, 255, 0.06)', color: 'var(--text-dim)', padding: '1px 5px', borderRadius: '4px' }}>
                        Chưa nối acc
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      </div>
      )}

      {/* CREATE / EDIT COMBO MODAL */}
      
      {/* AGENT SKILLS HUB MODAL (ON-DEMAND SELECTION) */}
      {isSkillsModalOpen && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          backdropFilter: 'blur(8px)',
          zIndex: 1000,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '20px'
        }}>
          <div style={{
            background: 'var(--bg-card, #0f1322)',
            border: '1px solid rgba(255, 255, 255, 0.12)',
            borderRadius: '16px',
            width: '100%',
            maxWidth: '680px',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 25px 60px rgba(0,0,0,0.8)',
            overflow: 'hidden'
          }}>
            {/* Header */}
            <div style={{
              padding: '18px 24px',
              borderBottom: '1px solid var(--border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Zap size={18} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: '800', color: '#fff' }}>
                    Trung Tâm Cài Đặt Skills Cho AI Agent (On-Demand)
                  </h3>
                  <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '2px' }}>
                    Chủ động cài đặt 4 Slash Commands (/todo, /fix, /planning, /ask) vào đúng ứng dụng bạn đang dùng
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setIsSkillsModalOpen(false)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '6px' }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Body */}
            <div style={{ padding: '20px 24px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ fontSize: '12.5px', color: '#cbd5e1', lineHeight: 1.5, background: 'rgba(255, 255, 255, 0.03)', padding: '10px 14px', borderRadius: '10px', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
                ℹ️ <strong>Bảo vệ ổ đĩa:</strong> Router không tự ý ghi file vào máy tính của bạn khi khởi động. Hãy bấm nút cài đặt tương ứng với công cụ AI bạn đang dùng:
              </div>

              {/* Platform 1: Antigravity */}
              <div style={{
                background: 'rgba(255, 255, 255, 0.02)',
                border: '1px solid rgba(56, 189, 248, 0.2)',
                borderRadius: '12px',
                padding: '16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '16px'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(56, 189, 248, 0.1)', border: '1px solid rgba(56, 189, 248, 0.25)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <AntigravityIcon size={24} />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontWeight: '700', fontSize: '14px', color: '#fff' }}>Google Antigravity / Gemini</span>
                      {skillsStatus?.targets?.antigravity?.installed ? (
                        <span style={{ fontSize: '10px', fontWeight: '700', padding: '2px 8px', borderRadius: '999px', background: 'rgba(16, 185, 129, 0.15)', color: '#34d399', border: '1px solid rgba(16, 185, 129, 0.3)' }}>
                          ● Đã cài đặt
                        </span>
                      ) : (
                        <span style={{ fontSize: '10px', fontWeight: '600', padding: '2px 8px', borderRadius: '999px', background: 'rgba(255, 255, 255, 0.06)', color: '#94a3b8' }}>
                          ○ Chưa cài đặt
                        </span>
                      )}
                      {skillsStatus?.targets?.antigravity?.detected && (
                        <span style={{ fontSize: '10px', color: '#38bdf8' }}>(Phát hiện trên máy)</span>
                      )}
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '3px', fontFamily: 'var(--font-mono)' }}>
                      Đích: ~/.gemini/config/skills/
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={syncingSkills}
                  onClick={() => handleSyncGlobalSkills('antigravity')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '12px',
                    padding: '8px 14px',
                    borderColor: 'rgba(56, 189, 248, 0.3)',
                    color: '#38bdf8',
                    flexShrink: 0
                  }}
                >
                  <RefreshCw size={13} className={syncingSkills && activeSyncTarget === 'antigravity' ? 'animate-spin' : ''} />
                  <span>{syncingSkills && activeSyncTarget === 'antigravity' ? 'Đang cài...' : 'Đồng Bộ Cho Antigravity'}</span>
                </button>
              </div>

              {/* Platform 2: OpenAI Codex / ChatGPT */}
              <div style={{
                background: 'rgba(255, 255, 255, 0.02)',
                border: '1px solid rgba(16, 185, 129, 0.2)',
                borderRadius: '12px',
                padding: '16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '16px'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.25)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <OpenAIIcon size={22} color="#10b981" />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontWeight: '700', fontSize: '14px', color: '#fff' }}>OpenAI Codex & ChatGPT</span>
                      {skillsStatus?.targets?.codex?.installed ? (
                        <span style={{ fontSize: '10px', fontWeight: '700', padding: '2px 8px', borderRadius: '999px', background: 'rgba(16, 185, 129, 0.15)', color: '#34d399', border: '1px solid rgba(16, 185, 129, 0.3)' }}>
                          ● Đã cài đặt
                        </span>
                      ) : (
                        <span style={{ fontSize: '10px', fontWeight: '600', padding: '2px 8px', borderRadius: '999px', background: 'rgba(255, 255, 255, 0.06)', color: '#94a3b8' }}>
                          ○ Chưa cài đặt
                        </span>
                      )}
                      {skillsStatus?.targets?.codex?.detected && (
                        <span style={{ fontSize: '10px', color: '#10b981' }}>(Phát hiện trên máy)</span>
                      )}
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '3px', fontFamily: 'var(--font-mono)' }}>
                      Đích: ~/.codex/skills/ & ~/.codex/AGENTS_RULES.md
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={syncingSkills}
                  onClick={() => handleSyncGlobalSkills('codex')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '12px',
                    padding: '8px 14px',
                    borderColor: 'rgba(16, 185, 129, 0.3)',
                    color: '#10b981',
                    flexShrink: 0
                  }}
                >
                  <RefreshCw size={13} className={syncingSkills && activeSyncTarget === 'codex' ? 'animate-spin' : ''} />
                  <span>{syncingSkills && activeSyncTarget === 'codex' ? 'Đang cài...' : 'Đồng Bộ Cho Codex & GPT'}</span>
                </button>
              </div>

              {/* Platform 3: Anthropic Claude Code */}
              <div style={{
                background: 'rgba(255, 255, 255, 0.02)',
                border: '1px solid rgba(217, 119, 87, 0.2)',
                borderRadius: '12px',
                padding: '16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '16px'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(217, 119, 87, 0.1)', border: '1px solid rgba(217, 119, 87, 0.25)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <ClaudeIcon size={22} color="#D97757" />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontWeight: '700', fontSize: '14px', color: '#fff' }}>Anthropic Claude Code</span>
                      {skillsStatus?.targets?.claude?.installed ? (
                        <span style={{ fontSize: '10px', fontWeight: '700', padding: '2px 8px', borderRadius: '999px', background: 'rgba(16, 185, 129, 0.15)', color: '#34d399', border: '1px solid rgba(16, 185, 129, 0.3)' }}>
                          ● Đã cài đặt
                        </span>
                      ) : (
                        <span style={{ fontSize: '10px', fontWeight: '600', padding: '2px 8px', borderRadius: '999px', background: 'rgba(255, 255, 255, 0.06)', color: '#94a3b8' }}>
                          ○ Chưa cài đặt
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '3px', fontFamily: 'var(--font-mono)' }}>
                      Đích: ~/.claude/skills/
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={syncingSkills}
                  onClick={() => handleSyncGlobalSkills('claude')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '12px',
                    padding: '8px 14px',
                    borderColor: 'rgba(217, 119, 87, 0.3)',
                    color: '#D97757',
                    flexShrink: 0
                  }}
                >
                  <RefreshCw size={13} className={syncingSkills && activeSyncTarget === 'claude' ? 'animate-spin' : ''} />
                  <span>{syncingSkills && activeSyncTarget === 'claude' ? 'Đang cài...' : 'Đồng Bộ Cho Claude Code'}</span>
                </button>
              </div>
            </div>

            {/* Footer */}
            <div style={{
              padding: '14px 24px',
              borderTop: '1px solid var(--border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: 'rgba(0, 0, 0, 0.2)'
            }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={syncingSkills}
                onClick={() => handleSyncGlobalSkills('all')}
                style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px' }}
              >
                <Zap size={14} />
                <span>{syncingSkills && activeSyncTarget === 'all' ? 'Đang cài đặt...' : 'Cài Đặt Cho Tất Cả Nền Tảng'}</span>
              </button>

              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setIsSkillsModalOpen(false)}
                style={{ fontSize: '12.5px' }}
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {showModal && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          zIndex: 1000,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px'
        }}>
          <form
            onSubmit={handleSaveCombo}
            style={{
              width: '100%',
              maxWidth: '600px',
              background: '#18181e',
              border: '1px solid var(--border)',
              borderRadius: '12px',
              padding: '24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
              maxHeight: '90vh',
              overflowY: 'auto'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ fontSize: '17px', fontWeight: '700', color: '#fff' }}>
                {editingId ? 'Chỉnh sửa Combo' : 'Tạo Combo Mới'}
              </h3>
              <button type="button" className="btn-icon" onClick={() => setShowModal(false)}>
                <X size={16} />
              </button>
            </div>

            <div>
              <label className="form-label">Tên Combo *</label>
              <input
                type="text"
                className="form-input"
                placeholder="ví dụ: combo-plan, combo-code, combo-review"
                value={comboName}
                onChange={(e) => setComboName(e.target.value)}
                required
              />
            </div>

            <div>
              <label className="form-label">
                Danh sách Model theo thứ tự Fallback (Kéo/Chuyển mũi tên lên xuống)
              </label>
              <div style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                padding: '12px',
                background: 'var(--bg-input)',
                borderRadius: '8px',
                minHeight: '80px',
                maxHeight: '220px',
                overflowY: 'auto'
              }}>
                {selectedModels.length === 0 ? (
                  <div style={{ color: 'var(--text-dim)', fontSize: '12px', textAlign: 'center', padding: '12px' }}>
                    Chưa chọn model nào. Chọn từ danh sách bên dưới hoặc nhập model tùy chỉnh.
                  </div>
                ) : (
                  selectedModels.map((m, idx) => (
                    <div
                      key={idx}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        background: '#22222b',
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: '1px solid var(--border)'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ color: 'var(--accent)', fontWeight: '700', fontSize: '12px' }}>
                          #{idx + 1}
                        </span>
                        <span style={{ fontSize: '13px', color: '#fff' }}>{m}</span>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <button
                          type="button"
                          className="btn-icon"
                          onClick={() => handleMoveModel(idx, -1)}
                          disabled={idx === 0}
                          title="Lên trên"
                        >
                          <ChevronUp size={14} />
                        </button>
                        <button
                          type="button"
                          className="btn-icon"
                          onClick={() => handleMoveModel(idx, 1)}
                          disabled={idx === selectedModels.length - 1}
                          title="Xuống dưới"
                        >
                          <ChevronDown size={14} />
                        </button>
                        <button
                          type="button"
                          className="btn-icon"
                          onClick={() => handleRemoveModel(idx)}
                          title="Xóa khỏi combo"
                        >
                          <Trash2 size={14} style={{ color: 'var(--error)' }} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Quick Add From Catalog */}
            <div>
              <label className="form-label">Chọn thêm nhanh từ Catalog</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', maxHeight: '120px', overflowY: 'auto' }}>
                {catalogModels.map((m) => {
                  const isSelected = selectedModels.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={isSelected}
                      onClick={() => handleAddModel(m.id)}
                      title={m.isDiscovered ? `Model động từ ${m.sourceAccount || 'Node'}` : m.name}
                      style={{
                        background: isSelected ? 'rgba(255, 255, 255, 0.05)' : m.isDiscovered ? 'rgba(6, 182, 212, 0.1)' : 'var(--bg-input)',
                        color: isSelected ? 'var(--text-dim)' : m.isDiscovered ? '#67e8f9' : '#fff',
                        border: isSelected ? '1px solid var(--border)' : m.isDiscovered ? '1px solid rgba(6, 182, 212, 0.3)' : '1px solid var(--border)',
                        padding: '4px 8px',
                        borderRadius: '6px',
                        fontSize: '11px',
                        cursor: isSelected ? 'default' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                    >
                      <span>+ {m.id}</span>
                      {m.isDiscovered && <span style={{ fontSize: '9px', background: 'rgba(6, 182, 212, 0.25)', color: '#22d3ee', padding: '0 4px', borderRadius: '3px', fontWeight: 'bold' }}>LIVE</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Model Input */}
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                type="text"
                className="form-input"
                placeholder="Nhập ID model bất kỳ..."
                value={customModelInput}
                onChange={(e) => setCustomModelInput(e.target.value)}
                style={{ flex: 1 }}
              />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => handleAddModel(customModelInput.trim())}
              >
                + Thêm
              </button>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '12px' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setShowModal(false)}>
                Hủy
              </button>
              <button type="submit" className="btn btn-primary">
                Lưu Combo
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
