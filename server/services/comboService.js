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

  try {
    const { recoverStaleDemotedAccountsForProvider } = require('./accountService');
    recoverStaleDemotedAccountsForProvider(db, null);
  } catch (_) {}

  const activeAccounts = db.prepare(`
    SELECT id, provider, email, name, priority, probed_models
    FROM provider_accounts
    WHERE is_active = 1
  `).all();

  const accountsByProvider = new Map();
  for (const acc of activeAccounts) {
    const rawProv = String(acc.provider || 'gemini').toLowerCase();
    const unified = rawProv === 'antigravity' ? 'gemini' : rawProv;
    let parsedProbed = [];
    try {
      parsedProbed = acc.probed_models ? JSON.parse(acc.probed_models) : [];
    } catch {
      parsedProbed = [];
    }
    const enabledModels = new Set();
    const hasProbeData = Array.isArray(parsedProbed) && parsedProbed.length > 0;
    if (hasProbeData) {
      for (const item of parsedProbed) {
        const mId = String(item?.modelId || item?.id || '').trim().toLowerCase();
        if (!mId) continue;
        const isOk = item.statusCode === 200 || item.isSuccess === true;
        if (isOk && item.entitlement !== 'disabled') {
          enabledModels.add(mId);
        }
      }
    }
    if (!accountsByProvider.has(unified)) {
      accountsByProvider.set(unified, []);
    }
    accountsByProvider.get(unified).push({
      ...acc,
      hasProbeData,
      enabledModels
    });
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
      const cleanModel = String(modelId || '')
        .trim()
        .toLowerCase()
        .replace(/^(ag|cx|oc|gm|gemini|antigravity)\//, '');
      const supportedPool = pool.filter((acc) => !acc.hasProbeData || acc.enabledModels.has(cleanModel));
      let cooldownAccounts = 0;
      for (const acc of supportedPool) {
        const isDemoted = (acc.priority || 1) >= 90;
        const isExhausted = provider === 'gemini' && acc.email ? isAccountExhausted(acc.email) : false;
        if (isDemoted || isExhausted) {
          cooldownAccounts++;
        }
      }
      const activeCount = pool.length;
      const supportedAccounts = supportedPool.length;
      const readyAccounts = Math.max(0, supportedAccounts - cooldownAccounts);
      const status = activeCount === 0
        ? 'offline'
        : supportedAccounts === 0
          ? 'unsupported'
          : readyAccounts > 0
            ? 'ready'
            : 'cooldown';
      return {
        model: modelId,
        provider,
        activeAccounts: activeCount,
        supportedAccounts,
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

const COMBO_PURPOSES = {
  reasoning: {
    id: 'reasoning',
    label: 'Tư duy sâu',
    description: 'Ưu tiên model suy luận Tier 1 đang LIVE rồi trượt xuống dự phòng ổn định',
    suggestedName: 'combo-plan',
    suggestedStrategy: 'fallback'
  },
  coding: {
    id: 'coding',
    label: 'Viết Code',
    description: 'Cân bằng chất lượng lập trình, tốc độ phản hồi và độ ổn định đa tài khoản',
    suggestedName: 'combo-code',
    suggestedStrategy: 'fallback'
  },
  fast: {
    id: 'fast',
    label: 'Test / Nhanh',
    description: 'Bậc thang tối ưu cho Test & tác vụ nhanh: đủ thông minh ở #1, nhiều tài khoản nhất, không đốt quota Ultra',
    suggestedName: 'combo-test',
    suggestedStrategy: 'fallback'
  },
  resilient: {
    id: 'resilient',
    label: 'Đa hãng',
    description: 'Xen kẽ giữa các provider đang kết nối để 1 hãng lỗi vẫn chạy tiếp ngay',
    suggestedName: 'combo-resilient',
    suggestedStrategy: 'fallback'
  }
};

function isExcludedFromAutoCombo(modelId, item = null) {
  const id = String(modelId || '').trim();
  if (!id) return true;
  if (item) {
    if (item.entitlement === 'disabled' || item.isInternal === true) return true;
    if (item.statusCode && item.statusCode !== 200) return true;
  }
  const lower = id.toLowerCase();
  if (/disabled$/i.test(lower)) return true;
  if (/^claude-(opus|sonnet)-4[.-]6/i.test(lower)) return true;
  if (/^gemini-3\.8-flash/i.test(lower)) return true;
  if (lower === 'gemini-4-argon') return true;
  if (/(image|imagen|tts|audio|whisper|embedding|moderation|realtime)/i.test(lower)) return true;
  if (/^(chat_\d+|tab_|auto$|research$|chatgpt_alpha_)/i.test(lower)) return true;
  if (/(worker-agy|sonar|orchestrator-neon|-tiered)/i.test(lower)) return true;
  return false;
}

function extractModelFamily(modelId) {
  let fam = String(modelId || '').trim().toLowerCase();
  fam = fam.replace(/^(ag|cx|oc|gm|gemini|antigravity)\//, '');
  let prev;
  do {
    prev = fam;
    fam = fam.replace(/-(xhigh|high|medium|low|thinking|instant|latest|preview|wm)$/, '');
  } while (fam !== prev);
  fam = fam.replace(/-(?:t-mini)+$/, '-mini');
  fam = fam.replace(/(\d+)\.(\d+)/g, '$1-$2');
  if (/^gemini-.*-flash-lite$/.test(fam)) return 'gemini-flash-lite';
  return fam;
}

function loadModelReliabilityStats(db) {
  const map = new Map();
  try {
    const rows = db.prepare(`
      SELECT lower(model) as model,
             COUNT(*) as totalCalls,
             SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) as okCalls,
             AVG(CASE WHEN duration_ms > 0 THEN duration_ms ELSE NULL END) as avgLatencyMs
      FROM usage_logs
      WHERE datetime(timestamp) >= datetime('now', '-7 days') AND model IS NOT NULL
      GROUP BY lower(model)
    `).all();
    for (const r of rows) {
      const totalCalls = Number(r.totalCalls || 0);
      const okCalls = Number(r.okCalls || 0);
      map.set(r.model, {
        totalCalls,
        okCalls,
        successRate: totalCalls > 0 ? okCalls / totalCalls : 1,
        avgLatencyMs: r.avgLatencyMs ? Math.round(Number(r.avgLatencyMs)) : 0
      });
    }
  } catch (_) {}
  return map;
}

function collectEligibleLiveModels() {
  const db = getDb();
  const { PROVIDERS, inferModelTier } = require('./providerService');

  let isAccountExhausted = () => false;
  try {
    ({ isAccountExhausted } = require('./antigravityMitmService'));
  } catch (_) {}

  try {
    const { recoverStaleDemotedAccountsForProvider } = require('./accountService');
    recoverStaleDemotedAccountsForProvider(db, null);
  } catch (_) {}

  const activeAccounts = db.prepare(`
    SELECT id, provider, email, name, priority, probed_models
    FROM provider_accounts
    WHERE is_active = 1
  `).all();

  const healthyAccounts = activeAccounts.filter((acc) => {
    if ((acc.priority || 1) >= 90) return false;
    const rawProv = String(acc.provider || 'gemini').toLowerCase();
    const isGemini = rawProv === 'gemini' || rawProv === 'antigravity';
    if (isGemini && acc.email && isAccountExhausted(acc.email)) return false;
    return true;
  });

  const candidateMap = new Map();
  const probedByProvider = new Map();
  const unprobedByProvider = new Map();

  for (const acc of healthyAccounts) {
    const rawProv = String(acc.provider || 'gemini').toLowerCase();
    const unifiedProv = rawProv === 'antigravity' ? 'gemini' : rawProv;
    let parsed = [];
    try {
      parsed = acc.probed_models ? JSON.parse(acc.probed_models) : [];
    } catch {
      parsed = [];
    }

    if (Array.isArray(parsed) && parsed.length > 0) {
      let eligibleInAcc = 0;
      for (const item of parsed) {
        const modelId = String(item?.modelId || item?.id || '').trim();
        if (isExcludedFromAutoCombo(modelId, item)) continue;
        eligibleInAcc++;

        let entry = candidateMap.get(modelId);
        if (!entry) {
          entry = {
            id: modelId,
            provider: unifiedProv,
            accountSet: new Set(),
            tier: inferModelTier(modelId),
            verified: true,
            remainingSum: 0,
            remainingCount: 0
          };
          candidateMap.set(modelId, entry);
        }
        entry.accountSet.add(acc.id || acc.email || acc.name);
        if (typeof item.remainingFraction === 'number' && Number.isFinite(item.remainingFraction)) {
          entry.remainingSum += item.remainingFraction;
          entry.remainingCount += 1;
        }
      }
      if (eligibleInAcc > 0) {
        probedByProvider.set(unifiedProv, (probedByProvider.get(unifiedProv) || 0) + eligibleInAcc);
      } else {
        unprobedByProvider.set(unifiedProv, (unprobedByProvider.get(unifiedProv) || 0) + 1);
      }
    } else {
      unprobedByProvider.set(unifiedProv, (unprobedByProvider.get(unifiedProv) || 0) + 1);
    }
  }

  // Fallback seeding for active providers whose healthy accounts have not been probed yet
  for (const [prov, unprobedCount] of unprobedByProvider.entries()) {
    if ((probedByProvider.get(prov) || 0) > 0) continue;
    const staticModels = PROVIDERS[prov]?.models || [];
    for (const pm of staticModels) {
      if (isExcludedFromAutoCombo(pm.id)) continue;
      if (!candidateMap.has(pm.id)) {
        const accountSet = new Set();
        for (let i = 0; i < unprobedCount; i++) {
          accountSet.add(`${prov}-unprobed-${i}`);
        }
        candidateMap.set(pm.id, {
          id: pm.id,
          provider: prov,
          accountSet,
          tier: pm.tier || inferModelTier(pm.id),
          verified: false,
          remainingSum: 0,
          remainingCount: 0
        });
      }
    }
  }

  const reliabilityMap = loadModelReliabilityStats(db);

  return Array.from(candidateMap.values()).map((c) => {
    const rel = reliabilityMap.get(c.id.toLowerCase()) || {
      totalCalls: 0,
      okCalls: 0,
      successRate: 1,
      avgLatencyMs: 0
    };
    return {
      id: c.id,
      provider: c.provider,
      readyAccounts: c.accountSet.size,
      tier: c.tier,
      verified: c.verified,
      avgRemainingFraction: c.remainingCount > 0 ? (c.remainingSum / c.remainingCount) : null,
      totalCalls: rel.totalCalls,
      successRate: rel.successRate,
      avgLatencyMs: rel.avgLatencyMs
    };
  });
}

function computeModelVersionBonus(lower) {
  if (lower.includes('6.2') || lower.includes('6-2')) return 10;
  if (lower.includes('6.1') || lower.includes('6-1')) return 8;
  if (lower.includes('5-5') || lower.includes('5.5')) return 8;
  if (/gpt-6(?:-|$)/.test(lower)) return 6;
  if (lower.includes('5.6') || lower.includes('5-6')) return 4;
  if (lower.startsWith('gemini-4-')) return 6;
  if (lower.includes('3.5')) return 5;
  if (lower.includes('3.1') || lower.startsWith('gemini-3-')) return 4;
  if (lower.includes('2.5')) return 2;
  return 0;
}

function hasModelToken(lowerId, token) {
  return new RegExp(`(?:^|[-_./])${token}(?:$|[-_.])`).test(lowerId);
}

function scoreModelForPurpose(candidate, purpose) {
  const m = String(candidate.id || '').toLowerCase();
  const ready = candidate.readyAccounts || 1;
  const tier = candidate.tier || 2;
  let score = (candidate.verified ? 30 : 0) + computeModelVersionBonus(m);
  const isMini = hasModelToken(m, 'mini');
  const isLite = hasModelToken(m, 'lite');
  const isPro = hasModelToken(m, 'pro');
  const isSol = hasModelToken(m, 'sol');
  const isHaiku = hasModelToken(m, 'haiku');
  const isInstant = hasModelToken(m, 'instant');

  // Quota health signal from probed accounts
  if (typeof candidate.avgRemainingFraction === 'number') {
    if (candidate.avgRemainingFraction < 0.15) score -= 25;
    else if (candidate.avgRemainingFraction >= 0.5) score += 6;
  }

  // Real 7-day execution reliability signal from usage_logs
  const totalCalls = candidate.totalCalls || 0;
  const sr = candidate.successRate ?? 1;
  if (totalCalls >= 3) {
    if (sr < 0.6) score -= 35;
    else if (sr < 0.8) score -= 18;
    else if (sr >= 0.95 && totalCalls >= 5) score += 8;
  }

  if (purpose === 'reasoning') {
    if (m.includes('opus')) score += 62;
    else if (m.includes('astra')) score += 54;
    else if (m.includes('hydrogen')) score += 44;
    else if (m.includes('neon')) score += 42;
    else if (m.includes('carbon')) score += 40;
    else if (m.includes('sonnet')) score += 44;
    else if (isPro || /\bo1\b|\bo3\b/.test(m)) score += 44;
    else if (isSol) score += 34;

    if (tier === 1) score += 24;
    if (m.endsWith('-high')) score += 20;
    else if (m.endsWith('-xhigh')) score += 18;
    else if (m.endsWith('-medium')) score += 6;
    if (m.includes('thinking')) score += 10;
    score += ready * 5;

    if (isLite) score -= 55;
    if (isMini) score -= 45;
    if (m.endsWith('-low')) score -= 26;
    if (isInstant) score -= 28;
    if (m.includes('gpt-oss')) score -= 18;
    return score;
  }

  if (purpose === 'fast') {
    const isThinking = m.includes('thinking');
    if (m.includes('hydrogen') && m.endsWith('-medium')) score += 56;
    else if (m.includes('flash') && !isLite && !isThinking) score += 52;
    else if (m.includes('hydrogen') && m.endsWith('-low')) score += 46;
    else if (isMini || isHaiku || isInstant) score += 44;
    else if (isLite) score += 20;

    score += ready * 18;
    if (tier === 3) score += 22;
    else if (tier === 2) score += 16;

    if (totalCalls >= 3 && candidate.avgLatencyMs > 0) {
      if (candidate.avgLatencyMs <= 2500) score += 12;
      else if (candidate.avgLatencyMs <= 4000) score += 6;
      else if (candidate.avgLatencyMs > 7000) score -= 16;
    }

    if (m.includes('opus')) score -= 55;
    if (m.includes('astra')) score -= 55;
    if (m.endsWith('-xhigh')) score -= 45;
    if (/\bo1\b/.test(m)) score -= 50;
    if (isPro) score -= 25;
    if (m.includes('neon') || m.includes('carbon')) score -= 35;
    if (m.includes('sonnet')) score -= 30;
    if (m.endsWith('-high')) score -= 15;
    return score;
  }

  // 'coding' and base scoring for 'resilient'
  if (m.includes('sonnet')) score += 60;
  else if (isSol) score += 58;
  else if (m.includes('gpt-6-2') || m.includes('gpt-6.2')) score += 52;
  else if (m.includes('hydrogen')) score += 48;
  else if (m.includes('opus')) score += 44;
  else if (m.includes('gpt-4o') && !isMini) score += 34;
  else if (m.includes('carbon')) score += 36;
  else if (m.includes('neon')) score += 36;
  else if (/^gpt-6(?:-|$)/.test(m) && !isMini) score += 34;

  if (m.endsWith('-high')) score += 18;
  else if (m.endsWith('-medium')) score += 14;
  if (tier === 1) score += 18;
  else if (tier === 2) score += 10;
  score += ready * (purpose === 'resilient' ? 11 : 10);

  if (totalCalls >= 3 && candidate.avgLatencyMs > 0) {
    if (candidate.avgLatencyMs <= 3500) score += 6;
    else if (candidate.avgLatencyMs > 10000) score -= 10;
  }

  if (isLite) score -= 48;
  if (isMini) score -= 36;
  if (m.endsWith('-low')) score -= 26;
  if (m.includes('gpt-oss')) score -= 16;
  return score;
}

function compareScoredCandidates(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  if (b.readyAccounts !== a.readyAccounts) return b.readyAccounts - a.readyAccounts;
  if (a.verified !== b.verified) return a.verified ? -1 : 1;
  const aFrac = typeof a.avgRemainingFraction === 'number' ? a.avgRemainingFraction : -1;
  const bFrac = typeof b.avgRemainingFraction === 'number' ? b.avgRemainingFraction : -1;
  if (bFrac !== aFrac) return bFrac - aFrac;
  if (a.tier !== b.tier) return a.tier - b.tier;
  return a.id.localeCompare(b.id);
}

function selectInterleavedByProvider(scored, limit) {
  const byProvider = new Map();
  for (const c of scored) {
    if (!byProvider.has(c.provider)) byProvider.set(c.provider, []);
    byProvider.get(c.provider).push(c);
  }
  const providerOrder = Array.from(byProvider.keys()).sort((pA, pB) => {
    const topA = byProvider.get(pA)[0];
    const topB = byProvider.get(pB)[0];
    return compareScoredCandidates(topA, topB);
  });

  const selected = [];
  const usedIds = new Set();
  const usedFamilies = new Set();

  // Pass 1: interleave across providers with family diversity
  let madeProgress = true;
  while (selected.length < limit && madeProgress) {
    madeProgress = false;
    for (const prov of providerOrder) {
      if (selected.length >= limit) break;
      const queue = byProvider.get(prov) || [];
      const idx = queue.findIndex((c) => !usedIds.has(c.id) && !usedFamilies.has(extractModelFamily(c.id)));
      if (idx !== -1) {
        const [pick] = queue.splice(idx, 1);
        selected.push(pick);
        usedIds.add(pick.id);
        usedFamilies.add(extractModelFamily(pick.id));
        madeProgress = true;
      }
    }
  }

  // Pass 2: fill any remaining slots by provider interleaving without family cap
  madeProgress = true;
  while (selected.length < limit && madeProgress) {
    madeProgress = false;
    for (const prov of providerOrder) {
      if (selected.length >= limit) break;
      const queue = byProvider.get(prov) || [];
      const idx = queue.findIndex((c) => !usedIds.has(c.id));
      if (idx !== -1) {
        const [pick] = queue.splice(idx, 1);
        selected.push(pick);
        usedIds.add(pick.id);
        madeProgress = true;
      }
    }
  }

  return selected;
}

function formatRecommendTag(c) {
  const parts = [`${c.readyAccounts || 1} acc`];
  if (typeof c.avgRemainingFraction === 'number') {
    parts.push(`${Math.round(c.avgRemainingFraction * 100)}% quota`);
  }
  if ((c.totalCalls || 0) >= 3 && c.avgLatencyMs > 0) {
    parts.push(`~${(c.avgLatencyMs / 1000).toFixed(1)}s`);
  } else if (c.verified) {
    parts.push('LIVE');
  }
  return parts.join(' · ');
}

function recommendModelsForPurpose({ purpose = 'coding', limit = 5 } = {}) {
  const cleanPurpose = COMBO_PURPOSES[purpose] ? purpose : 'coding';
  const meta = COMBO_PURPOSES[cleanPurpose];
  const clampedLimit = Math.max(3, Math.min(8, Number(limit) || 5));

  const pool = collectEligibleLiveModels();
  const providersAvailable = Array.from(new Set(pool.map((c) => c.provider)));

  const scored = pool
    .map((c) => ({
      ...c,
      score: scoreModelForPurpose(c, cleanPurpose)
    }))
    .sort(compareScoredCandidates);

  let selected = [];
  if (cleanPurpose === 'resilient') {
    selected = selectInterleavedByProvider(scored, clampedLimit);
  } else {
    const usedIds = new Set();
    const usedFamilies = new Set();

    // Pass 1: keep at most 1 variant per model family
    for (const c of scored) {
      if (selected.length >= clampedLimit) break;
      const fam = extractModelFamily(c.id);
      if (usedFamilies.has(fam)) continue;
      selected.push(c);
      usedIds.add(c.id);
      usedFamilies.add(fam);
    }

    // Pass 2: fill up to clampedLimit if pool is small
    if (selected.length < clampedLimit) {
      for (const c of scored) {
        if (selected.length >= clampedLimit) break;
        if (!usedIds.has(c.id)) {
          selected.push(c);
          usedIds.add(c.id);
        }
      }
    }
  }

  const totalAccountHops = selected.reduce((sum, c) => sum + (c.readyAccounts || 0), 0);

  return {
    purpose: meta.id,
    label: meta.label,
    description: meta.description,
    suggestedName: meta.suggestedName,
    suggestedStrategy: meta.suggestedStrategy,
    models: selected.map((c) => c.id),
    reasons: selected.map((c) => ({
      model: c.id,
      provider: c.provider,
      readyAccounts: c.readyAccounts,
      tier: c.tier,
      verified: c.verified,
      avgRemainingFraction: c.avgRemainingFraction,
      avgLatencyMs: c.avgLatencyMs,
      totalCalls: c.totalCalls,
      successRate: c.successRate,
      score: c.score,
      tag: formatRecommendTag(c)
    })),
    poolStats: {
      totalCandidates: pool.length,
      providersAvailable,
      totalAccountHops
    }
  };
}

module.exports = {
  VALID_STRATEGIES,
  ROLE_COMBO_MAP,
  COMBO_PURPOSES,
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
  isExcludedFromAutoCombo,
  extractModelFamily,
  recommendModelsForPurpose,
  _resetStrategyState
};
