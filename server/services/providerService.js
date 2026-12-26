// Definition of 3 primary supported AI providers with Model Tiers
const PROVIDERS = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    badge: 'Antigravity & AI Studio',
    description: 'Hỗ trợ toàn bộ dải Gemini 3.8, 3.5, 2.5, 2.0, 1.5 Pro & Flash via Google OAuth hoặc API Key',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    authTypes: ['oauth', 'api_key'],
    models: [
      // Tier 1: Antigravity Flagship & Deep Thinking Suite (Gemini 4 & Claude 5.5)
      { id: 'gemini-4-hydrogen-high', name: 'Gemini 4 Hydrogen (High)', tier: 1, ctx: '2.0M' },
      { id: 'gemini-4-hydrogen-medium', name: 'Gemini 4 Hydrogen (Medium)', tier: 1, ctx: '2.0M' },
      { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', tier: 1, ctx: '2.0M' },
      { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)', tier: 1, ctx: '2.0M' },
      { id: 'gemini-4-neon-medium', name: 'Gemini 4 Neon (Medium)', tier: 1, ctx: '2.0M' },
      { id: 'gemini-4-carbon-high', name: 'Gemini 4 Carbon (High)', tier: 1, ctx: '2.0M' },
      { id: 'gemini-4-carbon-medium', name: 'Gemini 4 Carbon (Medium)', tier: 1, ctx: '2.0M' },
      { id: 'claude-opus-5-5-high', name: 'Claude Opus 5.5 (High)', tier: 1, ctx: '200K' },
      { id: 'claude-sonnet-5-5-high', name: 'Claude Sonnet 5.5 (High)', tier: 1, ctx: '200K' },
      { id: 'claude-opus-5-5-medium', name: 'Claude Opus 5.5 (Medium)', tier: 1, ctx: '200K' },
      { id: 'claude-sonnet-5-5-medium', name: 'Claude Sonnet 5.5 (Medium)', tier: 1, ctx: '200K' },
      { id: 'gemini-2.0-flash-thinking-exp', name: 'Gemini 2.0 Flash Thinking Exp', tier: 1, ctx: '1.0M' },

      // Tier 2: Standard, Balanced & Open-Source Heavyweights
      { id: 'gemini-4-hydrogen-low', name: 'Gemini 4 Hydrogen (Low)', tier: 2, ctx: '1.0M' },
      { id: 'gpt-oss-120b', name: 'GPT-OSS 120B (Medium)', tier: 2, ctx: '128K' },
      { id: 'gemini-3-flash', name: 'Gemini 3 Flash (Balanced Standard)', tier: 2, ctx: '1.0M' },
      { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash', tier: 2, ctx: '1.0M' },
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro (2.0M Long Context)', tier: 2, ctx: '2.0M' },
      { id: 'claude-3-5-sonnet', name: 'Claude 3.5 Sonnet (Google Vertex)', tier: 2, ctx: '200K' },
      { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro (2.0M Long Context)', tier: 2, ctx: '2.0M' },

      // Tier 3: High Speed, Economy & Safety Fallback
      { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite (Sub-second)', tier: 3, ctx: '1.0M' },
      { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash (Standard Speed)', tier: 3, ctx: '1.0M' },
      { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash (Next-gen Fast)', tier: 3, ctx: '1.0M' },
      { id: 'gemini-1.5-flash', name: 'Gemini 1.5 Flash (Safety Net)', tier: 3, ctx: '1.0M' },
      { id: 'gemini-1.5-flash-8b', name: 'Gemini 1.5 Flash 8B (Ultra Lightweight)', tier: 3, ctx: '1.0M' },
      { id: 'gemini-flash-latest', name: 'Gemini Flash Latest (Auto Alias)', tier: 3, ctx: '1.0M' }
    ]
  },
  codex: {
    id: 'codex',
    name: 'OpenAI Codex',
    badge: 'GPT & Reasoning',
    description: 'GPT-6.2 Sol, GPT-6.2 Astra, GPT-6.1 Terra, GPT-6.1 Sol, GPT-4o, o3 via ChatGPT Codex hoặc OpenAI API',
    defaultBaseUrl: 'https://api.openai.com/v1',
    authTypes: ['api_key', 'oauth'],
    models: [
      { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol (Fast Coding Flagship)', tier: 1, ctx: '500K' },
      { id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra (Complex Coding & Research)', tier: 1, ctx: '272K' },
      { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra (Visual & Computer Use)', tier: 1, ctx: '500K' },
      { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol (Coding & Everyday Work)', tier: 1, ctx: '500K' },
      { id: 'gpt-6-astra', name: 'GPT-6 Astra (Complex Reasoning)', tier: 1, ctx: '272K' },
      { id: 'gpt-6-sol', name: 'GPT-6 Sol (Coding Legacy)', tier: 2, ctx: '272K' },
      { id: 'gpt-6-luna', name: 'GPT-6 Luna (Fast & Affordable)', tier: 3, ctx: '272K' },
      { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna (Fast Legacy)', tier: 3, ctx: '272K' },
      { id: 'o3', name: 'o3 (Deep STEM & coding reasoning)', tier: 1, ctx: '200K' },
      { id: 'o4-mini', name: 'o4-mini (High-speed reasoning)', tier: 2, ctx: '200K' },
      { id: 'gpt-4.1', name: 'GPT-4.1 (Coding & instruction following)', tier: 2, ctx: '1.0M' },
      { id: 'gpt-4o', name: 'GPT-4o (High intelligence multimodal)', tier: 2, ctx: '128K' },
      { id: 'gpt-4o-mini', name: 'GPT-4o Mini (Fast & economical)', tier: 3, ctx: '128K' }
    ]
  },
  claude: {
    id: 'claude',
    name: 'Anthropic Claude',
    badge: 'Anthropic Official',
    description: 'Claude Opus 5.5, Sonnet 5.5, Haiku 5.5 & Fable 5.2 (Anthropic API Key)',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    // Claude.ai OAuth is not available to third-party apps; only Console API keys
    authTypes: ['api_key'],
    models: [
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5 (Complex reasoning)', tier: 1, ctx: '200K' },
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5 (Coding & agents)', tier: 1, ctx: '200K' },
      { id: 'claude-fable-5-2', name: 'Claude Fable 5.2', tier: 1, ctx: '200K' },
      { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5 (Fast & economical)', tier: 2, ctx: '200K' }
    ]
  }
};

function getAllProviders() {
  return Object.values(PROVIDERS);
}

function getProviderById(id) {
  // Map 'antigravity' alias to 'gemini'
  if (id === 'antigravity') return PROVIDERS.gemini;
  return PROVIDERS[id] || null;
}

const { getDb } = require('../db');

function inferModelTier(modelId) {
  const m = String(modelId || '').toLowerCase();
  if (m.includes('luna')) return 3;
  // Tier 1: Flagships, deep thinking, heavy reasoning, ultra/pro/opus/sonnet/xhigh/high
  if (m.includes('thinking') || m.includes('xhigh') || m.includes('high') || m.includes('opus') || m.includes('sonnet') ||
      m.includes('o1') || m.includes('o3') || m.includes('o4') || m.includes('pro') || m.includes('argon') ||
      m.includes('hydrogen') || m.includes('carbon') || m.includes('neon') ||
      m.includes('sol') || m.includes('astra') || m.includes('terra')) {
    if (m.includes('hydrogen-low')) return 3;
    if (m.includes('hydrogen-medium')) return 2;
    return 1;
  }
  // Tier 3: Lightweight, mini, fast, sub-second
  if (m.includes('lite') || m.includes('8b') || m.includes('mini') || m.includes('low') ||
      m.includes('nano') || m.includes('micro') || m.includes('haiku') || m.includes('turbo')) {
    return 3;
  }
  // Tier 2: Standard, balanced, general
  return 2;
}

function inferModelContext(modelId) {
  const m = String(modelId || '').toLowerCase();
  if (m.includes('gemini-1.5-pro') || m.includes('gemini-2.5-pro') || m.includes('gemini-3.8-pro') ||
      m.includes('argon') || m.includes('hydrogen') || m.includes('carbon') || m.includes('neon')) {
    return '2.0M';
  }
  if (m.includes('gemini') || m.includes('gpt-4.1')) return '1.0M';
  if (m.includes('gpt-6.2-sol') || m.includes('gpt-6.1-sol') || m.includes('gpt-6.1-terra')) return '500K';
  if (m.includes('sol') || m.includes('astra') || m.includes('terra') || m.includes('luna') || m.includes('gpt-6') || m.includes('gpt-5')) return '272K';
  if (m.includes('claude') || m.includes('o1') || m.includes('o3') || m.includes('o4')) return '200K';
  if (m.includes('gpt-4')) return '128K';
  return '128K';
}

function isStaleWebCodexSlug(id) {
  const lower = String(id || '').trim().toLowerCase();
  if (!lower) return false;
  return (
    /-wm$/i.test(lower) ||
    /^chatgpt_alpha_model_/i.test(lower) ||
    lower === 'research' ||
    /^gpt-5-6(?:-|$)/i.test(lower) ||
    /^gpt-6(?:-2)?(?:-(?:instant|thinking|mini|t-mini))?$/i.test(lower)
  );
}

function formatContextBadge(rawCtx, fallbackId) {
  const n = Number(rawCtx);
  if (Number.isFinite(n) && n > 0) {
    if (n >= 1000000) {
      const m = n / 1000000;
      return `${Number.isInteger(m) ? `${m}.0` : m.toFixed(1)}M`;
    }
    return `${Math.round(n / 1000)}K`;
  }
  return inferModelContext(fallbackId);
}

function formatModelDisplayName(modelId) {
  return String(modelId || '')
    .split(/[-_]/)
    .map(word => {
      if (/^\d+(\.\d+)*[a-z]?$/i.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function getAllCatalogModels() {
  const modelsMap = new Map();

  // 1. Load static base catalog
  for (const p of Object.values(PROVIDERS)) {
    for (const m of p.models) {
      modelsMap.set(m.id, {
        ...m,
        provider: p.id,
        providerName: p.name,
        isDiscovered: false
      });
    }
  }

  // 2. Dynamically ingest models probed and verified from all active accounts in SQLite
  try {
    const db = getDb();
    const activeAccounts = db.prepare(`
      SELECT id, provider, name, email, probed_models
      FROM provider_accounts
      WHERE is_active = 1 AND probed_models IS NOT NULL AND probed_models != ''
    `).all();

    for (const acc of activeAccounts) {
      let probedList = [];
      try {
        probedList = JSON.parse(acc.probed_models || '[]');
      } catch (_) {}

      if (!Array.isArray(probedList)) continue;

      for (const item of probedList) {
        if (item.statusCode !== 200 || item.entitlement === 'disabled' || item.isInternal === true) continue;
        const modelId = item.modelId || item.id;
        if (!modelId || isStaleWebCodexSlug(modelId)) continue;

        const accTag = acc.email || acc.name;

        if (modelsMap.has(modelId)) {
          const existing = modelsMap.get(modelId);
          existing.isReady = true;
          existing.latencyMs = item.latencyMs || existing.latencyMs;
          if (!existing.sourceAccounts) existing.sourceAccounts = [];
          if (accTag && !existing.sourceAccounts.includes(accTag)) {
            existing.sourceAccounts.push(accTag);
          }
          existing.probedAccountsCount = existing.sourceAccounts.length;
        } else {
          const provId = acc.provider || 'gemini';
          const provName = PROVIDERS[provId]?.name || (provId.charAt(0).toUpperCase() + provId.slice(1));

          modelsMap.set(modelId, {
            id: modelId,
            name: item.displayName || item.name || formatModelDisplayName(modelId),
            tier: item.tier || inferModelTier(modelId),
            ctx: formatContextBadge(item.maxTokens, modelId),
            provider: provId,
            providerName: provName,
            isDiscovered: true,
            isReady: true,
            latencyMs: item.latencyMs || 100,
            sourceAccount: accTag,
            sourceAccounts: accTag ? [accTag] : [],
            probedAccountsCount: accTag ? 1 : 0
          });
        }
      }
    }
  } catch (err) {
    console.warn('[providerService] Error loading dynamic probed models:', err.message);
  }

  // Merge auto-discovered models from global discovered_models registry (MITM sniffer, Proxy sniffer, Harvester, Heuristic)
  try {
    const db = getDb();
    const discoveredRows = db.prepare("SELECT * FROM discovered_models WHERE is_verified = 1").all();
    for (const row of discoveredRows) {
      if (
        /-disabled$/i.test(row.id) ||
        /^claude-(opus|sonnet)-4[.-]6/i.test(row.id) ||
        /^gemini-3\.8-flash/i.test(row.id) ||
        /^gemini-4-argon$/i.test(row.id) ||
        isStaleWebCodexSlug(row.id)
      ) {
        continue;
      }
      if (modelsMap.has(row.id)) {
        const existing = modelsMap.get(row.id);
        existing.isAutoDiscovered = true;
        existing.discoverySource = row.discovery_source;
        existing.isReady = true;
      } else {
        const provId = row.provider || 'gemini';
        const provName = PROVIDERS[provId]?.name || (provId.charAt(0).toUpperCase() + provId.slice(1));
        modelsMap.set(row.id, {
          id: row.id,
          name: row.display_name || formatModelDisplayName(row.id),
          tier: row.tier || inferModelTier(row.id),
          ctx: formatContextBadge(row.context_window, row.id),
          provider: provId,
          providerName: provName,
          isDiscovered: true,
          isAutoDiscovered: true,
          discoverySource: row.discovery_source,
          isReady: true,
          latencyMs: row.latency_ms || 120,
          sourceAccount: `Auto (${row.discovery_source})`,
          sourceAccounts: [`Auto (${row.discovery_source})`]
        });
      }
    }
  } catch (err) {
    console.warn('[providerService] Error loading discovered_models:', err.message);
  }

  const allModels = Array.from(modelsMap.values());
  return allModels.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    return a.id.localeCompare(b.id);
  });
}

function detectProviderForModel(modelName) {
  if (!modelName) return 'gemini';
  const m = modelName.toLowerCase();

  // Check provider catalog first
  if (PROVIDERS.gemini.models.some(x => x.id.toLowerCase() === m)) {
    return 'gemini';
  }
  if (PROVIDERS.codex.models.some(x => x.id.toLowerCase() === m)) {
    return 'codex';
  }
  if (PROVIDERS.claude.models.some(x => x.id.toLowerCase() === m)) {
    return 'claude';
  }

  // Check dynamic probed models and discovered_models registry
  try {
    const db = getDb();
    const discovered = db.prepare("SELECT provider FROM discovered_models WHERE lower(id) = ? LIMIT 1").get(m);
    if (discovered && discovered.provider) {
      return discovered.provider;
    }
    const rows = db.prepare("SELECT provider, probed_models FROM provider_accounts WHERE is_active = 1").all();
    for (const row of rows) {
      if (row.probed_models && row.probed_models.includes(m)) {
        return row.provider;
      }
    }
  } catch (_) {}

  if (m.includes('5-5') || m.includes('5.5') || m.includes('4.6') || m.includes('argon') || m.includes('hydrogen') || m.includes('carbon') || m.includes('neon') || m.includes('gpt-oss') || m.startsWith('ag/') || m.includes('gemini') || m.includes('antigravity') || m.includes('vertex')) {
    return 'gemini';
  }
  if (m.startsWith('cx/') || m.includes('gpt-') || m.includes('o1') || m.includes('o3') || m.includes('codex') || m.includes('sol') || m.includes('astra') || m.includes('terra') || m.includes('luna') || m.includes('6.2') || m.includes('5.6')) {
    return 'codex';
  }
  if (m.includes('claude')) {
    return 'claude';
  }
  return 'gemini'; // fallback
}

/**
 * Universal Model Mapping: Map any model from any client app to the target provider's best equivalent
 */
function mapModelToProviderModel(sourceModel, targetProvider) {
  const m = (sourceModel || '').toLowerCase();

  if (targetProvider === 'gemini') {
    // Preserve valid static & dynamically probed Antigravity/Gemini models verbatim
    if (
      PROVIDERS.gemini.models.some(x => x.id.toLowerCase() === m) ||
      m.startsWith('gemini-') ||
      m.startsWith('claude-opus-5-5') ||
      m.startsWith('claude-sonnet-5-5') ||
      m.startsWith('claude-opus-4') ||
      m.startsWith('claude-sonnet-4') ||
      m.startsWith('gpt-oss-')
    ) {
      return sourceModel;
    }
    // High reasoning / Deep thinking coding models
    if (m.includes('sol') || m.includes('reason') || m.includes('opus') || m.includes('o1') || m.includes('o3') || m.includes('pro')) {
      return 'gemini-4-hydrogen-high';
    }
    // High-speed / Economy default
    return 'gemini-3-flash';
  }

  if (targetProvider === 'codex') {
    if (PROVIDERS.codex.models.some(x => x.id.toLowerCase() === m)) {
      return sourceModel;
    }
    if (m.includes('mini') || m.includes('flash') || m.includes('lite') || m.includes('low') || m.includes('haiku')) {
      return 'gpt-4o-mini';
    }
    return 'gpt-4o';
  }

  if (targetProvider === 'claude') {
    if (PROVIDERS.claude.models.some(x => x.id.toLowerCase() === m)) {
      return sourceModel;
    }
    if (m.includes('haiku') || m.includes('mini') || m.includes('flash') || m.includes('lite') || m.includes('low')) {
      return 'claude-haiku-5-5';
    }
    return 'claude-sonnet-5-5';
  }

  return sourceModel;
}

/**
 * Build dynamic multi-tier fallback candidate chain across providers
 * Strictly filters out providers without any active accounts to prevent false 502 exhaustion errors.
 */
function buildCandidateRouteChain(requestedModel, providerHint = null) {
  const { getActiveAccountsForProvider } = require('./accountService');
  const primaryProvider = providerHint || detectProviderForModel(requestedModel);
  const chain = [];

  // Tier 1: Primary detected provider with original model
  chain.push({
    providerId: primaryProvider,
    model: requestedModel
  });

  // Providers order for auto-fallback
  const fallbackProviders = ['gemini', 'claude', 'codex'].filter(p => p !== primaryProvider);

  for (const p of fallbackProviders) {
    const accounts = getActiveAccountsForProvider(p);
    // ONLY include providers that actually have configured active accounts!
    if (accounts && accounts.length > 0) {
      const targetModel = mapModelToProviderModel(requestedModel, p);
      chain.push({
        providerId: p,
        model: targetModel
      });

      // For Gemini, also append standard gemini-3-flash as secondary safety net
      if (p === 'gemini' && targetModel !== 'gemini-3-flash') {
        chain.push({
          providerId: 'gemini',
          model: 'gemini-3-flash'
        });
      }
    }
  }

  return chain;
}

module.exports = {
  PROVIDERS,
  inferModelTier,
  isStaleWebCodexSlug,
  getAllProviders,
  getProviderById,
  getAllCatalogModels,
  detectProviderForModel,
  mapModelToProviderModel,
  buildCandidateRouteChain
};
