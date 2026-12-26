const fs = require('fs');
const path = require('path');
const os = require('os');
const { getDb } = require('../db');

const HEURISTIC_CANDIDATES = {
  gemini: [
    'gemini-4-neon-xhigh',
    'gemini-4-neon-high',
    'gemini-4-neon-medium',
    'gemini-4-carbon-high',
    'gemini-4-carbon-medium',
    'gemini-4-carbon-low',
    'gemini-4-hydrogen-low',
    'gemini-4-hydrogen-medium',
    'gemini-4-hydrogen-high',
    'gemini-4-hydrogen-xhigh',
    'gemini-4-carbon',
    'gemini-4-neon',
    'gemini-4-pro',
    'gemini-4-flash',
    'claude-opus-5-5-high',
    'claude-opus-5-5-medium',
    'claude-opus-5-5-low',
    'claude-sonnet-5-5-high',
    'claude-sonnet-5-5-medium',
    'claude-sonnet-5-5-low',
    'gemini-3.8-flash-tiered',
    'gemini-3.1-pro-high',
    'gemini-3-flash',
    'gemini-2.5-pro',
    'gemini-2.5-flash'
  ],
  codex: [
    'gpt-6.2-sol',
    'gpt-6.2-astra',
    'gpt-6.1-terra',
    'gpt-6.1-sol',
    'gpt-6-astra',
    'gpt-6-sol',
    'gpt-6-luna',
    'gpt-5.6-luna',
    'gpt-5.6-sol',
    'gpt-4.1',
    'gpt-4.1-mini',
    'gpt-4o',
    'gpt-4o-mini',
    'o4-mini',
    'o3-pro',
    'o3',
    'o3-mini',
    'o1-pro',
    'o1',
    'codex-mini-latest'
  ],
  claude: [
    'claude-opus-5-5',
    'claude-sonnet-5-5',
    'claude-haiku-5-5',
    'claude-fable-5-2',
    'claude-sonnet-4-6',
    'claude-opus-4-6',
    'claude-opus-4-6-thinking',
    'claude-sonnet-4-5',
    'claude-opus-4-5',
    'claude-haiku-4-5',
    'claude-sonnet-4-20250514',
    'claude-opus-4-20250514',
    'claude-3-7-sonnet-latest',
    'claude-3-7-sonnet-20250219',
    'claude-3-5-sonnet-latest',
    'claude-3-5-haiku-latest'
  ]
};

function inferProviderFromId(modelId) {
  const m = (modelId || '').toLowerCase();
  if (m.includes('claude') || m.includes('sonnet') || m.includes('opus') || m.includes('haiku')) {
    // Note: claude-sonnet-4-6 on Antigravity may be routed via gemini if hosted on Google,
    // but standalone claude-* belongs to claude unless already known in gemini.
    return 'claude';
  }
  if (
    m.startsWith('gpt-') || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4') ||
    m.includes('codex') || m === 'astra' || m === 'sol' || m === 'terra' || m.includes('6.2') || m.includes('5.6')
  ) {
    if (m.includes('gpt-oss')) return 'gemini';
    return 'codex';
  }
  return 'gemini';
}

function inferTier(modelId) {
  const m = (modelId || '').toLowerCase();
  if (
    m.includes('thinking') || m.includes('opus') || m.includes('pro') ||
    m.includes('high') || m.includes('o1') || m.includes('o3') ||
    m.includes('o4') || m.includes('sol') || m.includes('astra') ||
    m.includes('gpt-5') || m.includes('carbon') || m.includes('argon') || m.includes('neon')
  ) return 1;
  if (m.includes('lite') || m.includes('mini') || m.includes('nano') || m.includes('haiku') || m.includes('low')) return 3;
  return 2;
}

function inferContext(modelId) {
  const m = (modelId || '').toLowerCase();
  if (m.includes('gemini-2.5') || m.includes('gemini-3') || m.includes('gemini-4')) return 1000000;
  if (m.includes('claude')) return 200000;
  if (m.includes('gpt-4.1') || m.includes('gpt-5')) return 1000000;
  return 128000;
}

function formatDisplayName(id) {
  return id
    .replace(/^(ag|cx)\//, '')
    .split(/[-_]/)
    .map(part => {
      if (part === 'gpt') return 'GPT';
      if (part === 'oss') return 'OSS';
      if (/^(o1|o3|o4)$/i.test(part)) return part.toUpperCase();
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(' ');
}

function isValidCandidateModelId(modelId) {
  if (!modelId || typeof modelId !== 'string') return false;
  const trimmed = modelId.trim();
  if (trimmed.length < 2 || trimmed.length > 100) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('combo-') || lower.startsWith('model_placeholder')) return false;
  if (lower === 'auto' || lower === 'default' || lower === 'research') return false;
  if (/-wm$/i.test(lower) || /^chatgpt_alpha_model_/i.test(lower)) return false;
  if (/\.(json|js|ts|jsx|tsx|md|txt|db|sqlite|png|jpg|svg|html|css|log)$/i.test(lower)) return false;
  // Must not contain spaces or invalid URL chars
  if (/[\s{}<>]/.test(trimmed)) return false;
  return true;
}

/**
 * Passively or actively record a newly discovered model into SQLite `discovered_models`.
 * Non-blocking and safe to call from hot proxy/MITM paths.
 */
function recordDiscoveredModel(modelId, provider = null, source = 'mitm_sniffer', opts = {}) {
  try {
    if (!isValidCandidateModelId(modelId)) return false;
    const cleanId = modelId.trim();
    const db = getDb();

    // Do not record virtual combos
    const isCombo = db.prepare("SELECT 1 FROM combos WHERE lower(name) = lower(?)").get(cleanId);
    if (isCombo) return false;

    const resolvedProvider = provider || inferProviderFromId(cleanId);
    const displayName = opts.displayName || formatDisplayName(cleanId);
    const isVerified = opts.isVerified !== undefined ? (opts.isVerified ? 1 : 0) : 1;
    const latencyMs = opts.latencyMs || 120;
    const tier = opts.tier || inferTier(cleanId);
    const ctx = opts.contextWindow || inferContext(cleanId);
    const rawMetadata = opts.rawMetadata ? JSON.stringify(opts.rawMetadata) : null;

    const existing = db.prepare("SELECT id, discovery_source, is_verified FROM discovered_models WHERE id = ?").get(cleanId);
    if (!existing) {
      db.prepare(`
        INSERT INTO discovered_models (id, provider, display_name, discovery_source, is_verified, tier, context_window, latency_ms, raw_metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(cleanId, resolvedProvider, displayName, source, isVerified, tier, ctx, latencyMs, rawMetadata);
      console.log(`[ModelDiscovery] 📡 Auto-discovered new model [${resolvedProvider}]: ${cleanId} (via ${source})`);
      return true;
    } else {
      db.prepare(`
        UPDATE discovered_models
        SET last_verified_at = CURRENT_TIMESTAMP,
            is_verified = CASE WHEN ? = 1 THEN 1 ELSE is_verified END,
            latency_ms = CASE WHEN ? > 0 THEN ? ELSE latency_ms END
        WHERE id = ?
      `).run(isVerified, latencyMs, latencyMs, cleanId);
      return false;
    }
  } catch (err) {
    // Never throw in passive sniffer path
    return false;
  }
}

function getDiscoveredModels(provider = null) {
  try {
    const db = getDb();
    if (provider) {
      return db.prepare("SELECT * FROM discovered_models WHERE provider = ? AND is_verified = 1 ORDER BY first_seen_at DESC").all(provider);
    }
    return db.prepare("SELECT * FROM discovered_models WHERE is_verified = 1 ORDER BY first_seen_at DESC").all();
  } catch (_) {
    return [];
  }
}

function getHeuristicCandidates(provider) {
  const base = HEURISTIC_CANDIDATES[provider] || [];
  const discovered = getDiscoveredModels(provider).map(d => d.id);
  return Array.from(new Set([...base, ...discovered]));
}

/**
 * Fetch live models from Anthropic official /v1/models endpoint
 */
async function fetchAnthropicModels(apiKey) {
  if (!apiKey) return [];
  try {
    const res = await fetch('https://api.anthropic.com/v1/models?limit=1000', {
      method: 'GET',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      signal: AbortSignal.timeout(10000)
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.data)) {
        return data.data.map(m => ({
          id: m.id,
          name: m.display_name || formatDisplayName(m.id)
        }));
      }
    }
  } catch (err) {
    console.warn('[ModelDiscovery] Anthropic /v1/models fetch warning:', err.message);
  }
  return [];
}

/**
 * Local Client Manifest Harvester:
 * Scans local AI client configs (~/.gemini, ~/.codex, ~/.claude) to discover any newly configured models
 */
function harvestLocalClientModels() {
  const harvested = [];
  try {
    const home = os.homedir();
    const candidates = [
      { file: path.join(home, '.gemini', 'antigravity', 'combos.json'), provider: 'gemini' },
      { file: path.join(home, '.codex', 'config.json'), provider: 'codex' },
      { file: path.join(home, '.claude', 'settings.json'), provider: 'claude' }
    ];

    for (const item of candidates) {
      if (!fs.existsSync(item.file)) continue;
      try {
        const raw = fs.readFileSync(item.file, 'utf8');
        const json = JSON.parse(raw);
        const jsonStr = JSON.stringify(json);
        const matches = jsonStr.match(/(gemini-[a-z0-9.-]+|claude-[a-z0-9.-]+|gpt-[a-z0-9.-]+|o[134]-[a-z0-9.-]+)/gi) || [];
        for (const m of matches) {
          if (isValidCandidateModelId(m)) {
            const prov = inferProviderFromId(m);
            const added = recordDiscoveredModel(m, prov, 'local_harvester', { isVerified: true });
            if (added) harvested.push({ id: m, provider: prov });
          }
        }
      } catch (_) {}
    }
  } catch (_) {}
  return harvested;
}

module.exports = {
  HEURISTIC_CANDIDATES,
  recordDiscoveredModel,
  getDiscoveredModels,
  getHeuristicCandidates,
  fetchAnthropicModels,
  harvestLocalClientModels,
  inferProviderFromId,
  inferTier,
  inferContext,
  formatDisplayName
};
