const { getDb } = require('../db');

const VALID_STRATEGIES = new Set(['fallback', 'round-robin', 'weighted']);
const COMBO_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;

const ROLE_COMBO_MAP = {
  'combo-plan': { roleKeys: ['planner'], policyField: 'planningModel' },
  'combo-code': { roleKeys: ['coder'] },
  'combo-test': { roleKeys: ['tester'] },
  'combo-review': { roleKeys: ['review_functional', 'review_architecture', 'review_security'] },
  'combo-ask': { roleKeys: ['ask'], policyField: 'askModel' }
};

const rrCursorMap = new Map();

function createHttpError(statusCode, message, extra = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  Object.assign(err, extra);
  return err;
}

function validateComboName(name) {
  const clean = String(name || '').trim();
  if (!clean) {
    throw createHttpError(400, 'Tên combo không được để trống');
  }
  if (!COMBO_NAME_RE.test(clean)) {
    throw createHttpError(400, 'Tên combo chỉ được chứa chữ cái, số và ký tự . _ : - (không có khoảng trắng)');
  }
  return clean;
}

function normalizeStrategy(strategy) {
  const clean = String(strategy || 'fallback').trim().toLowerCase();
  return VALID_STRATEGIES.has(clean) ? clean : 'fallback';
}

function normalizeModels(models) {
  if (!Array.isArray(models)) {
    throw createHttpError(400, 'Danh sách models phải là một mảng hợp lệ');
  }
  const seen = new Set();
  const clean = [];
  for (const item of models) {
    const m = String(item || '').trim();
    if (m && !seen.has(m)) {
      seen.add(m);
      clean.push(m);
    }
  }
  if (clean.length === 0) {
    throw createHttpError(400, 'Vui lòng chọn ít nhất 1 model cho Combo');
  }
  return clean;
}

function normalizeWeights(weights, models = []) {
  let raw = weights;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = {};
    }
  }
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const m of models) {
    const n = Number(src[m]);
    out[m] = Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 1;
  }
  return out;
}

function safeParseJson(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function formatComboRow(row) {
  if (!row) return null;
  const models = safeParseJson(row.models, []);
  const weights = safeParseJson(row.weights, {});
  return {
    ...row,
    strategy: normalizeStrategy(row.strategy),
    is_active: row.is_active === 0 ? 0 : 1,
    models: Array.isArray(models) ? models : [],
    weights: weights && typeof weights === 'object' && !Array.isArray(weights) ? weights : {}
  };
}

function listCombos() {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM combos ORDER BY created_at DESC").all();
  return rows.map(formatComboRow);
}

function getComboById(id) {
  const db = getDb();
  const row = db.prepare("SELECT * FROM combos WHERE id = ?").get(id);
  return formatComboRow(row);
}

function getComboByName(name, { activeOnly = false } = {}) {
  const db = getDb();
  const sql = activeOnly
    ? "SELECT * FROM combos WHERE name = ? AND COALESCE(is_active, 1) = 1"
    : "SELECT * FROM combos WHERE name = ?";
  const row = db.prepare(sql).get(name);
  return formatComboRow(row);
}

function createCombo({ name, strategy = 'fallback', models = [], weights = {}, is_active = 1, overwrite = true }) {
  const db = getDb();
  const cleanName = validateComboName(name);
  const cleanModels = normalizeModels(models);
  const cleanStrategy = normalizeStrategy(strategy);
  const cleanWeights = normalizeWeights(weights, cleanModels);

  if (!overwrite) {
    const existing = getComboByName(cleanName);
    if (existing) {
      throw createHttpError(409, `Combo "${cleanName}" đã tồn tại`, {
        code: 'COMBO_EXISTS',
        existingId: existing.id
      });
    }
  }

  const id = 'combo_' + Math.random().toString(36).substring(2, 10);
  const modelsJson = JSON.stringify(cleanModels);
  const weightsJson = JSON.stringify(cleanWeights);
  const activeFlag = is_active === 0 || is_active === false ? 0 : 1;

  db.prepare(`
    INSERT INTO combos (id, name, strategy, models, weights, is_active)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET
      strategy = excluded.strategy,
      models = excluded.models,
      weights = excluded.weights,
      is_active = excluded.is_active,
      updated_at = CURRENT_TIMESTAMP
  `).run(id, cleanName, cleanStrategy, modelsJson, weightsJson, activeFlag);

  return getComboByName(cleanName);
}

function deleteCombo(id) {
  const db = getDb();
  db.prepare("DELETE FROM combos WHERE id = ?").run(id);
  return { success: true };
}

function updateCombo(id, { name, strategy, models, weights, is_active }) {
  const db = getDb();
  const existing = getComboById(id);
  if (!existing) return null;

  const fields = [];
  const params = [];
  let effectiveModels = existing.models;

  if (name !== undefined) {
    fields.push("name = ?");
    params.push(validateComboName(name));
  }
  if (strategy !== undefined) {
    fields.push("strategy = ?");
    params.push(normalizeStrategy(strategy));
  }
  if (models !== undefined) {
    effectiveModels = normalizeModels(models);
    fields.push("models = ?");
    params.push(JSON.stringify(effectiveModels));
  }
  if (weights !== undefined) {
    fields.push("weights = ?");
    params.push(JSON.stringify(normalizeWeights(weights, effectiveModels)));
  } else if (models !== undefined) {
    fields.push("weights = ?");
    params.push(JSON.stringify(normalizeWeights(existing.weights, effectiveModels)));
  }
  if (is_active !== undefined) {
    fields.push("is_active = ?");
    params.push(is_active === 0 || is_active === false ? 0 : 1);
  }
  if (fields.length === 0) return existing;

  fields.push("updated_at = CURRENT_TIMESTAMP");
  params.push(id);

  const info = db.prepare(`UPDATE combos SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  if (info.changes === 0) return null;
  return getComboById(id);
}

function toggleCombo(id, isActive) {
  const existing = getComboById(id);
  if (!existing) return null;
  const currentActive = existing.is_active === 0 ? 0 : 1;
  const nextActive = isActive !== undefined
    ? (isActive === 0 || isActive === false ? 0 : 1)
    : (currentActive ? 0 : 1);
  return updateCombo(id, { is_active: nextActive });
}

function orderComboModels(combo, { advanceCursor = true, randomFn = Math.random } = {}) {
  const models = Array.isArray(combo?.models) ? [...combo.models] : [];
  if (models.length <= 1) return models;

  const strategy = normalizeStrategy(combo.strategy);
  if (strategy === 'round-robin') {
    const key = combo.name || combo.id || 'default';
    const idx = (rrCursorMap.get(key) || 0) % models.length;
    if (advanceCursor) {
      rrCursorMap.set(key, (idx + 1) % models.length);
    }
    return [...models.slice(idx), ...models.slice(0, idx)];
  }

  if (strategy === 'weighted') {
    const weights = combo.weights || {};
    const getWeight = (m) => {
      const n = Number(weights[m]);
      return Number.isFinite(n) && n > 0 ? n : 1;
    };
    const totalWeight = models.reduce((sum, m) => sum + getWeight(m), 0);
    const threshold = Math.max(0, Math.min(0.999999999, Number(randomFn()))) * totalWeight;
    let acc = 0;
    let chosenIdx = models.length - 1;
    for (let i = 0; i < models.length; i++) {
      acc += getWeight(models[i]);
      if (threshold < acc) {
        chosenIdx = i;
        break;
      }
    }
    const chosen = models[chosenIdx];
    const remaining = models
      .map((m, idx) => ({ m, idx, weight: getWeight(m) }))
      .filter((item) => item.idx !== chosenIdx)
      .sort((a, b) => (b.weight !== a.weight ? b.weight - a.weight : a.idx - b.idx))
      .map((item) => item.m);
    return [chosen, ...remaining];
  }

  return models;
}

function _resetStrategyState() {
  rrCursorMap.clear();
}

function syncComboToAgentRoles(combo) {
  const mapping = combo?.name ? ROLE_COMBO_MAP[combo.name] : null;
  if (!mapping || !Array.isArray(combo.models) || combo.models.length === 0) {
    return null;
  }

  const skillSync = require('./skillSyncService');
  const roles = skillSync.loadRoles();
  const primary = combo.models[0];
  const chain = combo.models.slice(1).filter((m, idx, arr) => m && m !== primary && arr.indexOf(m) === idx);

  for (const roleKey of mapping.roleKeys) {
    roles[roleKey] = {
      ...(roles[roleKey] || { id: roleKey }),
      primaryModel: primary,
      fallbackChain: chain
    };
  }
  if (mapping.policyField) {
    roles.pipelinePolicy = {
      ...(roles.pipelinePolicy || {}),
      [mapping.policyField]: primary
    };
  }

  return skillSync.saveRolesAndSyncSkills(roles);
}

function reconcileAgentRolesWithCombos(roles) {
  if (!roles || typeof roles !== 'object') return roles;
  const reconciled = {
    ...roles,
    pipelinePolicy: { ...(roles.pipelinePolicy || {}) }
  };

  for (const [comboName, mapping] of Object.entries(ROLE_COMBO_MAP)) {
    const combo = getComboByName(comboName);
    if (!combo || !Array.isArray(combo.models) || combo.models.length === 0) continue;

    const primary = combo.models[0];
    const chain = combo.models.slice(1).filter((m, idx, arr) => m && m !== primary && arr.indexOf(m) === idx);
    for (const roleKey of mapping.roleKeys) {
      reconciled[roleKey] = {
        ...(reconciled[roleKey] || { id: roleKey }),
        primaryModel: primary,
        fallbackChain: chain
      };
    }
    if (mapping.policyField) {
      reconciled.pipelinePolicy[mapping.policyField] = primary;
    }
  }

  return reconciled;
}

function getCombosWithTelemetry() {
  const db = getDb();
  const combos = listCombos();

  let detectProviderForModel = () => 'gemini';
  try {
    ({ detectProviderForModel } = require('./providerService'));
  } catch (_) {}

  let isAccountExhausted = () => false;
  try {
    ({ isAccountExhausted } = require('./antigravityMitmService'));
  } catch (_) {}

  const activeAccounts = db.prepare(`
    SELECT id, provider, email, name, priority
    FROM provider_accounts
    WHERE is_active = 1
  `).all();

  const accountsByProvider = new Map();
  for (const acc of activeAccounts) {
    const rawProv = String(acc.provider || 'gemini').toLowerCase();
    const unified = rawProv === 'antigravity' ? 'gemini' : rawProv;
    if (!accountsByProvider.has(unified)) {
      accountsByProvider.set(unified, []);
    }
    accountsByProvider.get(unified).push(acc);
  }

  const statsMap = new Map();
  try {
    const rows = db.prepare(`
      SELECT requested_model,
             COUNT(*) as requests24h,
             SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) as okRequests24h,
             AVG(CASE WHEN duration_ms > 0 THEN duration_ms ELSE NULL END) as avgLatencyMs,
             MAX(timestamp) as lastUsedAt
      FROM usage_logs
      WHERE datetime(timestamp) >= datetime('now', '-24 hours') AND requested_model IS NOT NULL
      GROUP BY requested_model
    `).all();
    for (const r of rows) {
      statsMap.set(r.requested_model, {
        requests24h: Number(r.requests24h || 0),
        okRequests24h: Number(r.okRequests24h || 0),
        avgLatencyMs: r.avgLatencyMs ? Math.round(r.avgLatencyMs) : 0,
        lastUsedAt: r.lastUsedAt || null,
        lastActualModel: null
      });
    }

    const latestModels = db.prepare(`
      SELECT requested_model, model
      FROM usage_logs
      WHERE requested_model IS NOT NULL AND status = 'ok'
      ORDER BY id DESC
      LIMIT 300
    `).all();
    for (const row of latestModels) {
      const entry = statsMap.get(row.requested_model);
      if (entry && !entry.lastActualModel) {
        entry.lastActualModel = row.model;
      }
    }
  } catch (_) {}

  return combos.map((combo) => {
    const modelHealth = combo.models.map((modelId) => {
      const provider = detectProviderForModel(modelId);
      const pool = accountsByProvider.get(provider) || [];
      let cooldownAccounts = 0;
      for (const acc of pool) {
        const isDemoted = (acc.priority || 1) >= 90;
        const isExhausted = acc.email ? isAccountExhausted(acc.email) : false;
        if (isDemoted || isExhausted) {
          cooldownAccounts++;
        }
      }
      const activeCount = pool.length;
      const readyAccounts = Math.max(0, activeCount - cooldownAccounts);
      const status = readyAccounts > 0 ? 'ready' : (activeCount > 0 ? 'cooldown' : 'offline');
      return {
        model: modelId,
        provider,
        activeAccounts: activeCount,
        readyAccounts,
        cooldownAccounts,
        status
      };
    });

    const readyModelsCount = modelHealth.filter((h) => h.status === 'ready').length;
    const stats = statsMap.get(combo.name) || {
      requests24h: 0,
      okRequests24h: 0,
      avgLatencyMs: 0,
      lastUsedAt: null,
      lastActualModel: null
    };

    return {
      ...combo,
      modelHealth,
      readyModelsCount,
      stats
    };
  });
}

module.exports = {
  VALID_STRATEGIES,
  ROLE_COMBO_MAP,
  validateComboName,
  normalizeStrategy,
  normalizeWeights,
  listCombos,
  getComboById,
  getComboByName,
  createCombo,
  deleteCombo,
  updateCombo,
  toggleCombo,
  orderComboModels,
  syncComboToAgentRoles,
  reconcileAgentRolesWithCombos,
  getCombosWithTelemetry,
  _resetStrategyState
};
