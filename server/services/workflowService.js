const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getDb } = require('../db');
const { getAgentTargetsMeta, syncCodexAgentsRules } = require('./skillSyncService');

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const STEP_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const PARALLEL_GROUP_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/;
const RESERVED_SLUGS = new Set([
  'list', 'help', 'all', 'sync', 'preview', 'new', 'create',
  'export', 'import', 'import-url', 'simulate', 'preflight',
  'reset-builtins', 'telemetry', 'project', 'versions'
]);
const VALID_SUBAGENT_MODELS = new Set(['inherit', 'pro', 'flash', 'flash_lite']);
const VALID_APPROVAL_MODES = new Set(['off', 'always', 'adaptive']);
const MAX_VERSION_HISTORY = 20;
const MAX_URL_IMPORT_BYTES = 512 * 1024;

const STEP_CONTRACT_DEFAULTS = {
  plan: 'Danh sách file tác động, luồng dữ liệu, phản biện Devil\'s Advocate và ma trận kiểm thử.',
  debug: 'Bằng chứng tái hiện lỗi, stack trace hoặc call stack và nguyên nhân gốc rễ (RCA).',
  spec: 'Tài liệu đặc tả yêu cầu, schema dữ liệu, edge case và tiêu chí nghiệm thu.',
  code: 'Mã nguồn sạch đã lưu trên đĩa, tái sử dụng helper có sẵn và tuân thủ design tokens.',
  test: 'Kết quả chạy linter, build và bộ test liên quan (0 lỗi, nêu rõ phạm vi kiểm chứng).',
  security: 'Báo cáo rà soát bảo mật OWASP, kiểm tra secret/input validation và phương án khắc phục.',
  review: 'Báo cáo thẩm định 3 góc nhìn (nghiệp vụ, kiến trúc, bảo mật) hoặc bản vá sửa lỗi nếu phát hiện vấn đề.',
  docs: 'Tài liệu kỹ thuật, README hoặc ghi chú API được cập nhật khớp hoàn toàn với mã nguồn.',
  deploy: 'Cấu hình build/deploy, biến môi trường, kiểm tra healthcheck và phương án rollback.',
  ask: 'Phân tích trade-off qua 4 góc nhìn chuyên gia và khuyến nghị kiến trúc tối ưu (không sửa code).'
};

const DEFAULT_WORKFLOWS = [
  {
    id: 'wf_todo',
    slug: 'todo',
    name: 'Feature Pipeline',
    description: 'Quy trình phát triển tính năng đầy đủ: Lên kế hoạch, duyệt, code, test và review lặp tự động.',
    mode: 'standard',
    is_active: 1,
    is_builtin: 1,
    loop_enabled: 1,
    max_retries: 3,
    circuit_breaker_rca: 1,
    sort_order: 1,
    steps: [
      {
        id: 'step_todo_plan',
        key: 'plan',
        title: 'Lập kế hoạch & phản biện',
        instruction: 'Phân tích yêu cầu, xác định scope (in-scope / out-of-scope), liệt kê file sửa đổi, luồng dữ liệu và phản biện ngược (Devil\'s Advocate & Pre-Mortem) trước khi code.',
        outputContract: STEP_CONTRACT_DEFAULTS.plan,
        skillRef: '',
        comboRef: 'combo-plan',
        requireApproval: true,
        runAsSubagent: false,
        subagentModel: 'inherit'
      },
      {
        id: 'step_todo_code',
        key: 'code',
        title: 'Triển khai mã nguồn',
        instruction: 'Triển khai mã nguồn sạch, tái sử dụng helper có sẵn, tuân thủ kiến trúc dự án và design tokens.',
        outputContract: STEP_CONTRACT_DEFAULTS.code,
        skillRef: '',
        comboRef: 'combo-code',
        requireApproval: false,
        runAsSubagent: false,
        subagentModel: 'inherit'
      },
      {
        id: 'step_todo_test',
        key: 'test',
        title: 'Kiểm thử & xác minh build',
        instruction: 'Chạy linter, build và bộ test tự động liên quan; xác minh không phát sinh lỗi hay hồi quy.',
        outputContract: STEP_CONTRACT_DEFAULTS.test,
        skillRef: '',
        comboRef: 'combo-test',
        requireApproval: false,
        runAsSubagent: false,
        subagentModel: 'inherit'
      },
      {
        id: 'step_todo_review',
        key: 'review',
        title: 'Thẩm định đa chiều',
        instruction: 'Thẩm định mã nguồn theo 3 góc nhìn: đúng nghiệp vụ & chức năng, kiến trúc Clean Code và bảo mật OWASP.',
        outputContract: STEP_CONTRACT_DEFAULTS.review,
        skillRef: '',
        comboRef: 'combo-review',
        requireApproval: false,
        runAsSubagent: true,
        subagentModel: 'pro'
      }
    ]
  },
  {
    id: 'wf_fix',
    slug: 'fix',
    name: 'Bug Fix Loop',
    description: 'Sửa lỗi nhanh theo nguyên nhân gốc, bỏ qua bước duyệt kế hoạch và chạy vòng lặp kiểm chứng.',
    mode: 'standard',
    is_active: 1,
    is_builtin: 1,
    loop_enabled: 1,
    max_retries: 3,
    circuit_breaker_rca: 1,
    sort_order: 2,
    steps: [
      {
        id: 'step_fix_debug',
        key: 'debug',
        title: 'Khoanh vùng nguyên nhân gốc (RCA)',
        instruction: 'Tái hiện lỗi, đọc log / stack trace và lần theo call stack để xác định chính xác nguyên nhân gốc rễ trước khi sửa.',
        outputContract: STEP_CONTRACT_DEFAULTS.debug,
        skillRef: '',
        comboRef: 'combo-plan',
        requireApproval: false,
        runAsSubagent: false,
        subagentModel: 'inherit'
      },
      {
        id: 'step_fix_code',
        key: 'code',
        title: 'Sửa đúng trọng tâm lỗi',
        instruction: 'Áp dụng bản vá tối giản đúng vào nguyên nhân đã xác định, không sửa lan man gây rủi ro hồi quy.',
        outputContract: STEP_CONTRACT_DEFAULTS.code,
        skillRef: '',
        comboRef: 'combo-code',
        requireApproval: false,
        runAsSubagent: false,
        subagentModel: 'inherit'
      },
      {
        id: 'step_fix_test',
        key: 'test',
        title: 'Chạy test & xác minh bản vá',
        instruction: 'Chạy test tái hiện lỗi, kiểm thử hồi quy, lint và build để chắc chắn lỗi đã được khắc phục.',
        outputContract: STEP_CONTRACT_DEFAULTS.test,
        skillRef: '',
        comboRef: 'combo-test',
        requireApproval: false,
        runAsSubagent: false,
        subagentModel: 'inherit'
      },
      {
        id: 'step_fix_review',
        key: 'review',
        title: 'Kiểm tra tác động phụ',
        instruction: 'Rà soát diff để xác nhận sửa triệt để nguyên nhân gốc và không phát sinh tác dụng phụ sang luồng liên quan.',
        outputContract: STEP_CONTRACT_DEFAULTS.review,
        skillRef: '',
        comboRef: 'combo-review',
        requireApproval: false,
        runAsSubagent: false,
        subagentModel: 'inherit'
      }
    ]
  },
  {
    id: 'wf_planning',
    slug: 'planning',
    name: 'Architecture Planning',
    description: 'Chỉ phân tích kiến trúc, bóc tách file và phản biện ngược — dừng lại ở bản kế hoạch, không viết code.',
    mode: 'readonly',
    is_active: 1,
    is_builtin: 1,
    loop_enabled: 0,
    max_retries: 3,
    circuit_breaker_rca: 0,
    sort_order: 3,
    steps: [
      {
        id: 'step_plan_arch',
        key: 'plan',
        title: 'Thiết kế kiến trúc & phản biện',
        instruction: 'Xác định mục tiêu, danh sách file dự kiến, thiết kế luồng dữ liệu, phản biện Devil\'s Advocate và ma trận kiểm thử; dừng lại ở bản kế hoạch, tuyệt đối không sửa code.',
        outputContract: STEP_CONTRACT_DEFAULTS.plan,
        skillRef: '',
        comboRef: 'combo-plan',
        requireApproval: false,
        runAsSubagent: false,
        subagentModel: 'inherit'
      }
    ]
  },
  {
    id: 'wf_ask',
    slug: 'ask',
    name: 'Technical Advisory',
    description: 'Tư vấn kỹ thuật đa chiều qua 4 góc nhìn chuyên gia (Systems, Strategy, Scalability, Risk) — Read-Only.',
    mode: 'readonly',
    is_active: 1,
    is_builtin: 1,
    loop_enabled: 0,
    max_retries: 3,
    circuit_breaker_rca: 0,
    sort_order: 4,
    steps: [
      {
        id: 'step_ask_advise',
        key: 'ask',
        title: 'Phân tích đa góc nhìn',
        instruction: 'Đánh giá bài toán và trade-off qua 4 góc nhìn chuyên gia (Systems Designer, Tech Strategist, Scalability Consultant, Risk Analyst) và đề xuất hướng đi tối ưu; tuyệt đối không chỉnh sửa mã nguồn.',
        outputContract: STEP_CONTRACT_DEFAULTS.ask,
        skillRef: '',
        comboRef: 'combo-ask',
        requireApproval: false,
        runAsSubagent: false,
        subagentModel: 'inherit'
      }
    ]
  }
];

function createWorkflowError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function normalizeSlug(raw) {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!cleaned || !SLUG_RE.test(cleaned)) {
    throw createWorkflowError(
      400,
      'Slug flow không hợp lệ (chỉ dùng chữ thường, số và dấu gạch ngang -, tối đa 48 ký tự).'
    );
  }
  if (RESERVED_SLUGS.has(cleaned)) {
    throw createWorkflowError(400, `Slug "${cleaned}" là từ khóa dành riêng cho lệnh /flow.`);
  }
  return cleaned;
}

function normalizeSubagentModel(raw) {
  const val = String(raw ?? 'inherit').trim().toLowerCase();
  return VALID_SUBAGENT_MODELS.has(val) ? val : 'inherit';
}

function normalizeApprovalMode(step) {
  const raw = String(step?.approvalMode ?? '').trim().toLowerCase();
  if (VALID_APPROVAL_MODES.has(raw)) return raw;
  return step?.requireApproval ? 'always' : 'off';
}

function normalizeParallelGroup(raw) {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s]+/g, '-')
    .replace(/-+/g, '-');
  if (!cleaned) return '';
  return PARALLEL_GROUP_RE.test(cleaned) ? cleaned : '';
}

function normalizeGuardrails(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  let forbiddenPaths = [];
  if (Array.isArray(src.forbiddenPaths)) {
    forbiddenPaths = src.forbiddenPaths
      .map((p) => String(p ?? '').trim())
      .filter(Boolean)
      .slice(0, 20);
  } else if (typeof src.forbiddenPaths === 'string') {
    forbiddenPaths = src.forbiddenPaths
      .split(/[,\n]+/)
      .map((p) => p.trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  const budgetRaw = parseInt(src.maxTokenBudget, 10);
  const maxTokenBudget = Number.isFinite(budgetRaw) && budgetRaw > 0
    ? Math.min(5000000, budgetRaw)
    : 0;
  return {
    testCmd: String(src.testCmd ?? '').trim().slice(0, 200),
    buildCmd: String(src.buildCmd ?? '').trim().slice(0, 200),
    lintCmd: String(src.lintCmd ?? '').trim().slice(0, 200),
    forbiddenPaths,
    maxTokenBudget
  };
}

function hydrateStoredStep(step, workflowId = '') {
  const key = String(step?.key || '').trim().toLowerCase();
  const isDefaultTodoReview = workflowId === 'wf_todo' && key === 'review';
  const approvalMode = normalizeApprovalMode(step);
  return {
    id: String(step?.id || `step_${crypto.randomUUID().slice(0, 8)}`),
    key,
    title: String(step?.title || '').trim(),
    instruction: String(step?.instruction || '').trim(),
    outputContract:
      step?.outputContract !== undefined
        ? String(step.outputContract || '').trim()
        : (STEP_CONTRACT_DEFAULTS[key] || ''),
    skillRef: String(step?.skillRef || '').trim(),
    comboRef: String(step?.comboRef || '').trim(),
    approvalMode,
    requireApproval: approvalMode !== 'off',
    parallelGroup: normalizeParallelGroup(step?.parallelGroup),
    condition: String(step?.condition ?? '').trim().slice(0, 240),
    runAsSubagent:
      step?.runAsSubagent !== undefined
        ? Boolean(step.runAsSubagent)
        : isDefaultTodoReview,
    subagentModel:
      step?.subagentModel !== undefined
        ? normalizeSubagentModel(step.subagentModel)
        : (isDefaultTodoReview ? 'pro' : 'inherit')
  };
}

function normalizeSteps(rawSteps) {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw createWorkflowError(400, 'Flow phải có ít nhất 1 bước thực thi.');
  }

  return rawSteps.map((step, idx) => {
    const rawKey = String(step?.key ?? '').trim().toLowerCase();
    const key = rawKey === '' ? `step-${idx + 1}` : rawKey;
    if (!STEP_KEY_RE.test(key)) {
      throw createWorkflowError(
        400,
        `Mã bước "${step?.key}" ở vị trí #${idx + 1} không hợp lệ (chỉ dùng chữ thường, số, _ hoặc -).`
      );
    }

    const title = String(step?.title ?? '').trim();
    if (!title) {
      throw createWorkflowError(400, `Bước #${idx + 1} (${key}) phải có tên bước.`);
    }

    const outputContract =
      step?.outputContract !== undefined
        ? String(step.outputContract ?? '').trim()
        : (STEP_CONTRACT_DEFAULTS[key] || '');
    const approvalMode = normalizeApprovalMode(step);

    return {
      id: String(step?.id || `step_${crypto.randomUUID().slice(0, 8)}`),
      key,
      title,
      instruction: String(step?.instruction ?? '').trim(),
      outputContract,
      skillRef: String(step?.skillRef ?? '').trim(),
      comboRef: String(step?.comboRef ?? '').trim(),
      approvalMode,
      requireApproval: approvalMode !== 'off',
      parallelGroup: normalizeParallelGroup(step?.parallelGroup),
      condition: String(step?.condition ?? '').trim().slice(0, 240),
      runAsSubagent: Boolean(step?.runAsSubagent),
      subagentModel: normalizeSubagentModel(step?.subagentModel)
    };
  });
}

function ensureDefaultWorkflows(db) {
  const row = db.prepare('SELECT COUNT(*) as count FROM workflows').get();
  if (row && row.count > 0) return;

  const insertStmt = db.prepare(`
    INSERT INTO workflows (
      id, slug, name, description, mode, is_active, is_builtin,
      loop_enabled, max_retries, circuit_breaker_rca, steps_json, sort_order
    ) VALUES (
      @id, @slug, @name, @description, @mode, @is_active, @is_builtin,
      @loop_enabled, @max_retries, @circuit_breaker_rca, @steps_json, @sort_order
    )
  `);

  const insertAll = db.transaction((items) => {
    for (const item of items) {
      insertStmt.run({
        id: item.id,
        slug: item.slug,
        name: item.name,
        description: item.description,
        mode: item.mode,
        is_active: item.is_active,
        is_builtin: item.is_builtin,
        loop_enabled: item.loop_enabled,
        max_retries: item.max_retries,
        circuit_breaker_rca: item.circuit_breaker_rca,
        steps_json: JSON.stringify(item.steps),
        sort_order: item.sort_order
      });
    }
  });

  insertAll(DEFAULT_WORKFLOWS);
}

function rowToWorkflow(row) {
  if (!row) return null;
  let steps = [];
  try {
    const parsed = JSON.parse(row.steps_json || '[]');
    steps = Array.isArray(parsed) ? parsed.map((s) => hydrateStoredStep(s, row.id)) : [];
  } catch {
    steps = [];
  }

  let guardrails = normalizeGuardrails({});
  try {
    guardrails = normalizeGuardrails(JSON.parse(row.guardrails_json || '{}'));
  } catch {
    guardrails = normalizeGuardrails({});
  }

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description || '',
    mode: row.mode === 'readonly' ? 'readonly' : 'standard',
    isActive: Boolean(row.is_active),
    isBuiltin: Boolean(row.is_builtin),
    loopEnabled: Boolean(row.loop_enabled),
    maxRetries: Number(row.max_retries || 3),
    circuitBreakerRca: Boolean(row.circuit_breaker_rca),
    steps,
    guardrails,
    sortOrder: Number(row.sort_order || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function recordWorkflowVersion(db, existingWorkflow, note = '') {
  if (!existingWorkflow || !existingWorkflow.id) return null;
  const maxRow = db
    .prepare('SELECT COALESCE(MAX(version_num), 0) as maxVer FROM workflow_versions WHERE workflow_id = ?')
    .get(existingWorkflow.id);
  const nextVer = Number(maxRow?.maxVer || 0) + 1;
  const versionId = `wfv_${crypto.randomUUID().slice(0, 10)}`;
  const snapshot = {
    slug: existingWorkflow.slug,
    name: existingWorkflow.name,
    description: existingWorkflow.description || '',
    mode: existingWorkflow.mode === 'readonly' ? 'readonly' : 'standard',
    isActive: Boolean(existingWorkflow.isActive),
    loopEnabled: Boolean(existingWorkflow.loopEnabled),
    maxRetries: Number(existingWorkflow.maxRetries || 3),
    circuitBreakerRca: Boolean(existingWorkflow.circuitBreakerRca),
    guardrails: normalizeGuardrails(existingWorkflow.guardrails),
    steps: existingWorkflow.steps || []
  };

  db.prepare(`
    INSERT INTO workflow_versions (
      id, workflow_id, version_num, slug, name, snapshot_json, note
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    versionId,
    existingWorkflow.id,
    nextVer,
    existingWorkflow.slug,
    existingWorkflow.name,
    JSON.stringify(snapshot),
    String(note || '').trim()
  );

  db.prepare(`
    DELETE FROM workflow_versions
    WHERE workflow_id = ?
      AND id NOT IN (
        SELECT id FROM workflow_versions
        WHERE workflow_id = ?
        ORDER BY version_num DESC
        LIMIT ?
      )
  `).run(existingWorkflow.id, existingWorkflow.id, MAX_VERSION_HISTORY);

  return { id: versionId, versionNum: nextVer };
}

function listWorkflowVersions(workflowId) {
  const db = getDb();
  const wf = getWorkflowById(workflowId);
  if (!wf) {
    throw createWorkflowError(404, `Không tìm thấy flow "${workflowId}".`);
  }
  const rows = db
    .prepare('SELECT * FROM workflow_versions WHERE workflow_id = ? ORDER BY version_num DESC LIMIT ?')
    .all(workflowId, MAX_VERSION_HISTORY);

  return rows.map((r) => {
    let snap = {};
    try {
      snap = JSON.parse(r.snapshot_json || '{}');
    } catch {
      snap = {};
    }
    const steps = Array.isArray(snap.steps) ? snap.steps : [];
    return {
      id: r.id,
      workflowId: r.workflow_id,
      versionNum: Number(r.version_num || 1),
      slug: r.slug,
      name: r.name,
      mode: snap.mode === 'readonly' ? 'readonly' : 'standard',
      note: r.note || '',
      stepCount: steps.length,
      stepKeys: steps.map((s) => s.key).filter(Boolean),
      createdAt: r.created_at
    };
  });
}

function restoreWorkflowVersion(workflowId, versionId) {
  const db = getDb();
  const existing = getWorkflowById(workflowId);
  if (!existing) {
    throw createWorkflowError(404, `Không tìm thấy flow "${workflowId}".`);
  }
  const verRow = db
    .prepare('SELECT * FROM workflow_versions WHERE id = ? AND workflow_id = ?')
    .get(versionId, workflowId);
  if (!verRow) {
    throw createWorkflowError(404, `Không tìm thấy phiên bản "${versionId}" của flow này.`);
  }

  let snap;
  try {
    snap = JSON.parse(verRow.snapshot_json || '{}');
  } catch {
    throw createWorkflowError(400, 'Dữ liệu snapshot phiên bản bị hỏng.');
  }

  const targetSlug = normalizeSlug(snap.slug || existing.slug);
  const conflict = db.prepare('SELECT id FROM workflows WHERE slug = ? AND id != ?').get(targetSlug, workflowId);
  if (conflict) {
    throw createWorkflowError(409, `Slug "/flow ${targetSlug}" hiện đang được dùng bởi flow khác.`);
  }

  const restoredSteps = normalizeSteps(snap.steps);
  const restoredGuardrails = normalizeGuardrails(snap.guardrails);
  const restoredMode = snap.mode === 'readonly' ? 'readonly' : 'standard';

  recordWorkflowVersion(db, existing, `Trước khi khôi phục v${verRow.version_num}`);

  db.prepare(`
    UPDATE workflows
    SET slug = ?, name = ?, description = ?, mode = ?, is_active = ?,
        loop_enabled = ?, max_retries = ?, circuit_breaker_rca = ?,
        steps_json = ?, guardrails_json = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(
    targetSlug,
    String(snap.name || existing.name).trim(),
    String(snap.description ?? '').trim(),
    restoredMode,
    snap.isActive === false ? 0 : 1,
    restoredMode === 'readonly' ? 0 : (snap.loopEnabled ? 1 : 0),
    clampRetries(snap.maxRetries),
    snap.circuitBreakerRca === false ? 0 : 1,
    JSON.stringify(restoredSteps),
    JSON.stringify(restoredGuardrails),
    workflowId
  );

  return {
    workflow: getWorkflowById(workflowId),
    restoredVersion: Number(verRow.version_num || 1),
    versions: listWorkflowVersions(workflowId)
  };
}

function listWorkflows() {
  const db = getDb();
  ensureDefaultWorkflows(db);
  const rows = db.prepare('SELECT * FROM workflows ORDER BY sort_order ASC, created_at ASC').all();
  return rows.map(rowToWorkflow);
}

function getWorkflowById(id) {
  const db = getDb();
  ensureDefaultWorkflows(db);
  const row = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id);
  return rowToWorkflow(row);
}

function getWorkflowBySlug(slug) {
  const db = getDb();
  ensureDefaultWorkflows(db);
  const row = db.prepare('SELECT * FROM workflows WHERE slug = ?').get(String(slug || '').trim().toLowerCase());
  return rowToWorkflow(row);
}

function clampRetries(raw) {
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n)) return 3;
  return Math.min(5, Math.max(1, n));
}

function createWorkflow(payload = {}) {
  const db = getDb();
  ensureDefaultWorkflows(db);

  const slug = normalizeSlug(payload.slug ?? payload.name);
  const name = String(payload.name ?? '').trim();
  if (!name) {
    throw createWorkflowError(400, 'Tên flow không được để trống.');
  }

  const existing = db.prepare('SELECT id FROM workflows WHERE slug = ?').get(slug);
  if (existing) {
    throw createWorkflowError(409, `Slug "/flow ${slug}" đã tồn tại.`);
  }

  const steps = normalizeSteps(payload.steps);
  const guardrails = normalizeGuardrails(payload.guardrails);
  const mode = payload.mode === 'readonly' ? 'readonly' : 'standard';
  const isActive = payload.isActive === false || payload.is_active === 0 ? 0 : 1;
  const loopEnabled = mode === 'readonly' ? 0 : (payload.loopEnabled || payload.loop_enabled ? 1 : 0);
  const maxRetries = clampRetries(payload.maxRetries ?? payload.max_retries);
  const circuitBreakerRca =
    payload.circuitBreakerRca === false || payload.circuit_breaker_rca === 0 ? 0 : 1;
  const maxOrderRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as maxOrder FROM workflows').get();
  const sortOrder = Number(maxOrderRow?.maxOrder || 0) + 1;
  const id = `wf_${crypto.randomUUID().slice(0, 8)}`;

  db.prepare(`
    INSERT INTO workflows (
      id, slug, name, description, mode, is_active, is_builtin,
      loop_enabled, max_retries, circuit_breaker_rca, steps_json, guardrails_json, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    slug,
    name,
    String(payload.description ?? '').trim(),
    mode,
    isActive,
    loopEnabled,
    maxRetries,
    circuitBreakerRca,
    JSON.stringify(steps),
    JSON.stringify(guardrails),
    sortOrder
  );

  return getWorkflowById(id);
}

function updateWorkflow(id, payload = {}) {
  const db = getDb();
  const existing = getWorkflowById(id);
  if (!existing) {
    throw createWorkflowError(404, `Không tìm thấy flow "${id}".`);
  }

  const slug = payload.slug !== undefined ? normalizeSlug(payload.slug) : existing.slug;
  const name = payload.name !== undefined ? String(payload.name ?? '').trim() : existing.name;
  if (!name) {
    throw createWorkflowError(400, 'Tên flow không được để trống.');
  }

  const conflict = db.prepare('SELECT id FROM workflows WHERE slug = ? AND id != ?').get(slug, id);
  if (conflict) {
    throw createWorkflowError(409, `Slug "/flow ${slug}" đã được dùng bởi flow khác.`);
  }

  const steps = payload.steps !== undefined ? normalizeSteps(payload.steps) : existing.steps;
  const guardrails = payload.guardrails !== undefined ? normalizeGuardrails(payload.guardrails) : normalizeGuardrails(existing.guardrails);
  const mode = payload.mode !== undefined ? (payload.mode === 'readonly' ? 'readonly' : 'standard') : existing.mode;
  const description = payload.description !== undefined ? String(payload.description ?? '').trim() : existing.description;
  const isActive =
    payload.isActive !== undefined || payload.is_active !== undefined
      ? (payload.isActive === false || payload.is_active === 0 ? 0 : 1)
      : (existing.isActive ? 1 : 0);
  const loopEnabled =
    mode === 'readonly'
      ? 0
      : payload.loopEnabled !== undefined || payload.loop_enabled !== undefined
        ? (payload.loopEnabled || payload.loop_enabled ? 1 : 0)
        : (existing.loopEnabled ? 1 : 0);
  const maxRetries =
    payload.maxRetries !== undefined || payload.max_retries !== undefined
      ? clampRetries(payload.maxRetries ?? payload.max_retries)
      : existing.maxRetries;
  const circuitBreakerRca =
    payload.circuitBreakerRca !== undefined || payload.circuit_breaker_rca !== undefined
      ? (payload.circuitBreakerRca === false || payload.circuit_breaker_rca === 0 ? 0 : 1)
      : (existing.circuitBreakerRca ? 1 : 0);

  recordWorkflowVersion(db, existing, String(payload.versionNote || 'Trước khi cập nhật').trim());

  db.prepare(`
    UPDATE workflows
    SET slug = ?, name = ?, description = ?, mode = ?, is_active = ?,
        loop_enabled = ?, max_retries = ?, circuit_breaker_rca = ?, steps_json = ?,
        guardrails_json = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(
    slug,
    name,
    description,
    mode,
    isActive,
    loopEnabled,
    maxRetries,
    circuitBreakerRca,
    JSON.stringify(steps),
    JSON.stringify(guardrails),
    id
  );

  return getWorkflowById(id);
}

function toggleWorkflow(id, isActive) {
  const db = getDb();
  const existing = getWorkflowById(id);
  if (!existing) {
    throw createWorkflowError(404, `Không tìm thấy flow "${id}".`);
  }

  const nextActive = isActive === false || isActive === 0 ? 0 : 1;
  db.prepare('UPDATE workflows SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(nextActive, id);
  return getWorkflowById(id);
}

function duplicateWorkflow(id) {
  const db = getDb();
  const existing = getWorkflowById(id);
  if (!existing) {
    throw createWorkflowError(404, `Không tìm thấy flow "${id}".`);
  }

  const existingSlugs = new Set(
    db.prepare('SELECT slug FROM workflows').all().map((r) => String(r.slug).toLowerCase())
  );
  let candidateSlug = normalizeSlug(`${existing.slug}-copy`);
  let copyIdx = 2;
  while (existingSlugs.has(candidateSlug)) {
    candidateSlug = normalizeSlug(`${existing.slug}-copy-${copyIdx}`);
    copyIdx++;
  }

  const clonedSteps = existing.steps.map((s) => ({
    ...s,
    id: `step_${crypto.randomUUID().slice(0, 8)}`
  }));

  return createWorkflow({
    slug: candidateSlug,
    name: `${existing.name} (Copy${copyIdx > 2 ? ` ${copyIdx - 1}` : ''})`,
    description: existing.description,
    mode: existing.mode,
    isActive: true,
    loopEnabled: existing.loopEnabled,
    maxRetries: existing.maxRetries,
    circuitBreakerRca: existing.circuitBreakerRca,
    guardrails: existing.guardrails,
    steps: clonedSteps
  });
}

function deleteWorkflow(id) {
  const db = getDb();
  const existing = getWorkflowById(id);
  if (!existing) {
    throw createWorkflowError(404, `Không tìm thấy flow "${id}".`);
  }
  db.prepare('DELETE FROM workflow_versions WHERE workflow_id = ?').run(id);
  db.prepare('DELETE FROM workflows WHERE id = ?').run(id);
  return { success: true, id };
}

function resetBuiltinWorkflows() {
  const db = getDb();
  ensureDefaultWorkflows(db);

  const upsertBuiltin = db.transaction(() => {
    for (const item of DEFAULT_WORKFLOWS) {
      const byIdRow = db.prepare('SELECT * FROM workflows WHERE id = ?').get(item.id);
      const bySlugRow = db.prepare('SELECT * FROM workflows WHERE slug = ?').get(item.slug);
      const targetRow = byIdRow || bySlugRow;

      if (targetRow) {
        recordWorkflowVersion(db, rowToWorkflow(targetRow), 'Trước khi khôi phục flow gốc');
        if (byIdRow && bySlugRow && byIdRow.id !== bySlugRow.id) {
          db.prepare('DELETE FROM workflows WHERE id = ?').run(bySlugRow.id);
        }
        db.prepare(`
          UPDATE workflows
          SET slug = ?, name = ?, description = ?, mode = ?, is_active = ?, is_builtin = 1,
              loop_enabled = ?, max_retries = ?, circuit_breaker_rca = ?,
              steps_json = ?, guardrails_json = '{}', sort_order = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(
          item.slug,
          item.name,
          item.description,
          item.mode,
          item.is_active,
          item.loop_enabled,
          item.max_retries,
          item.circuit_breaker_rca,
          JSON.stringify(item.steps),
          item.sort_order,
          targetRow.id
        );
      } else {
        db.prepare(`
          INSERT INTO workflows (
            id, slug, name, description, mode, is_active, is_builtin,
            loop_enabled, max_retries, circuit_breaker_rca, steps_json, guardrails_json, sort_order
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, '{}', ?)
        `).run(
          item.id,
          item.slug,
          item.name,
          item.description,
          item.mode,
          item.is_active,
          item.loop_enabled,
          item.max_retries,
          item.circuit_breaker_rca,
          JSON.stringify(item.steps),
          item.sort_order
        );
      }
    }
  });

  upsertBuiltin();
  return {
    success: true,
    restoredCount: DEFAULT_WORKFLOWS.length,
    workflows: listWorkflows()
  };
}

function escapeTableCell(val) {
  return String(val ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

function collectStepBlocks(activeFlows = []) {
  const map = new Map();
  for (const flow of activeFlows) {
    for (const step of flow.steps || []) {
      const key = String(step.key || '').trim().toLowerCase();
      if (!key) continue;
      if (!map.has(key)) {
        const approvalMode = normalizeApprovalMode(step);
        map.set(key, {
          key,
          title: step.title,
          instruction: step.instruction,
          outputContract: step.outputContract || STEP_CONTRACT_DEFAULTS[key] || '',
          skillRef: step.skillRef || '',
          comboRef: step.comboRef || '',
          runAsSubagent: Boolean(step.runAsSubagent),
          subagentModel: normalizeSubagentModel(step.subagentModel),
          approvalMode,
          requireApproval: approvalMode !== 'off',
          parallelGroup: normalizeParallelGroup(step.parallelGroup),
          condition: String(step.condition || '').trim(),
          fromFlows: [flow.slug]
        });
      } else {
        const entry = map.get(key);
        if (!entry.fromFlows.includes(flow.slug)) {
          entry.fromFlows.push(flow.slug);
        }
      }
    }
  }
  return Array.from(map.values());
}

function renderSingleFlowMarkdown(flow) {
  const modeLabel = flow.mode === 'readonly' ? 'Read-Only (Chỉ phân tích, không sửa code)' : 'Thực thi (Được phép chỉnh sửa mã nguồn)';
  const steps = flow.steps || [];
  const totalSteps = steps.length;
  const guardrails = normalizeGuardrails(flow.guardrails);
  const hasGuardrails = Boolean(
    guardrails.testCmd ||
    guardrails.buildCmd ||
    guardrails.lintCmd ||
    guardrails.forbiddenPaths.length > 0 ||
    guardrails.maxTokenBudget > 0
  );

  const lines = [
    `# Flow: /flow ${flow.slug} — ${flow.name}`,
    '',
    flow.description ? flow.description : null,
    flow.description ? '' : null,
    `- **Chế độ:** ${modeLabel}`,
    flow.loopEnabled && flow.mode !== 'readonly'
      ? `- **Vòng lặp kiểm chứng:** Tối đa ${flow.maxRetries} lần${flow.circuitBreakerRca ? ` · Ngắt mạch & báo cáo RCA ở lần ${flow.maxRetries + 1}` : ''}`
      : '- **Vòng lặp:** Chạy tuần tự 1 lượt',
    `- **Gateway Model Hint:** \`flow:${flow.slug}\` hoặc \`flow:${flow.slug}:<mã-bước>\``,
    '',
    '## Quy Tắc Điều Phối Bắt Buộc',
    `- **Progress Marker:** Khi bắt đầu mỗi bước, PHẢI in rõ dòng \`[FLOW:${flow.slug} · Bước i/${totalSteps}: <mã-bước>]\` giúp theo dõi tiến độ từng bước trong hội thoại và thống kê \`#usage\`.`,
    '- **Chế độ mặc định (Có duyệt — không có cờ `--auto`):**',
    '  1. Tại bước có **Cổng duyệt bắt buộc** (hoặc **Cổng duyệt thích ứng** gặp tác động rủi ro cao), trình bày ngắn gọn **Đầu ra bắt buộc (Output Contract)** — nổi bật danh sách file sẽ tạo/sửa và thay đổi chính — sau đó kết thúc lượt trả lời bằng đúng dòng neo trạng thái và **1 câu hỏi xác nhận duy nhất**:',
    `     \`[FLOW_STATE: ${flow.slug} | DONE: i/${totalSteps} (<mã-bước>) | NEXT: (i+1)/${totalSteps} (<chuỗi-bước-còn-lại>) | MODE: interactive]\``,
    '     *(Ví dụ: "Bạn duyệt kế hoạch trên để tôi chạy liền mạch `<chuỗi-bước-còn-lại>` không? Trả lời **ok** / **tiếp** để chạy, hoặc nêu điểm cần sửa.")*',
    '  2. **Nhận lệnh tiếp tục ở lượt sau (Resume):** Khi lượt trước vừa dừng ở `[FLOW_STATE: ...]` và người dùng trả lời đồng ý (`ok`, `tiếp`, `tiếp tục`, `duyệt`, `làm đi`, `yes`, `go`, `proceed`...), **TUYỆT ĐỐI KHÔNG lặp lại bước đã `DONE` và KHÔNG yêu cầu gõ lại `/flow ' + flow.slug + '`**. Vào thẳng bước đầu tiên trong `NEXT`.',
    '  3. **Chạy liền mạch sau khi duyệt:** Tự động thực thi nối tiếp toàn bộ các bước không có cổng duyệt còn lại (bao gồm cả vòng lặp sửa lỗi nếu test/review fail) trong **cùng 1 lượt trả lời**, **KHÔNG dừng lại hỏi xác nhận** giữa các bước này. Nếu người dùng phản hồi đồng ý kèm chỉnh sửa nhỏ (ví dụ *"ok nhưng đổi X"*), áp dụng chỉnh sửa rồi chạy thẳng `NEXT`; chỉ ở lại bước hiện tại nếu người dùng yêu cầu sửa lại kế hoạch trước khi code.',
    `- **Chế độ chạy thẳng (\`/flow ${flow.slug} --auto\` hoặc \`/flow --auto ${flow.slug}\`, alias \`-y\` / \`--yes\`):**`,
    '  - Tự động thông qua mọi cổng duyệt trong flow này (không dừng lượt, không hỏi xác nhận; vẫn tuân thủ `Read-Only`, `Guardrails` và `Circuit Breaker`). Vẫn hoàn thành và in tóm tắt ngắn bước đầu (kèm `[FLOW_STATE: ... | MODE: auto]`), sau đó chạy thẳng tới hết flow trong cùng 1 lượt trả lời.',
    '- **Quy tắc kế thừa `Skill tham chiếu`:** Nếu bước có gắn `Skill tham chiếu` (ví dụ `planning`), chỉ kế thừa cấu trúc nội dung và tiêu chuẩn phân tích của skill đó; **KHÔNG** áp dụng lệnh dừng hẳn hoặc gợi ý người dùng gõ lại `/todo` hay `/fix` từ skill tham chiếu.',
    ''
  ].filter((l) => l !== null);

  if (flow.mode === 'readonly') {
    lines.push(
      '> [!IMPORTANT]',
      '> **CHẾ ĐỘ READ-ONLY:** Tuyệt đối không sửa đổi, tạo mới hoặc xóa mã nguồn trong bất kỳ bước nào của flow này.',
      ''
    );
  }

  if (hasGuardrails) {
    lines.push('## Guardrails & Lệnh Chuẩn Dự Án');
    if (guardrails.testCmd) lines.push(`- **Lệnh Test chuẩn:** \`${guardrails.testCmd}\``);
    if (guardrails.buildCmd) lines.push(`- **Lệnh Build chuẩn:** \`${guardrails.buildCmd}\``);
    if (guardrails.lintCmd) lines.push(`- **Lệnh Lint chuẩn:** \`${guardrails.lintCmd}\``);
    if (guardrails.forbiddenPaths.length > 0) {
      lines.push(`- **Đường dẫn cấm sửa:** ${guardrails.forbiddenPaths.map((p) => `\`${p}\``).join(', ')}`);
    }
    if (guardrails.maxTokenBudget > 0) {
      lines.push(`- **Ngân sách token tối đa gợi ý:** ${guardrails.maxTokenBudget.toLocaleString('en-US')} tokens`);
    }
    lines.push('');
  }

  lines.push('## Trình Tự Các Bước', '');

  steps.forEach((step, idx) => {
    const stepNum = idx + 1;
    const contract = step.outputContract || STEP_CONTRACT_DEFAULTS[step.key] || '';
    const approvalMode = normalizeApprovalMode(step);
    const parallelGroup = normalizeParallelGroup(step.parallelGroup);
    const condition = String(step.condition || '').trim();
    const remainingChain = steps.slice(idx + 1).map((s) => s.key).join(' → ');
    const nextSummary = remainingChain ? `${stepNum + 1}/${totalSteps} (${remainingChain})` : 'DONE';

    lines.push(`### ${stepNum}. \`${step.key}\` — ${step.title}`);
    lines.push(`- **Progress Marker:** \`[FLOW:${flow.slug} · Bước ${stepNum}/${totalSteps}: ${step.key}]\``);
    if (step.instruction) {
      lines.push(step.instruction);
    } else {
      lines.push(`Thực hiện nhiệm vụ thuộc bước "${step.title}".`);
    }
    if (contract) {
      lines.push(`- **Đầu ra bắt buộc (Output Contract):** ${contract}`);
    }
    if (parallelGroup) {
      lines.push(
        `- **Nhóm chạy song song (\`parallel:${parallelGroup}\`):** Có thể thực thi đồng thời qua \`invoke_subagent\` cùng các bước khác mang cùng nhóm \`${parallelGroup}\`.`
      );
    }
    if (condition) {
      lines.push(`- **Điều kiện thực thi:** ${condition}`);
    }
    if (step.skillRef) {
      lines.push(`- **Skill tham chiếu:** \`${step.skillRef}\` (chỉ kế thừa khung phân tích từ \`SKILL.md\` của skill này nếu có sẵn; quy tắc dừng/chuyển bước vẫn theo \`/flow\`).`);
    }
    if (step.comboRef) {
      lines.push(`- **Combo ưu tiên (khi gọi Gateway /v1):** \`${step.comboRef}\` (tương đương \`model: "flow:${flow.slug}:${step.key}"\`)`);
    }
    if (step.runAsSubagent) {
      const subModel = normalizeSubagentModel(step.subagentModel);
      lines.push(
        `- **Thực thi Subagent độc lập:** Ủy quyền bước này qua \`invoke_subagent\` (model gợi ý: \`${subModel}\`; hoặc công cụ subagent tương đương trên Claude Code / Codex, nếu môi trường không hỗ trợ thì tự thực thi với vai trò độc lập) với ngữ cảnh sạch để tránh nhiễm context từ các bước trước; đối chiếu Output Contract trước khi đi tiếp.`
      );
    }
    if (approvalMode === 'adaptive') {
      lines.push(
        `- **Cổng duyệt thích ứng (Adaptive Gate) — tự bỏ qua khi có \`--auto\`:** Tự động thông qua với thay đổi nhỏ rủi ro thấp (UI/CSS/docs); nếu tác động tới Database, Auth, Bảo mật, Routing Core hoặc nhiều file trọng yếu, BẮT BUỘC tóm tắt ngắn file sửa & Output Contract, in \`[FLOW_STATE: ${flow.slug} | DONE: ${stepNum}/${totalSteps} (${step.key}) | NEXT: ${nextSummary} | MODE: interactive]\` và hỏi đúng 1 câu xác nhận rồi DỪNG lượt; khi người dùng trả lời \`ok\` / \`tiếp\` ở lượt sau thì đi thẳng \`NEXT\` và chạy liền mạch.`
      );
    } else if (approvalMode === 'always') {
      lines.push(
        `- **Cổng duyệt bắt buộc (mặc định; tự bỏ qua khi có \`--auto\`):** Tóm tắt ngắn gọn các file sẽ tạo/sửa & Output Contract, in dòng \`[FLOW_STATE: ${flow.slug} | DONE: ${stepNum}/${totalSteps} (${step.key}) | NEXT: ${nextSummary} | MODE: interactive]\` và hỏi xác nhận đúng 1 câu rồi DỪNG lượt trả lời. Khi người dùng trả lời \`ok\` / \`tiếp\` ở lượt sau, nhảy thẳng sang bước tiếp theo trong \`NEXT\` và chạy liền mạch tới hết flow.`
      );
    }
    lines.push('');
  });

  if (flow.loopEnabled && flow.mode !== 'readonly') {
    lines.push(
      '## Quy Tắc Vòng Lặp & Ngắt Mạch',
      `- Nếu bước kiểm thử hoặc thẩm định phát hiện lỗi, tự động quay lại bước triển khai sửa lỗi tối đa **${flow.maxRetries} lần**.`
    );
    if (flow.circuitBreakerRca) {
      lines.push(
        `- **Ngắt mạch lần thứ ${flow.maxRetries + 1} (Circuit Breaker):** Nếu sau ${flow.maxRetries} lần sửa vẫn thất bại, BẮT BUỘC dừng ngay, không lặp tiếp và xuất báo cáo 3 phần: (1) Hiện trạng lỗi & log, (2) Nguyên nhân gốc rễ (RCA), (3) 2–3 phương án xử lý để người dùng quyết định.`
      );
    }
    lines.push('');
  }

  return `${lines.join('\n').trim()}\n`;
}

function renderFlowMasterSkill(activeFlows = []) {
  const stepBlocks = collectStepBlocks(activeFlows);

  const flowRows = activeFlows.length > 0
    ? activeFlows.map((flow) => {
        const chainText = (flow.steps || []).map((s) => s.key).join(' → ');
        const modeText = flow.mode === 'readonly' ? 'Read-Only' : (flow.loopEnabled ? `Loop ${flow.maxRetries}x` : 'Thực thi');
        return `| \`/flow ${escapeTableCell(flow.slug)}\` | ${escapeTableCell(flow.name)} | ${escapeTableCell(chainText)} | ${modeText} | \`flows/${escapeTableCell(flow.slug)}.md\` |`;
      })
    : ['| *(Chưa có flow nào đang bật)* | - | - | - | - |'];

  const stepRows = stepBlocks.length > 0
    ? stepBlocks.map((b) => {
        const attachments = [
          b.skillRef ? `skill:${b.skillRef}` : '',
          b.comboRef ? `combo:${b.comboRef}` : '',
          b.runAsSubagent ? `subagent:${b.subagentModel || 'inherit'}` : '',
          b.parallelGroup ? `parallel:${b.parallelGroup}` : '',
          b.approvalMode === 'adaptive' ? 'adaptive-gate' : ''
        ]
          .filter(Boolean)
          .join(', ') || '—';
        const goal = b.outputContract || b.instruction || b.title;
        return `| \`${escapeTableCell(b.key)}\` | ${escapeTableCell(b.title)} | ${escapeTableCell(attachments)} | ${escapeTableCell(goal)} |`;
      })
    : ['| *(Trống)* | - | - | - |'];

  return `---
name: flow
description: "Điều phối đa luồng quy trình của Brakthroonam Router. Kích hoạt khi người dùng gõ /flow <tên-flow> <yêu cầu> (ví dụ: /flow todo, /flow fix) hoặc ghép bước nóng /flow <bước-1> <bước-2> <bước-3> <yêu cầu>."
user-invocable: true
---

# Brakthroonam Multi-Flow Orchestrator (/flow)

Tài liệu này điều phối mọi quy trình được cấu hình từ Brakthroonam Router tại một điểm vào duy nhất \`/flow\`.

## 1. Cách Phân Giải Lệnh \`/flow\`

Khi người dùng gọi \`/flow [cờ] <các tham số...> [cờ] <nội dung yêu cầu>\`, hãy tách cờ tùy chọn và các từ khóa đầu ngay sau \`/flow\` theo 3 trường hợp:

- **Cờ chạy thẳng (\`--auto\`, alias \`-y\` / \`--yes\`):** Có thể đặt ngay sau \`/flow\` hoặc ngay sau \`<tên-flow>\` / chuỗi bước ghép nóng (ví dụ: \`/flow todo --auto ...\`, \`/flow --auto todo ...\`, \`/flow plan code test --auto ...\`). Khi có cờ này, kích hoạt **Auto-Run Mode**: tự động thông qua mọi **Cổng duyệt** và chạy liền mạch từ bước đầu đến bước cuối trong **cùng 1 phiên làm việc** (vẫn tuân thủ \`Read-Only\`, \`Guardrails\` và \`Circuit Breaker\`).

1. **Chế độ 1 — Flow dựng sẵn (\`/flow <tên-flow> [--auto] <yêu cầu>\`):**
   - Nếu từ khóa đầu tiên (sau khi tách cờ) khớp một \`slug\` trong bảng **Danh Sách Flow Đang Bật** bên dưới (ví dụ: \`/flow todo ...\`, \`/flow fix ...\`, \`/flow ui-build ...\`), hãy đọc ngay file \`flows/<slug>.md\` nằm cùng thư mục skill \`flow/\` và tuân thủ nghiêm ngặt từng bước, Output Contract, cổng duyệt / resume và quy tắc vòng lặp trong file đó.
2. **Chế độ 2 — Ghép bước nóng (\`/flow <bước-1> <bước-2> <bước-3> [--auto] <yêu cầu>\`):**
   - Nếu từ khóa đầu không phải một tên flow nhưng các từ khóa liên tiếp ngay sau \`/flow\` khớp các mã trong bảng **Bước Ghép Nóng (Ad-hoc Step Blocks)** (ví dụ: \`/flow plan code test ...\`, \`/flow ask review ...\`), hãy xâu chuỗi và thực thi lần lượt từng bước từ trái sang phải cho yêu cầu của người dùng.
3. **Chế độ 3 — Liệt kê (\`/flow\` hoặc \`/flow list\`):**
   - Nếu không có tham số hoặc gõ \`list\`, hãy tóm tắt nhanh danh sách các flow đang bật, các mã bước có thể ghép nóng và cách dùng cờ \`--auto\`.

## 2. Danh Sách Flow Đang Bật (${activeFlows.length})

| Lệnh | Tên Flow | Luồng Bước | Chế Độ | Chi Tiết |
| --- | --- | --- | --- | --- |
${flowRows.join('\n')}

## 3. Bước Ghép Nóng (Ad-hoc Step Blocks)

| Mã Bước | Tên Bước | Gắn Kèm | Đầu Ra / Mục Tiêu |
| --- | --- | --- | --- |
${stepRows.join('\n')}

## 4. Progress Marker, Cổng Duyệt, Resume & Gateway Routing

- **Progress Marker (BẮT BUỘC):** Trước khi thực hiện bước thứ \`i/N\`, luôn in dòng \`[FLOW:<slug> · Bước i/N: <mã-bước>]\` (hoặc \`[FLOW:custom · Bước i/N: <mã-bước>]\` nếu đang ghép bước nóng) giúp theo dõi tiến độ từng bước trong hội thoại và thống kê \`#usage\`.
- **Cổng duyệt & Điểm neo trạng thái (Chế độ mặc định — không có \`--auto\`):** Ở bước có cờ \`requireApproval\` (\`always\`, hoặc \`adaptive\` gặp tác động rủi ro cao), trình bày tóm tắt ngắn gọn kết quả & Output Contract (nổi bật danh sách file sẽ tạo/sửa), rồi kết thúc lượt bằng 1 dòng neo trạng thái và **đúng 1 câu hỏi xác nhận**:
  \`[FLOW_STATE: <slug> | DONE: i/N (<mã-bước>) | NEXT: (i+1)/N (<các-bước-còn-lại>) | MODE: interactive]\`
- **Quy tắc Resume ở lượt kế tiếp (BẮT BUỘC):** Nếu lượt trước có \`[FLOW_STATE: ...]\` và người dùng xác nhận (\`ok\`, \`tiếp\`, \`tiếp tục\`, \`duyệt\`, \`làm đi\`, \`yes\`, \`go\`, \`proceed\`...), PHẢI **bỏ qua bước đã \`DONE\` (TUYỆT ĐỐI KHÔNG lặp lại bước trước và không yêu cầu gõ lại \`/flow\`)**, tiếp tục ngay tại bước đầu tiên trong \`NEXT\` và **chạy liền mạch tất cả các bước không có cổng duyệt còn lại** mà không dừng hỏi lắt nhắt.
- **Chế độ Auto-Run (\`--auto\`):** Tự động thông qua mọi cổng duyệt; sau khi in tóm tắt ngắn bước đầu kèm \`[FLOW_STATE: <slug> | DONE: i/N (<mã-bước>) | NEXT: ... | MODE: auto]\`, tiếp tục thực thi thẳng các bước tiếp theo trong cùng 1 lượt trả lời.
- **Ưu tiên điều phối khi dùng \`skillRef\`:** Khi một bước tham chiếu skill khác (như \`planning\`), chỉ kế thừa khung phân tích/chất lượng đầu ra; quy tắc dừng duyệt, resume và chuyển bước luôn tuân theo \`/flow\`.
- **Subagent độc lập:** Nếu bước gắn \`subagent:<model>\`, hãy ủy quyền qua công cụ subagent của môi trường hiện tại (\`invoke_subagent\` trên Antigravity, hoặc Agent/Task subagent tương đương trên Claude Code / Codex; nếu môi trường không hỗ trợ thì tự thực thi với vai trò độc lập) với ngữ cảnh sạch để tránh nhiễm context.
- **Gateway Virtual Model:** Khi gọi proxy \`/v1\`, có thể truyền \`model: "flow:<slug>"\` hoặc \`"flow:<slug>:<mã-bước>"\` để Router tự chọn đúng Combo ưu tiên.
`;
}

function getFlowSyncPreview() {
  const activeFlows = listWorkflows().filter((f) => f.isActive);
  const masterMarkdown = renderFlowMasterSkill(activeFlows);
  const flowFiles = activeFlows.map((flow) => ({
    slug: flow.slug,
    filename: `flows/${flow.slug}.md`,
    content: renderSingleFlowMarkdown(flow)
  }));

  return {
    masterMarkdown,
    flowFiles,
    activeCount: activeFlows.length
  };
}

function normalizeTextForHash(text) {
  return String(text || '').replace(/\r\n/g, '\n').trim();
}

function hashFlowBundle(preview) {
  const hash = crypto.createHash('sha256');
  hash.update('SKILL.md\n');
  hash.update(normalizeTextForHash(preview.masterMarkdown));
  const sortedFiles = [...(preview.flowFiles || [])].sort((a, b) => a.filename.localeCompare(b.filename));
  for (const file of sortedFiles) {
    hash.update(`\n---${file.filename}---\n`);
    hash.update(normalizeTextForHash(file.content));
  }
  return hash.digest('hex');
}

function hashTargetFlowDir(flowDir) {
  const skillFile = path.join(flowDir, 'SKILL.md');
  if (!fs.existsSync(skillFile)) return null;

  const masterMarkdown = fs.readFileSync(skillFile, 'utf8');
  const flowsSubdir = path.join(flowDir, 'flows');
  const flowFiles = [];

  if (fs.existsSync(flowsSubdir)) {
    const entries = fs.readdirSync(flowsSubdir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const content = fs.readFileSync(path.join(flowsSubdir, entry.name), 'utf8');
      flowFiles.push({
        filename: `flows/${entry.name}`,
        content
      });
    }
  }

  return hashFlowBundle({ masterMarkdown, flowFiles });
}

function getFlowSyncStatus() {
  const preview = getFlowSyncPreview();
  const expectedHash = hashFlowBundle(preview);
  const targetsMeta = getAgentTargetsMeta();
  const targets = {};
  const installedTargets = [];
  const detectedTargets = [];

  for (const [key, meta] of Object.entries(targetsMeta)) {
    const detected = meta.checkDirs.some((d) => fs.existsSync(d));
    const flowDir = path.join(meta.path, 'flow');
    const skillMdPath = path.join(flowDir, 'SKILL.md');
    const installed = fs.existsSync(skillMdPath);
    let inSync = false;
    let lastSync = null;

    if (installed) {
      installedTargets.push(key);
      try {
        lastSync = fs.statSync(skillMdPath).mtimeMs;
        inSync = hashTargetFlowDir(flowDir) === expectedHash;
      } catch {
        inSync = false;
      }
    }
    if (detected) {
      detectedTargets.push(key);
    }

    targets[key] = {
      id: key,
      name: meta.name,
      shortName: meta.shortName,
      displayPath: meta.displayPath,
      detected,
      installed,
      inSync,
      lastSync
    };
  }

  const needsSync = installedTargets.length === 0 || installedTargets.some((k) => !targets[k].inSync);

  return {
    targets,
    installedTargets,
    detectedTargets,
    needsSync,
    activeFlowCount: preview.activeCount
  };
}

function syncFlowSkill(requestedTargets = null) {
  const targetsMeta = getAgentTargetsMeta();
  const currentStatus = getFlowSyncStatus();
  let targetKeys = [];

  if (Array.isArray(requestedTargets) && requestedTargets.length > 0) {
    targetKeys = requestedTargets.filter((k) => Boolean(targetsMeta[k]));
    if (targetKeys.length === 0) {
      throw createWorkflowError(400, 'Không có ứng dụng mục tiêu hợp lệ để đồng bộ /flow.');
    }
  } else if (currentStatus.installedTargets.length > 0) {
    targetKeys = currentStatus.installedTargets;
  } else if (currentStatus.detectedTargets.length > 0) {
    targetKeys = currentStatus.detectedTargets;
  } else {
    targetKeys = ['antigravity'];
  }

  const preview = getFlowSyncPreview();
  const expectedFilenames = new Set(preview.flowFiles.map((f) => path.basename(f.filename)));

  for (const key of targetKeys) {
    const baseDir = targetsMeta[key].path;
    const flowDir = path.join(baseDir, 'flow');
    const flowsSubdir = path.join(flowDir, 'flows');

    fs.mkdirSync(flowsSubdir, { recursive: true });
    fs.writeFileSync(path.join(flowDir, 'SKILL.md'), preview.masterMarkdown, 'utf8');

    for (const file of preview.flowFiles) {
      const destFile = path.join(flowsSubdir, path.basename(file.filename));
      fs.writeFileSync(destFile, file.content, 'utf8');
    }

    // Prune stale flow markdown files that are no longer active
    const existingFiles = fs.readdirSync(flowsSubdir, { withFileTypes: true });
    for (const entry of existingFiles) {
      if (entry.isFile() && entry.name.endsWith('.md') && !expectedFilenames.has(entry.name)) {
        fs.rmSync(path.join(flowsSubdir, entry.name), { force: true });
      }
    }
  }

  if (targetKeys.includes('codex')) {
    try {
      syncCodexAgentsRules();
    } catch {
      // Non-fatal if codex rules fail to update
    }
  }

  return {
    success: true,
    syncedTargets: targetKeys,
    activeFlowCount: preview.activeCount,
    syncStatus: getFlowSyncStatus()
  };
}

function unsyncFlowSkill(targetKey) {
  const targetsMeta = getAgentTargetsMeta();
  const cleanKey = String(targetKey || '').trim().toLowerCase();
  if (!cleanKey || !targetsMeta[cleanKey]) {
    throw createWorkflowError(400, 'Ứng dụng mục tiêu không hợp lệ để tắt đồng bộ /flow.');
  }

  const baseDir = path.resolve(targetsMeta[cleanKey].path);
  const flowDir = path.resolve(baseDir, 'flow');
  if (!flowDir.startsWith(baseDir + path.sep)) {
    throw createWorkflowError(400, 'Đường dẫn thư mục /flow không hợp lệ.');
  }

  if (fs.existsSync(flowDir)) {
    fs.rmSync(flowDir, { recursive: true, force: true });
  }

  if (cleanKey === 'codex') {
    try {
      syncCodexAgentsRules();
    } catch {
      // Non-fatal if codex rules fail to update
    }
  }

  return {
    success: true,
    unsyncedTarget: cleanKey,
    syncStatus: getFlowSyncStatus()
  };
}

function autoSyncInstalledTargets() {
  const currentStatus = getFlowSyncStatus();
  if (!currentStatus.installedTargets || currentStatus.installedTargets.length === 0) {
    return {
      synced: false,
      targets: [],
      syncStatus: currentStatus
    };
  }
  const result = syncFlowSkill(currentStatus.installedTargets);
  return {
    synced: true,
    targets: result.syncedTargets,
    syncStatus: result.syncStatus
  };
}

const FLOW_AUTO_FLAGS = new Set(['--auto', '-y', '--yes']);

function isAutoFlagToken(token) {
  return FLOW_AUTO_FLAGS.has(String(token || '').trim().toLowerCase());
}

function consumeLeadingAutoFlags(text = '') {
  let rest = String(text || '');
  const flags = [];
  while (true) {
    const m = rest.match(/^[\s:]*(\S+)([\s\S]*)$/);
    if (!m || !isAutoFlagToken(m[1])) break;
    flags.push(m[1].toLowerCase());
    rest = m[2] || '';
  }
  return {
    autoApprove: flags.length > 0,
    flags,
    remainder: rest.replace(/^[:\s]+/, '').trim()
  };
}

function enrichResolvedSteps(steps = [], flowSlug = 'custom', options = {}) {
  const totalSteps = steps.length;
  const autoApprove = Boolean(options?.autoApprove);
  return steps.map((step, idx) => {
    const stepNumber = idx + 1;
    const key = String(step.key || `step-${stepNumber}`).toLowerCase();
    const approvalMode = normalizeApprovalMode(step);
    const effectiveApprovalMode = autoApprove ? 'off' : approvalMode;
    return {
      ...step,
      approvalMode,
      requireApproval: approvalMode !== 'off',
      effectiveApprovalMode,
      effectiveRequireApproval: effectiveApprovalMode !== 'off',
      approvalBypassed: Boolean(autoApprove && approvalMode !== 'off'),
      stepNumber,
      totalSteps,
      progressMarker: `[FLOW:${flowSlug} · Bước ${stepNumber}/${totalSteps}: ${key}]`,
      resolvedGatewayModel: `flow:${flowSlug}:${key}`,
      effectiveCombo: step.comboRef || 'combo-code'
    };
  });
}

function resolveFlowCommand(rawInput = '', options = {}) {
  const allowLegacy = Boolean(options?.allowLegacy);
  const trimmed = String(rawInput || '').trim();
  const allWorkflows = listWorkflows();
  const activeFlows = allWorkflows.filter((f) => f.isActive);
  const blockMap = new Map(collectStepBlocks(activeFlows).map((b) => [b.key, b]));

  if (!trimmed) {
    return {
      matched: false,
      mode: 'empty',
      reason: 'Chưa nhập lệnh /flow.',
      autoApprove: false,
      steps: [],
      promptRemainder: ''
    };
  }

  const legacyMatch = trimmed.match(/^\/(todo|fix|planning|ask)(?=$|[\s:])([\s\S]*)$/i);
  if (allowLegacy && legacyMatch) {
    const slug = legacyMatch[1].toLowerCase();
    const matchedFlow =
      activeFlows.find((f) => f.slug === slug) ||
      allWorkflows.find((f) => f.slug === slug);
    const afterLegacy = String(legacyMatch[2] || '').replace(/^[:\s]+/, '').trim();
    const flagRes = consumeLeadingAutoFlags(afterLegacy);
    if (matchedFlow) {
      return {
        matched: true,
        mode: 'legacy',
        commandType: `/${slug}`,
        flowSlug: matchedFlow.slug,
        flowName: matchedFlow.name,
        flowMode: matchedFlow.mode,
        autoApprove: flagRes.autoApprove,
        loopEnabled: matchedFlow.loopEnabled,
        maxRetries: matchedFlow.maxRetries,
        circuitBreakerRca: matchedFlow.circuitBreakerRca,
        steps: enrichResolvedSteps(matchedFlow.steps, matchedFlow.slug, { autoApprove: flagRes.autoApprove }),
        tokensConsumed: [slug, ...flagRes.flags],
        promptRemainder: flagRes.remainder,
        gatewayHeaderHint: `flow:${matchedFlow.slug}`
      };
    }
  }

  const flowPrefixMatch = trimmed.match(/^\/flow(?=$|[\s:])([\s\S]*)$/i);
  if (!flowPrefixMatch) {
    return {
      matched: false,
      mode: 'not_flow',
      reason: 'Lệnh phải bắt đầu bằng /flow.',
      autoApprove: false,
      steps: [],
      promptRemainder: trimmed
    };
  }

  const afterFlow = String(flowPrefixMatch[1] || '').replace(/^[:\s]+/, '').trim();
  if (!afterFlow) {
    return {
      matched: true,
      mode: 'list',
      commandType: '/flow',
      flowSlug: null,
      flowName: 'Danh sách Flows đang bật',
      flowMode: 'readonly',
      autoApprove: false,
      loopEnabled: false,
      maxRetries: 0,
      circuitBreakerRca: false,
      steps: [],
      activeFlows: activeFlows.map((f) => ({
        slug: f.slug,
        name: f.name,
        mode: f.mode,
        stepKeys: (f.steps || []).map((s) => s.key)
      })),
      availableStepBlocks: Array.from(blockMap.keys()),
      tokensConsumed: [],
      promptRemainder: ''
    };
  }

  // Consume optional leading auto-run flags (/flow --auto todo ...)
  const leadingFlags = consumeLeadingAutoFlags(afterFlow);
  const parseBody = leadingFlags.remainder;

  if (!parseBody) {
    return {
      matched: true,
      mode: 'list',
      commandType: '/flow',
      flowSlug: null,
      flowName: 'Danh sách Flows đang bật',
      flowMode: 'readonly',
      autoApprove: leadingFlags.autoApprove,
      loopEnabled: false,
      maxRetries: 0,
      circuitBreakerRca: false,
      steps: [],
      activeFlows: activeFlows.map((f) => ({
        slug: f.slug,
        name: f.name,
        mode: f.mode,
        stepKeys: (f.steps || []).map((s) => s.key)
      })),
      availableStepBlocks: Array.from(blockMap.keys()),
      tokensConsumed: [...leadingFlags.flags],
      promptRemainder: ''
    };
  }

  // Tokenize leading segments preserving byte/char offsets for clean remainder slicing
  const rawTokens = [];
  const tokenRe = /\S+/g;
  let m;
  while ((m = tokenRe.exec(parseBody)) !== null && rawTokens.length < 16) {
    const cleanToken = m[0].replace(/[:.,;!?]+$/g, '').toLowerCase();
    rawTokens.push({
      raw: m[0],
      clean: cleanToken,
      start: m.index,
      end: m.index + m[0].length
    });
  }

  const first = rawTokens[0];
  if (!first) {
    return {
      matched: true,
      mode: 'list',
      commandType: '/flow',
      flowSlug: null,
      flowName: 'Danh sách Flows đang bật',
      autoApprove: leadingFlags.autoApprove,
      steps: [],
      tokensConsumed: [...leadingFlags.flags],
      promptRemainder: ''
    };
  }

  if (first.clean === 'list' || first.clean === 'help') {
    return {
      matched: true,
      mode: 'list',
      commandType: '/flow',
      flowSlug: null,
      flowName: 'Danh sách Flows đang bật',
      flowMode: 'readonly',
      autoApprove: leadingFlags.autoApprove,
      loopEnabled: false,
      maxRetries: 0,
      circuitBreakerRca: false,
      steps: [],
      activeFlows: activeFlows.map((f) => ({
        slug: f.slug,
        name: f.name,
        mode: f.mode,
        stepKeys: (f.steps || []).map((s) => s.key)
      })),
      availableStepBlocks: Array.from(blockMap.keys()),
      tokensConsumed: [...leadingFlags.flags, first.clean],
      promptRemainder: parseBody.slice(first.end).trim()
    };
  }

  // Mode 1: Active registered workflow
  const activeFlow = activeFlows.find((f) => f.slug === first.clean);
  if (activeFlow) {
    const trailingFlags = consumeLeadingAutoFlags(parseBody.slice(first.end));
    const autoApprove = leadingFlags.autoApprove || trailingFlags.autoApprove;
    return {
      matched: true,
      mode: 'registered',
      commandType: `/flow ${activeFlow.slug}`,
      flowSlug: activeFlow.slug,
      flowName: activeFlow.name,
      flowMode: activeFlow.mode,
      autoApprove,
      loopEnabled: activeFlow.loopEnabled,
      maxRetries: activeFlow.maxRetries,
      circuitBreakerRca: activeFlow.circuitBreakerRca,
      steps: enrichResolvedSteps(activeFlow.steps, activeFlow.slug, { autoApprove }),
      tokensConsumed: [...leadingFlags.flags, activeFlow.slug, ...trailingFlags.flags],
      promptRemainder: trailingFlags.remainder,
      gatewayHeaderHint: `flow:${activeFlow.slug}`
    };
  }

  // Check if first token matches a disabled workflow
  const inactiveFlow = allWorkflows.find((f) => f.slug === first.clean && !f.isActive);
  if (inactiveFlow) {
    const trailingFlags = consumeLeadingAutoFlags(parseBody.slice(first.end));
    return {
      matched: false,
      mode: 'inactive',
      commandType: `/flow ${inactiveFlow.slug}`,
      flowSlug: inactiveFlow.slug,
      flowName: inactiveFlow.name,
      autoApprove: leadingFlags.autoApprove || trailingFlags.autoApprove,
      reason: `Flow "/flow ${inactiveFlow.slug}" hiện đang tắt. Hãy bật lại flow này trước khi sử dụng.`,
      steps: [],
      tokensConsumed: [...leadingFlags.flags, inactiveFlow.slug, ...trailingFlags.flags],
      promptRemainder: trailingFlags.remainder
    };
  }

  // Mode 2: Ad-hoc step block chaining (/flow plan code test [--auto] ...)
  const matchedBlocks = [];
  let lastMatchedEnd = 0;
  for (const tok of rawTokens) {
    if (!tok.clean || !blockMap.has(tok.clean)) break;
    matchedBlocks.push(blockMap.get(tok.clean));
    lastMatchedEnd = tok.end;
  }

  if (matchedBlocks.length > 0) {
    const consumedKeys = matchedBlocks.map((b) => b.key);
    const adhocSteps = matchedBlocks.map((b, idx) => ({
      id: `adhoc_${idx + 1}_${b.key}`,
      key: b.key,
      title: b.title,
      instruction: b.instruction,
      outputContract: b.outputContract || STEP_CONTRACT_DEFAULTS[b.key] || '',
      skillRef: b.skillRef || '',
      comboRef: b.comboRef || '',
      approvalMode: b.approvalMode || (b.requireApproval ? 'always' : 'off'),
      requireApproval: Boolean(b.requireApproval),
      parallelGroup: b.parallelGroup || '',
      condition: b.condition || '',
      runAsSubagent: Boolean(b.runAsSubagent),
      subagentModel: normalizeSubagentModel(b.subagentModel)
    }));

    const trailingFlags = consumeLeadingAutoFlags(parseBody.slice(lastMatchedEnd));
    const autoApprove = leadingFlags.autoApprove || trailingFlags.autoApprove;
    return {
      matched: true,
      mode: 'adhoc',
      commandType: `/flow ${consumedKeys.join(' ')}`,
      flowSlug: 'custom',
      flowName: `Ghép bước nóng (${consumedKeys.join(' → ')})`,
      flowMode: 'standard',
      autoApprove,
      loopEnabled: consumedKeys.includes('test') && consumedKeys.includes('code'),
      maxRetries: 3,
      circuitBreakerRca: true,
      steps: enrichResolvedSteps(adhocSteps, 'custom', { autoApprove }),
      tokensConsumed: [...leadingFlags.flags, ...consumedKeys, ...trailingFlags.flags],
      promptRemainder: trailingFlags.remainder,
      gatewayHeaderHint: 'flow:custom'
    };
  }

  return {
    matched: false,
    mode: 'unmatched',
    commandType: '/flow',
    flowSlug: null,
    autoApprove: leadingFlags.autoApprove,
    reason: `Không tìm thấy flow "/flow ${first.clean}" hoặc mã bước ghép nóng hợp lệ.`,
    unknownToken: first.clean,
    availableFlows: activeFlows.map((f) => f.slug),
    availableStepBlocks: Array.from(blockMap.keys()),
    steps: [],
    tokensConsumed: [...leadingFlags.flags],
    promptRemainder: parseBody
  };
}

function exportWorkflowsBundle() {
  const workflows = listWorkflows();
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    app: 'Brakthroonam Router',
    count: workflows.length,
    workflows
  };
}

function importWorkflowsBundle(payload = {}) {
  const db = getDb();
  ensureDefaultWorkflows(db);

  const mode = payload?.mode === 'overwrite' ? 'overwrite' : 'merge';
  const rawList = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.workflows)
      ? payload.workflows
      : null;

  if (!rawList || rawList.length === 0) {
    throw createWorkflowError(400, 'File JSON import phải chứa mảng "workflows" không rỗng.');
  }

  const seenSlugs = new Set();
  const normalizedItems = rawList.map((item, idx) => {
    const slug = normalizeSlug(item?.slug ?? item?.name);
    if (seenSlugs.has(slug)) {
      throw createWorkflowError(400, `File import chứa slug trùng lặp "/flow ${slug}" tại mục #${idx + 1}.`);
    }
    seenSlugs.add(slug);

    const name = String(item?.name ?? '').trim();
    if (!name) {
      throw createWorkflowError(400, `Flow "${slug}" trong file import thiếu tên flow.`);
    }

    const flowMode = item?.mode === 'readonly' ? 'readonly' : 'standard';
    const isActive = item?.isActive === false || item?.is_active === 0 ? 0 : 1;
    const loopEnabled = flowMode === 'readonly' ? 0 : (item?.loopEnabled || item?.loop_enabled ? 1 : 0);
    const maxRetries = clampRetries(item?.maxRetries ?? item?.max_retries);
    const circuitBreakerRca =
      item?.circuitBreakerRca === false || item?.circuit_breaker_rca === 0 ? 0 : 1;
    const steps = normalizeSteps(item?.steps);
    const guardrails = normalizeGuardrails(item?.guardrails);

    return {
      slug,
      name,
      description: String(item?.description ?? '').trim(),
      mode: flowMode,
      isActive,
      loopEnabled,
      maxRetries,
      circuitBreakerRca,
      guardrails,
      steps
    };
  });

  let created = 0;
  let updated = 0;
  let skipped = 0;

  const findBySlugStmt = db.prepare('SELECT * FROM workflows WHERE slug = ?');
  const maxOrderStmt = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as maxOrder FROM workflows');
  const insertStmt = db.prepare(`
    INSERT INTO workflows (
      id, slug, name, description, mode, is_active, is_builtin,
      loop_enabled, max_retries, circuit_breaker_rca, steps_json, guardrails_json, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
  `);
  const updateStmt = db.prepare(`
    UPDATE workflows
    SET name = ?, description = ?, mode = ?, is_active = ?,
        loop_enabled = ?, max_retries = ?, circuit_breaker_rca = ?, steps_json = ?,
        guardrails_json = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `);

  const runImport = db.transaction((items) => {
    let sortCursor = Number(maxOrderStmt.get()?.maxOrder || 0);
    for (const item of items) {
      const existingRow = findBySlugStmt.get(item.slug);
      if (existingRow) {
        if (mode === 'overwrite') {
          recordWorkflowVersion(db, rowToWorkflow(existingRow), 'Trước khi import ghi đè');
          updateStmt.run(
            item.name,
            item.description,
            item.mode,
            item.isActive,
            item.loopEnabled,
            item.maxRetries,
            item.circuitBreakerRca,
            JSON.stringify(item.steps),
            JSON.stringify(item.guardrails),
            existingRow.id
          );
          updated++;
        } else {
          skipped++;
        }
      } else {
        sortCursor++;
        insertStmt.run(
          `wf_${crypto.randomUUID().slice(0, 8)}`,
          item.slug,
          item.name,
          item.description,
          item.mode,
          item.isActive,
          item.loopEnabled,
          item.maxRetries,
          item.circuitBreakerRca,
          JSON.stringify(item.steps),
          JSON.stringify(item.guardrails),
          sortCursor
        );
        created++;
      }
    }
  });

  runImport(normalizedItems);

  return {
    success: true,
    mode,
    created,
    updated,
    skipped,
    totalProcessed: normalizedItems.length,
    workflows: listWorkflows()
  };
}

function runWorkflowPreflight(steps = []) {
  const { getCombosWithTelemetry } = require('./comboService');
  const { listAllGlobalSkills } = require('./skillSyncService');

  const combos = getCombosWithTelemetry();
  const comboMap = new Map(combos.map((c) => [String(c.name || '').trim(), c]));
  const catalog = listAllGlobalSkills();
  const skillMap = new Map((catalog.skills || []).map((s) => [String(s.id || '').trim(), s]));

  let errorCount = 0;
  let warningCount = 0;
  let readyCount = 0;

  const stepChecks = (Array.isArray(steps) ? steps : []).map((step, idx) => {
    const comboName = String(step?.comboRef || '').trim() || 'combo-code';
    const isExplicitCombo = Boolean(String(step?.comboRef || '').trim());
    const combo = comboMap.get(comboName);

    let comboHealth = { name: comboName, isDefaultFallback: !isExplicitCombo, status: 'ready', readyModelsCount: 0, totalModels: 0, message: '' };
    if (!combo) {
      comboHealth = {
        ...comboHealth,
        status: 'error',
        message: `Combo "${comboName}" không tồn tại.`
      };
    } else if (combo.is_active === 0) {
      comboHealth = {
        ...comboHealth,
        status: 'error',
        totalModels: (combo.models || []).length,
        message: `Combo "${comboName}" đang bị tắt.`
      };
    } else if ((combo.models || []).length === 0) {
      comboHealth = {
        ...comboHealth,
        status: 'error',
        message: `Combo "${comboName}" chưa có model nào.`
      };
    } else if (Number(combo.readyModelsCount || 0) === 0) {
      comboHealth = {
        ...comboHealth,
        status: 'warning',
        totalModels: (combo.models || []).length,
        readyModelsCount: 0,
        message: `Combo "${comboName}" không có account/model sẵn sàng (0/${(combo.models || []).length}).`
      };
    } else {
      comboHealth = {
        ...comboHealth,
        status: 'ready',
        totalModels: (combo.models || []).length,
        readyModelsCount: Number(combo.readyModelsCount || 0),
        message: `${combo.readyModelsCount}/${(combo.models || []).length} model sẵn sàng`
      };
    }

    const skillId = String(step?.skillRef || '').trim();
    let skillHealth = null;
    if (skillId) {
      const skill = skillMap.get(skillId);
      if (!skill) {
        skillHealth = { id: skillId, status: 'warning', message: `Skill "${skillId}" chưa có trong kho Skills.` };
      } else if (skill.status !== 'active') {
        skillHealth = { id: skillId, status: 'warning', message: `Skill "${skillId}" đang tạm tắt.` };
      } else {
        skillHealth = { id: skillId, status: 'ready', message: 'Skill đang bật' };
      }
    }

    const issues = [];
    if (comboHealth.status !== 'ready') issues.push({ level: comboHealth.status, target: 'combo', message: comboHealth.message });
    if (skillHealth && skillHealth.status !== 'ready') issues.push({ level: skillHealth.status, target: 'skill', message: skillHealth.message });

    const stepStatus = issues.some((i) => i.level === 'error')
      ? 'error'
      : issues.length > 0
        ? 'warning'
        : 'ready';

    if (stepStatus === 'error') errorCount++;
    else if (stepStatus === 'warning') warningCount++;
    else readyCount++;

    return {
      stepNumber: idx + 1,
      key: step?.key || `step-${idx + 1}`,
      title: step?.title || '',
      status: stepStatus,
      comboHealth,
      skillHealth,
      issues
    };
  });

  return {
    status: errorCount > 0 ? 'blocked' : warningCount > 0 ? 'warning' : 'ready',
    errorCount,
    warningCount,
    readyCount,
    steps: stepChecks
  };
}

function validateProjectDir(rawDir) {
  const cleaned = String(rawDir ?? '').trim();
  if (!cleaned) {
    throw createWorkflowError(400, 'Vui lòng nhập đường dẫn thư mục dự án.');
  }
  const resolvedDir = path.resolve(cleaned);
  if (!fs.existsSync(resolvedDir)) {
    throw createWorkflowError(400, `Thư mục dự án không tồn tại: ${resolvedDir}`);
  }
  let stat;
  try {
    stat = fs.statSync(resolvedDir);
  } catch {
    throw createWorkflowError(400, `Không thể truy cập thư mục: ${resolvedDir}`);
  }
  if (!stat.isDirectory()) {
    throw createWorkflowError(400, `Đường dẫn không phải là thư mục: ${resolvedDir}`);
  }
  return resolvedDir;
}

function saveProjectFlows(projectDir, { slugs = null } = {}) {
  const resolvedDir = validateProjectDir(projectDir);
  const all = listWorkflows();
  const filterSet = Array.isArray(slugs) && slugs.length > 0
    ? new Set(slugs.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean))
    : null;
  const selected = filterSet
    ? all.filter((w) => filterSet.has(w.slug))
    : all.filter((w) => w.isActive);

  if (selected.length === 0) {
    throw createWorkflowError(400, 'Không có flow nào phù hợp để lưu ra file dự án.');
  }

  const filePath = path.join(resolvedDir, '.ai-router', 'flows.json');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const payload = {
    version: 1,
    scope: 'project',
    projectDir: resolvedDir,
    savedAt: new Date().toISOString(),
    count: selected.length,
    workflows: selected
  };
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

  return {
    success: true,
    filePath,
    count: selected.length
  };
}

function loadProjectFlows(projectDir, { mode = 'merge' } = {}) {
  const resolvedDir = validateProjectDir(projectDir);
  const filePath = path.join(resolvedDir, '.ai-router', 'flows.json');
  if (!fs.existsSync(filePath)) {
    throw createWorkflowError(404, `Chưa tìm thấy file cấu hình tại ${filePath}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    throw createWorkflowError(400, `File ${filePath} không phải JSON hợp lệ.`);
  }

  const importRes = importWorkflowsBundle({
    ...(Array.isArray(parsed) ? { workflows: parsed } : parsed),
    mode: mode === 'overwrite' ? 'overwrite' : 'merge'
  });

  return {
    ...importRes,
    filePath
  };
}

function isPrivateOrLoopbackHost(hostname = '') {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host === '::1' || host === '0.0.0.0' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

async function importWorkflowsFromUrl(rawUrl, { mode = 'merge' } = {}) {
  const cleaned = String(rawUrl ?? '').trim();
  if (!cleaned) {
    throw createWorkflowError(400, 'Vui lòng nhập URL file JSON cần import.');
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(cleaned);
  } catch {
    throw createWorkflowError(400, 'URL không hợp lệ.');
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw createWorkflowError(400, 'Chỉ hỗ trợ giao thức HTTP hoặc HTTPS.');
  }

  if (process.env.ALLOW_LOCAL_WORKFLOW_IMPORT !== '1' && isPrivateOrLoopbackHost(parsedUrl.hostname)) {
    throw createWorkflowError(400, 'Vì lý do bảo mật SSRF, không cho phép import từ địa chỉ localhost hoặc mạng nội bộ.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let rawText = '';

  try {
    const res = await fetch(parsedUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json, text/plain;q=0.9' },
      signal: controller.signal
    });
    if (!res.ok) {
      throw createWorkflowError(400, `Tải URL thất bại (HTTP ${res.status}).`);
    }
    rawText = await res.text();
  } catch (err) {
    if (err.statusCode) throw err;
    if (err.name === 'AbortError') {
      throw createWorkflowError(408, 'Hết thời gian chờ khi tải URL (tối đa 8 giây).');
    }
    throw createWorkflowError(400, `Không thể tải dữ liệu từ URL: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }

  if (Buffer.byteLength(rawText, 'utf8') > MAX_URL_IMPORT_BYTES) {
    throw createWorkflowError(400, 'File JSON từ URL vượt quá giới hạn 512KB.');
  }

  let jsonPayload;
  try {
    jsonPayload = JSON.parse(rawText);
  } catch {
    throw createWorkflowError(400, 'Dữ liệu trả về từ URL không phải JSON hợp lệ.');
  }

  const result = importWorkflowsBundle({
    ...(Array.isArray(jsonPayload) ? { workflows: jsonPayload } : jsonPayload),
    mode: mode === 'overwrite' ? 'overwrite' : 'merge'
  });

  return {
    ...result,
    sourceUrl: parsedUrl.toString()
  };
}

module.exports = {
  DEFAULT_WORKFLOWS,
  STEP_CONTRACT_DEFAULTS,
  listWorkflows,
  getWorkflowById,
  getWorkflowBySlug,
  createWorkflow,
  updateWorkflow,
  toggleWorkflow,
  duplicateWorkflow,
  deleteWorkflow,
  resetBuiltinWorkflows,
  listWorkflowVersions,
  restoreWorkflowVersion,
  collectStepBlocks,
  renderSingleFlowMarkdown,
  renderFlowMasterSkill,
  getFlowSyncPreview,
  getFlowSyncStatus,
  syncFlowSkill,
  unsyncFlowSkill,
  autoSyncInstalledTargets,
  resolveFlowCommand,
  runWorkflowPreflight,
  exportWorkflowsBundle,
  importWorkflowsBundle,
  saveProjectFlows,
  loadProjectFlows,
  importWorkflowsFromUrl
};
