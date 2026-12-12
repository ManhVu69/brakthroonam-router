import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Workflow, Plus, Minus, Search, Copy, Check, CopyPlus, Trash2,
  ChevronUp, ChevronDown, X, Eye, RefreshCw, Save, RotateCcw,
  Repeat, CheckCircle2, AlertTriangle, Lock, Play, ArrowRight, Terminal,
  Cpu, Download, Upload, MoreHorizontal, Pencil, GripVertical,
  History, FolderGit2, Shield, Activity, ArrowUpRight
} from 'lucide-react';
import CustomSelect from './CustomSelect';
import { AddOrEditStepModal } from './workflow/WorkflowStepModals';
import {
  FlowSimulatorModal,
  FlowImportModal,
  FlowVersionsModal,
  ProjectFlowsModal,
  FlowPreviewModal,
  CreateFlowModal,
  ConfirmActionModal
} from './workflow/WorkflowToolsModals';

const TARGET_LABELS = {
  antigravity: 'Antigravity',
  claude: 'Claude Code',
  codex: 'Codex'
};

const AUTOSYNC_STORAGE_KEY = 'ai_router_flow_autosync';

const SUBAGENT_MODEL_OPTIONS = [
  { value: 'inherit', label: 'inherit (Theo model chính)' },
  { value: 'pro', label: 'pro (Phân tích sâu)' },
  { value: 'flash', label: 'flash (Nhanh & cân bằng)' },
  { value: 'flash_lite', label: 'flash_lite (Nhẹ tối đa)' }
];

const APPROVAL_CYCLE = {
  off: 'always',
  always: 'adaptive',
  adaptive: 'off'
};

const STEP_PRESETS = [
  {
    key: 'plan',
    title: 'Lập kế hoạch & phản biện',
    instruction: 'Phân tích yêu cầu, xác định scope, liệt kê file sửa đổi, thiết kế luồng dữ liệu và phản biện ngược (Devil\'s Advocate) trước khi thực hiện.',
    comboRef: 'combo-plan',
    approvalMode: 'always',
    requireApproval: true
  },
  {
    key: 'debug',
    title: 'Khoanh vùng nguyên nhân gốc (RCA)',
    instruction: 'Tái hiện lỗi, đọc log / stack trace và lần theo call stack để xác định chính xác nguyên nhân gốc rễ trước khi sửa.',
    comboRef: 'combo-plan',
    approvalMode: 'off',
    requireApproval: false
  },
  {
    key: 'design',
    title: 'Thiết kế giao diện & layout',
    instruction: 'Xác định bố cục, spacing, trạng thái responsive và component tái sử dụng theo design system.',
    comboRef: 'combo-plan',
    approvalMode: 'off',
    requireApproval: false
  },
  {
    key: 'code',
    title: 'Triển khai mã nguồn',
    instruction: 'Viết mã nguồn sạch, tái sử dụng helper có sẵn, tuân thủ kiến trúc dự án và design tokens.',
    comboRef: 'combo-code',
    approvalMode: 'off',
    requireApproval: false
  },
  {
    key: 'refactor',
    title: 'Tái cấu trúc an toàn',
    instruction: 'Chia nhỏ hàm/module gọn gàng, loại bỏ trùng lặp nhưng vẫn giữ nguyên hợp đồng API và hành vi công khai.',
    comboRef: 'combo-code',
    approvalMode: 'off',
    requireApproval: false
  },
  {
    key: 'test',
    title: 'Kiểm thử & xác minh build',
    instruction: 'Chạy linter, build và bộ test tự động liên quan; xác minh không phát sinh lỗi hay hồi quy.',
    comboRef: 'combo-test',
    approvalMode: 'off',
    requireApproval: false
  },
  {
    key: 'review',
    title: 'Thẩm định đa chiều',
    instruction: 'Thẩm định mã nguồn theo 3 góc nhìn: đúng nghiệp vụ & chức năng, kiến trúc Clean Code và bảo mật OWASP.',
    comboRef: 'combo-review',
    approvalMode: 'off',
    requireApproval: false,
    runAsSubagent: true,
    subagentModel: 'pro'
  },
  {
    key: 'security',
    title: 'Kiểm tra bảo mật OWASP',
    instruction: 'Rà soát xác thực, phân quyền, SQL/Command injection, rò rỉ secret và báo cáo mức độ rủi ro.',
    comboRef: 'combo-review',
    approvalMode: 'off',
    requireApproval: false
  },
  {
    key: 'verify',
    title: 'Kiểm tra trực quan trình duyệt',
    instruction: 'Mở trình duyệt thực tế để kiểm tra layout desktop/mobile, tương tác và trạng thái hiển thị không lỗi console.',
    comboRef: 'combo-test',
    approvalMode: 'off',
    requireApproval: false
  },
  {
    key: 'ask',
    title: 'Phân tích đa góc nhìn',
    instruction: 'Đánh giá bài toán và trade-off qua 4 góc nhìn chuyên gia (Systems Designer, Tech Strategist, Scalability Consultant, Risk Analyst).',
    comboRef: 'combo-ask',
    approvalMode: 'off',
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
        approvalMode: 'off',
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
        approvalMode: 'off',
        requireApproval: false
      },
      {
        key: 'code',
        title: 'Code UI & CSS',
        instruction: 'Triển khai component và stylesheet gọn sạch, tránh hardcode màu hay lặp logic.',
        skillRef: '',
        comboRef: 'combo-code',
        approvalMode: 'off',
        requireApproval: false
      },
      {
        key: 'verify',
        title: 'Kiểm tra lint, build & trình duyệt',
        instruction: 'Chạy lint/build và mở trình duyệt kiểm tra trực quan ở desktop và viewport nhỏ.',
        skillRef: '',
        comboRef: 'combo-test',
        approvalMode: 'off',
        requireApproval: false
      }
    ]
  },
  {
    id: 'code-audit',
    name: 'Deep Code & Security Review',
    slug: 'code-audit',
    description: 'Chạy song song rà soát kiến trúc & bảo mật OWASP — Read-Only tuyệt đối không sửa mã nguồn.',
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
        approvalMode: 'off',
        requireApproval: false,
        parallelGroup: 'audit',
        runAsSubagent: true,
        subagentModel: 'pro'
      },
      {
        key: 'security',
        title: 'Kiểm tra bảo mật OWASP',
        instruction: 'Kiểm tra xác thực, phân quyền, SQL/Command injection, rò rỉ secret và báo cáo mức độ rủi ro.',
        skillRef: '',
        comboRef: 'combo-review',
        approvalMode: 'off',
        requireApproval: false,
        parallelGroup: 'audit',
        runAsSubagent: true,
        subagentModel: 'pro'
      }
    ]
  },
  {
    id: 'refactor',
    name: 'Safe Refactor Loop',
    slug: 'refactor',
    description: 'Tái cấu trúc an toàn có dừng duyệt thích ứng trước khi sửa và vòng lặp test tự động.',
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
        approvalMode: 'adaptive',
        requireApproval: true
      },
      {
        key: 'refactor',
        title: 'Tái cấu trúc mã nguồn',
        instruction: 'Thực hiện chia nhỏ hàm/module gọn gàng, không đổi hành vi công khai.',
        skillRef: '',
        comboRef: 'combo-code',
        approvalMode: 'off',
        requireApproval: false
      },
      {
        key: 'test',
        title: 'Chạy test hồi quy',
        instruction: 'Chạy lại toàn bộ test, linter và build để đảm bảo không vỡ tính năng cũ.',
        skillRef: '',
        comboRef: 'combo-test',
        approvalMode: 'off',
        requireApproval: false
      }
    ]
  }
];

function cloneWorkflow(wf) {
  if (!wf) return null;
  const g = wf.guardrails || {};
  return {
    ...wf,
    guardrails: {
      testCmd: g.testCmd || '',
      buildCmd: g.buildCmd || '',
      lintCmd: g.lintCmd || '',
      forbiddenPaths: Array.isArray(g.forbiddenPaths) ? [...g.forbiddenPaths] : [],
      maxTokenBudget: Number(g.maxTokenBudget || 0)
    },
    steps: (wf.steps || []).map((s, idx) => {
      const approvalMode = s.approvalMode || (s.requireApproval ? 'always' : 'off');
      return {
        id: s.id || `step_${idx}_${Date.now()}`,
        key: s.key || `step-${idx + 1}`,
        title: s.title || '',
        instruction: s.instruction || '',
        outputContract: s.outputContract || '',
        skillRef: s.skillRef || '',
        comboRef: s.comboRef || '',
        approvalMode,
        requireApproval: approvalMode !== 'off',
        parallelGroup: s.parallelGroup || '',
        condition: s.condition || '',
        runAsSubagent: Boolean(s.runAsSubagent),
        subagentModel: s.subagentModel || 'inherit'
      };
    })
  };
}

function makeUniqueSlug(baseSlug, existingWorkflows) {
  const used = new Set((existingWorkflows || []).map((w) => String(w.slug || '').toLowerCase()));
  if (!used.has(baseSlug)) return baseSlug;
  let i = 2;
  while (used.has(`${baseSlug}-${i}`)) i++;
  return `${baseSlug}-${i}`;
}

function formatCompactTokens(val) {
  const n = Number(val || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

export default function WorkflowView() {
  const [workflows, setWorkflows] = useState([]);
  const [syncStatus, setSyncStatus] = useState(null);
  const [telemetryMap, setTelemetryMap] = useState({});
  const [allCombos, setAllCombos] = useState([]);
  const [allSkills, setAllSkills] = useState([]);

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

  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const moreMenuRef = useRef(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showStepModal, setShowStepModal] = useState(false);
  const [stepModalInitialTab, setStepModalInitialTab] = useState('presets');
  const [editingStep, setEditingStep] = useState(null);

  const [showGuardrails, setShowGuardrails] = useState(false);
  const [dragIndex, setDragIndex] = useState(null);
  const [dragOverIndex, setDragOverIndex] = useState(null);

  const [showSimModal, setShowSimModal] = useState(false);
  const [simInput, setSimInput] = useState('/flow todo Xây dựng tính năng đăng nhập OAuth');
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState(null);
  const [draftPreflight, setDraftPreflight] = useState(null);
  const [checkingDraft, setCheckingDraft] = useState(false);

  const [showImportModal, setShowImportModal] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');

  const [showVersionsModal, setShowVersionsModal] = useState(false);
  const [versionsList, setVersionsList] = useState([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [restoringVersionId, setRestoringVersionId] = useState(null);

  const [showProjectModal, setShowProjectModal] = useState(false);
  const [projectDir, setProjectDir] = useState('');
  const [projectBusy, setProjectBusy] = useState(false);
  const [projectFeedback, setProjectFeedback] = useState('');
  const [projectError, setProjectError] = useState('');

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [confirmResetBuiltins, setConfirmResetBuiltins] = useState(false);
  const [pendingSwitchFlow, setPendingSwitchFlow] = useState(null);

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
        setWorkflows(list);
        setSyncStatus(wfData.syncStatus || null);
        setTelemetryMap(wfData.telemetry || {});

        const targetId = preferredId || selectedId;
        const chosen = list.find((w) => w.id === targetId) || list[0] || null;
        setSelectedId(chosen?.id || null);
        setDraft(cloneWorkflow(chosen));
        setIsDirty(false);
      }

      if (combosRes.ok) {
        const combosData = await combosRes.json();
        setAllCombos(Array.isArray(combosData) ? combosData : []);
      }

      if (skillsRes.ok) {
        const skillsData = await skillsRes.json();
        const skillList = Array.isArray(skillsData?.skills) ? skillsData.skills : [];
        setAllSkills(skillList.filter((s) => s.id !== 'flow'));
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

  useEffect(() => {
    if (!showMoreMenu) return undefined;
    const handleOutside = (e) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target)) {
        setShowMoreMenu(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') setShowMoreMenu(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [showMoreMenu]);

  const combos = useMemo(() => allCombos.filter((c) => c.is_active !== 0), [allCombos]);
  const skills = useMemo(() => allSkills.filter((s) => s.status === 'active'), [allSkills]);

  const allCombosByName = useMemo(
    () => new Map(allCombos.map((c) => [c.name, c])),
    [allCombos]
  );
  const allSkillsById = useMemo(
    () => new Map(allSkills.map((s) => [s.id, s])),
    [allSkills]
  );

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

  const switchToWorkflowNow = (wf) => {
    setSelectedId(wf.id);
    setDraft(cloneWorkflow(wf));
    setIsDirty(false);
  };

  const handleSelectWorkflow = (wf) => {
    if (!wf || wf.id === selectedId) return;
    if (isDirty) {
      setPendingSwitchFlow(wf);
      return;
    }
    switchToWorkflowNow(wf);
  };

  const updateDraftField = (field, value) => {
    setDraft((prev) => (prev ? { ...prev, [field]: value } : prev));
    setIsDirty(true);
  };

  const updateGuardrailField = (field, value) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        guardrails: {
          ...(prev.guardrails || {}),
          [field]: value
        }
      };
    });
    setIsDirty(true);
  };

  const handleAddPresetStep = (preset) => {
    const approvalMode = preset.approvalMode || (preset.requireApproval ? 'always' : 'off');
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
        approvalMode,
        requireApproval: approvalMode !== 'off',
        parallelGroup: preset.parallelGroup || '',
        condition: preset.condition || '',
        runAsSubagent: Boolean(preset.runAsSubagent),
        subagentModel: preset.subagentModel || 'inherit'
      };
      return { ...prev, steps: [...(prev.steps || []), nextStep] };
    });
    setIsDirty(true);
    setShowStepModal(false);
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
        approvalMode: 'off',
        requireApproval: false,
        parallelGroup: '',
        condition: '',
        runAsSubagent: false,
        subagentModel: 'inherit'
      };
      return { ...prev, steps: [...(prev.steps || []), nextStep] };
    });
    setIsDirty(true);
    setShowStepModal(false);
  };

  const handleSubmitStepForm = (stepPayload, editIdx = null) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const list = [...(prev.steps || [])];
      if (editIdx !== null && editIdx >= 0 && editIdx < list.length) {
        list[editIdx] = {
          ...list[editIdx],
          ...stepPayload
        };
      } else {
        list.push({
          id: `step_${Date.now()}_${list.length + 1}`,
          ...stepPayload
        });
      }
      return { ...prev, steps: list };
    });
    setIsDirty(true);
    setEditingStep(null);
    setShowStepModal(false);
  };

  const updateStepField = (idx, field, value) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextSteps = (prev.steps || []).map((s, i) => {
        if (i !== idx) return s;
        if (field === 'approvalMode') {
          return { ...s, approvalMode: value, requireApproval: value !== 'off' };
        }
        return { ...s, [field]: value };
      });
      return { ...prev, steps: nextSteps };
    });
    setIsDirty(true);
  };

  const cycleStepApproval = (idx, currentStep) => {
    const curMode = currentStep.approvalMode || (currentStep.requireApproval ? 'always' : 'off');
    const nextMode = APPROVAL_CYCLE[curMode] || 'always';
    updateStepField(idx, 'approvalMode', nextMode);
  };

  const reorderSteps = (fromIdx, toIdx) => {
    if (fromIdx === toIdx || fromIdx === null || toIdx === null) return;
    setDraft((prev) => {
      if (!prev) return prev;
      const list = [...(prev.steps || [])];
      if (fromIdx < 0 || fromIdx >= list.length || toIdx < 0 || toIdx >= list.length) return prev;
      const [moved] = list.splice(fromIdx, 1);
      list.splice(toIdx, 0, moved);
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
        guardrails: currentDraft.guardrails,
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

  const handleConfirmSaveAndSwitch = async () => {
    if (!draft || !pendingSwitchFlow) return;
    const nextTarget = pendingSwitchFlow;
    try {
      setSaving(true);
      const data = await persistDraft(draft);
      const saved = data.workflow;
      setWorkflows((prev) => prev.map((w) => (w.id === saved.id ? saved : w)));
      if (data.syncStatus) setSyncStatus(data.syncStatus);
      setPendingSwitchFlow(null);
      switchToWorkflowNow(nextTarget);
      showToast(`Đã lưu "/flow ${saved.slug}" & chuyển sang "/flow ${nextTarget.slug}".`);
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

  const handleConfirmResetBuiltins = async () => {
    try {
      setSaving(true);
      const res = await fetch('/api/workflows/reset-builtins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoSync: autoSyncOnSave })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Khôi phục 4 flow gốc thất bại');
      const nextList = Array.isArray(data.workflows) ? data.workflows : [];
      setWorkflows(nextList);
      if (data.syncStatus) setSyncStatus(data.syncStatus);
      const chosen = nextList.find((w) => w.id === selectedId) || nextList[0] || null;
      setSelectedId(chosen?.id || null);
      setDraft(cloneWorkflow(chosen));
      setIsDirty(false);
      setConfirmResetBuiltins(false);
      showToast(`Đã khôi phục 4 flow mặc định${formatAutoSyncSuffix(data)}!`);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setSaving(false);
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
      setDraftPreflight(null);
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

  const handleCheckCurrentDraftPreflight = async () => {
    if (!draft) return;
    try {
      setCheckingDraft(true);
      setSimResult(null);
      const res = await fetch('/api/workflows/preflight', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ steps: draft.steps })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể kiểm tra preflight');
      setDraftPreflight(data);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setCheckingDraft(false);
    }
  };

  const handleOpenSimModal = () => {
    const initialCmd = `/flow ${draft?.slug || 'todo'} Xây dựng tính năng đăng nhập OAuth`;
    setSimInput(initialCmd);
    setSimResult(null);
    setDraftPreflight(null);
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

  const handleImportJson = async (jsonText, importMode) => {
    setImportError('');
    let parsed;
    try {
      parsed = JSON.parse(jsonText);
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
      showToast(
        `Đã import JSON: thêm ${data.created}, cập nhật ${data.updated}, bỏ qua ${data.skipped}${formatAutoSyncSuffix(data)}!`
      );
    } catch (err) {
      setImportError(err.message);
    } finally {
      setImporting(false);
    }
  };

  const handleImportUrl = async (urlText, importMode) => {
    setImportError('');
    try {
      setImporting(true);
      const res = await fetch('/api/workflows/import-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: urlText, mode: importMode, autoSync: autoSyncOnSave })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Import URL thất bại');

      const nextList = Array.isArray(data.workflows) ? data.workflows : [];
      setWorkflows(nextList);
      if (data.syncStatus) setSyncStatus(data.syncStatus);
      const chosen = nextList.find((w) => w.id === selectedId) || nextList[0] || null;
      setSelectedId(chosen?.id || null);
      setDraft(cloneWorkflow(chosen));
      setIsDirty(false);
      setShowImportModal(false);
      showToast(
        `Đã import URL: thêm ${data.created}, cập nhật ${data.updated}, bỏ qua ${data.skipped}${formatAutoSyncSuffix(data)}!`
      );
    } catch (err) {
      setImportError(err.message);
    } finally {
      setImporting(false);
    }
  };

  const handleOpenVersionsModal = async () => {
    if (!draft) return;
    setShowVersionsModal(true);
    try {
      setVersionsLoading(true);
      const res = await fetch(`/api/workflows/${draft.id}/versions?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể tải lịch sử phiên bản');
      setVersionsList(Array.isArray(data.versions) ? data.versions : []);
    } catch (err) {
      showToast(err.message, true);
      setVersionsList([]);
    } finally {
      setVersionsLoading(false);
    }
  };

  const handleRestoreVersion = async (versionId) => {
    if (!draft) return;
    try {
      setRestoringVersionId(versionId);
      const res = await fetch(`/api/workflows/${draft.id}/versions/${versionId}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoSync: autoSyncOnSave })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Khôi phục phiên bản thất bại');

      const restored = data.workflow;
      setWorkflows((prev) => prev.map((w) => (w.id === restored.id ? restored : w)));
      if (data.syncStatus) setSyncStatus(data.syncStatus);
      if (Array.isArray(data.versions)) setVersionsList(data.versions);
      setDraft(cloneWorkflow(restored));
      setIsDirty(false);
      setShowVersionsModal(false);
      showToast(`Đã khôi phục "/flow ${restored.slug}" về v${data.restoredVersion}${formatAutoSyncSuffix(data)}!`);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setRestoringVersionId(null);
    }
  };

  const handleSaveProjectFlows = async (dir) => {
    setProjectFeedback('');
    setProjectError('');
    try {
      setProjectBusy(true);
      const res = await fetch('/api/workflows/project/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectDir: dir })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Lưu ra dự án thất bại');
      setProjectFeedback(`Đã lưu ${data.count} flows vào ${data.filePath}`);
      showToast(`Đã xuất .ai-router/flows.json (${data.count} flows)!`);
    } catch (err) {
      setProjectError(err.message);
    } finally {
      setProjectBusy(false);
    }
  };

  const handleLoadProjectFlows = async (dir, mode) => {
    setProjectFeedback('');
    setProjectError('');
    try {
      setProjectBusy(true);
      const res = await fetch('/api/workflows/project/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectDir: dir, mode, autoSync: autoSyncOnSave })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Nạp từ dự án thất bại');
      const nextList = Array.isArray(data.workflows) ? data.workflows : [];
      setWorkflows(nextList);
      if (data.syncStatus) setSyncStatus(data.syncStatus);
      const chosen = nextList.find((w) => w.id === selectedId) || nextList[0] || null;
      setSelectedId(chosen?.id || null);
      setDraft(cloneWorkflow(chosen));
      setIsDirty(false);
      setProjectFeedback(`Đã nạp từ dự án: thêm ${data.created}, cập nhật ${data.updated}, bỏ qua ${data.skipped}`);
      showToast(`Đã nạp flows từ dự án${formatAutoSyncSuffix(data)}!`);
    } catch (err) {
      setProjectError(err.message);
    } finally {
      setProjectBusy(false);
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

  const getStepHealthWarnings = (step) => {
    const warnings = [];
    if (allCombosByName.size > 0) {
      const targetCombo = String(step?.comboRef || '').trim() || 'combo-code';
      const combo = allCombosByName.get(targetCombo);
      if (!combo) {
        warnings.push({ level: 'error', text: `Combo "${targetCombo}" không tồn tại` });
      } else if (combo.is_active === 0) {
        warnings.push({ level: 'error', text: `Combo "${targetCombo}" đang tắt` });
      } else if (Number(combo.readyModelsCount || 0) === 0) {
        warnings.push({ level: 'warning', text: `Combo "${targetCombo}": 0/${(combo.models || []).length} model sẵn sàng` });
      }
    }
    const skillId = String(step?.skillRef || '').trim();
    if (skillId && allSkillsById.size > 0) {
      const skill = allSkillsById.get(skillId);
      if (!skill) {
        warnings.push({ level: 'warning', text: `Skill "${skillId}" chưa có trong kho` });
      } else if (skill.status !== 'active') {
        warnings.push({ level: 'warning', text: `Skill "${skillId}" đang tạm tắt` });
      }
    }
    return warnings;
  };

  const activePreviewContent = useMemo(() => {
    if (!previewData) return '';
    if (previewTab === 'SKILL.md') return previewData.masterMarkdown || '';
    const file = (previewData.flowFiles || []).find((f) => f.filename === previewTab);
    return file?.content || '';
  }, [previewData, previewTab]);

  const activeCount = workflows.filter((w) => w.isActive).length;
  const needsSync = Boolean(syncStatus?.needsSync) || isDirty;
  const draftTelemetry = draft?.slug ? telemetryMap[draft.slug] : null;
  const guardrailsConfiguredCount = draft?.guardrails
    ? [
        draft.guardrails.testCmd,
        draft.guardrails.buildCmd,
        draft.guardrails.lintCmd,
        (draft.guardrails.forbiddenPaths || []).length > 0 ? 'paths' : '',
        draft.guardrails.maxTokenBudget > 0 ? 'budget' : ''
      ].filter(Boolean).length
    : 0;

  return (
    <div className="combos-shell wf-shell">
      {toast && (
        <div className={`combos-toast-fixed ${toast.isError ? 'is-error' : ''}`}>
          {toast.isError ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* HEADER BAR */}
      <div className="combos-page-header">
        <div className="combos-title-group">
          <div className="combos-title-badge">
            <Workflow size={20} strokeWidth={2.2} />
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

          <div className="wf-more-wrap" ref={moreMenuRef}>
            <button
              type="button"
              className="combos-btn-pill secondary"
              onClick={() => setShowMoreMenu((prev) => !prev)}
              disabled={backendNeedsRestart}
              aria-expanded={showMoreMenu}
              title="Công cụ Thử /flow, Xem /flow, Export, Import, Phiên bản & Khôi phục"
            >
              <MoreHorizontal size={14} />
              <span>Công cụ</span>
              <ChevronDown size={13} />
            </button>

            {showMoreMenu && (
              <div className="wf-more-menu" role="menu">
                <button
                  type="button"
                  className="wf-more-item"
                  onClick={() => { setShowMoreMenu(false); handleOpenSimModal(); }}
                >
                  <Terminal size={14} />
                  <span>Thử /flow</span>
                </button>
                <button
                  type="button"
                  className="wf-more-item"
                  onClick={() => { setShowMoreMenu(false); handleOpenPreview(); }}
                  disabled={loadingPreview}
                >
                  <Eye size={14} />
                  <span>{loadingPreview ? 'Đang mở...' : 'Xem /flow'}</span>
                </button>
                <div className="wf-more-divider" />
                <button
                  type="button"
                  className="wf-more-item"
                  onClick={() => { setShowMoreMenu(false); handleOpenVersionsModal(); }}
                  disabled={!draft}
                >
                  <History size={14} />
                  <span>Lịch sử phiên bản</span>
                </button>
                <button
                  type="button"
                  className="wf-more-item"
                  onClick={() => { setShowMoreMenu(false); handleExportFlows(); }}
                >
                  <Download size={14} />
                  <span>Export JSON</span>
                </button>
                <button
                  type="button"
                  className="wf-more-item"
                  onClick={() => {
                    setShowMoreMenu(false);
                    setImportError('');
                    setShowImportModal(true);
                  }}
                >
                  <Upload size={14} />
                  <span>Import JSON / URL</span>
                </button>
                <button
                  type="button"
                  className="wf-more-item"
                  onClick={() => {
                    setShowMoreMenu(false);
                    setProjectFeedback('');
                    setProjectError('');
                    setShowProjectModal(true);
                  }}
                >
                  <FolderGit2 size={14} />
                  <span>Project Flows (.ai-router)</span>
                </button>
                <div className="wf-more-divider" />
                <button
                  type="button"
                  className="wf-more-item is-danger"
                  onClick={() => { setShowMoreMenu(false); setConfirmResetBuiltins(true); }}
                >
                  <RotateCcw size={14} />
                  <span>Khôi phục 4 flow gốc</span>
                </button>
              </div>
            )}
          </div>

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

          <label className="wf-autosync-switch" title="Tự động ghi lại file /flow sang các app đang kết nối mỗi khi Lưu Flow">
            <span className="wf-autosync-label">Tự đồng bộ khi lưu</span>
            <span className="fleet-switch">
              <input
                type="checkbox"
                checked={autoSyncOnSave}
                onChange={handleToggleAutoSync}
              />
              <span className="fleet-slider"></span>
            </span>
          </label>
        </div>
      )}

      {/* MAIN STUDIO */}
      {backendNeedsRestart ? (
        <div className="wf-restart-banner">
          <AlertTriangle size={20} style={{ flexShrink: 0 }} />
          <div>
            <strong>Backend chưa nạp API Multi-Flow (`/api/workflows`).</strong> Hãy khởi động lại Router (<code className="combos-inline-code">node bin/cli.js</code>) rồi tải lại trang.
          </div>
        </div>
      ) : loading ? (
        <div className="combos-empty-box">Đang tải danh sách Workflows...</div>
      ) : (
        <div className="wf-studio-grid">
          {/* LEFT PANE: FLOW LIST + QUICK COMMANDS */}
          <div className="wf-list-pane">
            <div className="wf-list-toolbar">
              <div className="wf-search-wrap">
                <Search size={13} className="wf-search-icon" />
                <input
                  type="text"
                  className="wf-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm flow hoặc mã bước..."
                  aria-label="Tìm flow"
                />
              </div>
              <button
                type="button"
                className="combos-btn-pill primary wf-create-btn"
                onClick={() => setShowCreateModal(true)}
              >
                <Plus size={14} />
                <span>Tạo Flow</span>
              </button>
            </div>

            <div className="wf-list-stack">
              {filteredWorkflows.map((wf) => {
                const isSelected = wf.id === selectedId;
                const tel = telemetryMap[wf.slug];
                return (
                  <button
                    key={wf.id}
                    type="button"
                    className={`wf-flow-item ${isSelected ? 'is-active' : ''} ${wf.mode === 'readonly' ? 'is-readonly' : ''} ${!wf.isActive ? 'is-disabled' : ''}`}
                    onClick={() => handleSelectWorkflow(wf)}
                  >
                    <div className="wf-flow-item-top">
                      <span className="wf-flow-name">{wf.name}</span>
                      <div className="wf-flow-badges">
                        {wf.mode === 'readonly' && <span className="wf-micro-tag is-ro">RO</span>}
                        {tel && tel.runs > 0 && (
                          <span className="wf-micro-tag tnum" title="Lượt chạy 7 ngày gần nhất">
                            {tel.runs}x
                          </span>
                        )}
                        <span className="wf-micro-tag tnum">{(wf.steps || []).length} bước</span>
                      </div>
                    </div>
                    <div className="wf-flow-slug">/flow {wf.slug}</div>
                    <div className="wf-flow-chain">
                      {(wf.steps || []).map((s) => s.key).join(' → ')}
                    </div>
                  </button>
                );
              })}

              {filteredWorkflows.length === 0 && (
                <div className="wf-empty-search">
                  Không tìm thấy flow phù hợp.
                </div>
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
                  className={`wf-syntax-copy ${copiedKey === 'helper-flow' ? 'is-copied' : ''}`}
                  onClick={() => copyText(`/flow ${draft?.slug || 'todo'} `, 'helper-flow')}
                  title="Copy lệnh gọi flow"
                >
                  {copiedKey === 'helper-flow' ? <Check size={11} /> : <Copy size={11} />}
                </button>
              </div>
              <div className="wf-syntax-row">
                <code className="wf-syntax-code">/flow plan code test ...</code>
                <button
                  type="button"
                  className={`wf-syntax-copy ${copiedKey === 'helper-adhoc' ? 'is-copied' : ''}`}
                  onClick={() => copyText('/flow plan code test ', 'helper-adhoc')}
                  title="Copy lệnh ghép bước nóng"
                >
                  {copiedKey === 'helper-adhoc' ? <Check size={11} /> : <Copy size={11} />}
                </button>
              </div>
            </div>
          </div>

          {/* RIGHT PANE: VISUAL FLOW EDITOR */}
          {draft ? (
            <div className={`wf-editor-card ${draft.mode === 'readonly' ? 'is-readonly' : ''}`}>
              {/* TOP ACTIONS */}
              <div className="wf-editor-top">
                <div className="wf-editor-badges">
                  <span className="wf-micro-tag tnum">{(draft.steps || []).length} bước</span>
                  {draft.mode === 'readonly' && <span className="wf-micro-tag is-ro">Read-Only</span>}
                  {!draft.isActive && <span className="wf-micro-tag is-muted">Đang tắt</span>}
                  {isDirty && <span className="wf-micro-tag is-dirty">Chưa lưu</span>}
                </div>

                <div className="wf-editor-actions">
                  <label className="fleet-switch" title={draft.isActive ? 'Flow đang bật' : 'Flow đang tắt'}>
                    <input
                      type="checkbox"
                      checked={Boolean(draft.isActive)}
                      onChange={handleToggleActive}
                    />
                    <span className="fleet-slider"></span>
                  </label>

                  <button
                    type="button"
                    className="combos-btn-pill secondary is-sm"
                    onClick={handleDuplicateFlow}
                    title="Nhân bản flow này"
                  >
                    <CopyPlus size={13} />
                    <span>Nhân bản</span>
                  </button>

                  <button
                    type="button"
                    className="combos-btn-pill danger is-sm"
                    onClick={() => setDeleteTarget(draft)}
                    title="Xóa flow này"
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

              {/* INLINE 7-DAY TELEMETRY STRIP */}
              <div className="wf-telemetry-strip">
                <div className="wf-telemetry-metrics">
                  <span className="wf-telemetry-metric">
                    <Activity size={13} />
                    <span>7 ngày qua:</span>
                  </span>
                  {draftTelemetry ? (
                    <>
                      <span className="wf-telemetry-metric">
                        <strong className="tnum">{draftTelemetry.runs}</strong> lượt chạy
                      </span>
                      <span className="wf-telemetry-metric">
                        <strong className="tnum">{draftTelemetry.okRate}%</strong> thành công
                      </span>
                      <span className="wf-telemetry-metric">
                        TB <strong className="tnum">{formatCompactTokens(draftTelemetry.avgTokens)}</strong> tok/lượt
                      </span>
                      {draftTelemetry.topStep && (
                        <span className="wf-telemetry-metric">
                          Bước tốn nhất: <code className="combos-inline-code">{draftTelemetry.topStep}</code>
                        </span>
                      )}
                    </>
                  ) : (
                    <span>Chưa có dữ liệu chạy nào cho <code className="combos-inline-code">/flow {draft.slug}</code> trong 7 ngày gần nhất.</span>
                  )}
                </div>

                <button
                  type="button"
                  className="wf-telemetry-link"
                  onClick={() => { window.location.hash = '#usage'; }}
                >
                  <span>Xem trong #usage</span>
                  <ArrowUpRight size={12} />
                </button>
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
                    className="wf-text-input is-body"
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
                {(draft.steps || []).map((step, idx) => {
                  const approvalMode = step.approvalMode || (step.requireApproval ? 'always' : 'off');
                  return (
                    <React.Fragment key={step.id || idx}>
                      <span className="wf-live-pill">
                        <span className="tnum" style={{ color: 'var(--ink-muted)' }}>0{idx + 1}</span>
                        <span>{step.key || `step-${idx + 1}`}</span>
                      </span>
                      {step.parallelGroup && (
                        <span className="wf-parallel-tag" title={`Chạy song song nhóm ${step.parallelGroup}`}>
                          ‖ {step.parallelGroup}
                        </span>
                      )}
                      {step.runAsSubagent && (
                        <span className="wf-live-sub" title={`Subagent (${step.subagentModel || 'inherit'})`}>
                          Sub
                        </span>
                      )}
                      {approvalMode === 'adaptive' ? (
                        <span className="wf-live-gate is-adaptive">Duyệt thích ứng</span>
                      ) : approvalMode === 'always' ? (
                        <span className="wf-live-gate">Dừng duyệt</span>
                      ) : null}
                      {idx < (draft.steps || []).length - 1 && (
                        <ArrowRight size={13} className="wf-live-arrow" />
                      )}
                    </React.Fragment>
                  );
                })}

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
                  <span className="wf-field-label">Chuỗi các bước ({(draft.steps || []).length}) — Kéo thả để sắp xếp</span>
                  <button
                    type="button"
                    className="combos-btn-pill secondary is-sm"
                    onClick={() => {
                      setEditingStep(null);
                      setStepModalInitialTab('presets');
                      setShowStepModal(true);
                    }}
                  >
                    <Plus size={13} />
                    <span>Thêm bước</span>
                  </button>
                </div>

                <div className="wf-steps-list">
                  {(draft.steps || []).map((step, idx) => {
                    const stepDesc = step.instruction || allSkillsById.get(step.skillRef)?.description || '';
                    const approvalMode = step.approvalMode || (step.requireApproval ? 'always' : 'off');
                    const stepWarnings = getStepHealthWarnings(step);
                    const approvalLabel =
                      approvalMode === 'adaptive'
                        ? 'Duyệt thích ứng'
                        : approvalMode === 'always'
                          ? 'Dừng duyệt: Luôn'
                          : 'Dừng duyệt';

                    return (
                      <div
                        key={step.id || idx}
                        className={`wf-step-card ${dragIndex === idx ? 'is-dragging' : ''} ${dragOverIndex === idx && dragIndex !== idx ? 'is-drag-over' : ''}`}
                        draggable
                        onDragStart={() => {
                          setDragIndex(idx);
                          setDragOverIndex(idx);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverIndex !== idx) setDragOverIndex(idx);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          reorderSteps(dragIndex, idx);
                          setDragIndex(null);
                          setDragOverIndex(null);
                        }}
                        onDragEnd={() => {
                          setDragIndex(null);
                          setDragOverIndex(null);
                        }}
                      >
                        <div className="wf-step-card-head">
                          <div className="wf-step-head-main">
                            <span className="wf-drag-handle" title="Kéo để sắp xếp lại thứ tự bước">
                              <GripVertical size={14} />
                            </span>

                            <span className="wf-step-rank tnum">#{idx + 1}</span>

                            <span className="wf-step-key-tag" title="Mã bước ghép nóng (/flow a b c)">
                              {step.key}
                            </span>

                            <span className="wf-step-title-text">{step.title}</span>

                            {step.parallelGroup && (
                              <span className="wf-parallel-tag" title="Nhóm chạy song song">
                                ‖ {step.parallelGroup}
                              </span>
                            )}
                          </div>

                          <div className="wf-step-head-controls">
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
                              className={`wf-approval-toggle ${approvalMode === 'adaptive' ? 'is-adaptive' : approvalMode === 'always' ? 'is-on' : ''}`}
                              aria-pressed={approvalMode !== 'off'}
                              onClick={() => cycleStepApproval(idx, step)}
                              title="Bấm để xoay vòng: Tắt → Luôn dừng duyệt → Duyệt thích ứng (Adaptive)"
                            >
                              {approvalLabel}
                            </button>

                            <div className="wf-step-actions">
                              <button
                                type="button"
                                className="wf-row-icon-btn"
                                onClick={() => {
                                  setEditingStep({ index: idx, step });
                                  setShowStepModal(true);
                                }}
                                title="Chỉnh sửa chi tiết bước"
                                aria-label={`Sửa chi tiết bước ${idx + 1}`}
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                className="wf-row-icon-btn"
                                onClick={() => reorderSteps(idx, idx - 1)}
                                disabled={idx === 0}
                                title="Đưa bước lên trước"
                                aria-label={`Đưa bước ${idx + 1} lên`}
                              >
                                <ChevronUp size={14} />
                              </button>
                              <button
                                type="button"
                                className="wf-row-icon-btn"
                                onClick={() => reorderSteps(idx, idx + 1)}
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
                        </div>

                        {stepDesc && <p className="wf-step-desc-text">{stepDesc}</p>}

                        {step.condition && (
                          <p className="wf-step-condition-line">
                            <strong>Điều kiện:</strong> {step.condition}
                          </p>
                        )}

                        {step.outputContract && (
                          <p className="wf-step-contract-line">
                            <strong>Đầu ra:</strong> {step.outputContract}
                          </p>
                        )}

                        {stepWarnings.length > 0 && (
                          <div className="wf-health-warn">
                            {stepWarnings.map((w, wIdx) => (
                              <span key={wIdx} className={`wf-health-pill is-${w.level}`}>
                                <AlertTriangle size={11} />
                                <span>{w.text}</span>
                              </span>
                            ))}
                          </div>
                        )}

                        <div className={`wf-step-attach-grid ${step.runAsSubagent ? 'is-3cols' : ''}`}>
                          <div className="wf-attach-field">
                            <span className="wf-attach-label">Skill gợi ý (tùy chọn)</span>
                            <CustomSelect
                              className="wf-step-select"
                              ariaLabel={`Skill gợi ý bước ${idx + 1}`}
                              value={step.skillRef || ''}
                              onChange={(val) => updateStepField(idx, 'skillRef', val)}
                              options={buildStepSkillOptions(step.skillRef)}
                            />
                          </div>

                          <div className="wf-attach-field">
                            <span className="wf-attach-label">Combo ưu tiên (tùy chọn)</span>
                            <CustomSelect
                              className="wf-step-select mono-text"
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
                                className="wf-step-select mono-text"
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

              {/* COLLAPSIBLE GUARDRAILS & PROJECT COMMANDS */}
              <div className="wf-guardrails-box">
                <button
                  type="button"
                  className="wf-guardrails-head"
                  onClick={() => setShowGuardrails((p) => !p)}
                  aria-expanded={showGuardrails}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                    <Shield size={14} />
                    <span>Guardrails &amp; Lệnh chuẩn dự án</span>
                    {guardrailsConfiguredCount > 0 && (
                      <span className="wf-micro-tag tnum">{guardrailsConfiguredCount} mục</span>
                    )}
                  </span>
                  {showGuardrails ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>

                {showGuardrails && (
                  <div className="wf-guardrails-grid">
                    <div className="wf-field-group">
                      <label className="wf-field-label" htmlFor="wf-gr-test">Lệnh Test chuẩn</label>
                      <input
                        id="wf-gr-test"
                        type="text"
                        className="wf-text-input mono-text is-mono-sm"
                        value={draft.guardrails?.testCmd || ''}
                        onChange={(e) => updateGuardrailField('testCmd', e.target.value)}
                        placeholder="npm test"
                      />
                    </div>

                    <div className="wf-field-group">
                      <label className="wf-field-label" htmlFor="wf-gr-build">Lệnh Build chuẩn</label>
                      <input
                        id="wf-gr-build"
                        type="text"
                        className="wf-text-input mono-text is-mono-sm"
                        value={draft.guardrails?.buildCmd || ''}
                        onChange={(e) => updateGuardrailField('buildCmd', e.target.value)}
                        placeholder="npm run build"
                      />
                    </div>

                    <div className="wf-field-group">
                      <label className="wf-field-label" htmlFor="wf-gr-lint">Lệnh Lint chuẩn</label>
                      <input
                        id="wf-gr-lint"
                        type="text"
                        className="wf-text-input mono-text is-mono-sm"
                        value={draft.guardrails?.lintCmd || ''}
                        onChange={(e) => updateGuardrailField('lintCmd', e.target.value)}
                        placeholder="npx oxlint"
                      />
                    </div>

                    <div className="wf-field-group">
                      <label className="wf-field-label" htmlFor="wf-gr-budget">Ngân sách token tối đa (0 = không giới hạn)</label>
                      <input
                        id="wf-gr-budget"
                        type="number"
                        min={0}
                        step={1000}
                        className="wf-text-input mono-text is-mono-sm tnum"
                        value={draft.guardrails?.maxTokenBudget || 0}
                        onChange={(e) => updateGuardrailField('maxTokenBudget', Math.max(0, Number(e.target.value) || 0))}
                      />
                    </div>

                    <div className="wf-field-group" style={{ gridColumn: '1 / -1' }}>
                      <label className="wf-field-label" htmlFor="wf-gr-paths">Đường dẫn cấm sửa (phân tách bằng dấu phẩy)</label>
                      <input
                        id="wf-gr-paths"
                        type="text"
                        className="wf-text-input mono-text is-mono-sm"
                        value={(draft.guardrails?.forbiddenPaths || []).join(', ')}
                        onChange={(e) =>
                          updateGuardrailField(
                            'forbiddenPaths',
                            e.target.value.split(',').map((s) => s.trim()).filter(Boolean)
                          )
                        }
                        placeholder="server/db/migrations/, .env.production"
                      />
                    </div>
                  </div>
                )}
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

      {/* MODALS */}
      <AddOrEditStepModal
        isOpen={showStepModal}
        editingStep={editingStep}
        initialTab={stepModalInitialTab}
        onClose={() => {
          setShowStepModal(false);
          setEditingStep(null);
        }}
        stepPresets={STEP_PRESETS}
        skills={skills}
        buildStepComboOptions={buildStepComboOptions}
        buildStepSkillOptions={buildStepSkillOptions}
        subagentModelOptions={SUBAGENT_MODEL_OPTIONS}
        onAddPreset={handleAddPresetStep}
        onAddSkill={handleAddSkillStep}
        onSubmitStep={handleSubmitStepForm}
      />

      <CreateFlowModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        templates={FLOW_TEMPLATES}
        onSelectTemplate={handleCreateFromTemplate}
      />

      <FlowPreviewModal
        previewData={previewData}
        previewTab={previewTab}
        setPreviewTab={setPreviewTab}
        activePreviewContent={activePreviewContent}
        copiedKey={copiedKey}
        onCopy={copyText}
        onClose={() => setPreviewData(null)}
      />

      <FlowSimulatorModal
        isOpen={showSimModal}
        onClose={() => setShowSimModal(false)}
        simInput={simInput}
        setSimInput={setSimInput}
        simLoading={simLoading}
        simResult={simResult}
        draftPreflight={draftPreflight}
        checkingDraft={checkingDraft}
        onRunSimulate={handleRunSimulate}
        onCheckCurrentDraft={handleCheckCurrentDraftPreflight}
        workflows={workflows}
        draft={draft}
      />

      <FlowImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        onImportJson={handleImportJson}
        onImportUrl={handleImportUrl}
        importing={importing}
        importError={importError}
        setImportError={setImportError}
      />

      <FlowVersionsModal
        isOpen={showVersionsModal}
        onClose={() => setShowVersionsModal(false)}
        workflow={draft}
        versions={versionsList}
        loading={versionsLoading}
        restoringId={restoringVersionId}
        onRestore={handleRestoreVersion}
      />

      <ProjectFlowsModal
        isOpen={showProjectModal}
        onClose={() => setShowProjectModal(false)}
        projectDir={projectDir}
        setProjectDir={setProjectDir}
        busy={projectBusy}
        onSaveProject={handleSaveProjectFlows}
        onLoadProject={handleLoadProjectFlows}
        projectFeedback={projectFeedback}
        projectError={projectError}
      />

      <ConfirmActionModal
        isOpen={Boolean(deleteTarget)}
        title="Xác Nhận Xóa Flow"
        message={
          deleteTarget
            ? <>Bạn có chắc muốn xóa flow <code className="combos-inline-code">/flow {deleteTarget.slug}</code> ({deleteTarget.name})?</>
            : null
        }
        primaryLabel="Xóa Flow"
        primaryVariant="danger"
        onPrimary={handleConfirmDelete}
        onClose={() => setDeleteTarget(null)}
      />

      <ConfirmActionModal
        isOpen={confirmResetBuiltins}
        title="Khôi Phục 4 Flow Mặc Định"
        message="Khôi phục lại 4 flow gốc (/flow todo, fix, planning, ask) về cấu hình chuẩn ban đầu? Các bản tùy chỉnh cũ của 4 flow này sẽ được lưu thành snapshot trong Lịch sử phiên bản, và mọi flow bạn tự tạo thêm sẽ được giữ nguyên."
        primaryLabel="Khôi phục 4 flow gốc"
        busy={saving}
        onPrimary={handleConfirmResetBuiltins}
        onClose={() => setConfirmResetBuiltins(false)}
      />

      <ConfirmActionModal
        isOpen={Boolean(pendingSwitchFlow)}
        title="Có Thay Đổi Chưa Lưu"
        message={
          pendingSwitchFlow
            ? <>Bạn đang sửa dở <code className="combos-inline-code">/flow {draft?.slug}</code>. Bạn muốn lưu trước khi chuyển sang <code className="combos-inline-code">/flow {pendingSwitchFlow.slug}</code> không?</>
            : null
        }
        primaryLabel="Lưu & chuyển"
        secondaryLabel="Bỏ thay đổi"
        busy={saving}
        onPrimary={handleConfirmSaveAndSwitch}
        onSecondary={() => {
          const target = pendingSwitchFlow;
          setPendingSwitchFlow(null);
          if (target) switchToWorkflowNow(target);
        }}
        onClose={() => setPendingSwitchFlow(null)}
      />
    </div>
  );
}
