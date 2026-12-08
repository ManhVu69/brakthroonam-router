const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getDb } = require('../db');
const { getAgentTargetsMeta } = require('./skillSyncService');

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const STEP_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const RESERVED_SLUGS = new Set(['list', 'help', 'all', 'sync', 'preview', 'new', 'create']);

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
        skillRef: '',
        comboRef: 'combo-plan',
        requireApproval: true
      },
      {
        id: 'step_todo_code',
        key: 'code',
        title: 'Triển khai mã nguồn',
        instruction: 'Triển khai mã nguồn sạch, tái sử dụng helper có sẵn, tuân thủ kiến trúc dự án và design tokens.',
        skillRef: '',
        comboRef: 'combo-code',
        requireApproval: false
      },
      {
        id: 'step_todo_test',
        key: 'test',
        title: 'Kiểm thử & xác minh build',
        instruction: 'Chạy linter, build và bộ test tự động liên quan; xác minh không phát sinh lỗi hay hồi quy.',
        skillRef: '',
        comboRef: 'combo-test',
        requireApproval: false
      },
      {
        id: 'step_todo_review',
        key: 'review',
        title: 'Thẩm định đa chiều',
        instruction: 'Thẩm định mã nguồn theo 3 góc nhìn: đúng nghiệp vụ & chức năng, kiến trúc Clean Code và bảo mật OWASP.',
        skillRef: '',
        comboRef: 'combo-review',
        requireApproval: false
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
        skillRef: '',
        comboRef: 'combo-plan',
        requireApproval: false
      },
      {
        id: 'step_fix_code',
        key: 'code',
        title: 'Sửa đúng trọng tâm lỗi',
        instruction: 'Áp dụng bản vá tối giản đúng vào nguyên nhân đã xác định, không sửa lan man gây rủi ro hồi quy.',
        skillRef: '',
        comboRef: 'combo-code',
        requireApproval: false
      },
      {
        id: 'step_fix_test',
        key: 'test',
        title: 'Chạy test & xác minh bản vá',
        instruction: 'Chạy test tái hiện lỗi, kiểm thử hồi quy, lint và build để chắc chắn lỗi đã được khắc phục.',
        skillRef: '',
        comboRef: 'combo-test',
        requireApproval: false
      },
      {
        id: 'step_fix_review',
        key: 'review',
        title: 'Kiểm tra tác động phụ',
        instruction: 'Rà soát diff để xác nhận sửa triệt để nguyên nhân gốc và không phát sinh tác dụng phụ sang luồng liên quan.',
        skillRef: '',
        comboRef: 'combo-review',
        requireApproval: false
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
        skillRef: '',
        comboRef: 'combo-plan',
        requireApproval: false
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
        skillRef: '',
        comboRef: 'combo-ask',
        requireApproval: false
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

    return {
      id: String(step?.id || `step_${crypto.randomUUID().slice(0, 8)}`),
      key,
      title,
      instruction: String(step?.instruction ?? '').trim(),
      skillRef: String(step?.skillRef ?? '').trim(),
      comboRef: String(step?.comboRef ?? '').trim(),
      requireApproval: Boolean(step?.requireApproval)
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
    steps = Array.isArray(parsed) ? parsed : [];
  } catch {
    steps = [];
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
    sortOrder: Number(row.sort_order || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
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
      loop_enabled, max_retries, circuit_breaker_rca, steps_json, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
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

  db.prepare(`
    UPDATE workflows
    SET slug = ?, name = ?, description = ?, mode = ?, is_active = ?,
        loop_enabled = ?, max_retries = ?, circuit_breaker_rca = ?, steps_json = ?,
        updated_at = CURRENT_TIMESTAMP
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
    steps: clonedSteps
  });
}

function deleteWorkflow(id) {
  const db = getDb();
  const existing = getWorkflowById(id);
  if (!existing) {
    throw createWorkflowError(404, `Không tìm thấy flow "${id}".`);
  }
  db.prepare('DELETE FROM workflows WHERE id = ?').run(id);
  return { success: true, id };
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
        map.set(key, {
          key,
          title: step.title,
          instruction: step.instruction,
          skillRef: step.skillRef || '',
          comboRef: step.comboRef || '',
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
  const lines = [
    `# Flow: /flow ${flow.slug} — ${flow.name}`,
    '',
    flow.description ? flow.description : null,
    flow.description ? '' : null,
    `- **Chế độ:** ${modeLabel}`,
    flow.loopEnabled && flow.mode !== 'readonly'
      ? `- **Vòng lặp kiểm chứng:** Tối đa ${flow.maxRetries} lần${flow.circuitBreakerRca ? ` · Ngắt mạch & báo cáo RCA ở lần ${flow.maxRetries + 1}` : ''}`
      : '- **Vòng lặp:** Chạy tuần tự 1 lượt',
    ''
  ].filter((l) => l !== null);

  if (flow.mode === 'readonly') {
    lines.push(
      '> [!IMPORTANT]',
      '> **CHẾ ĐỘ READ-ONLY:** Tuyệt đối không sửa đổi, tạo mới hoặc xóa mã nguồn trong bất kỳ bước nào của flow này.',
      ''
    );
  }

  lines.push('## Trình Tự Các Bước', '');

  (flow.steps || []).forEach((step, idx) => {
    lines.push(`### ${idx + 1}. \`${step.key}\` — ${step.title}`);
    if (step.instruction) {
      lines.push(step.instruction);
    } else {
      lines.push(`Thực hiện nhiệm vụ thuộc bước "${step.title}".`);
    }
    if (step.skillRef) {
      lines.push(`- **Skill tham chiếu:** \`${step.skillRef}\` (đọc \`SKILL.md\` của skill này trước khi thực hiện nếu có sẵn).`);
    }
    if (step.comboRef) {
      lines.push(`- **Combo ưu tiên (khi gọi Gateway /v1):** \`${step.comboRef}\``);
    }
    if (step.requireApproval) {
      lines.push(
        '- **Cổng duyệt bắt buộc:** Trình bày rõ kết quả bước này và dừng lại chờ người dùng xác nhận trước khi sang bước tiếp theo.'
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
        const attachments = [b.skillRef ? `skill:${b.skillRef}` : '', b.comboRef ? `combo:${b.comboRef}` : '']
          .filter(Boolean)
          .join(', ') || '—';
        const goal = b.instruction || b.title;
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

Khi người dùng gọi \`/flow <các tham số...> <nội dung yêu cầu>\`, hãy tách các từ khóa đầu ngay sau \`/flow\` theo 3 trường hợp:

1. **Chế độ 1 — Flow dựng sẵn (\`/flow <tên-flow> <yêu cầu>\`):**
   - Nếu từ khóa đầu tiên khớp một \`slug\` trong bảng **Danh Sách Flow Đang Bật** bên dưới (ví dụ: \`/flow todo ...\`, \`/flow fix ...\`, \`/flow ui-build ...\`), hãy đọc ngay file \`flows/<slug>.md\` nằm cùng thư mục skill \`flow/\` và tuân thủ nghiêm ngặt từng bước, cổng duyệt và quy tắc vòng lặp trong file đó.
2. **Chế độ 2 — Ghép bước nóng (\`/flow <bước-1> <bước-2> <bước-3> <yêu cầu>\`):**
   - Nếu từ khóa đầu không phải một tên flow nhưng các từ khóa liên tiếp ngay sau \`/flow\` khớp các mã trong bảng **Bước Ghép Nóng (Ad-hoc Step Blocks)** (ví dụ: \`/flow plan code test ...\`, \`/flow ask review ...\`), hãy xâu chuỗi và thực thi lần lượt từng bước từ trái sang phải cho yêu cầu của người dùng.
3. **Chế độ 3 — Liệt kê (\`/flow\` hoặc \`/flow list\`):**
   - Nếu không có tham số hoặc gõ \`list\`, hãy tóm tắt nhanh danh sách các flow đang bật và các mã bước có thể ghép nóng.

## 2. Danh Sách Flow Đang Bật (${activeFlows.length})

| Lệnh | Tên Flow | Luồng Bước | Chế Độ | Chi Tiết |
| --- | --- | --- | --- | --- |
${flowRows.join('\n')}

## 3. Bước Ghép Nóng (Ad-hoc Step Blocks)

| Mã Bước | Tên Bước | Gắn Kèm | Mục Tiêu Thực Thi |
| --- | --- | --- | --- |
${stepRows.join('\n')}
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

  return {
    success: true,
    unsyncedTarget: cleanKey,
    syncStatus: getFlowSyncStatus()
  };
}

module.exports = {
  DEFAULT_WORKFLOWS,
  listWorkflows,
  getWorkflowById,
  getWorkflowBySlug,
  createWorkflow,
  updateWorkflow,
  toggleWorkflow,
  duplicateWorkflow,
  deleteWorkflow,
  collectStepBlocks,
  renderSingleFlowMarkdown,
  renderFlowMasterSkill,
  getFlowSyncPreview,
  getFlowSyncStatus,
  syncFlowSkill,
  unsyncFlowSkill
};
