import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Cpu, Plus, Trash2, X, CheckCircle2, AlertTriangle, Search
} from 'lucide-react';
import ComboCard from './combos/ComboCard';
import ComboEditorModal from './combos/ComboEditorModal';

export default function CombosView() {
  const [combos, setCombos] = useState([]);
  const [catalogModels, setCatalogModels] = useState([]);
  const [providers, setProviders] = useState([]);
  const [loading, setLoading] = useState(true);

  // Toolbar Search & Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'active' | 'inactive'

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
  const [testingComboId, setTestingComboId] = useState(null);
  const [testResults, setTestResults] = useState({});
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
      if (catRes.ok) {
        const data = await catRes.json();
        setCatalogModels(Array.isArray(data) ? data : []);
      }
      if (provRes.ok) {
        const provData = await provRes.json();
        setProviders(Array.isArray(provData) ? provData : []);
      }
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchCombos();
      fetchCatalog();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchCombos, fetchCatalog]);

  const handleOpenCreate = () => {
    const liveInitial = catalogModels
      .filter((m) => {
        const id = String(m?.id || '');
        return (
          m?.isReady &&
          !/-disabled$/i.test(id) &&
          !/4[.-]6/i.test(id) &&
          !/(image|imagen|tts|audio|whisper|embedding|moderation|realtime)/i.test(id) &&
          !/^(chat_\d+|tab_|auto$|research$|chatgpt_alpha_)/i.test(id) &&
          !/(worker-agy|sonar|orchestrator-neon|-tiered)/i.test(id)
        );
      })
      .slice(0, 4)
      .map((m) => m.id);
    const initialModels = liveInitial.length > 0
      ? liveInitial
      : ['gemini-4-hydrogen-high', 'gemini-3-flash', 'gemini-2.5-flash'];
    setEditingId(null);
    setComboName('');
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

  const handleDuplicateCombo = (combo) => {
    const existingNames = new Set(combos.map((c) => c.name.toLowerCase()));
    let copyName = `${combo.name}-copy`;
    let idx = 2;
    while (existingNames.has(copyName.toLowerCase())) {
      copyName = `${combo.name}-copy-${idx}`;
      idx++;
    }
    const modelsCopy = Array.isArray(combo.models) ? [...combo.models] : [];
    setEditingId(null);
    setComboName(copyName);
    setStrategy(combo.strategy || 'fallback');
    setComboIsActive(true);
    setSelectedModels(modelsCopy);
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

  const copyComboId = (name, id) => {
    navigator.clipboard.writeText(name);
    setCopiedId(id);
    showToast(`Đã copy ID "${name}"!`);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  };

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

  const activeCombosCount = combos.filter((c) => c.is_active !== 0).length;

  return (
    <div className="combos-shell">
      {toast && (
        <div className={`combos-toast-fixed ${toast.isError ? 'is-error' : ''}`}>
          {toast.isError ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* COMPACT HEADER */}
      <div className="combos-page-header">
        <div className="combos-title-group">
          <div className="combos-title-badge">
            <Cpu size={20} />
          </div>
          <div>
            <h1 className="page-title">Combos</h1>
            <p className="page-subtitle">
              Gom chuỗi model dự phòng thành model ảo để tự động xoay tài khoản và fallback khi cạn quota.
            </p>
          </div>
        </div>

        <div className="combos-header-actions">
          <button
            type="button"
            className="combos-btn-pill primary"
            onClick={handleOpenCreate}
          >
            <Plus size={14} />
            <span>Tạo Combo Mới</span>
          </button>
        </div>
      </div>

      {/* UNIFIED SINGLE-ROW TOOLBAR (COUNT + STATUS LEGEND + SEARCH + FILTER) */}
      <div className="combos-toolbar">
        <div className="combos-toolbar-meta">
          <span className="combos-toolbar-count tnum">
            {combos.length} Combos · {activeCombosCount} Đang bật
          </span>

          <div className="combos-legend" title="Trạng thái kết nối tài khoản của từng model">
            <span className="combos-legend-item">
              <span className="combo-chip-dot is-ready" /> Sẵn sàng
            </span>
            <span className="combos-legend-item">
              <span className="combo-chip-dot is-cooldown" /> Cooldown
            </span>
            <span className="combos-legend-item">
              <span className="combo-chip-dot is-offline" /> Không khả dụng / Chưa nối
            </span>
          </div>
        </div>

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
      </div>

      {/* COMBOS LIST */}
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
            Bấm &ldquo;Tạo Combo Mới&rdquo; để khởi tạo chuỗi fallback đầu tiên của bạn.
          </p>
          <button type="button" className="combos-btn-pill primary" onClick={handleOpenCreate}>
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
              onCopy={copyComboId}
              onDuplicate={handleDuplicateCombo}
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
