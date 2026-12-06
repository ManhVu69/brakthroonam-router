import React, { useState, useEffect, useMemo } from 'react';
import {
  Save, X, Plus, Trash2, ChevronUp, ChevronDown, GripVertical, Search, Sparkles
} from 'lucide-react';
import CustomSelect from '../CustomSelect';
import {
  STRATEGY_OPTIONS,
  PROVIDER_SHORT,
  PURPOSE_PROFILES,
  validateComboNameClient,
  inferClientProvider,
  isCatalogModelConnected,
  computeWeightShares
} from './comboUtils';

const PROVIDER_FILTERS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'codex', label: 'Codex' },
  { id: 'claude', label: 'Claude' }
];

export default function ComboEditorModal({
  isOpen,
  editingId,
  comboName,
  setComboName,
  strategy,
  setStrategy,
  comboIsActive,
  setComboIsActive,
  selectedModels,
  setSelectedModels,
  weights,
  setWeights,
  catalogModels,
  providers,
  savingCombo,
  onClose,
  onSave
}) {
  const [customModelInput, setCustomModelInput] = useState('');
  const [modelSearch, setModelSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState('all');
  const [connectedOnly, setConnectedOnly] = useState(false);
  const [dragIdx, setDragIdx] = useState(null);
  const [dragOverIdx, setDragOverIdx] = useState(null);
  const [activePurpose, setActivePurpose] = useState(null);
  const [loadingPurpose, setLoadingPurpose] = useState(null);
  const [recommendNote, setRecommendNote] = useState('');
  const [recommendMetaMap, setRecommendMetaMap] = useState({});

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const nameError = comboName ? validateComboNameClient(comboName) : '';
  const weightShares = useMemo(
    () => (strategy === 'weighted' ? computeWeightShares(selectedModels, weights) : {}),
    [strategy, selectedModels, weights]
  );

  const providerConnectedMap = useMemo(() => {
    const map = {};
    for (const p of providers || []) {
      map[p.id] = p.connectedCount > 0;
    }
    return map;
  }, [providers]);

  const filteredCatalog = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return (catalogModels || []).filter((m) => {
      if (providerFilter !== 'all' && m.provider !== providerFilter) return false;
      if (connectedOnly && !isCatalogModelConnected(m, providers)) return false;
      if (q && !m.id.toLowerCase().includes(q) && !String(m.name || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [catalogModels, providerFilter, connectedOnly, modelSearch, providers]);

  if (!isOpen) return null;

  const handleAddModel = (mId) => {
    const clean = String(mId || '').trim();
    if (!clean) return;
    if (!selectedModels.includes(clean)) {
      setSelectedModels([...selectedModels, clean]);
      setWeights((prev) => ({ ...prev, [clean]: prev?.[clean] || 1 }));
    }
    setCustomModelInput('');
  };

  const handleRemoveModel = (index) => {
    const removed = selectedModels[index];
    setSelectedModels(selectedModels.filter((_, i) => i !== index));
    if (removed) {
      setWeights((prev) => {
        const next = { ...(prev || {}) };
        delete next[removed];
        return next;
      });
    }
  };

  const handleMoveModel = (index, direction) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= selectedModels.length) return;
    const updated = [...selectedModels];
    const [moved] = updated.splice(index, 1);
    updated.splice(targetIdx, 0, moved);
    setSelectedModels(updated);
  };

  const handleDropModel = (targetIdx) => {
    if (dragIdx === null || dragIdx === targetIdx) {
      setDragIdx(null);
      setDragOverIdx(null);
      return;
    }
    const updated = [...selectedModels];
    const [moved] = updated.splice(dragIdx, 1);
    updated.splice(targetIdx, 0, moved);
    setSelectedModels(updated);
    setDragIdx(null);
    setDragOverIdx(null);
  };

  const handleWeightChange = (modelId, rawVal) => {
    const num = Math.max(1, Math.min(100, parseInt(rawVal, 10) || 1));
    setWeights((prev) => ({ ...(prev || {}), [modelId]: num }));
  };

  const handleApplyPurpose = async (profile) => {
    try {
      setLoadingPurpose(profile.id);
      setActivePurpose(profile.id);
      const res = await fetch(`/api/combos/recommend?purpose=${encodeURIComponent(profile.id)}&limit=5`, {
        cache: 'no-store'
      });
      const data = res.ok ? await res.json() : null;
      const pickedModels = Array.isArray(data?.models) && data.models.length > 0
        ? data.models
        : null;

      if (pickedModels) {
        setSelectedModels(pickedModels);
        setWeights(pickedModels.reduce((acc, m) => ({ ...acc, [m]: 1 }), {}));
        const metaMap = {};
        if (Array.isArray(data?.reasons)) {
          for (const r of data.reasons) {
            if (r?.model) metaMap[r.model] = r;
          }
        }
        setRecommendMetaMap(metaMap);
        if (!editingId) {
          const isDefaultName =
            !comboName.trim() ||
            PURPOSE_PROFILES.some((p) => p.name === comboName.trim());
          if (isDefaultName) {
            setComboName(data.suggestedName || profile.name);
          }
          if (data.suggestedStrategy) {
            setStrategy(data.suggestedStrategy);
          }
        }
        const provList = (data.poolStats?.providersAvailable || []).map((p) => PROVIDER_SHORT[p] || p.toUpperCase());
        const provText = provList.length > 0 ? provList.join(', ') : 'LIVE';
        const hops = data.poolStats?.totalAccountHops;
        const hopsText = hops ? ` · tổng ${hops} lượt xoay acc` : '';
        setRecommendNote(
          `Đã tự xếp ${pickedModels.length} model tối ưu (${provText}${hopsText}) cho "${profile.label}" — bạn có thể kéo thả chỉnh lại bên dưới.`
        );
      } else {
        setRecommendMetaMap({});
        setSelectedModels([...profile.fallbackModels]);
        setWeights(profile.fallbackModels.reduce((acc, m) => ({ ...acc, [m]: 1 }), {}));
        if (!editingId) {
          const isDefaultName =
            !comboName.trim() ||
            PURPOSE_PROFILES.some((p) => p.name === comboName.trim());
          if (isDefaultName) {
            setComboName(profile.name);
          }
        }
        setRecommendNote('Chưa có model LIVE — đang dùng mẫu gợi ý cơ bản.');
      }
    } catch {
      setRecommendMetaMap({});
      setSelectedModels([...profile.fallbackModels]);
      setWeights(profile.fallbackModels.reduce((acc, m) => ({ ...acc, [m]: 1 }), {}));
      if (!editingId) {
        const isDefaultName =
          !comboName.trim() ||
          PURPOSE_PROFILES.some((p) => p.name === comboName.trim());
        if (isDefaultName) {
          setComboName(profile.name);
        }
      }
      setRecommendNote('Chưa có model LIVE — đang dùng mẫu gợi ý cơ bản.');
    } finally {
      setLoadingPurpose(null);
    }
  };

  const isSubmitDisabled = savingCombo || !comboName.trim() || Boolean(nameError) || selectedModels.length === 0;

  return (
    <div
      className="combos-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form className="combos-modal-card" onSubmit={onSave}>
        <div className="combos-modal-head">
          <h3 className="combos-modal-title">
            {editingId ? 'Chỉnh Sửa Combo' : 'Tạo Combo Mới'}
          </h3>
          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={14} />
          </button>
        </div>

        <div className="combos-modal-body">
          <div className="combos-modal-presets-wrap">
            <div className="combos-modal-presets">
              <span className="combos-modal-presets-label">
                <Sparkles size={12} /> Tự xếp theo mục đích:
              </span>
              {PURPOSE_PROFILES.map((profile) => {
                const isBusy = loadingPurpose === profile.id;
                return (
                  <button
                    key={profile.id}
                    type="button"
                    disabled={Boolean(loadingPurpose)}
                    className={`combos-preset-chip ${activePurpose === profile.id ? 'is-active' : ''}`}
                    onClick={() => handleApplyPurpose(profile)}
                    title={profile.description}
                  >
                    {isBusy ? 'Đang xếp...' : profile.label}
                  </button>
                );
              })}
            </div>
            {recommendNote && (
              <div className="combos-preset-hint">{recommendNote}</div>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 'var(--space-3)' }}>
            <div>
              <label className="combos-field-label">Tên Combo (Virtual Model ID) *</label>
              <input
                type="text"
                className={`combos-input mono-text ${nameError ? 'is-error' : ''}`}
                placeholder="ví dụ: combo-code, my-fast-combo"
                value={comboName}
                onChange={(e) => setComboName(e.target.value)}
                required
              />
              {nameError && (
                <div className="combos-field-error">{nameError}</div>
              )}
            </div>

            <div>
              <label className="combos-field-label">Chiến Lược Định Tuyến</label>
              <CustomSelect
                size="md"
                menuAlign="right"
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
              Thứ Tự Fallback Model ({selectedModels.length} models — Kéo thả hoặc dùng mũi tên)
            </label>
            <div className="combos-modal-chain-box">
              {selectedModels.length === 0 ? (
                <div style={{ color: 'var(--ink-secondary)', fontSize: 'var(--text-xs)', textAlign: 'center', padding: 'var(--space-3)' }}>
                  Chưa chọn model nào. Hãy chọn từ Catalog hoặc nhập ID model bên dưới.
                </div>
              ) : (
                selectedModels.map((m, idx) => {
                  const prov = inferClientProvider(m, catalogModels);
                  const isConnected = providerConnectedMap[prov] ?? false;
                  const share = weightShares[m];
                  return (
                    <div
                      key={`${m}-${idx}`}
                      draggable
                      onDragStart={() => setDragIdx(idx)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragOverIdx !== idx) setDragOverIdx(idx);
                      }}
                      onDrop={() => handleDropModel(idx)}
                      onDragEnd={() => {
                        setDragIdx(null);
                        setDragOverIdx(null);
                      }}
                      className={`combos-modal-chain-item ${dragIdx === idx ? 'is-dragging' : ''} ${dragOverIdx === idx ? 'is-drag-over' : ''}`}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                        <GripVertical size={14} style={{ color: 'var(--ink-muted)', cursor: 'grab', flexShrink: 0 }} />
                        <span className="combo-chain-rank mono-text">#{idx + 1}</span>
                        <span className={`combo-chip-dot ${isConnected ? 'is-ready' : 'is-offline'}`} />
                        <span className="mono-text" style={{ fontSize: 'var(--text-sm)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {m}
                        </span>
                        <span className="combo-chip-prov">{PROVIDER_SHORT[prov] || prov}</span>
                        {recommendMetaMap[m]?.tag && (
                          <span className="combo-recommend-tag tnum" title={`Điểm tối ưu: ${recommendMetaMap[m].score}`}>
                            {recommendMetaMap[m].tag}
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                        {strategy === 'weighted' && (
                          <div className="combos-weight-group" title="Trọng số ưu tiên phân tải (1–100)">
                            <input
                              type="number"
                              min="1"
                              max="100"
                              className="combos-weight-input tnum"
                              value={weights?.[m] || 1}
                              onChange={(e) => handleWeightChange(m, e.target.value)}
                            />
                            <span className="combos-weight-pct tnum">{share?.percent || 0}%</span>
                          </div>
                        )}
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
                  );
                })
              )}
            </div>
          </div>

          <div>
            <div className="combos-catalog-toolbar">
              <label className="combos-field-label" style={{ marginBottom: 0 }}>
                Chọn Thêm Nhanh Từ Catalog ({filteredCatalog.length})
              </label>
              <label className={`combos-mini-check ${connectedOnly ? 'is-active' : ''}`}>
                <input
                  type="checkbox"
                  checked={connectedOnly}
                  onChange={(e) => setConnectedOnly(e.target.checked)}
                />
                <span>Chỉ model đã nối acc</span>
              </label>
            </div>

            <div className="combos-catalog-filters">
              <div className="combos-search-wrap" style={{ flex: 1 }}>
                <Search size={13} className="combos-search-icon" />
                <input
                  type="text"
                  className="combos-input combos-search-input mono-text"
                  placeholder="Tìm model theo ID hoặc tên..."
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                />
              </div>

              <div className="combos-filter-pills">
                {PROVIDER_FILTERS.map((pf) => (
                  <button
                    key={pf.id}
                    type="button"
                    className={`combos-filter-pill ${providerFilter === pf.id ? 'is-active' : ''}`}
                    onClick={() => setProviderFilter(pf.id)}
                  >
                    {pf.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="combos-catalog-chips">
              {filteredCatalog.length === 0 ? (
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', padding: '6px' }}>
                  Không tìm thấy model phù hợp với bộ lọc.
                </div>
              ) : (
                filteredCatalog.map((m) => {
                  const isSelected = selectedModels.includes(m.id);
                  const connected = isCatalogModelConnected(m, providers);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={isSelected}
                      onClick={() => handleAddModel(m.id)}
                      className="combos-catalog-chip"
                      title={m.isDiscovered ? `Model động từ ${m.sourceAccount || 'Node'}` : m.name}
                    >
                      <span className={`combo-chip-dot ${connected ? 'is-ready' : 'is-offline'}`} />
                      <span>+ {m.id}</span>
                      {m.isDiscovered && (
                        <span className="combos-status-badge" style={{ padding: '0 5px' }}>
                          LIVE
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div>
            <label className="combos-field-label">Hoặc Nhập ID Model Tùy Chỉnh</label>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                type="text"
                className="combos-input mono-text"
                placeholder="Nhập ID model bất kỳ và bấm Thêm..."
                value={customModelInput}
                onChange={(e) => setCustomModelInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddModel(customModelInput);
                  }
                }}
                style={{ flex: 1 }}
              />
              <button
                type="button"
                className="combos-btn-pill secondary"
                onClick={() => handleAddModel(customModelInput)}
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
            onClick={onClose}
          >
            Hủy
          </button>
          <button
            type="submit"
            className="combos-btn-pill primary"
            disabled={isSubmitDisabled}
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
  );
}
