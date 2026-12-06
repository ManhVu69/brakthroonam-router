import React, { useState, useEffect, useCallback } from 'react';
import {
  Workflow, Save, ArrowRight, Bot, Brain, Code2, TestTube,
  ShieldCheck, Sparkles, Zap, ChevronLeft, ChevronRight, X,
  Terminal, CheckCircle2, AlertTriangle
} from 'lucide-react';
import CustomSelect from './CustomSelect';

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

const PIPELINE_ROLE_CARDS = [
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
];

export default function WorkflowView() {
  const [agentRoles, setAgentRoles] = useState(null);
  const [catalogModels, setCatalogModels] = useState([]);
  const [rolesDirty, setRolesDirty] = useState(false);
  const [savingRoles, setSavingRoles] = useState(false);
  const [copiedId, setCopiedId] = useState(null);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((message, isError = false) => {
    setToast({ message, isError });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3500);
  }, []);

  const fetchWorkflowData = useCallback(async () => {
    try {
      const [rolesRes, catRes] = await Promise.all([
        fetch('/api/agent-roles'),
        fetch('/api/models/catalog')
      ]);
      if (rolesRes.ok) {
        const rolesData = await rolesRes.json();
        setAgentRoles(rolesData);
        setRolesDirty(false);
      }
      if (catRes.ok) {
        const catData = await catRes.json();
        setCatalogModels(Array.isArray(catData) ? catData : []);
      }
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchWorkflowData();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchWorkflowData]);

  const copyComboId = (text, key) => {
    navigator.clipboard.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 2000);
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
        await fetchWorkflowData();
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

  const askPrimary = agentRoles?.ask?.primaryModel || 'gemini-4-hydrogen-high';
  const askChain = (agentRoles?.ask?.fallbackChain || []).filter((m) => m !== askPrimary);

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
            <Workflow size={20} />
          </div>
          <div>
            <h1 className="page-title">Workflow &amp; 5 Vai Trò Pipeline</h1>
            <p className="page-subtitle">
              Phân công model cho 5 vai trò AI (/todo, /fix, /planning, /ask) và đồng bộ 2 chiều với Combos &amp; Global Skills.
            </p>
          </div>
        </div>

        <div className="combos-header-actions">
          {rolesDirty && (
            <span className="combos-status-badge is-peach">
              <AlertTriangle size={12} /> Có thay đổi chưa lưu
            </span>
          )}
          <button
            type="button"
            className="combos-btn-pill primary"
            onClick={handleSaveAgentRoles}
            disabled={savingRoles || !agentRoles}
          >
            <Save size={14} />
            <span>{savingRoles ? 'Đang lưu...' : 'Lưu & Kích Hoạt Ngay'}</span>
          </button>
        </div>
      </div>

      {agentRoles ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          {/* VISUAL PIPELINE STRIP */}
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
                <div className="pipeline-step-model">{askPrimary}</div>
              </div>
            </div>
          </div>

          {/* COMPACT PIPELINE SETTINGS BAR */}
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
                  <div className="pipeline-cell-value">{agentRoles.planner?.primaryModel || 'gemini-4-hydrogen-high'}</div>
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

          {/* WORKFORCE BANNER */}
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
                  Mỗi vị trí gắn liền với 1 combo chuẩn (combo-plan, combo-code, combo-test, combo-review, combo-ask). Sửa ở đây hoặc ở trang Combos đều đồng bộ 2 chiều và bảo toàn trạng thái bật/tắt &amp; chiến lược định tuyến.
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
              {PIPELINE_ROLE_CARDS.map((roleCfg) => {
                const RoleIcon = roleCfg.icon;
                const roleState = roleCfg.key === 'review' ? agentRoles.review_functional : agentRoles[roleCfg.key];
                const primaryVal = roleState?.primaryModel || 'gemini-4-hydrogen-high';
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
                          onClick={() => copyComboId(roleCfg.comboId, `role_${roleCfg.key}`)}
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
                    onClick={() => copyComboId('combo-ask', 'role_ask')}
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
          </div>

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
      ) : (
        <div style={{ textAlign: 'center', padding: 'var(--space-6)', fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
          Đang tải cấu hình Workflow...
        </div>
      )}
    </div>
  );
}
