import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Workflow, Plus, Minus, Search, Copy, Check, CopyPlus, Trash2,
  ChevronUp, ChevronDown, X, Eye, RefreshCw, Save, RotateCcw,
  Repeat, CheckCircle2, AlertTriangle, Lock, Play, ArrowRight, Terminal
} from 'lucide-react';
import CustomSelect from './CustomSelect';

const TARGET_LABELS = {
  antigravity: 'Antigravity',
  claude: 'Claude Code',
  codex: 'Codex'
};

const STEP_PRESETS = [
  {
    key: 'plan',
    title: 'Lập kế hoạch & phản biện',
    instruction: 'Phân tích yêu cầu, xác định scope, liệt kê file sửa đổi, thiết kế luồng dữ liệu và phản biện ngược (Devil\'s Advocate) trước khi thực hiện.',
    comboRef: 'combo-plan',
    requireApproval: true
  },
  {
    key: 'debug',
    title: 'Khoanh vùng nguyên nhân gốc (RCA)',
    instruction: 'Tái hiện lỗi, đọc log / stack trace và lần theo call stack để xác định chính xác nguyên nhân gốc rễ trước khi sửa.',
    comboRef: 'combo-plan',
    requireApproval: false
  },
  {
    key: 'design',
    title: 'Thiết kế giao diện & layout',
    instruction: 'Xác định bố cục, spacing, trạng thái responsive và component tái sử dụng theo design system.',
    comboRef: 'combo-plan',
    requireApproval: false
  },
  {
    key: 'code',
    title: 'Triển khai mã nguồn',
    instruction: 'Viết mã nguồn sạch, tái sử dụng helper có sẵn, tuân thủ kiến trúc dự án và design tokens.',
    comboRef: 'combo-code',
    requireApproval: false
  },
  {
    key: 'refactor',
    title: 'Tái cấu trúc an toàn',
    instruction: 'Chia nhỏ hàm/module gọn gàng, loại bỏ trùng lặp nhưng vẫn giữ nguyên hợp đồng API và hành vi công khai.',
    comboRef: 'combo-code',
    requireApproval: false
  },
  {
    key: 'test',
    title: 'Kiểm thử & xác minh build',
    instruction: 'Chạy linter, build và bộ test tự động liên quan; xác minh không phát sinh lỗi hay hồi quy.',
    comboRef: 'combo-test',
    requireApproval: false
  },
  {
    key: 'review',
    title: 'Thẩm định đa chiều',
    instruction: 'Thẩm định mã nguồn theo 3 góc nhìn: đúng nghiệp vụ & chức năng, kiến trúc Clean Code và bảo mật OWASP.',
    comboRef: 'combo-review',
    requireApproval: false
  },
  {
    key: 'security',
    title: 'Kiểm tra bảo mật OWASP',
    instruction: 'Rà soát xác thực, phân quyền, SQL/Command injection, rò rỉ secret và báo cáo mức độ rủi ro.',
    comboRef: 'combo-review',
    requireApproval: false
  },
  {
    key: 'verify',
    title: 'Kiểm tra trực quan trình duyệt',
    instruction: 'Mở trình duyệt thực tế để kiểm tra layout desktop/mobile, tương tác và trạng thái hiển thị không lỗi console.',
    comboRef: 'combo-test',
    requireApproval: false
  },
  {
    key: 'ask',
    title: 'Phân tích đa góc nhìn',
    instruction: 'Đánh giá bài toán và trade-off qua 4 góc nhìn chuyên gia (Systems Designer, Tech Strategist, Scalability Consultant, Risk Analyst).',
    comboRef: 'combo-ask',
    requireApproval: false
  }
];

const FLOW_TEMPLATES = [
  {
    id: 'blank',
    name: 'Trống (Tự thiết kế)',
    slug: 'custom-flow',
    description: 'Bắt đầu với bước Lập kế hoạch rồi tự thêm các bước chuẩn hoặc Skill có sẵn.',
    mode: 'standard',
    loopEnabled: false,
    maxRetries: 3,
    circuitBreakerRca: true,
    steps: [
      {
        key: 'plan',
        title: 'Lập kế hoạch & phản biện',
        instruction: 'Phân tích yêu cầu, xác định scope và danh sách file cần tác động trước khi triển khai.',
        skillRef: '',
        comboRef: 'combo-plan',
        requireApproval: false
      }
    ]
  },
  {
    id: 'ui-build',
    name: 'UI Build & Visual Check',
    slug: 'ui-build',
    description: 'Thiết kế giao diện gọn đẹp, code component và kiểm tra trực tiếp trên trình duyệt.',
    mode: 'standard',
    loopEnabled: false,
    maxRetries: 3,
    circuitBreakerRca: true,
    steps: [
      {
        key: 'design',
        title: 'Thiết kế layout & tokens',
        instruction: 'Xác định bố cục, spacing, trạng thái responsive và component tái sử dụng theo design system.',
        skillRef: '',
        comboRef: 'combo-plan',
        requireApproval: false
      },
      {
        key: 'code',
        title: 'Code UI & CSS',
        instruction: 'Triển khai component và stylesheet gọn sạch, tránh hardcode màu hay lặp logic.',
        skillRef: '',
        comboRef: 'combo-code',
        requireApproval: false
      },
      {
        key: 'verify',
        title: 'Kiểm tra lint, build & trình duyệt',
        instruction: 'Chạy lint/build và mở trình duyệt kiểm tra trực quan ở desktop và viewport nhỏ.',
        skillRef: '',
        comboRef: 'combo-test',
        requireApproval: false
      }
    ]
  },
  {
    id: 'audit',
    name: 'Code Audit & Security',
    slug: 'audit',
    description: 'Soát chất lượng code, phát hiện bug tiềm ẩn và rà lỗ hổng OWASP (Read-Only).',
    mode: 'readonly',
    loopEnabled: false,
    maxRetries: 3,
    circuitBreakerRca: false,
    steps: [
      {
        key: 'review',
        title: 'Đánh giá kiến trúc & logic',
        instruction: 'Tìm bug logic, điều kiện biên, code lặp và điểm nghẽn bảo trì; tuyệt đối không sửa file.',
        skillRef: '',
        comboRef: 'combo-review',
        requireApproval: false
      },
      {
        key: 'security',
        title: 'Kiểm tra bảo mật OWASP',
        instruction: 'Kiểm tra xác thực, phân quyền, SQL/Command injection, rò rỉ secret và báo cáo mức độ rủi ro.',
        skillRef: '',
        comboRef: 'combo-review',
        requireApproval: false
      }
    ]
  },
  {
    id: 'refactor',
    name: 'Safe Refactor Loop',
    slug: 'refactor',
    description: 'Tái cấu trúc an toàn có dừng duyệt trước khi sửa và vòng lặp test tự động.',
    mode: 'standard',
    loopEnabled: true,
    maxRetries: 2,
    circuitBreakerRca: true,
    steps: [
      {
        key: 'plan',
        title: 'Lập kế hoạch tách & giữ hành vi',
        instruction: 'Liệt kê các module cần dọn dẹp và tiêu chí giữ nguyên hợp đồng API/behavior.',
        skillRef: '',
        comboRef: 'combo-plan',
        requireApproval: true
      },
      {
        key: 'refactor',
        title: 'Tái cấu trúc mã nguồn',
        instruction: 'Thực hiện chia nhỏ hàm/module gọn gàng, không đổi hành vi công khai.',
        skillRef: '',
        comboRef: 'combo-code',
        requireApproval: false
      },
      {
        key: 'test',
        title: 'Chạy test hồi quy',
        instruction: 'Chạy lại toàn bộ test, linter và build để đảm bảo không vỡ tính năng cũ.',
        skillRef: '',
        comboRef: 'combo-test',
        requireApproval: false
      }
    ]
  }
];

function cloneWorkflow(wf) {
  if (!wf) return null;
  return {
    ...wf,
    steps: (wf.steps || []).map((s, idx) => ({
      id: s.id || `step_${idx}_${Date.now()}`,
      key: s.key || `step-${idx + 1}`,
      title: s.title || '',
      instruction: s.instruction || '',
      skillRef: s.skillRef || '',
      comboRef: s.comboRef || '',
      requireApproval: Boolean(s.requireApproval)
    }))
  };
}

function makeUniqueSlug(baseSlug, existingWorkflows) {
  const used = new Set((existingWorkflows || []).map((w) => String(w.slug || '').toLowerCase()));
  if (!used.has(baseSlug)) return baseSlug;
  let i = 2;
  while (used.has(`${baseSlug}-${i}`)) i++;
  return `${baseSlug}-${i}`;
}

export default function WorkflowView() {
  const [workflows, setWorkflows] = useState([]);
  const [syncStatus, setSyncStatus] = useState(null);
  const [combos, setCombos] = useState([]);
  const [skills, setSkills] = useState([]);

  const [selectedId, setSelectedId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [isDirty, setIsDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [backendNeedsRestart, setBackendNeedsRestart] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [syncingTarget, setSyncingTarget] = useState(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showAddStepModal, setShowAddStepModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [previewData, setPreviewData] = useState(null);
  const [previewTab, setPreviewTab] = useState('SKILL.md');
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [copiedKey, setCopiedKey] = useState(null);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((message, isError = false) => {
    setToast({ message, isError });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3500);
  }, []);

  const loadStudioData = useCallback(async (preferredId = null) => {
    try {
      setLoading(true);
      const [wfRes, combosRes, skillsRes] = await Promise.all([
        fetch(`/api/workflows?_t=${Date.now()}`, { cache: 'no-store' }),
        fetch(`/api/combos?_t=${Date.now()}`, { cache: 'no-store' }),
        fetch(`/api/skills?_t=${Date.now()}`, { cache: 'no-store' })
      ]);

      if (wfRes.status === 404) {
        setBackendNeedsRestart(true);
        setWorkflows([]);
        setDraft(null);
        return;
      }
      setBackendNeedsRestart(false);

      if (wfRes.ok) {
        const wfData = await wfRes.json();
        const list = Array.isArray(wfData.workflows) ? wfData.workflows : [];
        const status = wfData.syncStatus || null;
        setWorkflows(list);
        setSyncStatus(status);

        const targetId = preferredId || selectedId;
        const chosen = list.find((w) => w.id === targetId) || list[0] || null;
        setSelectedId(chosen?.id || null);
        setDraft(cloneWorkflow(chosen));
        setIsDirty(false);
      }

      if (combosRes.ok) {
        const combosData = await combosRes.json();
        setCombos(Array.isArray(combosData) ? combosData.filter((c) => c.is_active !== 0) : []);
      }

      if (skillsRes.ok) {
        const skillsData = await skillsRes.json();
        const skillList = Array.isArray(skillsData?.skills) ? skillsData.skills : [];
        setSkills(skillList.filter((s) => s.status === 'active' && s.id !== 'flow'));
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadStudioData();
    }, 0);
    return () => clearTimeout(timer);
    // Initial mount load only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const copyText = (text, key) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch((err) => {
        console.error(err);
      });
    }
    setCopiedKey(key);
    showToast(`Đã copy "${text}"`);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
  };

  const handleSelectWorkflow = (wf) => {
    setSelectedId(wf.id);
    setDraft(cloneWorkflow(wf));
    setIsDirty(false);
  };

  const updateDraftField = (field, value) => {
    setDraft((prev) => (prev ? { ...prev, [field]: value } : prev));
    setIsDirty(true);
  };

  const handleAddPresetStep = (preset) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextIdx = (prev.steps || []).length + 1;
      const nextStep = {
        id: `step_${Date.now()}_${nextIdx}`,
        key: preset.key,
        title: preset.title,
        instruction: preset.instruction,
        skillRef: '',
        comboRef: preset.comboRef || '',
        requireApproval: Boolean(preset.requireApproval)
      };
      return { ...prev, steps: [...(prev.steps || []), nextStep] };
    });
    setIsDirty(true);
    setShowAddStepModal(false);
  };

  const handleAddSkillStep = (skill) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextIdx = (prev.steps || []).length + 1;
      const safeKey =
        String(skill.id || '')
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 32) || `step-${nextIdx}`;
      const nextStep = {
        id: `step_${Date.now()}_${nextIdx}`,
        key: safeKey,
        title: skill.name && skill.name !== skill.id ? skill.name : skill.id,
        instruction: skill.description || `Thực hiện bước theo hướng dẫn của skill "${skill.id}".`,
        skillRef: skill.id,
        comboRef: '',
        requireApproval: false
      };
      return { ...prev, steps: [...(prev.steps || []), nextStep] };
    });
    setIsDirty(true);
    setShowAddStepModal(false);
  };

  const updateStepField = (idx, field, value) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextSteps = (prev.steps || []).map((s, i) => (i === idx ? { ...s, [field]: value } : s));
      return { ...prev, steps: nextSteps };
    });
    setIsDirty(true);
  };

  const moveStep = (idx, delta) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const list = [...(prev.steps || [])];
      const targetIdx = idx + delta;
      if (targetIdx < 0 || targetIdx >= list.length) return prev;
      const [moved] = list.splice(idx, 1);
      list.splice(targetIdx, 0, moved);
      return { ...prev, steps: list };
    });
    setIsDirty(true);
  };

  const removeStep = (idx) => {
    setDraft((prev) => {
      if (!prev || (prev.steps || []).length <= 1) return prev;
      return { ...prev, steps: prev.steps.filter((_, i) => i !== idx) };
    });
    setIsDirty(true);
  };

  const persistDraft = async (currentDraft) => {
    const res = await fetch(`/api/workflows/${currentDraft.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: currentDraft.slug,
        name: currentDraft.name,
        description: currentDraft.description,
        mode: currentDraft.mode,
        isActive: currentDraft.isActive,
        loopEnabled: currentDraft.loopEnabled,
        maxRetries: currentDraft.maxRetries,
        circuitBreakerRca: currentDraft.circuitBreakerRca,
        steps: currentDraft.steps
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Lưu flow thất bại');
    }
    return data;
  };

  const handleSaveFlow = async () => {
    if (!draft) return;
    try {
      setSaving(true);
      const data = await persistDraft(draft);
      const saved = data.workflow;
      setWorkflows((prev) => prev.map((w) => (w.id === saved.id ? saved : w)));
      if (data.syncStatus) setSyncStatus(data.syncStatus);
      setDraft(cloneWorkflow(saved));
      setIsDirty(false);
      showToast(`Đã lưu flow "/flow ${saved.slug}". Bấm "Đồng bộ /flow" để cập nhật sang IDE.`);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setSaving(false);
    }
  };

  const handleRevertDraft = () => {
    const orig = workflows.find((w) => w.id === selectedId);
    if (orig) {
      setDraft(cloneWorkflow(orig));
      setIsDirty(false);
    }
  };

  const handleCreateFromTemplate = async (tpl) => {
    try {
      const uniqueSlug = makeUniqueSlug(tpl.slug, workflows);
      const res = await fetch('/api/workflows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: uniqueSlug,
          name: tpl.name,
          description: tpl.description,
          mode: tpl.mode,
          isActive: true,
          loopEnabled: tpl.loopEnabled,
          maxRetries: tpl.maxRetries,
          circuitBreakerRca: tpl.circuitBreakerRca,
          steps: tpl.steps
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể tạo flow mới');

      const created = data.workflow;
      setWorkflows((prev) => [...prev, created]);
      if (data.syncStatus) setSyncStatus(data.syncStatus);
      setSelectedId(created.id);
      setDraft(cloneWorkflow(created));
      setIsDirty(false);
      setShowCreateModal(false);
      showToast(`Đã tạo flow "/flow ${created.slug}"!`);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const handleToggleActive = async () => {
    if (!draft) return;
    const nextActive = !draft.isActive;
    try {
      const res = await fetch(`/api/workflows/${draft.id}/toggle`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: nextActive })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể đổi trạng thái flow');
      const updated = data.workflow;
      setWorkflows((prev) => prev.map((w) => (w.id === updated.id ? updated : w)));
      if (data.syncStatus) setSyncStatus(data.syncStatus);
      setDraft((prev) => (prev ? { ...prev, isActive: updated.isActive } : prev));
      showToast(`Đã ${updated.isActive ? 'bật' : 'tắt'} "/flow ${updated.slug}".`);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const handleDuplicateFlow = async () => {
    if (!draft) return;
    try {
      const res = await fetch(`/api/workflows/${draft.id}/duplicate`, {
        method: 'POST'
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể nhân bản flow');
      const copy = data.workflow;
      setWorkflows((prev) => [...prev, copy]);
      if (data.syncStatus) setSyncStatus(data.syncStatus);
      setSelectedId(copy.id);
      setDraft(cloneWorkflow(copy));
      setIsDirty(false);
      showToast(`Đã nhân bản thành "/flow ${copy.slug}"!`);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await fetch(`/api/workflows/${deleteTarget.id}`, {
        method: 'DELETE'
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể xóa flow');
      const remaining = workflows.filter((w) => w.id !== deleteTarget.id);
      setWorkflows(remaining);
      if (data.syncStatus) setSyncStatus(data.syncStatus);
      const nextFlow = remaining[0] || null;
      setSelectedId(nextFlow?.id || null);
      setDraft(cloneWorkflow(nextFlow));
      setIsDirty(false);
      showToast(`Đã xóa flow "/flow ${deleteTarget.slug}".`);
      setDeleteTarget(null);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const handleSyncFlow = async (targetKey = null) => {
    try {
      setSyncingTarget(targetKey || 'all');
      if (isDirty && draft) {
        const savedData = await persistDraft(draft);
        const saved = savedData.workflow;
        setWorkflows((prev) => prev.map((w) => (w.id === saved.id ? saved : w)));
        setDraft(cloneWorkflow(saved));
        setIsDirty(false);
      }

      const res = await fetch('/api/workflows/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targets: targetKey ? [targetKey] : null })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Đồng bộ /flow thất bại');

      if (data.syncStatus) setSyncStatus(data.syncStatus);
      const syncedList = data.syncedTargets || (targetKey ? [targetKey] : []);
      const names = syncedList.map((k) => TARGET_LABELS[k] || k).join(', ');
      showToast(`Đã đồng bộ /flow (${data.activeFlowCount} flows) sang ${names}!`);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setSyncingTarget(null);
    }
  };

  const handleUnsyncTarget = async (targetKey) => {
    try {
      setSyncingTarget(targetKey);
      const res = await fetch('/api/workflows/unsync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: targetKey })
      });
      if (res.status === 404) {
        throw new Error('Cần khởi động lại Router (node bin/cli.js) để bật chức năng tắt đồng bộ từng app.');
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Tắt đồng bộ /flow thất bại');

      if (data.syncStatus) setSyncStatus(data.syncStatus);
      showToast(`Đã tắt đồng bộ /flow cho ${TARGET_LABELS[targetKey] || targetKey}!`);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setSyncingTarget(null);
    }
  };

  const handleTargetPillClick = (targetKey) => {
    const info = syncStatus?.targets?.[targetKey];
    const isUpToDate = Boolean(info?.installed) && Boolean(info?.inSync) && !isDirty;
    if (isUpToDate) {
      handleUnsyncTarget(targetKey);
    } else {
      handleSyncFlow(targetKey);
    }
  };

  const handleOpenPreview = async () => {
    try {
      setLoadingPreview(true);
      const res = await fetch(`/api/workflows/preview?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể tải bản xem trước /flow');
      setPreviewData(data);
      setPreviewTab('SKILL.md');
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setLoadingPreview(false);
    }
  };

  const filteredWorkflows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return workflows;
    return workflows.filter(
      (w) =>
        w.slug.toLowerCase().includes(q) ||
        w.name.toLowerCase().includes(q) ||
        (w.steps || []).some((s) => s.key.toLowerCase().includes(q))
    );
  }, [workflows, searchQuery]);

  const skillMap = useMemo(
    () => new Map(skills.map((s) => [s.id, s])),
    [skills]
  );

  const baseSkillOptions = useMemo(
    () => [
      { value: '', label: 'Không gắn Skill' },
      ...skills.map((s) => ({
        value: s.id,
        label: s.name && s.name !== s.id ? `${s.id} (${s.name})` : s.id
      }))
    ],
    [skills]
  );

  const baseComboOptions = useMemo(
    () => [
      { value: '', label: 'Mặc định theo IDE / Agent' },
      ...combos.map((c) => ({
        value: c.name,
        label: `${c.name} (${(c.models || []).length} models)`
      }))
    ],
    [combos]
  );

  const buildStepSkillOptions = (currentVal) => {
    if (currentVal && !baseSkillOptions.some((o) => o.value === currentVal)) {
      return [baseSkillOptions[0], { value: currentVal, label: currentVal }, ...baseSkillOptions.slice(1)];
    }
    return baseSkillOptions;
  };

  const buildStepComboOptions = (currentVal) => {
    if (currentVal && !baseComboOptions.some((o) => o.value === currentVal)) {
      return [baseComboOptions[0], { value: currentVal, label: currentVal }, ...baseComboOptions.slice(1)];
    }
    return baseComboOptions;
  };

  const activePreviewContent = useMemo(() => {
    if (!previewData) return '';
    if (previewTab === 'SKILL.md') return previewData.masterMarkdown || '';
    const file = (previewData.flowFiles || []).find((f) => f.filename === previewTab);
    return file?.content || '';
  }, [previewData, previewTab]);

  const activeCount = workflows.filter((w) => w.isActive).length;
  const needsSync = Boolean(syncStatus?.needsSync) || isDirty;

  return (
    <div className="combos-shell wf-shell">
      {toast && (
        <div className={`combos-toast-fixed ${toast.isError ? 'is-error' : ''}`}>
          {toast.isError ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* HEADER */}
      <div className="combos-page-header">
        <div className="combos-title-group">
          <div className="combos-title-badge">
            <Workflow size={20} />
          </div>
          <div>
            <h1 className="page-title">Workflows</h1>
            <p className="page-subtitle">
              Thiết kế nhiều luồng quy trình và đồng bộ thành 1 lệnh duy nhất <code className="combos-inline-code">/flow</code> cho AI Agent.
            </p>
          </div>
        </div>

        <div className="combos-header-actions">
          {!backendNeedsRestart && (
            <span className={`combos-status-badge ${needsSync ? 'is-peach' : ''}`}>
              {needsSync ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
              <span>{needsSync ? 'Chưa đồng bộ /flow' : `Đã đồng bộ (${activeCount} flows)`}</span>
            </span>
          )}

          <button
            type="button"
            className="combos-btn-pill secondary"
            onClick={handleOpenPreview}
            disabled={loadingPreview || backendNeedsRestart}
          >
            <Eye size={14} />
            <span>{loadingPreview ? 'Đang mở...' : 'Xem /flow'}</span>
          </button>

          <button
            type="button"
            className="combos-btn-pill primary"
            onClick={() => handleSyncFlow(null)}
            disabled={Boolean(syncingTarget) || backendNeedsRestart}
            title="Đồng bộ /flow sang tất cả ứng dụng đã cài / phát hiện"
          >
            <RefreshCw size={14} className={syncingTarget === 'all' ? 'combos-spin' : ''} />
            <span>{syncingTarget === 'all' ? 'Đang đồng bộ...' : 'Đồng bộ tất cả'}</span>
          </button>
        </div>
      </div>

      {/* SYNC TARGET BAR */}
      {!backendNeedsRestart && (
        <div className="wf-sync-bar">
          <div className="wf-sync-targets">
            <span className="wf-sync-label">Đồng bộ nhanh:</span>
            {Object.keys(TARGET_LABELS).map((key) => {
              const info = syncStatus?.targets?.[key];
              const isBusy = syncingTarget === key;
              const isInstalled = Boolean(info?.installed);
              const isUpToDate = isInstalled && Boolean(info?.inSync) && !isDirty;
              const isStale = isInstalled && (!info?.inSync || isDirty);
              const stateClass = isUpToDate ? 'is-synced' : isStale ? 'is-stale' : '';
              const titleText = isUpToDate
                ? `Đã đồng bộ /flow cho ${TARGET_LABELS[key]} • Bấm lại để tắt đồng bộ`
                : isStale
                  ? `Có thay đổi chưa đồng bộ • Bấm để cập nhật /flow cho ${TARGET_LABELS[key]}`
                  : `Chưa đồng bộ cho ${TARGET_LABELS[key]} • Bấm để bật đồng bộ /flow`;

              return (
                <button
                  key={key}
                  type="button"
                  className={`wf-target-pill ${stateClass}`}
                  onClick={() => handleTargetPillClick(key)}
                  disabled={Boolean(syncingTarget)}
                  aria-pressed={isInstalled}
                  title={titleText}
                >
                  {isBusy ? (
                    <>
                      <RefreshCw size={12} className="combos-spin" />
                      <span>{isUpToDate ? 'Đang tắt...' : 'Đang đồng bộ...'}</span>
                    </>
                  ) : isUpToDate ? (
                    <>
                      <Check size={12} />
                      <span>{TARGET_LABELS[key]}</span>
                    </>
                  ) : isStale ? (
                    <>
                      <RefreshCw size={12} />
                      <span>{TARGET_LABELS[key]} · Cập nhật</span>
                    </>
                  ) : (
                    <>
                      <span className="wf-target-dot" />
                      <span>{TARGET_LABELS[key]}</span>
                    </>
                  )}
                </button>
              );
            })}
          </div>

          <div className="wf-sync-hint">
            <span>Gọi theo flow:</span>
            <code className="combos-inline-code">/flow &lt;tên&gt; ...</code>
            <span>hoặc ghép bước:</span>
            <code className="combos-inline-code">/flow plan code test ...</code>
          </div>
        </div>
      )}

      {/* BODY */}
      {backendNeedsRestart ? (
        <div className="wf-restart-banner">
          <AlertTriangle size={20} style={{ flexShrink: 0 }} />
          <div>
            <strong>Server đang chạy bản cũ chưa có API Multi-Flow.</strong>{' '}
            Hãy khởi động lại Router (<code className="combos-inline-code">node bin/cli.js</code>) rồi F5 lại trang này.
          </div>
        </div>
      ) : loading ? (
        <div style={{ textAlign: 'center', padding: 'var(--space-6)', fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
          Đang tải danh sách Workflows...
        </div>
      ) : (
        <div className="wf-studio-grid">
          {/* LEFT PANE: FLOW LIST */}
          <div className="wf-list-pane">
            <div className="wf-list-toolbar">
              <div className="wf-search-wrap">
                <Search size={13} className="wf-search-icon" />
                <input
                  type="text"
                  className="wf-search-input"
                  placeholder="Tìm flow hoặc mã bước..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              <button
                type="button"
                className="combos-btn-pill primary is-sm"
                onClick={() => setShowCreateModal(true)}
              >
                <Plus size={14} />
                <span>Tạo Flow</span>
              </button>
            </div>

            <div className="wf-list-stack">
              {filteredWorkflows.length === 0 ? (
                <div className="combos-empty-box" style={{ padding: 'var(--space-4)' }}>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                    Không tìm thấy flow phù hợp.
                  </div>
                </div>
              ) : (
                filteredWorkflows.map((wf) => {
                  const isActiveItem = wf.id === selectedId;
                  const chainPreview = (wf.steps || []).map((s) => s.key).join(' → ');
                  return (
                    <button
                      key={wf.id}
                      type="button"
                      className={`wf-flow-item ${isActiveItem ? 'is-active' : ''} ${wf.mode === 'readonly' ? 'is-readonly' : ''} ${!wf.isActive ? 'is-disabled' : ''}`}
                      onClick={() => handleSelectWorkflow(wf)}
                    >
                      <div className="wf-flow-item-top">
                        <span className="wf-flow-slug">/flow {wf.slug}</span>
                        <span className="wf-flow-badges">
                          {!wf.isActive && <span className="wf-micro-tag">Tắt</span>}
                          {wf.mode === 'readonly' && <span className="wf-micro-tag is-ro">RO</span>}
                          <span className="wf-micro-tag tnum">{(wf.steps || []).length} bước</span>
                        </span>
                      </div>
                      <div className="wf-flow-name">{wf.name}</div>
                      <div className="wf-flow-chain" title={chainPreview}>{chainPreview}</div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="wf-syntax-card">
              <div className="wf-syntax-title">
                <Terminal size={12} />
                <span>Cách gọi nhanh trong Chat</span>
              </div>

              <div className="wf-syntax-row">
                <code className="wf-syntax-code">/flow {draft?.slug || 'todo'} ...</code>
                <button
                  type="button"
                  className={`wf-syntax-copy ${copiedKey === 'syntax-named' ? 'is-copied' : ''}`}
                  onClick={() => copyText(`/flow ${draft?.slug || 'todo'} `, 'syntax-named')}
                  title="Copy lệnh gọi flow này"
                >
                  {copiedKey === 'syntax-named' ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </div>

              <div className="wf-syntax-row">
                <code className="wf-syntax-code">/flow plan code test ...</code>
                <button
                  type="button"
                  className={`wf-syntax-copy ${copiedKey === 'syntax-adhoc' ? 'is-copied' : ''}`}
                  onClick={() => copyText('/flow plan code test ', 'syntax-adhoc')}
                  title="Copy ví dụ ghép bước nóng"
                >
                  {copiedKey === 'syntax-adhoc' ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </div>
            </div>
          </div>

          {/* RIGHT PANE: SELECTED FLOW EDITOR */}
          {draft ? (
            <div className={`wf-editor-card ${draft.mode === 'readonly' ? 'is-readonly' : ''}`}>
              <div className="wf-editor-top">
                <div className="wf-editor-title-wrap">
                  <span className="combos-status-badge is-muted tnum">
                    {(draft.steps || []).length} bước
                  </span>
                  {isDirty && (
                    <span className="combos-status-badge is-peach">
                      <AlertTriangle size={12} /> Chưa lưu
                    </span>
                  )}
                </div>

                <div className="wf-editor-actions">
                  <label
                    className="fleet-switch"
                    title={draft.isActive ? 'Đang bật trong /flow (bấm để tắt)' : 'Đang tắt khỏi /flow (bấm để bật)'}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(draft.isActive)}
                      onChange={handleToggleActive}
                    />
                    <span className="fleet-slider"></span>
                  </label>

                  <button
                    type="button"
                    className="wf-icon-btn"
                    onClick={handleDuplicateFlow}
                    title="Nhân bản flow này"
                  >
                    <CopyPlus size={13} />
                    <span>Nhân bản</span>
                  </button>

                  <button
                    type="button"
                    className="wf-icon-btn is-danger"
                    onClick={() => setDeleteTarget(draft)}
                    disabled={workflows.length <= 1}
                    title={workflows.length <= 1 ? 'Cần giữ lại ít nhất 1 flow' : 'Xóa flow này'}
                  >
                    <Trash2 size={13} />
                    <span>Xóa</span>
                  </button>

                  {isDirty && (
                    <button
                      type="button"
                      className="combos-btn-pill secondary is-sm"
                      onClick={handleRevertDraft}
                      disabled={saving}
                    >
                      <RotateCcw size={13} />
                      <span>Hoàn tác</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="combos-btn-pill primary is-sm"
                    onClick={handleSaveFlow}
                    disabled={saving || !isDirty}
                  >
                    <Save size={13} />
                    <span>{saving ? 'Đang lưu...' : 'Lưu Flow'}</span>
                  </button>
                </div>
              </div>

              {/* NAME + SLUG */}
              <div className="wf-identity-grid">
                <div className="wf-field-group">
                  <label className="wf-field-label" htmlFor="wf-name-input">Tên Flow</label>
                  <input
                    id="wf-name-input"
                    type="text"
                    className="wf-text-input"
                    value={draft.name}
                    onChange={(e) => updateDraftField('name', e.target.value)}
                    placeholder="Ví dụ: UI Build & Verify"
                  />
                </div>

                <div className="wf-field-group">
                  <label className="wf-field-label" htmlFor="wf-slug-input">Lệnh kích hoạt</label>
                  <div className="wf-slug-wrap">
                    <span className="wf-slug-prefix">/flow</span>
                    <input
                      id="wf-slug-input"
                      type="text"
                      className="wf-slug-input"
                      value={draft.slug}
                      onChange={(e) => updateDraftField('slug', e.target.value)}
                      placeholder="ui-build"
                    />
                    <button
                      type="button"
                      className={`wf-combo-copy-btn ${copiedKey === 'slug-copy' ? 'is-copied' : ''}`}
                      onClick={() => copyText(`/flow ${draft.slug}`, 'slug-copy')}
                      title="Copy lệnh /flow"
                    >
                      {copiedKey === 'slug-copy' ? <Check size={11} /> : <Copy size={11} />}
                      <span>{copiedKey === 'slug-copy' ? 'Đã copy' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* DESCRIPTION + MODE */}
              <div className="wf-meta-grid">
                <div className="wf-field-group">
                  <label className="wf-field-label" htmlFor="wf-desc-input">Mô tả ngắn</label>
                  <input
                    id="wf-desc-input"
                    type="text"
                    className="wf-text-input"
                    style={{ fontWeight: 500, fontSize: 'var(--text-xs)' }}
                    value={draft.description}
                    onChange={(e) => updateDraftField('description', e.target.value)}
                    placeholder="Flow này dùng khi nào?"
                  />
                </div>

                <div className="wf-field-group">
                  <span className="wf-field-label">Chế độ thực thi</span>
                  <div className="wf-segmented" role="group" aria-label="Chế độ thực thi">
                    <button
                      type="button"
                      className={`wf-seg-btn ${draft.mode !== 'readonly' ? 'is-active' : ''}`}
                      onClick={() => updateDraftField('mode', 'standard')}
                    >
                      <Play size={12} />
                      <span>Thực thi</span>
                    </button>
                    <button
                      type="button"
                      className={`wf-seg-btn is-readonly ${draft.mode === 'readonly' ? 'is-active' : ''}`}
                      onClick={() => updateDraftField('mode', 'readonly')}
                    >
                      <Lock size={12} />
                      <span>Read-Only</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* LIVE FLOW STRIP */}
              <div className="wf-live-strip" aria-label="Xem trước luồng bước">
                {(draft.steps || []).map((step, idx) => (
                  <React.Fragment key={step.id || idx}>
                    <span className="wf-live-pill">
                      <span className="tnum" style={{ color: 'var(--ink-muted)' }}>0{idx + 1}</span>
                      <span>{step.key || `step-${idx + 1}`}</span>
                    </span>
                    {step.requireApproval && (
                      <span className="wf-live-gate">Dừng duyệt</span>
                    )}
                    {idx < (draft.steps || []).length - 1 && (
                      <ArrowRight size={13} className="wf-live-arrow" />
                    )}
                  </React.Fragment>
                ))}

                {draft.loopEnabled && draft.mode !== 'readonly' && (
                  <span className="wf-live-loop tnum">
                    <Repeat size={12} />
                    <span>
                      Tối đa {draft.maxRetries} lần
                      {draft.circuitBreakerRca ? ` · RCA lần ${Number(draft.maxRetries || 3) + 1}` : ''}
                    </span>
                  </span>
                )}
              </div>

              {/* STEPS BUILDER */}
              <div className="wf-steps-section">
                <div className="wf-steps-head">
                  <span className="wf-field-label">Chuỗi các bước ({(draft.steps || []).length})</span>
                  <button
                    type="button"
                    className="combos-btn-pill secondary is-sm"
                    onClick={() => setShowAddStepModal(true)}
                  >
                    <Plus size={13} />
                    <span>Thêm bước</span>
                  </button>
                </div>

                <div className="wf-steps-list">
                  {(draft.steps || []).map((step, idx) => {
                    const stepDesc = step.instruction || skillMap.get(step.skillRef)?.description || '';

                    return (
                      <div key={step.id || idx} className="wf-step-card">
                        <div className="wf-step-card-head">
                          <span className="wf-step-rank tnum">#{idx + 1}</span>

                          <span className="wf-step-key-tag" title="Mã bước ghép nóng (/flow a b c)">
                            {step.key}
                          </span>

                          <span className="wf-step-title-text">{step.title}</span>

                          <button
                            type="button"
                            className={`wf-approval-toggle ${step.requireApproval ? 'is-on' : ''}`}
                            aria-pressed={Boolean(step.requireApproval)}
                            onClick={() => updateStepField(idx, 'requireApproval', !step.requireApproval)}
                            title="Dừng chờ người dùng xác nhận sau bước này"
                          >
                            {step.requireApproval ? 'Dừng duyệt: Bật' : 'Dừng duyệt'}
                          </button>

                          <div className="wf-step-actions">
                            <button
                              type="button"
                              className="wf-row-icon-btn"
                              onClick={() => moveStep(idx, -1)}
                              disabled={idx === 0}
                              title="Đưa bước lên trước"
                              aria-label={`Đưa bước ${idx + 1} lên`}
                            >
                              <ChevronUp size={14} />
                            </button>
                            <button
                              type="button"
                              className="wf-row-icon-btn"
                              onClick={() => moveStep(idx, 1)}
                              disabled={idx === draft.steps.length - 1}
                              title="Đưa bước xuống sau"
                              aria-label={`Đưa bước ${idx + 1} xuống`}
                            >
                              <ChevronDown size={14} />
                            </button>
                            <button
                              type="button"
                              className="wf-row-icon-btn is-danger"
                              onClick={() => removeStep(idx)}
                              disabled={draft.steps.length <= 1}
                              title="Xóa bước này"
                              aria-label={`Xóa bước ${idx + 1}`}
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </div>

                        {stepDesc && <p className="wf-step-desc-text">{stepDesc}</p>}

                        <div className="wf-step-attach-grid">
                          <div className="wf-attach-field">
                            <span className="wf-attach-label">Skill gợi ý (tùy chọn)</span>
                            <CustomSelect
                              size="sm"
                              ariaLabel={`Skill gợi ý bước ${idx + 1}`}
                              value={step.skillRef || ''}
                              onChange={(val) => updateStepField(idx, 'skillRef', val)}
                              options={buildStepSkillOptions(step.skillRef)}
                            />
                          </div>

                          <div className="wf-attach-field">
                            <span className="wf-attach-label">Combo ưu tiên (tùy chọn)</span>
                            <CustomSelect
                              size="sm"
                              className="mono-text"
                              ariaLabel={`Combo ưu tiên bước ${idx + 1}`}
                              value={step.comboRef || ''}
                              onChange={(val) => updateStepField(idx, 'comboRef', val)}
                              options={buildStepComboOptions(step.comboRef)}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* LOOP & CIRCUIT BREAKER */}
              {draft.mode !== 'readonly' && (
                <div className="wf-loop-bar">
                  <div className="wf-loop-group">
                    <Repeat size={14} />
                    <span>Vòng lặp tự sửa lỗi</span>
                    <label className="fleet-switch" title="Bật/tắt vòng lặp tự sửa khi test/review lỗi">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.loopEnabled)}
                        onChange={(e) => updateDraftField('loopEnabled', e.target.checked)}
                      />
                      <span className="fleet-slider"></span>
                    </label>
                  </div>

                  {draft.loopEnabled && (
                    <div className="wf-loop-group">
                      <span>Lặp tối đa</span>

                      <div className="wf-stepper" role="group" aria-label="Số lần lặp tối đa">
                        <button
                          type="button"
                          className="wf-stepper-btn"
                          onClick={() => updateDraftField('maxRetries', Math.max(1, (draft.maxRetries || 3) - 1))}
                          disabled={(draft.maxRetries || 3) <= 1}
                          aria-label="Giảm số lần lặp"
                          title="Giảm số lần lặp"
                        >
                          <Minus size={12} />
                        </button>
                        <span className="wf-stepper-val tnum">{draft.maxRetries || 3}</span>
                        <button
                          type="button"
                          className="wf-stepper-btn"
                          onClick={() => updateDraftField('maxRetries', Math.min(5, (draft.maxRetries || 3) + 1))}
                          disabled={(draft.maxRetries || 3) >= 5}
                          aria-label="Tăng số lần lặp"
                          title="Tăng số lần lặp"
                        >
                          <Plus size={12} />
                        </button>
                      </div>

                      <span>lần</span>

                      <button
                        type="button"
                        className={`wf-rca-toggle ${draft.circuitBreakerRca ? 'is-on' : ''}`}
                        aria-pressed={Boolean(draft.circuitBreakerRca)}
                        onClick={() => updateDraftField('circuitBreakerRca', !draft.circuitBreakerRca)}
                        title="Tự động ngắt mạch và báo cáo nguyên nhân gốc (RCA) khi vượt quá số lần lặp"
                      >
                        {draft.circuitBreakerRca ? <Check size={12} /> : <span className="wf-target-dot" />}
                        <span className="tnum">Ngắt mạch &amp; RCA ở lần {(draft.maxRetries || 3) + 1}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="combos-empty-box">
              <Workflow size={30} style={{ marginBottom: 'var(--space-2)' }} />
              <div style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: '4px' }}>
                Chưa có flow nào được chọn
              </div>
              <button
                type="button"
                className="combos-btn-pill primary"
                onClick={() => setShowCreateModal(true)}
              >
                <Plus size={14} />
                <span>Tạo Flow Đầu Tiên</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* ADD STEP MODAL */}
      {showAddStepModal && (
        <div
          className="combos-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAddStepModal(false);
          }}
        >
          <div className="combos-modal-card" style={{ maxWidth: '680px' }}>
            <div className="combos-modal-head">
              <h3 className="combos-modal-title">Thêm Bước Vào Flow</h3>
              <button
                type="button"
                className="combos-btn-pill secondary is-sm"
                onClick={() => setShowAddStepModal(false)}
                aria-label="Đóng"
              >
                <X size={14} />
              </button>
            </div>

            <div className="combos-modal-body">
              <div>
                <div className="wf-field-label" style={{ marginBottom: '8px' }}>Chọn bước chuẩn</div>
                <div className="wf-step-picker-grid">
                  {STEP_PRESETS.map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      className="wf-template-card"
                      onClick={() => handleAddPresetStep(preset)}
                    >
                      <div className="wf-template-title">
                        <span>{preset.title}</span>
                        <span className="wf-micro-tag">{preset.key}</span>
                      </div>
                      <div className="wf-template-desc">{preset.instruction}</div>
                    </button>
                  ))}
                </div>
              </div>

              {skills.length > 0 && (
                <div>
                  <div className="wf-field-label" style={{ marginBottom: '8px' }}>
                    Hoặc thêm trực tiếp từ Skill đã cài
                  </div>
                  <div className="wf-skill-pick-wrap">
                    {skills.map((skill) => (
                      <button
                        key={skill.id}
                        type="button"
                        className="wf-skill-pick-btn"
                        onClick={() => handleAddSkillStep(skill)}
                        title={skill.description || skill.name || skill.id}
                      >
                        <Plus size={12} />
                        <span>{skill.id}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* CREATE FLOW MODAL */}
      {showCreateModal && (
        <div
          className="combos-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCreateModal(false);
          }}
        >
          <div className="combos-modal-card">
            <div className="combos-modal-head">
              <h3 className="combos-modal-title">Tạo Flow Mới Từ Mẫu</h3>
              <button
                type="button"
                className="combos-btn-pill secondary is-sm"
                onClick={() => setShowCreateModal(false)}
                aria-label="Đóng"
              >
                <X size={14} />
              </button>
            </div>

            <div className="combos-modal-body">
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                Chọn 1 mẫu khởi đầu — bạn có thể sửa lại tên, lệnh <code className="combos-inline-code">/flow</code> và thêm/bớt các bước ngay sau khi tạo.
              </p>

              <div className="wf-template-grid">
                {FLOW_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className="wf-template-card"
                    onClick={() => handleCreateFromTemplate(tpl)}
                  >
                    <div className="wf-template-title">
                      <span>{tpl.name}</span>
                      <span className="wf-micro-tag">/flow {tpl.slug}</span>
                    </div>
                    <div className="wf-template-desc">{tpl.description}</div>
                    <div className="wf-template-chain">
                      {tpl.steps.map((s) => s.key).join(' → ')}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PREVIEW /flow SKILL MODAL */}
      {previewData && (
        <div
          className="combos-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewData(null);
          }}
        >
          <div className="combos-modal-card" style={{ maxWidth: '780px' }}>
            <div className="combos-modal-head">
              <div>
                <h3 className="combos-modal-title">Xem Trước Skill /flow</h3>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', marginTop: '2px' }}>
                  Bao gồm 1 file chính <code className="combos-inline-code">SKILL.md</code> và {previewData.activeCount} file flow đang bật.
                </div>
              </div>
              <button
                type="button"
                className="combos-btn-pill secondary is-sm"
                onClick={() => setPreviewData(null)}
                aria-label="Đóng"
              >
                <X size={14} />
              </button>
            </div>

            <div className="combos-modal-body">
              <div className="wf-preview-tabs">
                <button
                  type="button"
                  className={`wf-preview-tab ${previewTab === 'SKILL.md' ? 'is-active' : ''}`}
                  onClick={() => setPreviewTab('SKILL.md')}
                >
                  SKILL.md
                </button>
                {(previewData.flowFiles || []).map((file) => (
                  <button
                    key={file.filename}
                    type="button"
                    className={`wf-preview-tab ${previewTab === file.filename ? 'is-active' : ''}`}
                    onClick={() => setPreviewTab(file.filename)}
                  >
                    {file.filename}
                  </button>
                ))}
              </div>

              <pre className="wf-preview-pre">{activePreviewContent}</pre>
            </div>

            <div className="combos-modal-foot">
              <button
                type="button"
                className="combos-btn-pill secondary"
                onClick={() => copyText(activePreviewContent, 'preview-copy')}
              >
                {copiedKey === 'preview-copy' ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedKey === 'preview-copy' ? 'Đã copy' : 'Copy nội dung'}</span>
              </button>
              <button
                type="button"
                className="combos-btn-pill primary"
                onClick={() => setPreviewData(null)}
              >
                <span>Đóng</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div
          className="combos-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeleteTarget(null);
          }}
        >
          <div className="combos-modal-card is-compact">
            <div className="combos-modal-head">
              <h3 className="combos-modal-title">Xác Nhận Xóa Flow</h3>
              <button
                type="button"
                className="combos-btn-pill secondary is-sm"
                onClick={() => setDeleteTarget(null)}
                aria-label="Đóng"
              >
                <X size={14} />
              </button>
            </div>

            <div className="combos-modal-body">
              <p style={{ fontSize: 'var(--text-sm)', lineHeight: 'var(--leading-normal)' }}>
                Bạn có chắc muốn xóa flow <code className="combos-inline-code">/flow {deleteTarget.slug}</code> ({deleteTarget.name})?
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
                onClick={handleConfirmDelete}
              >
                <Trash2 size={14} />
                <span>Xóa Flow</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
