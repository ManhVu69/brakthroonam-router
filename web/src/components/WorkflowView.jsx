import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Workflow, Plus, Minus, Search, Copy, Check, CopyPlus, Trash2,
  ChevronUp, ChevronDown, X, Eye, RefreshCw, Save, RotateCcw,
  Repeat, CheckCircle2, AlertTriangle, Lock, Play, ArrowRight, Terminal,
  Cpu, Download, Upload
} from 'lucide-react';
import CustomSelect from './CustomSelect';

const TARGET_LABELS = {
  antigravity: 'Antigravity',
  claude: 'Claude Code',
  codex: 'Codex'
};

const AUTOSYNC_STORAGE_KEY = 'ai_router_flow_autosync';
const STEP_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

const SUBAGENT_MODEL_OPTIONS = [
  { value: 'inherit', label: 'inherit (Theo model chính)' },
  { value: 'pro', label: 'pro (Phân tích sâu)' },
  { value: 'flash', label: 'flash (Nhanh & cân bằng)' },
  { value: 'flash_lite', label: 'flash_lite (Nhẹ tối đa)' }
];

const DEFAULT_CUSTOM_STEP_FORM = {
  key: '',
  title: '',
  instruction: '',
  outputContract: '',
  comboRef: 'combo-code',
  requireApproval: false,
  runAsSubagent: false,
  subagentModel: 'inherit'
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
      outputContract: s.outputContract || '',
      skillRef: s.skillRef || '',
      comboRef: s.comboRef || '',
      requireApproval: Boolean(s.requireApproval),
      runAsSubagent: Boolean(s.runAsSubagent),
      subagentModel: s.subagentModel || 'inherit'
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
  const [autoSyncOnSave, setAutoSyncOnSave] = useState(() => {
    try {
      return localStorage.getItem(AUTOSYNC_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showAddStepModal, setShowAddStepModal] = useState(false);
  const [addStepTab, setAddStepTab] = useState('presets');
  const [customStepForm, setCustomStepForm] = useState({ ...DEFAULT_CUSTOM_STEP_FORM });
  const [customStepError, setCustomStepError] = useState('');

  const [showSimModal, setShowSimModal] = useState(false);
  const [simInput, setSimInput] = useState('/flow todo Xây dựng tính năng đăng nhập OAuth');
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState(null);

  const [showImportModal, setShowImportModal] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');
  const [importMode, setImportMode] = useState('merge');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');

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
        outputContract: preset.outputContract || '',
        skillRef: '',
        comboRef: preset.comboRef || '',
        requireApproval: Boolean(preset.requireApproval),
        runAsSubagent: Boolean(preset.runAsSubagent),
        subagentModel: preset.subagentModel || 'inherit'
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
        outputContract: '',
        skillRef: skill.id,
        comboRef: '',
        requireApproval: false,
        runAsSubagent: false,
        subagentModel: 'inherit'
      };
      return { ...prev, steps: [...(prev.steps || []), nextStep] };
    });
    setIsDirty(true);
    setShowAddStepModal(false);
  };

  const handleAddCustomStep = (e) => {
    e.preventDefault();
    const cleanKey = String(customStepForm.key || '')
      .trim()
      .toLowerCase()
      .replace(/[\s]+/g, '-');
    const cleanTitle = String(customStepForm.title || '').trim();
    if (!cleanKey || !STEP_KEY_RE.test(cleanKey)) {
      setCustomStepError('Mã bước chỉ dùng chữ thường, số, dấu _ hoặc - (ví dụ: benchmark).');
      return;
    }
    if (!cleanTitle) {
      setCustomStepError('Tên bước không được để trống.');
      return;
    }

    setDraft((prev) => {
      if (!prev) return prev;
      const nextIdx = (prev.steps || []).length + 1;
      const nextStep = {
        id: `step_${Date.now()}_${nextIdx}`,
        key: cleanKey,
        title: cleanTitle,
        instruction: String(customStepForm.instruction || '').trim() || `Thực hiện bước "${cleanTitle}".`,
        outputContract: String(customStepForm.outputContract || '').trim(),
        skillRef: '',
        comboRef: customStepForm.comboRef || '',
        requireApproval: Boolean(customStepForm.requireApproval),
        runAsSubagent: Boolean(customStepForm.runAsSubagent),
        subagentModel: customStepForm.subagentModel || 'inherit'
      };
      return { ...prev, steps: [...(prev.steps || []), nextStep] };
    });
    setIsDirty(true);
    setCustomStepForm({ ...DEFAULT_CUSTOM_STEP_FORM });
    setCustomStepError('');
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

  const persistDraft = async (currentDraft, forceAutoSync = null) => {
    const useAutoSync = forceAutoSync !== null ? forceAutoSync : autoSyncOnSave;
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
        steps: currentDraft.steps,
        autoSync: useAutoSync
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Lưu flow thất bại');
    }
    return data;
  };

  const formatAutoSyncSuffix = (data) => {
    if (!data?.autoSync?.synced || !data.autoSync.targets?.length) return '';
    const labels = data.autoSync.targets.map((k) => TARGET_LABELS[k] || k).join(', ');
    return ` & tự đồng bộ sang ${labels}`;
  };

  const handleToggleAutoSync = () => {
    const next = !autoSyncOnSave;
    setAutoSyncOnSave(next);
    try {
      localStorage.setItem(AUTOSYNC_STORAGE_KEY, next ? '1' : '0');
    } catch {}
    showToast(
      next
        ? 'Đã bật "Tự đồng bộ khi lưu" cho các IDE đang kết nối.'
        : 'Đã tắt "Tự đồng bộ khi lưu".'
    );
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
      const autoMsg = formatAutoSyncSuffix(data);
      showToast(
        autoMsg
          ? `Đã lưu flow "/flow ${saved.slug}"${autoMsg}!`
          : `Đã lưu flow "/flow ${saved.slug}". Bấm app mục tiêu hoặc "Đồng bộ tất cả" để cập nhật sang IDE.`
      );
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
          steps: tpl.steps,
          autoSync: autoSyncOnSave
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
      showToast(`Đã tạo flow "/flow ${created.slug}"${formatAutoSyncSuffix(data)}!`);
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
        body: JSON.stringify({ isActive: nextActive, autoSync: autoSyncOnSave })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể đổi trạng thái flow');
      const updated = data.workflow;
      setWorkflows((prev) => prev.map((w) => (w.id === updated.id ? updated : w)));
      if (data.syncStatus) setSyncStatus(data.syncStatus);
      setDraft((prev) => (prev ? { ...prev, isActive: updated.isActive } : prev));
      showToast(`Đã ${updated.isActive ? 'bật' : 'tắt'} "/flow ${updated.slug}"${formatAutoSyncSuffix(data)}.`);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const handleDuplicateFlow = async () => {
    if (!draft) return;
    try {
      const res = await fetch(`/api/workflows/${draft.id}/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoSync: autoSyncOnSave })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể nhân bản flow');
      const copy = data.workflow;
      setWorkflows((prev) => [...prev, copy]);
      if (data.syncStatus) setSyncStatus(data.syncStatus);
      setSelectedId(copy.id);
      setDraft(cloneWorkflow(copy));
      setIsDirty(false);
      showToast(`Đã nhân bản thành "/flow ${copy.slug}"${formatAutoSyncSuffix(data)}!`);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await fetch(`/api/workflows/${deleteTarget.id}?autoSync=${autoSyncOnSave ? '1' : '0'}`, {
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
      showToast(`Đã xóa flow "/flow ${deleteTarget.slug}"${formatAutoSyncSuffix(data)}.`);
      setDeleteTarget(null);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const handleSyncFlow = async (targetKey = null) => {
    try {
      setSyncingTarget(targetKey || 'all');
      if (isDirty && draft) {
        const savedData = await persistDraft(draft, false);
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

  const handleRunSimulate = async (e = null, overrideCmd = null) => {
    if (e && e.preventDefault) e.preventDefault();
    const targetCmd = String(overrideCmd !== null ? overrideCmd : simInput).trim();
    if (overrideCmd !== null) {
      setSimInput(overrideCmd);
    }
    try {
      setSimLoading(true);
      const res = await fetch('/api/workflows/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: targetCmd, allowLegacy: true })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể phân giải lệnh /flow');
      setSimResult(data);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setSimLoading(false);
    }
  };

  const handleOpenSimModal = () => {
    const initialCmd = `/flow ${draft?.slug || 'todo'} Xây dựng tính năng đăng nhập OAuth`;
    setSimInput(initialCmd);
    setSimResult(null);
    setShowSimModal(true);
    handleRunSimulate(null, initialCmd);
  };

  const handleExportFlows = async () => {
    try {
      const res = await fetch(`/api/workflows/export?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể export danh sách flows');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `brakthroonam-flows-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast(`Đã xuất ${data.count ?? data.workflows?.length ?? 0} flows ra file JSON!`);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  const handleImportFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportJsonText(String(reader.result || ''));
      setImportError('');
    };
    reader.readAsText(file, 'utf8');
  };

  const handleImportSubmit = async (e) => {
    e.preventDefault();
    setImportError('');
    let parsed;
    try {
      parsed = JSON.parse(importJsonText);
    } catch {
      setImportError('Nội dung không phải JSON hợp lệ. Hãy kiểm tra lại dấu ngoặc và dấu phẩy.');
      return;
    }

    const bodyPayload = Array.isArray(parsed)
      ? { workflows: parsed, mode: importMode, autoSync: autoSyncOnSave }
      : { ...(parsed || {}), mode: importMode, autoSync: autoSyncOnSave };

    try {
      setImporting(true);
      const res = await fetch('/api/workflows/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Import flows thất bại');

      const nextList = Array.isArray(data.workflows) ? data.workflows : [];
      setWorkflows(nextList);
      if (data.syncStatus) setSyncStatus(data.syncStatus);
      const chosen = nextList.find((w) => w.id === selectedId) || nextList[0] || null;
      setSelectedId(chosen?.id || null);
      setDraft(cloneWorkflow(chosen));
      setIsDirty(false);
      setShowImportModal(false);
      setImportJsonText('');
      showToast(
        `Đã import JSON: thêm ${data.created}, cập nhật ${data.updated}, bỏ qua ${data.skipped}${formatAutoSyncSuffix(data)}!`
      );
    } catch (err) {
      setImportError(err.message);
    } finally {
      setImporting(false);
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
            className="combos-btn-pill secondary is-sm"
            onClick={handleExportFlows}
            disabled={backendNeedsRestart}
            title="Xuất toàn bộ flows ra file JSON"
          >
            <Download size={13} />
            <span>Export</span>
          </button>

          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={() => {
              setImportError('');
              setShowImportModal(true);
            }}
            disabled={backendNeedsRestart}
            title="Nhập flows từ JSON"
          >
            <Upload size={13} />
            <span>Import</span>
          </button>

          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={handleOpenSimModal}
            disabled={backendNeedsRestart}
            title="Kiểm tra cách lệnh /flow được phân giải"
          >
            <Terminal size={13} />
            <span>Thử /flow</span>
          </button>

          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={handleOpenPreview}
            disabled={loadingPreview || backendNeedsRestart}
          >
            <Eye size={13} />
            <span>{loadingPreview ? 'Đang mở...' : 'Xem /flow'}</span>
          </button>

          <button
            type="button"
            className="combos-btn-pill primary is-sm"
            onClick={() => handleSyncFlow(null)}
            disabled={Boolean(syncingTarget) || backendNeedsRestart}
            title="Đồng bộ /flow sang tất cả ứng dụng đã cài / phát hiện"
          >
            <RefreshCw size={13} className={syncingTarget === 'all' ? 'combos-spin' : ''} />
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
            <button
              type="button"
              className={`wf-autosync-toggle ${autoSyncOnSave ? 'is-on' : ''}`}
              aria-pressed={autoSyncOnSave}
              onClick={handleToggleAutoSync}
              title="Tự động ghi lại file /flow sang các app đang kết nối mỗi khi Lưu Flow"
            >
              {autoSyncOnSave ? <Check size={12} /> : <RefreshCw size={12} />}
              <span>Tự đồng bộ khi lưu: {autoSyncOnSave ? 'Bật' : 'Tắt'}</span>
            </button>
            <span>Gọi:</span>
            <code className="combos-inline-code">/flow &lt;tên&gt; ...</code>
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
                    {step.runAsSubagent && (
                      <span className="wf-live-sub" title={`Subagent (${step.subagentModel || 'inherit'})`}>
                        Sub
                      </span>
                    )}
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
                    onClick={() => {
                      setAddStepTab('presets');
                      setCustomStepError('');
                      setShowAddStepModal(true);
                    }}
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
                            className={`wf-subagent-toggle ${step.runAsSubagent ? 'is-on' : ''}`}
                            aria-pressed={Boolean(step.runAsSubagent)}
                            onClick={() => updateStepField(idx, 'runAsSubagent', !step.runAsSubagent)}
                            title="Chạy bước này bằng Subagent ngữ cảnh sạch"
                          >
                            <Cpu size={11} />
                            <span>{step.runAsSubagent ? 'Subagent: Bật' : 'Subagent'}</span>
                          </button>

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

                        {step.outputContract && (
                          <p className="wf-step-contract-line">
                            <strong>Đầu ra:</strong> {step.outputContract}
                          </p>
                        )}

                        <div className={`wf-step-attach-grid ${step.runAsSubagent ? 'is-3cols' : ''}`}>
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

                          {step.runAsSubagent && (
                            <div className="wf-attach-field">
                              <span className="wf-attach-label">Model Subagent</span>
                              <CustomSelect
                                size="sm"
                                className="mono-text"
                                ariaLabel={`Model Subagent bước ${idx + 1}`}
                                value={step.subagentModel || 'inherit'}
                                onChange={(val) => updateStepField(idx, 'subagentModel', val)}
                                options={SUBAGENT_MODEL_OPTIONS}
                              />
                            </div>
                          )}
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

      {/* ADD STEP MODAL (Presets / Installed Skills / Custom Step) */}
      {showAddStepModal && (
        <div
          className="combos-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAddStepModal(false);
          }}
        >
          <div className="combos-modal-card" style={{ maxWidth: '700px' }}>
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
              <div className="wf-preview-tabs">
                <button
                  type="button"
                  className={`wf-preview-tab ${addStepTab === 'presets' ? 'is-active' : ''}`}
                  onClick={() => setAddStepTab('presets')}
                >
                  Bước chuẩn ({STEP_PRESETS.length})
                </button>
                <button
                  type="button"
                  className={`wf-preview-tab ${addStepTab === 'skills' ? 'is-active' : ''}`}
                  onClick={() => setAddStepTab('skills')}
                >
                  Từ Skill đã cài ({skills.length})
                </button>
                <button
                  type="button"
                  className={`wf-preview-tab ${addStepTab === 'custom' ? 'is-active' : ''}`}
                  onClick={() => {
                    setCustomStepError('');
                    setAddStepTab('custom');
                  }}
                >
                  Tạo bước riêng
                </button>
              </div>

              {addStepTab === 'presets' && (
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
              )}

              {addStepTab === 'skills' && (
                <div>
                  {skills.length === 0 ? (
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', padding: '12px 0' }}>
                      Chưa có skill nào đang bật trong thư mục Skills.
                    </div>
                  ) : (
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
                  )}
                </div>
              )}

              {addStepTab === 'custom' && (
                <form className="wf-form-stack" onSubmit={handleAddCustomStep}>
                  <div className="wf-form-row-2">
                    <div className="wf-field-group">
                      <label className="wf-field-label" htmlFor="wf-custom-key">Mã bước (ghép nóng)</label>
                      <input
                        id="wf-custom-key"
                        type="text"
                        className="wf-text-input mono-text"
                        value={customStepForm.key}
                        onChange={(e) => setCustomStepForm((p) => ({ ...p, key: e.target.value }))}
                        placeholder="benchmark"
                      />
                    </div>
                    <div className="wf-field-group">
                      <label className="wf-field-label" htmlFor="wf-custom-title">Tên hiển thị bước</label>
                      <input
                        id="wf-custom-title"
                        type="text"
                        className="wf-text-input"
                        value={customStepForm.title}
                        onChange={(e) => setCustomStepForm((p) => ({ ...p, title: e.target.value }))}
                        placeholder="Đo hiệu năng & benchmark"
                      />
                    </div>
                  </div>

                  <div className="wf-field-group">
                    <label className="wf-field-label" htmlFor="wf-custom-inst">Hướng dẫn thực thi cho AI</label>
                    <textarea
                      id="wf-custom-inst"
                      className="wf-textarea-input"
                      value={customStepForm.instruction}
                      onChange={(e) => setCustomStepForm((p) => ({ ...p, instruction: e.target.value }))}
                      placeholder="Mô tả rõ agent cần làm gì ở bước này..."
                    />
                  </div>

                  <div className="wf-field-group">
                    <label className="wf-field-label" htmlFor="wf-custom-contract">Đầu ra bắt buộc (Output Contract)</label>
                    <input
                      id="wf-custom-contract"
                      type="text"
                      className="wf-text-input"
                      style={{ fontWeight: 500, fontSize: 'var(--text-xs)' }}
                      value={customStepForm.outputContract}
                      onChange={(e) => setCustomStepForm((p) => ({ ...p, outputContract: e.target.value }))}
                      placeholder="Ví dụ: Bảng so sánh latency P95 trước và sau khi tối ưu"
                    />
                  </div>

                  <div className="wf-form-row-2">
                    <div className="wf-attach-field">
                      <span className="wf-attach-label">Combo ưu tiên</span>
                      <CustomSelect
                        size="sm"
                        className="mono-text"
                        ariaLabel="Combo ưu tiên cho bước riêng"
                        value={customStepForm.comboRef}
                        onChange={(val) => setCustomStepForm((p) => ({ ...p, comboRef: val }))}
                        options={buildStepComboOptions(customStepForm.comboRef)}
                      />
                    </div>

                    {customStepForm.runAsSubagent && (
                      <div className="wf-attach-field">
                        <span className="wf-attach-label">Model Subagent</span>
                        <CustomSelect
                          size="sm"
                          className="mono-text"
                          ariaLabel="Model Subagent cho bước riêng"
                          value={customStepForm.subagentModel}
                          onChange={(val) => setCustomStepForm((p) => ({ ...p, subagentModel: val }))}
                          options={SUBAGENT_MODEL_OPTIONS}
                        />
                      </div>
                    )}
                  </div>

                  <div className="wf-form-checks">
                    <button
                      type="button"
                      className={`wf-subagent-toggle ${customStepForm.runAsSubagent ? 'is-on' : ''}`}
                      aria-pressed={customStepForm.runAsSubagent}
                      onClick={() => setCustomStepForm((p) => ({ ...p, runAsSubagent: !p.runAsSubagent }))}
                    >
                      <Cpu size={12} />
                      <span>{customStepForm.runAsSubagent ? 'Subagent: Bật' : 'Chạy Subagent độc lập'}</span>
                    </button>

                    <button
                      type="button"
                      className={`wf-approval-toggle ${customStepForm.requireApproval ? 'is-on' : ''}`}
                      aria-pressed={customStepForm.requireApproval}
                      onClick={() => setCustomStepForm((p) => ({ ...p, requireApproval: !p.requireApproval }))}
                    >
                      {customStepForm.requireApproval ? 'Dừng duyệt: Bật' : 'Dừng chờ người dùng duyệt'}
                    </button>
                  </div>

                  {customStepError && (
                    <div className="wf-sim-result is-error" style={{ padding: '8px 10px', fontSize: 'var(--text-xs)' }}>
                      {customStepError}
                    </div>
                  )}

                  <div className="combos-modal-foot" style={{ padding: '8px 0 0 0', borderTop: '1px solid var(--border-subtle)' }}>
                    <button
                      type="button"
                      className="combos-btn-pill secondary"
                      onClick={() => setShowAddStepModal(false)}
                    >
                      Hủy
                    </button>
                    <button type="submit" className="combos-btn-pill primary">
                      <Plus size={14} />
                      <span>Thêm bước vào Flow</span>
                    </button>
                  </div>
                </form>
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

      {/* SIMULATOR MODAL (/flow dry-run) */}
      {showSimModal && (
        <div
          className="combos-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowSimModal(false);
          }}
        >
          <div className="combos-modal-card" style={{ maxWidth: '760px' }}>
            <div className="combos-modal-head">
              <div>
                <h3 className="combos-modal-title">Thử Phân Giải Lệnh /flow</h3>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', marginTop: '2px' }}>
                  Kiểm tra cách Router &amp; AI Agent đọc lệnh <code className="combos-inline-code">/flow &lt;tên&gt;</code> hoặc ghép bước nóng trước khi chạy thật.
                </div>
              </div>
              <button
                type="button"
                className="combos-btn-pill secondary is-sm"
                onClick={() => setShowSimModal(false)}
                aria-label="Đóng"
              >
                <X size={14} />
              </button>
            </div>

            <div className="combos-modal-body">
              <form className="wf-sim-bar" onSubmit={(e) => handleRunSimulate(e)}>
                <input
                  type="text"
                  className="wf-text-input"
                  value={simInput}
                  onChange={(e) => setSimInput(e.target.value)}
                  placeholder="/flow plan code test Thêm chức năng dark mode"
                  aria-label="Nhập lệnh /flow cần kiểm tra"
                />
                <button type="submit" className="combos-btn-pill primary" disabled={simLoading}>
                  <Play size={13} />
                  <span>{simLoading ? 'Đang chạy...' : 'Chạy thử'}</span>
                </button>
              </form>

              <div className="wf-sim-samples">
                <span style={{ fontSize: '11px', color: 'var(--ink-muted)', fontWeight: 600 }}>Mẫu nhanh:</span>
                {[
                  `/flow ${draft?.slug || 'todo'} Xây dựng tính năng mới`,
                  '/flow plan code test Tối ưu hiệu năng API',
                  '/flow list',
                  ...workflows.filter((w) => w.isActive && !w.isBuiltin).slice(0, 2).map((w) => `/flow ${w.slug} Kiểm thử luồng tùy chỉnh`)
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    className="wf-sim-sample-btn"
                    onClick={() => handleRunSimulate(null, sample)}
                  >
                    {sample}
                  </button>
                ))}
              </div>

              {simResult && (
                <div className={`wf-sim-result ${!simResult.matched ? 'is-error' : ''}`}>
                  <div className="wf-sim-meta-row">
                    <span className="wf-micro-tag">
                      {!simResult.matched
                        ? `Lỗi phân giải (${simResult.mode})`
                        : simResult.mode === 'adhoc'
                        ? 'Ghép bước nóng (Ad-hoc)'
                        : simResult.mode === 'list'
                        ? 'Liệt kê danh sách Flows'
                        : `Flow: ${simResult.flowName}`}
                    </span>
                    {simResult.flowSlug && (
                      <code className="combos-inline-code">model: &quot;flow:{simResult.flowSlug}&quot;</code>
                    )}
                    {simResult.flowMode && (
                      <span style={{ fontSize: '11px', color: 'var(--ink-secondary)' }}>
                        Chế độ: <strong>{simResult.flowMode === 'readonly' ? 'Read-Only' : 'Thực thi'}</strong>
                      </span>
                    )}
                  </div>

                  {!simResult.matched && (
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-primary)' }}>
                      <div>{simResult.reason}</div>
                      {simResult.availableFlows?.length > 0 && (
                        <div style={{ marginTop: '6px', color: 'var(--ink-secondary)' }}>
                          Flow đang bật: {simResult.availableFlows.map((s) => `/flow ${s}`).join(', ')}
                        </div>
                      )}
                      {simResult.availableStepBlocks?.length > 0 && (
                        <div style={{ marginTop: '4px', color: 'var(--ink-secondary)' }}>
                          Mã bước ghép nóng: {simResult.availableStepBlocks.join(', ')}
                        </div>
                      )}
                    </div>
                  )}

                  {simResult.matched && simResult.mode === 'list' && (
                    <div className="wf-sim-samples">
                      {(simResult.activeFlows || []).map((f) => (
                        <button
                          key={f.slug}
                          type="button"
                          className="wf-sim-sample-btn"
                          onClick={() => handleRunSimulate(null, `/flow ${f.slug} Thực thi yêu cầu`)}
                        >
                          /flow {f.slug} ({(f.stepKeys || []).join(' → ')})
                        </button>
                      ))}
                    </div>
                  )}

                  {simResult.matched && simResult.promptRemainder && (
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                      Yêu cầu tách được: <strong style={{ color: 'var(--ink-primary)' }}>{simResult.promptRemainder}</strong>
                    </div>
                  )}

                  {Array.isArray(simResult.steps) && simResult.steps.length > 0 && (
                    <div className="wf-sim-steps">
                      {simResult.steps.map((s) => (
                        <div key={`${s.stepNumber}-${s.key}`} className="wf-sim-step-row">
                          <div className="wf-sim-step-top">
                            <span className="wf-step-rank tnum">#{s.stepNumber}</span>
                            <span className="wf-step-key-tag">{s.key}</span>
                            <span>{s.title}</span>
                            <code className="combos-inline-code">{s.effectiveCombo}</code>
                            {s.skillRef && <span className="wf-micro-tag">skill:{s.skillRef}</span>}
                            {s.runAsSubagent && <span className="wf-live-sub">Subagent: {s.subagentModel || 'inherit'}</span>}
                            {s.requireApproval && <span className="wf-live-gate">Dừng duyệt</span>}
                          </div>
                          <div style={{ fontSize: '11px', color: 'var(--ink-muted)', fontFamily: 'var(--font-mono)' }}>
                            Marker: {s.progressMarker}
                          </div>
                          {s.outputContract && (
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                              <strong>Đầu ra:</strong> {s.outputContract}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="combos-modal-foot">
              <button
                type="button"
                className="combos-btn-pill primary"
                onClick={() => setShowSimModal(false)}
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IMPORT JSON MODAL */}
      {showImportModal && (
        <div
          className="combos-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowImportModal(false);
          }}
        >
          <div className="combos-modal-card" style={{ maxWidth: '680px' }}>
            <div className="combos-modal-head">
              <h3 className="combos-modal-title">Import Flows Từ File JSON</h3>
              <button
                type="button"
                className="combos-btn-pill secondary is-sm"
                onClick={() => setShowImportModal(false)}
                aria-label="Đóng"
              >
                <X size={14} />
              </button>
            </div>

            <form className="combos-modal-body" onSubmit={handleImportSubmit}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                <label className="wf-file-label">
                  <Upload size={13} />
                  <span>Chọn file .json từ máy</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleImportFileSelect}
                    style={{ display: 'none' }}
                  />
                </label>

                <div className="wf-segmented" role="group" aria-label="Chế độ gộp khi Import">
                  <button
                    type="button"
                    className={`wf-seg-btn ${importMode === 'merge' ? 'is-active' : ''}`}
                    onClick={() => setImportMode('merge')}
                  >
                    Gộp thêm (Merge)
                  </button>
                  <button
                    type="button"
                    className={`wf-seg-btn is-readonly ${importMode === 'overwrite' ? 'is-active' : ''}`}
                    onClick={() => setImportMode('overwrite')}
                  >
                    Ghi đè trùng slug
                  </button>
                </div>
              </div>

              <div className="wf-field-group">
                <label className="wf-field-label" htmlFor="wf-import-json">Hoặc dán nội dung JSON Export vào đây</label>
                <textarea
                  id="wf-import-json"
                  className="wf-textarea-input is-mono"
                  value={importJsonText}
                  onChange={(e) => {
                    setImportJsonText(e.target.value);
                    setImportError('');
                  }}
                  placeholder={'{\n  "workflows": [\n    { "slug": "custom-flow", "name": "My Flow", "steps": [...] }\n  ]\n}'}
                />
              </div>

              {importError && (
                <div className="wf-sim-result is-error" style={{ padding: '8px 10px', fontSize: 'var(--text-xs)' }}>
                  {importError}
                </div>
              )}

              <div className="combos-modal-foot" style={{ padding: '8px 0 0 0', borderTop: '1px solid var(--border-subtle)' }}>
                <button
                  type="button"
                  className="combos-btn-pill secondary"
                  onClick={() => setShowImportModal(false)}
                >
                  Hủy
                </button>
                <button type="submit" className="combos-btn-pill primary" disabled={importing || !importJsonText.trim()}>
                  <Upload size={14} />
                  <span>{importing ? 'Đang nhập...' : 'Nhập Flows'}</span>
                </button>
              </div>
            </form>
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
