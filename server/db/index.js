const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const os = require('os');
const Database = require('better-sqlite3');
const { getNativeSqliteBinding } = require('../seaRuntime');

function getDbPath() {
  const dataDir = process.env.DATA_DIR || (
    process.platform === 'win32'
      ? path.join(process.env.APPDATA || os.homedir(), 'ai-router', 'db')
      : path.join(os.homedir(), '.ai-router', 'db')
  );
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  return path.join(dataDir, 'data.sqlite');
}

let dbInstance = null;

function getDb() {
  if (!dbInstance) {
    const dbPath = getDbPath();
    const nativeBinding = getNativeSqliteBinding();
    dbInstance = nativeBinding ? new Database(dbPath, { nativeBinding }) : new Database(dbPath);
    dbInstance.pragma('journal_mode = WAL');
    initTables(dbInstance);
  }
  return dbInstance;
}

function initTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      key TEXT NOT NULL UNIQUE,
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS provider_accounts (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT,
      auth_type TEXT NOT NULL DEFAULT 'api_key',
      api_key TEXT,
      credentials TEXT,
      base_url TEXT,
      priority INTEGER DEFAULT 1,
      is_active INTEGER DEFAULT 1,
      consecutive_uses INTEGER DEFAULT 0,
      test_status TEXT DEFAULT 'untested',
      test_message TEXT,
      models_count INTEGER DEFAULT 0,
      last_used_at DATETIME,
      last_error TEXT,
      last_error_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS combos (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      strategy TEXT DEFAULT 'fallback',
      models TEXT NOT NULL,
      weights TEXT DEFAULT '{}',
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS usage_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      provider TEXT NOT NULL,
      account_id TEXT NOT NULL,
      account_name TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt_tokens INTEGER DEFAULT 0,
      completion_tokens INTEGER DEFAULT 0,
      total_tokens INTEGER DEFAULT 0,
      duration_ms INTEGER DEFAULT 0,
      status TEXT DEFAULT 'ok'
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS discovered_models (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      display_name TEXT,
      discovery_source TEXT NOT NULL DEFAULT 'api_scan',
      first_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_verified_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      is_verified INTEGER DEFAULT 1,
      tier INTEGER DEFAULT 2,
      context_window INTEGER DEFAULT 128000,
      latency_ms INTEGER DEFAULT 120,
      raw_metadata TEXT
    );

    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'standard',
      is_active INTEGER NOT NULL DEFAULT 1,
      is_builtin INTEGER NOT NULL DEFAULT 0,
      loop_enabled INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      circuit_breaker_rca INTEGER NOT NULL DEFAULT 1,
      steps_json TEXT NOT NULL DEFAULT '[]',
      guardrails_json TEXT DEFAULT '{}',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS workflow_versions (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      version_num INTEGER NOT NULL,
      slug TEXT NOT NULL,
      name TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      note TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const workflowCols = db.prepare("PRAGMA table_info(workflows)").all().map(c => c.name);
  if (!workflowCols.includes('guardrails_json')) {
    try { db.exec("ALTER TABLE workflows ADD COLUMN guardrails_json TEXT DEFAULT '{}'"); } catch {}
  }
  try {
    db.exec("CREATE INDEX IF NOT EXISTS idx_workflow_versions_wf ON workflow_versions(workflow_id, version_num DESC)");
  } catch {}

  const comboCols = db.prepare("PRAGMA table_info(combos)").all().map(c => c.name);
  if (!comboCols.includes('is_active')) {
    try { db.exec("ALTER TABLE combos ADD COLUMN is_active INTEGER DEFAULT 1"); } catch {}
  }
  if (!comboCols.includes('weights')) {
    try { db.exec("ALTER TABLE combos ADD COLUMN weights TEXT DEFAULT '{}'"); } catch {}
  }

  // Migrate missing columns if upgrading
  const cols = db.prepare("PRAGMA table_info(provider_accounts)").all().map(c => c.name);
  if (!cols.includes('email')) {
    try { db.exec("ALTER TABLE provider_accounts ADD COLUMN email TEXT"); } catch {}
  }
  if (!cols.includes('test_status')) {
    try { db.exec("ALTER TABLE provider_accounts ADD COLUMN test_status TEXT DEFAULT 'untested'"); } catch {}
  }
  if (!cols.includes('test_message')) {
    try { db.exec("ALTER TABLE provider_accounts ADD COLUMN test_message TEXT"); } catch {}
  }
  if (!cols.includes('models_count')) {
    try { db.exec("ALTER TABLE provider_accounts ADD COLUMN models_count INTEGER DEFAULT 0"); } catch {}
  }
  if (!cols.includes('quotas')) {
    try { db.exec("ALTER TABLE provider_accounts ADD COLUMN quotas TEXT"); } catch {}
  }
  if (!cols.includes('probed_models')) {
    try { db.exec("ALTER TABLE provider_accounts ADD COLUMN probed_models TEXT"); } catch {}
  }
  if (!cols.includes('role')) {
    try { db.exec("ALTER TABLE provider_accounts ADD COLUMN role TEXT DEFAULT 'all'"); } catch {}
  }
  if (!cols.includes('account_tier')) {
    try { db.exec("ALTER TABLE provider_accounts ADD COLUMN account_tier TEXT"); } catch {}
  }
  if (!cols.includes('account_tier_label')) {
    try { db.exec("ALTER TABLE provider_accounts ADD COLUMN account_tier_label TEXT"); } catch {}
  }

  const usageCols = db.prepare("PRAGMA table_info(usage_logs)").all().map(c => c.name);
  if (!usageCols.includes('requested_model')) {
    try { db.exec("ALTER TABLE usage_logs ADD COLUMN requested_model TEXT"); } catch {}
  }
  if (!usageCols.includes('agent_role')) {
    try { db.exec("ALTER TABLE usage_logs ADD COLUMN agent_role TEXT"); } catch {}
  }
  if (!usageCols.includes('source')) {
    try { db.exec("ALTER TABLE usage_logs ADD COLUMN source TEXT DEFAULT 'proxy'"); } catch {}
  }
  if (!usageCols.includes('original_account')) {
    try { db.exec("ALTER TABLE usage_logs ADD COLUMN original_account TEXT"); } catch {}
  }
  if (!usageCols.includes('account_tier')) {
    try { db.exec("ALTER TABLE usage_logs ADD COLUMN account_tier TEXT"); } catch {}
  }
  if (!usageCols.includes('swap_reason')) {
    try { db.exec("ALTER TABLE usage_logs ADD COLUMN swap_reason TEXT"); } catch {}
  }
  if (!usageCols.includes('http_status')) {
    try { db.exec("ALTER TABLE usage_logs ADD COLUMN http_status INTEGER DEFAULT 200"); } catch {}
  }
  if (!usageCols.includes('attempts_json')) {
    try { db.exec("ALTER TABLE usage_logs ADD COLUMN attempts_json TEXT"); } catch {}
  }
  if (!usageCols.includes('is_downgraded')) {
    try { db.exec("ALTER TABLE usage_logs ADD COLUMN is_downgraded INTEGER DEFAULT 0"); } catch {}
  }
  if (!usageCols.includes('external_id')) {
    try { db.exec("ALTER TABLE usage_logs ADD COLUMN external_id TEXT"); } catch {}
  }
  if (!usageCols.includes('flow_slug')) {
    try { db.exec("ALTER TABLE usage_logs ADD COLUMN flow_slug TEXT"); } catch {}
  }
  if (!usageCols.includes('flow_step')) {
    try { db.exec("ALTER TABLE usage_logs ADD COLUMN flow_step TEXT"); } catch {}
  }
  try {
    db.exec("CREATE INDEX IF NOT EXISTS idx_usage_logs_external_id ON usage_logs(external_id)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_usage_logs_source ON usage_logs(source)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_usage_logs_flow_slug ON usage_logs(flow_slug)");
  } catch {}
  try {
    db.exec("UPDATE usage_logs SET source = 'transcript' WHERE external_id LIKE 'ag-%' AND (source IS NULL OR source = 'proxy')");
  } catch {}

  // Seed default combos if empty
  const comboCount = db.prepare("SELECT COUNT(*) as count FROM combos").get().count;
  if (comboCount === 0) {
    const defaultCombos = [
      {
        id: 'combo_plan',
        name: 'combo-plan',
        strategy: 'fallback',
        models: JSON.stringify(['claude-opus-5-5-high', 'gemini-4-hydrogen-high', 'gemini-4-neon-high', 'gemini-3-flash'])
      },
      {
        id: 'combo_code',
        name: 'combo-code',
        strategy: 'fallback',
        models: JSON.stringify(['gemini-4-hydrogen-high', 'claude-sonnet-5-5-high', 'gemini-4-hydrogen-medium', 'gemini-3-flash'])
      },
      {
        id: 'combo_test',
        name: 'combo-test',
        strategy: 'fallback',
        models: JSON.stringify(['gemini-3-flash', 'gemini-2.5-flash', 'gemini-4-hydrogen-low', 'gemini-3.5-flash-lite'])
      },
      {
        id: 'combo_review',
        name: 'combo-review',
        strategy: 'fallback',
        models: JSON.stringify(['claude-opus-5-5-high', 'gemini-4-hydrogen-high', 'gemini-4-hydrogen-medium', 'gemini-3-flash'])
      }
    ];

    const insertCombo = db.prepare("INSERT INTO combos (id, name, strategy, models) VALUES (@id, @name, @strategy, @models)");
    for (const c of defaultCombos) {
      insertCombo.run(c);
    }
  }

  // Migrate retired Claude 4.6, Gemini 3.8 Flash, & Gemini 4 Argon model IDs in existing combos -> live equivalents
  try {
    const LEGACY_MODEL_MAP = {
      'claude-opus-4.6': 'claude-opus-5-5-high',
      'claude-opus-4-6-thinking': 'claude-opus-5-5-high',
      'claude-sonnet-4.6': 'claude-sonnet-5-5-high',
      'claude-sonnet-4-6': 'claude-sonnet-5-5-high',
      'gemini-4-argon': 'gemini-4-neon-high',
      'gemini-3.8-flash-high': 'gemini-4-hydrogen-high',
      'gemini-3.8-flash-medium': 'gemini-4-hydrogen-medium',
      'gemini-3.8-flash': 'gemini-3-flash',
      'gemini-3.8-flash-low': 'gemini-4-hydrogen-low',
      'gpt-6.2-sol-wm': 'gpt-6.2-sol',
      'gpt-6.2-astra-wm': 'gpt-6.2-astra',
      'gpt-6-sol-wm': 'gpt-6-sol',
      'gpt-5.6-sol-wm': 'gpt-6.2-sol',
      'gpt-6-2': 'gpt-6.2-sol'
    };
    const comboRows = db.prepare("SELECT id, models FROM combos").all();
    const updateComboModelsStmt = db.prepare("UPDATE combos SET models = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
    for (const row of comboRows) {
      let models = [];
      try {
        models = JSON.parse(row.models || '[]');
      } catch {
        models = [];
      }
      if (!Array.isArray(models) || models.length === 0) continue;
      let changed = false;
      const seen = new Set();
      const migrated = [];
      for (const rawId of models) {
        const key = String(rawId || '').trim();
        if (!key) continue;
        const mapped = LEGACY_MODEL_MAP[key] || key;
        if (mapped !== key) changed = true;
        if (seen.has(mapped)) {
          changed = true;
          continue;
        }
        seen.add(mapped);
        migrated.push(mapped);
      }
      if (changed && migrated.length > 0) {
        updateComboModelsStmt.run(JSON.stringify(migrated), row.id);
      }
    }
  } catch {}

  // Clean up stale disabled or retired Claude 4.6 / Gemini 3.8 Flash / Gemini 4 Argon / ChatGPT Web rows from discovered_models
  try {
    db.exec(`
      UPDATE discovered_models
      SET is_verified = 0
      WHERE lower(id) LIKE '%-disabled'
         OR lower(id) LIKE 'claude-opus-4.6%'
         OR lower(id) LIKE 'claude-opus-4-6%'
         OR lower(id) LIKE 'claude-sonnet-4.6%'
         OR lower(id) LIKE 'claude-sonnet-4-6%'
         OR lower(id) LIKE 'gemini-3.8-flash%'
         OR lower(id) = 'gemini-4-argon'
         OR lower(id) LIKE '%-wm'
         OR lower(id) LIKE 'chatgpt_alpha_model_%'
         OR lower(id) = 'research'
         OR lower(id) LIKE 'gpt-5-6%'
         OR lower(id) IN (
           'gpt-6', 'gpt-6-instant', 'gpt-6-thinking', 'gpt-6-mini', 'gpt-6-t-mini',
           'gpt-6-2', 'gpt-6-2-instant', 'gpt-6-2-thinking'
         )
    `);
  } catch {}

  // Clear legacy fake 'in 14d' Codex placeholder quotas & backfill missing Codex account tiers from JWT
  try {
    db.exec(`
      UPDATE provider_accounts
      SET quotas = NULL
      WHERE provider = 'codex' AND quotas LIKE '%in 14d%'
    `);

    const missingCodexTiers = db.prepare(`
      SELECT id, auth_type, credentials
      FROM provider_accounts
      WHERE provider = 'codex' AND (account_tier IS NULL OR account_tier = '')
    `).all();
    if (missingCodexTiers.length > 0) {
      const { extractCodexAccountMeta } = require('../services/openAiAuthService');
      const updateTierStmt = db.prepare(`
        UPDATE provider_accounts
        SET account_tier = ?, account_tier_label = ?
        WHERE id = ?
      `);
      for (const row of missingCodexTiers) {
        if (row.auth_type === 'oauth') {
          const meta = extractCodexAccountMeta(row.credentials);
          if (meta.tier) {
            updateTierStmt.run(meta.tier, meta.tierLabel, row.id);
          }
        } else {
          updateTierStmt.run('api', 'OpenAI API Key', row.id);
        }
      }
    }
  } catch {}

  // Initialize default Master API key if none exists
  const existingKey = db.prepare("SELECT COUNT(*) as count FROM api_keys").get();
  if (existingKey.count === 0) {
    const defaultKey = 'sk-airouter-' + crypto.randomBytes(24).toString('hex');
    db.prepare("INSERT INTO api_keys (id, name, key, is_active) VALUES (?, ?, ?, 1)").run(
      'default',
      'Default Key',
      defaultKey
    );
  }

  // Initialize default settings
  const existingSettings = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
  if (!existingSettings) {
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
      'app_config',
      JSON.stringify({
        requireApiKey: false,
        port: 20129,
        host: '0.0.0.0',
        mitmFailoverPolicy: 'smart_downgrade',
        mitmRespectRouterPriority: true,
        mitmFallbackCombo: '',
        mitmFollowWorkflowCombo: true,
        providerStrategies: {
          gemini: { fallbackStrategy: 'priority', stickyLimit: 3 },
          codex: { fallbackStrategy: 'priority', stickyLimit: 3 },
          claude: { fallbackStrategy: 'priority', stickyLimit: 3 }
        }
      })
    );
  } else {
    try {
      const cfg = JSON.parse(existingSettings.value || '{}');
      let changed = false;
      if (cfg.mitmFailoverPolicy === undefined) {
        cfg.mitmFailoverPolicy = 'smart_downgrade';
        changed = true;
      }
      if (cfg.mitmRespectRouterPriority === undefined) {
        cfg.mitmRespectRouterPriority = true;
        changed = true;
      }
      if (cfg.mitmFallbackCombo === undefined) {
        cfg.mitmFallbackCombo = '';
        changed = true;
      }
      if (cfg.mitmFollowWorkflowCombo === undefined) {
        cfg.mitmFollowWorkflowCombo = true;
        changed = true;
      }
      if (!cfg.providerStrategies || typeof cfg.providerStrategies !== 'object') {
        cfg.providerStrategies = {};
        changed = true;
      }
      if (!cfg.providerStrategies.gemini && cfg.providerStrategies.antigravity) {
        cfg.providerStrategies.gemini = { ...cfg.providerStrategies.antigravity };
        changed = true;
      }
      for (const prov of ['gemini', 'codex', 'claude']) {
        const existingProv = cfg.providerStrategies[prov];
        if (!existingProv || typeof existingProv !== 'object') {
          cfg.providerStrategies[prov] = { fallbackStrategy: 'priority', stickyLimit: 3 };
          changed = true;
        } else {
          if (existingProv.fallbackStrategy === 'fill-first' || !existingProv.fallbackStrategy) {
            existingProv.fallbackStrategy = 'priority';
            changed = true;
          }
          if (existingProv.stickyLimit === undefined) {
            existingProv.stickyLimit = 3;
            changed = true;
          }
        }
      }
      if (changed) {
        db.prepare("UPDATE settings SET value = ? WHERE key = 'app_config'").run(JSON.stringify(cfg));
      }
    } catch {}
  }
}

module.exports = {
  getDb,
  getDbPath
};
