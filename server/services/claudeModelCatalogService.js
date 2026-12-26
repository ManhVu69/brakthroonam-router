/**
 * Claude models the configured API keys can actually call, for gateway model discovery.
 * The static catalog is deliberately not mixed in: it would advertise models a key cannot use.
 */
const { getDb } = require('../db');
const { makeRequest } = require('./upstreamAdapter');
const { CLAUDE_API_BASE, ANTHROPIC_VERSION } = require('./claudeAuthService');
const { formatDisplayName } = require('./modelDiscoveryService');

// Claude Code abandons model discovery after 3s
const LIVE_TIMEOUT_MS = 2500;
const CACHE_TTL_MS = 5 * 60 * 1000;
// Stops an unreachable upstream from costing the full timeout on every call
const FAILURE_TTL_MS = 30 * 1000;
const UNKNOWN_CREATED_AT = '1970-01-01T00:00:00Z';
const liveCache = new Map(); // account id -> { key, expiresAt, models: null after a failure }

function listClaudeKeyAccounts() {
  return getDb().prepare(`
    SELECT id, api_key, probed_models FROM provider_accounts
    WHERE provider = 'claude' AND is_active = 1 AND auth_type = 'api_key' AND COALESCE(api_key, '') != ''
    ORDER BY priority ASC, created_at ASC
  `).all();
}

/** Results of the last scan of an account; empty when never scanned. */
function readProbedModels(account) {
  try {
    const probed = JSON.parse(account.probed_models || '[]');
    return Array.isArray(probed) ? probed.filter((m) => m?.modelId) : [];
  } catch (_) {
    return [];
  }
}

// 429 means the key is entitled to the model and only rate limited right now
function isProbedUsable(entry) {
  return entry.statusCode === 200 || entry.statusCode === 429;
}

async function fetchLiveModels(account) {
  const cached = liveCache.get(account.id);
  if (cached && cached.key === account.api_key && cached.expiresAt > Date.now()) return cached.models;
  try {
    const res = await makeRequest(`${CLAUDE_API_BASE}/v1/models?limit=1000`, {
      method: 'GET',
      headers: { 'x-api-key': account.api_key, 'anthropic-version': ANTHROPIC_VERSION },
      timeoutMs: LIVE_TIMEOUT_MS,
      signal: AbortSignal.timeout(LIVE_TIMEOUT_MS), // bounds the body too, not only the headers
      rejectUnauthorized: true
    });
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    if (res.statusCode !== 200) throw new Error(`HTTP ${res.statusCode}`);
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8')).data;
    if (!Array.isArray(data)) throw new Error('unexpected response shape');
    liveCache.set(account.id, { key: account.api_key, expiresAt: Date.now() + CACHE_TTL_MS, models: data });
    return data;
  } catch (err) {
    console.warn(`[ClaudeModels] Live model list failed for account ${account.id}: ${err.message}`);
    liveCache.set(account.id, { key: account.api_key, expiresAt: Date.now() + FAILURE_TTL_MS, models: null });
    return null;
  }
}

async function listAccountModels(account) {
  const probed = readProbedModels(account);
  if (probed.length > 0 && probed.every((m) => m.errorKind === 'insufficient_credit')) return [];

  const live = await fetchLiveModels(account);
  if (!live) {
    return probed.filter(isProbedUsable).map((m) => ({ id: m.modelId, display_name: m.displayName }));
  }
  const refused = new Set(probed.filter((m) => m.statusCode === 403 || m.statusCode === 404).map((m) => m.modelId));
  return live.filter((m) => m?.id && !refused.has(m.id));
}

async function listCallableClaudeModels() {
  const perAccount = await Promise.all(listClaudeKeyAccounts().map(listAccountModels));
  const byId = new Map();
  for (const model of perAccount.flat()) {
    if (byId.has(model.id)) continue;
    byId.set(model.id, {
      type: 'model',
      id: model.id,
      display_name: model.display_name || formatDisplayName(model.id),
      created_at: model.created_at || UNKNOWN_CREATED_AT
    });
  }
  return Array.from(byId.values());
}

module.exports = {
  listCallableClaudeModels,
  listClaudeKeyAccounts,
  readProbedModels,
  isProbedUsable
};
