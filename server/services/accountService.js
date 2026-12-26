const { getDb } = require('../db');
const { verifyAccountConnection } = require('./connectionVerifier');
const googleAuthService = require('./googleAuthService');

function backfillCodexTiers(db, rows) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  let extractCodexAccountMeta = null;
  let updateStmt = null;
  let credsStmt = null;

  for (const row of rows) {
    if (!row || row.provider !== 'codex' || row.account_tier) continue;
    if (!updateStmt) {
      updateStmt = db.prepare(`
        UPDATE provider_accounts
        SET account_tier = ?, account_tier_label = ?
        WHERE id = ?
      `);
    }
    if (row.auth_type === 'oauth') {
      if (!extractCodexAccountMeta) {
        ({ extractCodexAccountMeta } = require('./openAiAuthService'));
      }
      let rawCreds = row.credentials;
      if (!rawCreds) {
        if (!credsStmt) {
          credsStmt = db.prepare('SELECT credentials FROM provider_accounts WHERE id = ?');
        }
        try {
          rawCreds = credsStmt.get(row.id)?.credentials;
        } catch (_) {}
      }
      const meta = extractCodexAccountMeta(rawCreds);
      if (meta.tier) {
        try { updateStmt.run(meta.tier, meta.tierLabel, row.id); } catch (_) {}
        row.account_tier = meta.tier;
        row.account_tier_label = meta.tierLabel;
      }
    } else {
      try { updateStmt.run('api', 'OpenAI API Key', row.id); } catch (_) {}
      row.account_tier = 'api';
      row.account_tier_label = 'OpenAI API Key';
    }
  }
  return rows;
}

// 'gemini' and 'antigravity' accounts are interchangeable
function providerFamily(provider) {
  return (provider === 'gemini' || provider === 'antigravity') ? ['gemini', 'antigravity'] : [String(provider)];
}

function listAccountsByProvider(provider) {
  const db = getDb();
  const providers = providerFamily(provider);

  // The provider comes straight from the URL, so it is bound, never spliced into the SQL
  const rows = db.prepare(`
    SELECT id, provider, name, email, auth_type, priority, is_active, role,
           account_tier, account_tier_label,
           consecutive_uses, test_status, test_message, models_count, quotas, probed_models,
           last_used_at, last_error, last_error_at, created_at, updated_at,
           CASE WHEN api_key IS NOT NULL AND length(api_key) > 8
                THEN substr(api_key, 1, 6) || '••••••••' || substr(api_key, -4)
                ELSE (CASE WHEN auth_type = 'oauth' THEN 'OAuth Token (Auto)' ELSE '••••••••' END) END as masked_key
    FROM provider_accounts
    WHERE provider IN (${providers.map(() => '?').join(', ')})
    ORDER BY priority ASC, created_at ASC
  `).all(...providers);

  if (provider === 'codex') {
    backfillCodexTiers(db, rows);
  }
  return rows;
}

function getAllActiveAccounts() {
  const db = getDb();
  const rows = db.prepare(`
    SELECT id, provider, name, email, auth_type, priority, is_active, role,
           account_tier, account_tier_label,
           consecutive_uses, test_status, test_message, models_count, quotas, probed_models,
           last_used_at, last_error, last_error_at, created_at, updated_at
    FROM provider_accounts
    WHERE is_active = 1
    ORDER BY provider ASC, priority ASC
  `).all();

  return backfillCodexTiers(db, rows);
}

function getAccountById(id) {
  const db = getDb();
  return db.prepare(`
    SELECT id, provider, name, email, auth_type, priority, is_active, role,
           account_tier, account_tier_label,
           consecutive_uses, test_status, test_message, models_count, quotas, probed_models,
           last_used_at, last_error, last_error_at, created_at, updated_at,
           CASE WHEN api_key IS NOT NULL AND length(api_key) > 8 
                THEN substr(api_key, 1, 6) || '••••••••' || substr(api_key, -4) 
                ELSE (CASE WHEN auth_type = 'oauth' THEN 'OAuth Token (Auto)' ELSE '••••••••' END) END as masked_key,
           credentials
    FROM provider_accounts
    WHERE id = ?
  `).get(id);
}

/** Account row as the dashboard may see it: OAuth credentials and raw keys stay server-side. */
function toPublicAccount(account) {
  if (!account || typeof account !== 'object') return account;
  const { credentials, api_key, raw_key, ...rest } = account;
  return rest;
}

/** Full API key of one account, for the dashboard's explicit "copy key" action only. */
function getAccountApiKey(id, provider) {
  const providers = providerFamily(provider);
  const row = getDb().prepare(`
    SELECT api_key FROM provider_accounts
    WHERE id = ? AND provider IN (${providers.map(() => '?').join(', ')})
  `).get(id, ...providers);
  return row?.api_key || null;
}

async function createAccount({ id, provider, name, email = null, auth_type = 'api_key', api_key = null, credentials = null, base_url = null, priority = 1, quotas = null, role = 'all' }) {
  const db = getDb();
  const accountId = id || ('acc_' + Math.random().toString(36).substring(2, 10));

  db.prepare(`
    INSERT INTO provider_accounts (id, provider, name, email, auth_type, api_key, credentials, base_url, priority, is_active, test_status, quotas, role)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'untested', ?, ?)
  `).run(accountId, provider, name, email, auth_type, api_key, credentials, base_url, priority, quotas, role);

  // Automatically test connection upon creation
  if (api_key || auth_type === 'oauth') {
    await testAndSaveAccountStatus(accountId);
  }

  return getAccountById(accountId);
}

function updateAccount(id, { name, email, api_key, priority, is_active, base_url, credentials, quotas, role }) {
  const db = getDb();
  const fields = [];
  const params = [];

  if (name !== undefined) { fields.push("name = ?"); params.push(name); }
  if (email !== undefined) { fields.push("email = ?"); params.push(email); }
  if (api_key !== undefined) { fields.push("api_key = ?"); params.push(api_key); }
  if (credentials !== undefined) { fields.push("credentials = ?"); params.push(credentials); }
  if (base_url !== undefined) { fields.push("base_url = ?"); params.push(base_url); }
  if (priority !== undefined) { fields.push("priority = ?"); params.push(priority); }
  if (is_active !== undefined) { fields.push("is_active = ?"); params.push(is_active ? 1 : 0); }
  if (quotas !== undefined) { fields.push("quotas = ?"); params.push(quotas); }
  if (role !== undefined) { fields.push("role = ?"); params.push(role); }

  fields.push("updated_at = CURRENT_TIMESTAMP");
  params.push(id);

  db.prepare(`UPDATE provider_accounts SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  return getAccountById(id);
}

async function testAndSaveAccountStatus(id) {
  const db = getDb();
  const account = db.prepare("SELECT * FROM provider_accounts WHERE id = ?").get(id);
  if (!account) return { status: 'failed', message: 'Account not found' };

  const testResult = await verifyAccountConnection(account);

  const updates = [
    "test_status = ?",
    "test_message = ?",
    "models_count = ?",
    "updated_at = CURRENT_TIMESTAMP"
  ];
  const params = [testResult.status, testResult.message, testResult.modelsCount || 0];

  if (testResult.quotas) {
    updates.push("quotas = ?");
    params.push(testResult.quotas);
  }
  if (testResult.probedModels !== undefined) {
    updates.push("probed_models = ?");
    params.push(testResult.probedModels);
  }
  if (testResult.accountTier) {
    updates.push("account_tier = ?");
    params.push(testResult.accountTier);
  }
  if (testResult.accountTierLabel) {
    updates.push("account_tier_label = ?");
    params.push(testResult.accountTierLabel);
  }
  if (testResult.updatedCredentials) {
    updates.push("credentials = ?");
    params.push(testResult.updatedCredentials);
  }
  if (testResult.status === 'verified') {
    updates.push("last_error = NULL");
  } else if ((testResult.status === 'failed' || testResult.status === 'warning') && testResult.message) {
    updates.push("last_error = ?");
    params.push(testResult.message);
  }

  params.push(id);
  db.prepare(`UPDATE provider_accounts SET ${updates.join(', ')} WHERE id = ?`).run(...params);

  return getAccountById(id);
}

function deleteAccount(id) {
  const db = getDb();
  db.prepare("DELETE FROM provider_accounts WHERE id = ?").run(id);
  return { success: true };
}

/**
 * Check if an account's probed_models snapshot explicitly verified support for cleanModel
 */
function hasVerifiedProbedModel(acc, cleanModel) {
  if (!acc?.probed_models || !cleanModel) return false;
  try {
    const probed = JSON.parse(acc.probed_models);
    if (!Array.isArray(probed)) return false;
    return probed.some((m) => {
      const mId = (m.modelId || m.id || '').toLowerCase();
      if (!mId) return false;
      const matches = mId === cleanModel || mId.includes(cleanModel);
      const isOk = m.statusCode === 200 || m.isSuccess === true;
      return matches && isOk && m.entitlement !== 'disabled';
    });
  } catch (_) {
    return false;
  }
}

function getProviderStrategyConfig(db, provider) {
  const canonicalKey = provider === 'antigravity' ? 'gemini' : provider;
  let cfg = {};
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
    if (row && row.value) {
      cfg = JSON.parse(row.value);
    }
  } catch (_) {}

  const strategies = (cfg && typeof cfg.providerStrategies === 'object' && cfg.providerStrategies) || {};
  const raw = strategies[canonicalKey] || (canonicalKey === 'gemini' ? strategies.antigravity : null) || {};

  let fallbackStrategy = raw.fallbackStrategy || 'priority';
  if (fallbackStrategy === 'fill-first') {
    fallbackStrategy = 'priority';
  }
  if (!['priority', 'round-robin', 'least-quota'].includes(fallbackStrategy)) {
    fallbackStrategy = 'priority';
  }

  let stickyLimit = 3;
  if (raw.stickyLimit !== undefined && raw.stickyLimit !== null) {
    const parsed = Math.round(Number(raw.stickyLimit));
    if (Number.isFinite(parsed)) {
      stickyLimit = Math.max(1, Math.min(20, parsed));
    }
  }

  return { fallbackStrategy, stickyLimit };
}

function getAccountQuotaScore(acc) {
  if (!acc || !acc.quotas) return 100;
  try {
    const parsed = typeof acc.quotas === 'string' ? JSON.parse(acc.quotas) : acc.quotas;
    if (!Array.isArray(parsed) || parsed.length === 0) return 100;
    const vals = [];
    for (const q of parsed) {
      if (q && q.remainingPercentage !== null && q.remainingPercentage !== undefined && q.remainingPercentage !== '') {
        const num = Number(q.remainingPercentage);
        if (Number.isFinite(num)) {
          vals.push(num);
        }
      }
    }
    return vals.length > 0 ? Math.min(...vals) : 100;
  } catch (_) {
    return 100;
  }
}

function compareByLru(a, b) {
  if (!a.last_used_at && b.last_used_at) return -1;
  if (a.last_used_at && !b.last_used_at) return 1;
  const cmp = String(a.last_used_at || '').localeCompare(String(b.last_used_at || ''));
  if (cmp !== 0) return cmp;
  const prioDiff = (a.priority || 1) - (b.priority || 1);
  if (prioDiff !== 0) return prioDiff;
  return String(a.id || '').localeCompare(String(b.id || ''));
}

function sortBucketByStrategy(bucket, fallbackStrategy, stickyLimit) {
  const list = [...bucket];
  if (list.length <= 1) return list;

  if (fallbackStrategy === 'least-quota') {
    return list.sort((a, b) => {
      const quotaDiff = getAccountQuotaScore(b) - getAccountQuotaScore(a);
      if (quotaDiff !== 0) return quotaDiff;
      const prioDiff = (a.priority || 1) - (b.priority || 1);
      if (prioDiff !== 0) return prioDiff;
      return compareByLru(a, b);
    });
  }

  if (fallbackStrategy === 'round-robin') {
    const stickyCandidates = list.filter((acc) => (acc.consecutive_uses || 0) > 0);
    let mru = null;
    if (stickyCandidates.length > 0) {
      stickyCandidates.sort((a, b) => {
        const tsCmp = String(b.last_used_at || '').localeCompare(String(a.last_used_at || ''));
        if (tsCmp !== 0) return tsCmp;
        return (a.priority || 1) - (b.priority || 1);
      });
      mru = stickyCandidates[0];
    }

    if (mru && (mru.consecutive_uses || 0) > 0 && (mru.consecutive_uses || 0) < stickyLimit) {
      const rest = list.filter((acc) => acc.id !== mru.id).sort(compareByLru);
      return [mru, ...rest];
    }

    if (mru && (mru.consecutive_uses || 0) >= stickyLimit) {
      const rest = list.filter((acc) => acc.id !== mru.id).sort(compareByLru);
      return [...rest, mru];
    }

    return list.sort(compareByLru);
  }

  // Default: 'priority'
  return list.sort((a, b) => {
    const prioDiff = (a.priority || 1) - (b.priority || 1);
    if (prioDiff !== 0) return prioDiff;
    return compareByLru(a, b);
  });
}

const DB_COOLDOWN_RECOVERY_MS = 15 * 60 * 1000;

function parseSqliteUtcMs(val) {
  if (!val) return 0;
  const s = String(val).trim();
  const iso = s.includes('T') ? (s.endsWith('Z') ? s : `${s}Z`) : `${s.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function formatSqliteUtcMs(ms) {
  return new Date(ms).toISOString().slice(0, 23).replace('T', ' ');
}

function recoverStaleDemotedAccountsForProvider(db = getDb(), provider = null) {
  const isGeminiGroup = !provider || provider === 'gemini' || provider === 'antigravity';
  if (isGeminiGroup) {
    try {
      const { recoverStaleDemotedAccountsInDb } = require('./antigravityMitmService');
      if (typeof recoverStaleDemotedAccountsInDb === 'function') {
        recoverStaleDemotedAccountsInDb(db);
      }
    } catch (_) {}
  }

  if (!provider || (provider !== 'gemini' && provider !== 'antigravity')) {
    try {
      const demoted = provider
        ? db.prepare("SELECT id, provider, email, priority, last_error_at FROM provider_accounts WHERE provider = ? AND priority >= 90").all(provider)
        : db.prepare("SELECT id, provider, email, priority, last_error_at FROM provider_accounts WHERE provider NOT IN ('gemini', 'antigravity') AND priority >= 90").all();
      const nowMs = Date.now();
      const restoreStmt = db.prepare(`
        UPDATE provider_accounts
        SET priority = 2,
            last_error = CASE WHEN last_error LIKE '429%' OR last_error LIKE 'Quota exhausted%' OR last_error LIKE '403%' THEN NULL ELSE last_error END,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `);
      for (const row of demoted) {
        if (!row.last_error_at) {
          restoreStmt.run(row.id);
          continue;
        }
        const errMs = parseSqliteUtcMs(row.last_error_at);
        if (!errMs || (nowMs - errMs) >= DB_COOLDOWN_RECOVERY_MS) {
          restoreStmt.run(row.id);
        }
      }
    } catch (_) {}
  }
}

/**
 * Get all healthy active accounts for a given provider, ordered by verified model support and configured routing strategy
 */
function getActiveAccountsForProvider(provider, model = null) {
  const db = getDb();
  const isGeminiGroup = provider === 'gemini' || provider === 'antigravity';
  const providerFilter = isGeminiGroup
    ? "('gemini', 'antigravity')"
    : `('${provider}')`;

  let isAccountExhausted = () => false;
  let getActiveQuotaResetUntilMs = () => 0;
  try {
    ({ isAccountExhausted, getActiveQuotaResetUntilMs } = require('./antigravityMitmService'));
  } catch (_) {}

  recoverStaleDemotedAccountsForProvider(db, provider);

  const accounts = db.prepare(`
    SELECT * FROM provider_accounts 
    WHERE provider IN ${providerFilter} AND is_active = 1
    ORDER BY priority ASC, last_used_at ASC
  `).all();

  const nowMs = Date.now();
  const healthy = accounts.filter((acc) => {
    if ((acc.priority || 1) >= 90) return false;
    if (isGeminiGroup && acc.email && isAccountExhausted(acc.email)) return false;
    if (isGeminiGroup && typeof getActiveQuotaResetUntilMs === 'function' && getActiveQuotaResetUntilMs(acc, nowMs) > nowMs) return false;
    return true;
  });

  if (healthy.length === 0) return [];

  const { fallbackStrategy, stickyLimit } = getProviderStrategyConfig(db, provider);
  if (!model) {
    return sortBucketByStrategy(healthy, fallbackStrategy, stickyLimit);
  }

  const cleanModel = model.replace(/^(cx|oc|gm|antigravity)\//, '').toLowerCase();
  const verifiedBucket = [];
  const otherBucket = [];

  for (const acc of healthy) {
    if (hasVerifiedProbedModel(acc, cleanModel)) {
      verifiedBucket.push(acc);
    } else {
      otherBucket.push(acc);
    }
  }

  return [
    ...sortBucketByStrategy(verifiedBucket, fallbackStrategy, stickyLimit),
    ...sortBucketByStrategy(otherBucket, fallbackStrategy, stickyLimit)
  ];
}

/**
 * Update account usage timestamp and increment counter
 */
function recordAccountSuccess(id) {
  const db = getDb();
  const target = db.prepare('SELECT id, provider FROM provider_accounts WHERE id = ?').get(id);
  if (!target) return;

  const isGeminiGroup = target.provider === 'gemini' || target.provider === 'antigravity';
  const providerFilter = isGeminiGroup
    ? "('gemini', 'antigravity')"
    : `('${target.provider}')`;

  const groupRows = db.prepare(`
    SELECT id, last_used_at FROM provider_accounts
    WHERE provider IN ${providerFilter}
  `).all();

  let maxMs = 0;
  for (const row of groupRows) {
    const ms = parseSqliteUtcMs(row.last_used_at);
    if (ms > maxMs) maxMs = ms;
  }

  const nextMs = Math.max(Date.now(), maxMs + 1);
  const nextTs = formatSqliteUtcMs(nextMs);

  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE provider_accounts
      SET consecutive_uses = 0
      WHERE provider IN ${providerFilter} AND id != ?
    `).run(id);

    db.prepare(`
      UPDATE provider_accounts
      SET last_used_at = ?, consecutive_uses = COALESCE(consecutive_uses, 0) + 1
      WHERE id = ?
    `).run(nextTs, id);
  });

  tx();
}

function recordAccountError(id, errorMessage) {
  const db = getDb();
  db.prepare(`
    UPDATE provider_accounts 
    SET last_error = ?, last_error_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(errorMessage, id);
}

module.exports = {
  listAccountsByProvider,
  getAllActiveAccounts,
  getAccountById,
  toPublicAccount,
  getAccountApiKey,
  createAccount,
  updateAccount,
  testAndSaveAccountStatus,
  deleteAccount,
  getActiveAccountsForProvider,
  recoverStaleDemotedAccountsForProvider,
  recordAccountSuccess,
  recordAccountError,
  getProviderStrategyConfig,
  getAccountQuotaScore,
  sortBucketByStrategy
};
