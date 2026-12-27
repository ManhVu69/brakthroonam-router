const express = require('express');
const { adminApiSameOriginGuard } = require('./admin-api-same-origin-guard');
const router = express.Router();
// Applied inside the router so every mount of /api (server and tests) is protected
router.use(adminApiSameOriginGuard);
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const os = require('os');
const { getDb, getDbPath } = require('../db');
const { getAllProviders, getProviderById, getAllCatalogModels } = require('../services/providerService');
const googleAuthService = require('../services/googleAuthService');
const openAiAuthService = require('../services/openAiAuthService');
const claudeAuthService = require('../services/claudeAuthService');
const {
  listAccountsByProvider,
  getAllActiveAccounts,
  getAccountById,
  toPublicAccount,
  getAccountApiKey,
  createAccount,
  updateAccount,
  deleteAccount,
  testAndSaveAccountStatus
} = require('../services/accountService');
const { probeAccountModels } = require('../services/connectionVerifier');
const {
  listCombos,
  getComboById,
  getComboByName,
  createCombo,
  updateCombo,
  deleteCombo,
  toggleCombo,
  syncComboToAgentRoles,
  reconcileAgentRolesWithCombos,
  getCombosWithTelemetry,
  recommendModelsForPurpose
} = require('../services/comboService');
const {
  getUsageSummary,
  getRecentLogs,
  getHourlyChartData,
  getActiveRequests,
  detectRunningAgents,
  markLogsCleared,
  getFlowTelemetryMap
} = require('../services/usageService');
const antigravityMitmService = require('../services/antigravityMitmService');
const clientConfigService = require('../services/clientConfigService');
const claudeCodeConfigService = require('../services/claudeCodeConfigService');
const claudeMcpConfigService = require('../services/claudeMcpConfigService');
const { listCallableClaudeModels } = require('../services/claudeModelCatalogService');
const {
  fetchAntigravityLiveQuota,
  fetchCodexLiveQuota,
  clearQuotaCache,
  invalidateAccountQuotaCache
} = require('../services/liveQuotaService');
const {
  listWorkflows,
  getWorkflowById,
  createWorkflow,
  updateWorkflow,
  toggleWorkflow,
  duplicateWorkflow,
  deleteWorkflow,
  resetBuiltinWorkflows,
  listWorkflowVersions,
  restoreWorkflowVersion,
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
} = require('../services/workflowService');

// Disable all HTTP caching for API endpoints so real-time updates and auto-refresh always fetch latest data
router.use((req, res, next) => {
  res.set({
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0',
    'Surrogate-Control': 'no-store'
  });
  next();
});

// --- 1. SYSTEM & ENDPOINT STATUS ---
router.get('/status', (req, res) => {
  const db = getDb();
  const settingsRow = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
  const config = settingsRow ? JSON.parse(settingsRow.value) : {};

  let runtime = { port: null, host: null };
  try {
    const { getRuntimeNetwork } = require('../index');
    if (typeof getRuntimeNetwork === 'function') {
      runtime = getRuntimeNetwork() || runtime;
    }
  } catch (_) {}

  const configuredPort = Number(config.port) || 20129;
  const configuredHost = config.host || '0.0.0.0';
  const activePort = runtime.port || configuredPort;
  const activeHost = runtime.host || configuredHost;
  const restartRequired = Boolean(
    runtime.port && (
      Number(runtime.port) !== configuredPort ||
      (runtime.host && runtime.host !== configuredHost)
    )
  );

  const totalAccounts = db.prepare("SELECT COUNT(*) as count FROM provider_accounts WHERE is_active = 1").get().count;
  const totalCombos = db.prepare("SELECT COUNT(*) as count FROM combos").get().count;
  const usageTotals = db.prepare("SELECT COALESCE(SUM(total_tokens), 0) as tokens, COUNT(*) as requests FROM usage_logs").get();

  res.json({
    status: 'online',
    version: '1.0.2',
    port: activePort,
    host: activeHost,
    configuredPort,
    configuredHost,
    restartRequired,
    requireApiKey: !!config.requireApiKey,
    endpoint: `http://localhost:${activePort}/v1`,
    dbPath: getDbPath(),
    skillsDir: getTargetPaths().antigravity,
    totalActiveAccounts: totalAccounts,
    totalCombos: totalCombos,
    totalTokens: usageTotals.tokens,
    totalRequests: usageTotals.requests
  });
});

// --- 2. MASTER CLIENT API KEYS ---
router.get('/keys', (req, res) => {
  const db = getDb();
  const keys = db.prepare("SELECT id, name, key, is_active, created_at FROM api_keys ORDER BY created_at DESC").all();
  res.json(keys);
});

router.post('/keys', (req, res) => {
  const db = getDb();
  const name = String(req.body?.name || '').trim() || 'Client Key';
  const id = 'key_' + crypto.randomBytes(6).toString('hex');
  const key = 'sk-airouter-' + crypto.randomBytes(24).toString('hex');

  db.prepare("INSERT INTO api_keys (id, name, key, is_active) VALUES (?, ?, ?, 1)").run(id, name, key);
  const created = db.prepare("SELECT id, name, key, is_active, created_at FROM api_keys WHERE id = ?").get(id);
  res.json(created || { id, name, key, is_active: 1 });
});

router.delete('/keys/:id', (req, res) => {
  const db = getDb();
  db.prepare("DELETE FROM api_keys WHERE id = ?").run(req.params.id);
  res.json({ success: true });
});

router.patch('/keys/:id/toggle', (req, res) => {
  const db = getDb();
  const current = db.prepare("SELECT is_active FROM api_keys WHERE id = ?").get(req.params.id);
  if (!current) return res.status(404).json({ error: 'Key not found' });

  const nextStatus = current.is_active ? 0 : 1;
  db.prepare("UPDATE api_keys SET is_active = ? WHERE id = ?").run(nextStatus, req.params.id);
  res.json({ success: true, is_active: nextStatus });
});

// --- 3. GOOGLE OAUTH FOR GEMINI / ANTIGRAVITY ---
router.get('/auth/google/start', (req, res) => {
  const host = req.get('host') || 'localhost:20129';
  const protocol = req.protocol || 'http';
  const redirectUri = `${protocol}://${host}/api/auth/google/callback`;
  const loginHint = String(req.query.email || req.query.login_hint || '').trim() || null;
  const authUrl = googleAuthService.getAuthUrl(redirectUri, 'gemini', { loginHint });
  res.json({ authUrl, redirectUri });
});

// --- 3.1 OPENAI CODEX OAUTH ---
router.get('/auth/openai/start', (req, res) => {
  try {
    const loginHint = String(req.query.email || req.query.login_hint || '').trim() || null;
    const forceLogin = req.query.reauth === '1' || req.query.reauth === 'true' || req.query.prompt === 'login';
    const authUrl = openAiAuthService.getOpenAiAuthUrl({ loginHint, forceLogin });
    res.json({ authUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- 3.2 ANTHROPIC CLAUDE ---
// Claude.ai OAuth is not available to third-party apps; Claude accounts use API keys.
// Both endpoints stay so old UI builds / stale popups get an explicit answer.
router.get('/auth/claude/start', (req, res) => {
  res.status(410).json({
    error: claudeAuthService.CLAUDE_OAUTH_UNSUPPORTED_MESSAGE,
    code: claudeAuthService.CLAUDE_OAUTH_UNSUPPORTED_CODE,
    authMethod: 'api_key'
  });
});

router.get('/auth/claude/callback', (req, res) => {
  res.status(410).type('html').send(claudeAuthService.renderCallbackRejectedPage(req.query));
});

router.get('/auth/google/callback', async (req, res) => {
  const code = req.query.code;
  const targetProvider = req.query.state || 'gemini';
  if (!code) {
    return res.status(400).send('<h3>Error: Missing authorization code from Google</h3>');
  }

  const host = req.get('host') || 'localhost:20129';
  const protocol = req.protocol || 'http';
  const redirectUri = `${protocol}://${host}/api/auth/google/callback`;

  try {
    // 1. Exchange code for access & refresh tokens
    const tokens = await googleAuthService.exchangeCode(code, redirectUri);
    const accessToken = tokens.access_token;
    const refreshToken = tokens.refresh_token;

    // 2. Fetch User Profile
    const userInfo = await googleAuthService.getUserInfo(accessToken);
    const email = userInfo.email;
    const name = userInfo.name || email;

    let projectId = '';
    let quotas = [];
    let modelsCount = 5;

    if (targetProvider === 'gemini') {
      // 3. Load Code Assist project for Gemini
      const assist = await googleAuthService.loadCodeAssist(accessToken);
      projectId = assist.projectId || '';
      quotas = await googleAuthService.fetchQuotaSummary(accessToken, projectId);
      modelsCount = 6;
    } else if (targetProvider === 'codex') {
      quotas = [];
      modelsCount = 0;
    } else {
      quotas = [
        { name: 'Claude Messages (5h)', window: '5h', remainingPercentage: 96, resetTime: 'in 4h 23m' }
      ];
      modelsCount = 3;
    }

    // 4. Store / Update Account in DB
    const db = getDb();
    const existing = db.prepare("SELECT id FROM provider_accounts WHERE provider = ? AND email = ?").get(targetProvider, email);
    const credentials = JSON.stringify({
      accessToken,
      refreshToken,
      expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000,
      projectId,
      scope: tokens.scope
    });

    let accountId;
    if (existing) {
      accountId = existing.id;
      db.prepare(`
        UPDATE provider_accounts
        SET auth_type = 'oauth', credentials = ?, name = ?, test_status = 'verified', 
            test_message = 'Connected via Google OAuth', models_count = ?, quotas = ?,
            last_error = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(credentials, name, modelsCount, JSON.stringify(quotas), accountId);
      invalidateAccountQuotaCache(accountId, email);
    } else {
      accountId = 'acc_' + Math.random().toString(36).substring(2, 10);
      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, credentials, priority, is_active, test_status, test_message, models_count, quotas)
        VALUES (?, ?, ?, ?, 'oauth', ?, 1, 1, 'verified', 'Connected via Google OAuth', ?, ?)
      `).run(accountId, targetProvider, name, email, credentials, modelsCount, JSON.stringify(quotas));
    }

    if (targetProvider === 'gemini') {
      try {
        await probeAccountModels(accountId);
      } catch (_) {}
    }

    // Return friendly HTML that closes window or redirects to app
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>Google Authentication Successful</title>
        <style>
          body { background: #0d0d10; color: #fff; font-family: sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; text-align: center; }
          .card { background: #18181e; border: 1px solid #272732; border-radius: 12px; padding: 32px; max-width: 420px; box-shadow: 0 10px 30px rgba(0,0,0,0.5); }
          .icon { font-size: 48px; margin-bottom: 16px; }
          .email { color: #f97316; font-weight: bold; margin: 8px 0; }
          .btn { display: inline-block; background: #f97316; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; font-weight: bold; margin-top: 16px; cursor: pointer; border: none; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="icon">✅</div>
          <h2>Đăng nhập Google Thành Công!</h2>
          <p>Tài khoản <span class="email">${email}</span> đã được liên kết với <strong>${targetProvider.toUpperCase()}</strong>.</p>
          <p style="color: #9ca3af; font-size: 14px;">Bạn có thể đóng cửa sổ này để quay lại giao diện quản trị.</p>
          <button class="btn" onclick="if (window.opener) { window.opener.postMessage({ type: 'GOOGLE_AUTH_SUCCESS', email: '${email}', provider: '${targetProvider}' }, '*'); window.close(); } else { window.location.href = '/'; }">Quay lại Dashboard</button>
        </div>
        <script>
          if (window.opener) {
            window.opener.postMessage({ type: 'GOOGLE_AUTH_SUCCESS', email: '${email}', provider: '${targetProvider}' }, '*');
            setTimeout(() => window.close(), 1200);
          } else {
            setTimeout(() => { window.location.href = '/'; }, 2000);
          }
        </script>
      </body>
      </html>
    `);
  } catch (err) {
    console.error('[Google OAuth Callback] Error:', err);
    res.status(500).send(`
      <div style="background:#0d0d10;color:#ef4444;font-family:sans-serif;padding:30px;text-align:center;">
        <h2>Đăng nhập Google thất bại</h2>
        <p>${err.message}</p>
        <a href="/" style="color:#f97316;">Quay lại Dashboard</a>
      </div>
    `);
  }
});

// --- 4. PROVIDERS & ACCOUNTS ---
router.get('/providers', (req, res) => {
  const db = getDb();
  const providers = getAllProviders();

  // Attach connection count for each provider
  const counts = db.prepare(`
    SELECT 
      CASE WHEN provider = 'antigravity' THEN 'gemini' ELSE provider END as unified_provider,
      COUNT(*) as total,
      SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) as active
    FROM provider_accounts
    GROUP BY unified_provider
  `).all();

  const countMap = {};
  for (const c of counts) {
    countMap[c.unified_provider] = c;
  }

  const result = providers.map(p => ({
    ...p,
    connectedCount: countMap[p.id]?.total || 0,
    activeCount: countMap[p.id]?.active || 0
  }));

  res.json(result);
});

router.get('/providers/:provider/accounts', async (req, res) => {
  const providerParam = req.params.provider;
  if (providerParam === 'codex' && req.query.live !== 'false') {
    try {
      const db = getDb();
      const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';
      const codexAccounts = db.prepare(`
        SELECT id, email, name, auth_type, credentials
        FROM provider_accounts
        WHERE provider = 'codex' AND auth_type = 'oauth'
      `).all();

      await Promise.all(codexAccounts.map(async (acc) => {
        try {
          let creds = {};
          try { creds = JSON.parse(acc.credentials || '{}'); } catch (_) {}
          const hasJwtToken = typeof creds.accessToken === 'string' && creds.accessToken.split('.').length === 3;
          if (hasJwtToken || forceRefresh) {
            await fetchCodexLiveQuota(acc, db, forceRefresh);
          }
        } catch (_) {}
      }));
    } catch (_) {}
  }

  const accounts = listAccountsByProvider(providerParam);
  res.json(accounts);
});

router.post('/providers/:provider/accounts', async (req, res) => {
  const { name, email, api_key, auth_type = 'api_key', credentials, base_url, priority, role = 'all' } = req.body;
  if (req.params.provider === 'claude' && auth_type === 'oauth') {
    return res.status(410).json({
      error: claudeAuthService.CLAUDE_OAUTH_UNSUPPORTED_MESSAGE,
      code: claudeAuthService.CLAUDE_OAUTH_UNSUPPORTED_CODE
    });
  }
  if (!name && !email) {
    return res.status(400).json({ error: 'Email hoặc tên tài khoản là bắt buộc (ví dụ user@gmail.com)' });
  }

  const account = await createAccount({
    provider: req.params.provider,
    name: name || email,
    email: email || name,
    api_key,
    auth_type,
    credentials,
    base_url,
    priority: priority || 1,
    role
  });

  res.json(toPublicAccount(account));
});

// Explicit per-account action; account lists only ever carry the masked key
router.post('/providers/:provider/accounts/:id/reveal-key', (req, res) => {
  const key = getAccountApiKey(req.params.id, req.params.provider);
  if (!key) return res.status(404).json({ error: 'Tài khoản này không có API Key để sao chép (OAuth tự quản lý token).' });
  res.set('Cache-Control', 'no-store');
  res.json({ key });
});

router.post('/providers/:provider/accounts/:id/test', async (req, res) => {
  const tested = await testAndSaveAccountStatus(req.params.id);
  invalidateAccountQuotaCache(req.params.id, tested?.email);
  res.json(toPublicAccount(tested));
});

router.post('/providers/:provider/accounts/:id/probe', async (req, res) => {
  try {
    const probe = await probeAccountModels(req.params.id);
    const catalog = getAllCatalogModels();
    res.json({
      success: true,
      ...probe,
      catalogUpdated: true,
      totalCatalogModels: catalog.length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/providers/:provider/accounts/:id/probe-and-sync', async (req, res) => {
  try {
    const deepScan = Boolean(req.body?.deepScan || req.query?.deepScan === 'true');
    const probe = await probeAccountModels(req.params.id, { deepScan });
    const catalog = getAllCatalogModels();
    res.json({
      success: true,
      ...probe,
      catalogUpdated: true,
      totalCatalogModels: catalog.length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/providers/probe-all', async (req, res) => {
  try {
    const db = getDb();
    const accounts = db.prepare(`
      SELECT id, provider, email, name
      FROM provider_accounts
      WHERE is_active = 1
      ORDER BY provider ASC, priority ASC
    `).all();

    const results = [];
    for (const acc of accounts) {
      try {
        const probe = await probeAccountModels(acc.id);
        results.push({
          accountId: acc.id,
          provider: acc.provider,
          account: acc.email || acc.name,
          tier: probe.tier || null,
          tierLabel: probe.tierLabel || null,
          readyCount: probe.readyCount || 0,
          lockedCount: probe.lockedCount || 0,
          error: probe.error || null
        });
      } catch (e) {
        results.push({
          accountId: acc.id,
          provider: acc.provider,
          account: acc.email || acc.name,
          readyCount: 0,
          error: e.message
        });
      }
    }

    res.json({
      success: true,
      total: accounts.length,
      results
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/providers/:provider/accounts/:id', async (req, res) => {
  const patch = { ...req.body };
  if (patch.api_key !== undefined) {
    patch.api_key = String(patch.api_key || '').trim();
    if (!patch.api_key) return res.status(400).json({ error: 'API Key không được để trống' });
  }
  const converted = patch.api_key
    ? claudeAuthService.convertLegacyOAuthAccountToApiKey(req.params.id)
    : false;
  if (patch.api_key && req.params.provider === 'claude') {
    // Old scan results belong to the previous key
    getDb().prepare("UPDATE provider_accounts SET probed_models = '[]' WHERE id = ? AND provider = 'claude'").run(req.params.id);
  }
  let updated = updateAccount(req.params.id, patch);
  if (patch.api_key) {
    const tested = await testAndSaveAccountStatus(req.params.id);
    // A converted legacy account only rejoins rotation once its new key is accepted
    if (converted && tested && tested.test_status !== 'failed') {
      updateAccount(req.params.id, { is_active: true });
    }
    updated = getAccountById(req.params.id);
  }
  invalidateAccountQuotaCache(req.params.id, updated?.email);
  res.json(toPublicAccount(updated));
});

router.delete('/providers/:provider/accounts/:id', (req, res) => {
  deleteAccount(req.params.id);
  invalidateAccountQuotaCache(req.params.id);
  res.json({ success: true });
});

// --- 5. MODEL CATALOG WITH TIERS ---
router.get('/models/catalog', (req, res) => {
  const models = getAllCatalogModels();
  res.json(models);
});

router.get('/models/discovered', (req, res) => {
  const { getDiscoveredModels } = require('../services/modelDiscoveryService');
  const provider = req.query.provider || null;
  res.json(getDiscoveredModels(provider));
});

router.post('/models/deep-scan', async (req, res) => {
  try {
    const db = getDb();
    const targetProvider = req.body?.provider;
    let query = "SELECT id, provider, email, name FROM provider_accounts WHERE is_active = 1";
    const params = [];
    if (targetProvider) {
      if (targetProvider === 'gemini' || targetProvider === 'antigravity') {
        query += " AND provider IN ('gemini', 'antigravity')";
      } else {
        query += " AND provider = ?";
        params.push(targetProvider);
      }
    }
    query += " ORDER BY priority ASC";

    const accounts = db.prepare(query).all(...params);
    // When a specific provider is scanned, probe ALL active accounts (Plus/Free/Pro may expose different models);
    // when scanning globally without provider filter, probe the top active account per provider.
    const seenProviders = new Set();
    const targetAccounts = targetProvider
      ? accounts
      : accounts.filter(acc => {
          if (seenProviders.has(acc.provider)) return false;
          seenProviders.add(acc.provider);
          return true;
        });

    const scannedProviders = Array.from(new Set(targetAccounts.map(a => a.provider)));
    const results = [];
    for (const acc of targetAccounts) {
      try {
        const probe = await probeAccountModels(acc.id, { deepScan: true });
        results.push({
          accountId: acc.id,
          provider: acc.provider,
          account: acc.email || acc.name,
          tier: probe.tier || null,
          tierLabel: probe.tierLabel || null,
          readyCount: probe.readyCount || 0,
          lockedCount: probe.lockedCount || 0,
          error: probe.error || undefined
        });
      } catch (e) {
        results.push({
          accountId: acc.id,
          provider: acc.provider,
          account: acc.email || acc.name,
          readyCount: 0,
          error: e.message
        });
      }
    }

    const catalog = getAllCatalogModels();
    res.json({
      success: true,
      scannedProviders,
      results,
      totalCatalogModels: catalog.length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- 6. COMBOS ---
router.get('/combos', (req, res) => {
  res.json(getCombosWithTelemetry());
});

router.get('/combos/recommend', (req, res) => {
  try {
    const purpose = String(req.query.purpose || 'coding').trim();
    const limit = parseInt(req.query.limit, 10) || 5;
    res.json(recommendModelsForPurpose({ purpose, limit }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/combos', (req, res) => {
  try {
    const {
      name,
      strategy = 'fallback',
      models = [],
      weights = {},
      is_active = 1,
      overwrite = false
    } = req.body || {};
    const combo = createCombo({
      name,
      strategy,
      models,
      weights,
      is_active,
      overwrite: Boolean(overwrite)
    });
    syncComboToAgentRoles(combo);
    res.json(combo);
  } catch (err) {
    const status = err.statusCode || 500;
    const payload = { error: err.message };
    if (err.code) payload.code = err.code;
    if (err.existingId) payload.existingId = err.existingId;
    res.status(status).json(payload);
  }
});

router.patch('/combos/:id', (req, res) => {
  try {
    const payload = { ...(req.body || {}) };
    const updated = updateCombo(req.params.id, payload);
    if (!updated) return res.status(404).json({ error: 'Combo not found' });
    syncComboToAgentRoles(updated);
    res.json(updated);
  } catch (err) {
    if (String(err.message).includes('UNIQUE constraint')) {
      return res.status(409).json({ error: 'Tên Combo đã tồn tại, vui lòng chọn tên khác' });
    }
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.patch('/combos/:id/toggle', (req, res) => {
  try {
    const updated = toggleCombo(req.params.id, req.body?.is_active);
    if (!updated) return res.status(404).json({ error: 'Combo not found' });
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/combos/:id/test', async (req, res) => {
  try {
    const combo = getComboById(req.params.id) || getComboByName(req.params.id);
    if (!combo) return res.status(404).json({ error: 'Combo not found' });
    const { runComboDiagnostics } = require('./proxyRoutes');
    const result = await runComboDiagnostics(combo, {
      mode: req.body?.mode || 'live',
      prompt: req.body?.prompt,
      timeoutMs: req.body?.timeoutMs || 15000
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/combos/:id', (req, res) => {
  deleteCombo(req.params.id);
  res.json({ success: true });
});

// --- 6.5. AGENT ROLES & TASK ROUTING (PLAN, CODE, TEST, REVIEW) ---
const {
  AGENT_ROLES_PATH,
  getAgentRolesPath,
  loadRoles,
  saveRolesAndSyncSkills,
  syncSkills,
  syncAllGlobalSkills,
  getGlobalSkillsStatus,
  listAllGlobalSkills,
  getSkillDetail,
  createGlobalSkill,
  updateOrUpgradeGlobalSkill,
  upgradeCoreOrSyncSkill,
  toggleGlobalSkill,
  syncSingleSkill,
  syncAllSkillsToTarget,
  deleteGlobalSkill,
  getTargetPaths
} = require('../services/skillSyncService');

router.get('/agent-roles', (req, res) => {
  try {
    const roles = reconcileAgentRolesWithCombos(loadRoles());
    res.json(roles);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/agent-roles', (req, res) => {
  try {
    const savedRoles = saveRolesAndSyncSkills(req.body || {});

    const upsertRoleCombo = (name, rawModels) => {
      const chain = rawModels.filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
      if (chain.length === 0) return;
      const existing = getComboByName(name);
      if (existing) {
        updateCombo(existing.id, {
          models: chain,
          strategy: existing.strategy,
          weights: existing.weights,
          is_active: existing.is_active
        });
      } else {
        createCombo({ name, strategy: 'fallback', models: chain, is_active: 1 });
      }
    };

    // Đồng bộ trực tiếp vào bảng combos: Giữ nguyên is_active, strategy, weights đã cấu hình ở Tab 1
    if (savedRoles.planner) {
      upsertRoleCombo('combo-plan', [savedRoles.planner.primaryModel, ...(savedRoles.planner.fallbackChain || [])]);
    }
    if (savedRoles.coder) {
      upsertRoleCombo('combo-code', [savedRoles.coder.primaryModel, ...(savedRoles.coder.fallbackChain || [])]);
    }
    if (savedRoles.tester) {
      upsertRoleCombo('combo-test', [savedRoles.tester.primaryModel, ...(savedRoles.tester.fallbackChain || [])]);
    }
    if (savedRoles.review_security || savedRoles.review_architecture || savedRoles.review_functional) {
      upsertRoleCombo('combo-review', [
        savedRoles.review_security?.primaryModel,
        savedRoles.review_architecture?.primaryModel,
        savedRoles.review_functional?.primaryModel,
        ...(savedRoles.review_security?.fallbackChain || [])
      ]);
    }
    if (savedRoles.ask) {
      upsertRoleCombo('combo-ask', [savedRoles.ask.primaryModel, ...(savedRoles.ask.fallbackChain || [])]);
    }

    // Xóa các combo alias cũ không dùng
    try {
      const db = getDb();
      db.prepare("DELETE FROM combos WHERE name IN ('combo-planner', 'combo-coder', 'combo-tester')").run();
    } catch (_) {}

    res.json({ success: true, message: 'Đã lưu cấu hình Agent Roles thành công!', roles: savedRoles });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- 6.6. GLOBAL SKILLS MANAGEMENT ---
router.get('/skills/status', (req, res) => {
  try {
    const status = getGlobalSkillsStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/skills/sync', (req, res) => {
  try {
    const { target = 'antigravity', skillId, action = 'install' } = req.body || {};
    if (skillId) {
      const result = syncSingleSkill(skillId, target, action);
      return res.json(result);
    }

    const result = syncSkills(target);
    let targetName = 'Google Antigravity';
    if (target === 'codex') targetName = 'OpenAI Codex / ChatGPT';
    else if (target === 'claude') targetName = 'Anthropic Claude Code';
    else if (target === 'all') targetName = 'Tất cả nền tảng AI Agent';

    res.json({
      success: true,
      message: `Đã đồng bộ 4 Core Skills cho ${targetName} thành công!`,
      target,
      result
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/skills/sync-all', (req, res) => {
  try {
    const { target = 'antigravity', skillIds = null } = req.body || {};
    const result = syncAllSkillsToTarget(target, skillIds);
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.get('/skills', (req, res) => {
  try {
    const catalog = listAllGlobalSkills();
    res.json(catalog);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.get('/skills/:id', (req, res) => {
  try {
    const detail = getSkillDetail(req.params.id);
    res.json(detail);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/skills', (req, res) => {
  try {
    const created = createGlobalSkill(req.body || {});
    res.status(201).json({
      success: true,
      message: `Đã tạo Global Skill "${created.id}" thành công!`,
      skill: created
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.put('/skills/:id', (req, res) => {
  try {
    const result = updateOrUpgradeGlobalSkill(req.params.id, req.body || {});
    res.json({
      ...result,
      message: `Đã cập nhật / nâng cấp skill "${req.params.id}" thành công!`
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/skills/:id/upgrade', (req, res) => {
  try {
    const result = upgradeCoreOrSyncSkill(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/skills/:id/toggle', (req, res) => {
  try {
    const result = toggleGlobalSkill(req.params.id, req.body?.enabled);
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/skills/:id/sync', (req, res) => {
  try {
    const { target = 'antigravity', action = 'install' } = req.body || {};
    const result = syncSingleSkill(req.params.id, target, action);
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.delete('/skills/:id', (req, res) => {
  try {
    const result = deleteGlobalSkill(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// --- 7. USAGE, ACTIVE REQUESTS & TOPOLOGY ---
router.get('/usage/summary', (req, res) => {
  const summary = getUsageSummary();
  res.json(summary);
});

router.get('/usage/active', (req, res) => {
  if (typeof syncNineRouterUsage === 'function') {
    syncNineRouterUsage();
  }
  const active = getActiveRequests();
  const detectedAgents = typeof detectRunningAgents === 'function' ? detectRunningAgents() : [];
  res.json({
    activeRequests: active,
    detectedAgents: detectedAgents
  });
});

router.get('/usage/logs', (req, res) => {
  const limit = parseInt(req.query.limit, 10) || 50;
  const { source, provider, status, q } = req.query;
  const logs = getRecentLogs(limit, { source, provider, status, q });
  res.json(logs);
});

router.post('/usage/clear-logs', (req, res) => {
  try {
    const db = getDb();
    db.prepare("DELETE FROM usage_logs").run();
    markLogsCleared();
    antigravityMitmService.clearRecentMitmLogs();
    res.json({ success: true, message: 'Đã dọn dẹp toàn bộ lịch sử request logs!' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/usage/chart', (req, res) => {
  const hours = req.query.hours;
  if (hours !== undefined && hours !== '24' && hours !== '48') {
    return res.status(400).json({ error: 'hours must be 24 or 48' });
  }
  res.json(getHourlyChartData(hours === '48' ? 48 : 24));
});

function formatTimeRemaining(ms) {
  if (ms <= 0) return 'sắp reset';
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return `in ${days}d ${remHours}h`;
  }
  if (hours > 0) {
    return `in ${hours}h ${mins}m`;
  }
  return `in ${mins}m`;
}

// --- 8. QUOTA TRACKER DATA ---
router.get('/quotas', async (req, res) => {
  if (typeof syncNineRouterUsage === 'function') {
    syncNineRouterUsage();
  }

  const db = getDb();
  const accounts = db.prepare(`
    SELECT id, provider, name, email, auth_type, account_tier, account_tier_label, test_status, quotas, updated_at, last_error, last_error_at, credentials, is_active
    FROM provider_accounts
    WHERE is_active = 1
    ORDER BY provider ASC, priority ASC
  `).all();

  const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';

  const formatted = await Promise.all(accounts.map(async acc => {
    const email = acc.email || acc.name;
    const rawProv = (acc.provider || '').toLowerCase();
    const isGemini = rawProv === 'gemini' || rawProv === 'antigravity';
    const isCodex = rawProv === 'codex';

    let quotas = [];
    let message = null;
    let accountTier = acc.account_tier || null;
    let accountTierLabel = acc.account_tier_label || null;

    if (isGemini) {
      const live = await fetchAntigravityLiveQuota(acc, db, forceRefresh);
      quotas = (live.quotas || []).map(q => ({
        name: q.name,
        window: q.name.includes('Weekly') ? 'Weekly' : '5h',
        used: q.used,
        total: q.total,
        remainingPercentage: q.remainingPercentage,
        resetTime: q.resetTime
      }));
      message = live.message;
    } else if (isCodex) {
      const live = await fetchCodexLiveQuota(acc, db, forceRefresh);
      quotas = (live.quotas || []).map(q => ({
        name: q.name || (q.window === 'Weekly' ? 'Codex (Weekly)' : 'Codex (5h)'),
        window: q.window || (String(q.name || '').toLowerCase().includes('weekly') ? 'Weekly' : '5h'),
        used: q.used,
        total: q.total,
        remainingPercentage: q.remainingPercentage,
        resetTime: q.resetTime
      }));
      if (live.accountTier) accountTier = live.accountTier;
      if (live.accountTierLabel) accountTierLabel = live.accountTierLabel;
      if (!accountTier && acc.auth_type === 'oauth') {
        const meta = openAiAuthService.extractCodexAccountMeta(acc.credentials);
        if (meta.tier) {
          accountTier = meta.tier;
          accountTierLabel = meta.tierLabel;
        }
      }
      message = live.message;
    } else {
      quotas = [
        { name: 'Standard (5h)', window: '5h', used: 0, total: 1000, remainingPercentage: 100, resetTime: 'Sẵn sàng' }
      ];
    }

    return {
      id: acc.id,
      provider: acc.provider,
      name: acc.name,
      email: email,
      auth_type: acc.auth_type,
      accountTier,
      accountTierLabel,
      status: message ? 'warning' : (acc.test_status || 'active'),
      quotas,
      message
    };
  }));

  res.json(formatted);
});

// --- 9. SETTINGS ---
router.get('/settings', (req, res) => {
  const db = getDb();
  const row = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
  res.json(row ? JSON.parse(row.value) : {});
});

router.patch('/settings', (req, res) => {
  const db = getDb();
  const current = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
  const config = current ? JSON.parse(current.value) : {};
  const body = req.body && typeof req.body === 'object' ? { ...req.body } : {};

  if (body.port !== undefined) {
    const parsedPort = Number(body.port);
    if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
      return res.status(400).json({ error: 'Cổng Gateway phải là số nguyên từ 1024 đến 65535.' });
    }
    body.port = parsedPort;
  }

  if (body.host !== undefined) {
    if (body.host !== '0.0.0.0' && body.host !== '127.0.0.1') {
      return res.status(400).json({ error: 'Host binding chỉ hỗ trợ 0.0.0.0 hoặc 127.0.0.1.' });
    }
  }

  if (body.requireApiKey !== undefined) {
    body.requireApiKey = Boolean(body.requireApiKey);
  }
  if (body.mitmFollowWorkflowCombo !== undefined) {
    if (typeof body.mitmFollowWorkflowCombo === 'string') {
      const normBool = body.mitmFollowWorkflowCombo.trim().toLowerCase();
      body.mitmFollowWorkflowCombo = normBool !== 'false' && normBool !== '0' && normBool !== '';
    } else {
      body.mitmFollowWorkflowCombo = Boolean(body.mitmFollowWorkflowCombo);
    }
  }

  // Ignore obsolete theme field
  delete body.theme;

  let mergedStrategies = config.providerStrategies && typeof config.providerStrategies === 'object'
    ? { ...config.providerStrategies }
    : {};

  if (body.providerStrategies && typeof body.providerStrategies === 'object') {
    for (const [rawKey, incomingStrat] of Object.entries(body.providerStrategies)) {
      if (!incomingStrat || typeof incomingStrat !== 'object') continue;
      const canonicalKey = rawKey === 'antigravity' ? 'gemini' : rawKey;
      const existingStrat = mergedStrategies[canonicalKey] || mergedStrategies[rawKey] || {};
      const nextStrat = {
        ...existingStrat,
        ...incomingStrat
      };

      if (nextStrat.fallbackStrategy === 'fill-first') {
        nextStrat.fallbackStrategy = 'priority';
      } else if (nextStrat.fallbackStrategy !== undefined && !['priority', 'round-robin', 'least-quota'].includes(nextStrat.fallbackStrategy)) {
        nextStrat.fallbackStrategy = existingStrat.fallbackStrategy || 'priority';
      }

      if (nextStrat.stickyLimit !== undefined) {
        const parsedSticky = Math.round(Number(nextStrat.stickyLimit));
        nextStrat.stickyLimit = Number.isFinite(parsedSticky)
          ? Math.max(1, Math.min(20, parsedSticky))
          : (existingStrat.stickyLimit || 3);
      }

      mergedStrategies[canonicalKey] = nextStrat;
    }
    delete body.providerStrategies;
  }

  const newConfig = {
    ...config,
    ...body,
    providerStrategies: mergedStrategies
  };
  db.prepare("UPDATE settings SET value = ? WHERE key = 'app_config'").run(JSON.stringify(newConfig));
  res.json(newConfig);
});

// --- 10. DEDICATED FULL QUOTA TRACKER SCREEN API (ONLY USER'S CONFIGURED ACCOUNTS) ---
router.get('/quota-tracker', async (req, res) => {
  if (typeof syncNineRouterUsage === 'function') {
    syncNineRouterUsage();
  }

  const aiDb = getDb();
  
  // 1. ONLY load accounts configured by the user in AI Router (provider_accounts)
  const localAccs = aiDb.prepare(`
    SELECT id, name, email, provider, auth_type as authType, is_active as isActive, priority,
           account_tier, account_tier_label, test_status, test_message, last_error, last_error_at, credentials
    FROM provider_accounts
    ORDER BY provider ASC, priority ASC
  `).all();

  const { provider = 'all', status = 'all', sort = 'default', refresh } = req.query;
  const forceRefresh = refresh === 'true' || refresh === '1';

  let accounts = await Promise.all(localAccs.map(async acc => {
    const email = acc.email || acc.name;
    const rawProv = (acc.provider || 'gemini').toLowerCase();
    const isGemini = rawProv === 'gemini' || rawProv === 'antigravity';
    const isCodex = rawProv === 'codex';
    const isClaude = rawProv === 'claude';
    const isActive = acc.isActive === 1 || acc.isActive === true;

    let quotas = [];
    let message = null;
    let accountTier = acc.account_tier || null;
    let accountTierLabel = acc.account_tier_label || null;

    if (isGemini) {
      const live = await fetchAntigravityLiveQuota(acc, aiDb, forceRefresh);
      quotas = live.quotas || [];
      message = live.message;
    } else if (isCodex) {
      const live = await fetchCodexLiveQuota(acc, aiDb, forceRefresh);
      quotas = live.quotas || [];
      message = live.message;
      if (live.accountTier) accountTier = live.accountTier;
      if (live.accountTierLabel) accountTierLabel = live.accountTierLabel;
      if (!accountTier && acc.authType === 'oauth') {
        const meta = openAiAuthService.extractCodexAccountMeta(acc.credentials);
        if (meta.tier) {
          accountTier = meta.tier;
          accountTierLabel = meta.tierLabel;
        }
      }
    } else if (isClaude && acc.test_message === claudeAuthService.CLAUDE_NO_CREDIT_MESSAGE) {
      message = acc.test_message;
    } else if (isClaude) {
      quotas = [
        { name: 'Claude 3.7 Sonnet (5h)', used: 0, total: 1000, remainingPercentage: 100, resetTime: 'in 5h 0m' },
        { name: 'Claude (Weekly)', used: 0, total: 1000, remainingPercentage: 100, resetTime: 'in 7d 0h 0m' }
      ];
    }

    const minRemaining = quotas.length > 0
      ? Math.min(...quotas.map(q => q.remainingPercentage))
      : 100;

    return {
      id: acc.id,
      name: acc.name,
      email: email,
      provider: isCodex ? 'codex' : (isClaude ? 'claude' : 'antigravity'),
      providerTitle: isCodex ? 'OpenAI Codex' : (isClaude ? 'Anthropic Claude' : 'Antigravity'),
      authType: acc.authType || 'oauth',
      priority: acc.priority || 1,
      accountTier,
      accountTierLabel,
      isActive: isActive,
      quotasCount: quotas.length,
      quotas: quotas,
      minRemaining: minRemaining,
      message: message
    };
  }));

  // Filter by provider
  if (provider !== 'all') {
    accounts = accounts.filter(a => a.provider === provider.toLowerCase());
  }

  // Filter by status
  if (status === 'active') {
    accounts = accounts.filter(a => a.isActive);
  } else if (status === 'turned-off') {
    accounts = accounts.filter(a => !a.isActive);
  }

  // Sort
  if (sort === 'expiring-first') {
    accounts.sort((a, b) => a.minRemaining - b.minRemaining);
  } else if (sort === 'remaining-desc') {
    accounts.sort((a, b) => b.minRemaining - a.minRemaining);
  } else {
    // Default order: Sort by priority, then highest remaining quota
    accounts.sort((a, b) => {
      if ((a.priority || 1) !== (b.priority || 1)) {
        return (a.priority || 1) - (b.priority || 1);
      }
      return (b.minRemaining || 0) - (a.minRemaining || 0);
    });
  }

  res.json({
    total: accounts.length,
    accounts: accounts
  });
});

router.post('/quota-tracker/toggle', (req, res) => {
  const { id, isActive } = req.body;
  const newActive = isActive ? 1 : 0;

  const aiDb = getDb();
  try {
    aiDb.prepare("UPDATE provider_accounts SET is_active = ? WHERE id = ?").run(newActive, id);
  } catch (_) {}

  res.json({ success: true, id, isActive: !!newActive });
});

router.post('/quota-tracker/batch-toggle', (req, res) => {
  const { action } = req.body; // 'turn-off-empty' | 'turn-on-available'
  const aiDb = getDb();

  try {
    if (action === 'turn-off-empty') {
      aiDb.prepare(`
        UPDATE provider_accounts 
        SET is_active = 0 
        WHERE (last_error LIKE '%429%' OR last_error LIKE '%quota%' OR test_status = 'failed')
      `).run();
    } else if (action === 'turn-on-available') {
      aiDb.prepare("UPDATE provider_accounts SET is_active = 1").run();
    }
  } catch (_) {}

  res.json({ success: true, action });
});

// --- 16. ANTIGRAVITY MITM AUTO-SWITCH CONFIGURATION ---
router.get('/antigravity/mitm/status', (req, res) => {
  try {
    const status = antigravityMitmService.getMitmStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/antigravity/mitm/logs', (req, res) => {
  try {
    const limit = parseInt(req.query.limit, 10) || 50;
    const logs = antigravityMitmService.getRecentMitmLogs(limit);
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/antigravity/mitm/events', (req, res) => {
  antigravityMitmService.subscribeMitmEvents(res);
});

router.post('/antigravity/mitm/enable', async (req, res) => {
  try {
    const result = await antigravityMitmService.enableMitmAll();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/antigravity/mitm/disable', (req, res) => {
  try {
    const result = antigravityMitmService.disableMitmAll();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- 17. 1-CLICK CLIENT CONFIGURATION (CODEX / ANTIGRAVITY / CLAUDE CODE) ---
// The port actually bound wins over the saved one (--port flag, pending restart)
function getListeningPort() {
  const { getRuntimeNetwork } = require('../index');
  const row = getDb().prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
  return getRuntimeNetwork().port || (row ? JSON.parse(row.value).port : null) || 20129;
}

router.get('/clients/status', async (req, res) => {
  try {
    const db = getDb();
    const settingsRow = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
    const config = settingsRow ? JSON.parse(settingsRow.value) : {};
    const port = config.port || 20129;

    const antigravityStatus = antigravityMitmService.getMitmStatus();
    const codexStatus = clientConfigService.getCodexStatus(port);

    const claudeCode = claudeCodeConfigService.getClaudeCodeStatus(getListeningPort());
    claudeCode.modelCount = (await listCallableClaudeModels()).length;

    res.json({
      antigravity: antigravityStatus,
      codex: codexStatus,
      claudeCode,
      claudeMcp: claudeMcpConfigService.getStatus(getListeningPort()),
      port
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/clients/codex/configure', (req, res) => {
  try {
    const db = getDb();
    const settingsRow = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
    const config = settingsRow ? JSON.parse(settingsRow.value) : {};
    const port = config.port || 20129;

    const result = clientConfigService.configureCodex(port);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/clients/codex/restore', (req, res) => {
  try {
    const result = clientConfigService.restoreCodex();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/clients/claude-code/configure', (req, res) => {
  try {
    res.json(claudeCodeConfigService.configureClaudeCode(getListeningPort()));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/clients/claude-code/restore', (req, res) => {
  try {
    res.json(claudeCodeConfigService.restoreClaudeCode());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/clients/claude-mcp/configure', async (req, res) => {
  try {
    res.json(await claudeMcpConfigService.configure(getListeningPort()));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/clients/claude-mcp/restore', async (req, res) => {
  try {
    res.json(await claudeMcpConfigService.restore());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/clients/antigravity/configure', async (req, res) => {
  try {
    const result = await antigravityMitmService.enableMitmAll();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- 18. MULTI-FLOW ORCHESTRATOR (/api/workflows) ---
function shouldAutoSync(req) {
  return Boolean(req.body?.autoSync || req.query?.autoSync === '1' || req.query?.autoSync === 'true');
}

function buildMutationSyncPayload(req) {
  if (shouldAutoSync(req)) {
    const autoSync = autoSyncInstalledTargets();
    return {
      autoSync,
      syncStatus: autoSync.syncStatus
    };
  }
  return {
    autoSync: null,
    syncStatus: getFlowSyncStatus()
  };
}

router.get('/workflows', (req, res) => {
  try {
    res.json({
      workflows: listWorkflows(),
      syncStatus: getFlowSyncStatus(),
      telemetry: getFlowTelemetryMap(7)
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.get('/workflows/telemetry', (req, res) => {
  try {
    const days = Math.min(90, Math.max(1, parseInt(req.query?.days, 10) || 7));
    res.json({
      days,
      telemetry: getFlowTelemetryMap(days)
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.get('/workflows/preview', (req, res) => {
  try {
    res.json(getFlowSyncPreview());
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.get('/workflows/export', (req, res) => {
  try {
    const bundle = exportWorkflowsBundle();
    if (req.query?.download === '1' || req.query?.download === 'true') {
      res.setHeader('Content-Disposition', 'attachment; filename="brakthroonam-flows-export.json"');
    }
    res.json(bundle);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/workflows/preflight', (req, res) => {
  try {
    let steps = Array.isArray(req.body?.steps) ? req.body.steps : null;
    if (!steps && req.body?.workflowId) {
      const wf = getWorkflowById(req.body.workflowId);
      if (!wf) {
        return res.status(404).json({ error: `Không tìm thấy flow "${req.body.workflowId}".` });
      }
      steps = wf.steps;
    }
    if (!steps) {
      return res.status(400).json({ error: 'Thiếu danh sách steps hoặc workflowId để kiểm tra.' });
    }
    res.json(runWorkflowPreflight(steps));
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/workflows/simulate', (req, res) => {
  try {
    const input = req.body?.command ?? req.body?.input ?? '';
    const allowLegacy = Boolean(req.body?.allowLegacy);
    const resolved = resolveFlowCommand(input, { allowLegacy });
    if (resolved && resolved.matched && Array.isArray(resolved.steps) && resolved.steps.length > 0) {
      resolved.preflight = runWorkflowPreflight(resolved.steps);
    }
    res.json(resolved);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/workflows/reset-builtins', (req, res) => {
  try {
    const result = resetBuiltinWorkflows();
    const syncPayload = buildMutationSyncPayload(req);
    res.json({
      ...result,
      ...syncPayload
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/workflows/import', (req, res) => {
  try {
    const imported = importWorkflowsBundle(req.body || {});
    const syncPayload = buildMutationSyncPayload(req);
    res.json({
      ...imported,
      ...syncPayload
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/workflows/import-url', async (req, res) => {
  try {
    const imported = await importWorkflowsFromUrl(req.body?.url, {
      mode: req.body?.mode === 'overwrite' ? 'overwrite' : 'merge'
    });
    const syncPayload = buildMutationSyncPayload(req);
    res.json({
      ...imported,
      ...syncPayload
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/workflows/project/save', (req, res) => {
  try {
    const result = saveProjectFlows(req.body?.projectDir, {
      slugs: Array.isArray(req.body?.slugs) ? req.body.slugs : null
    });
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/workflows/project/load', (req, res) => {
  try {
    const result = loadProjectFlows(req.body?.projectDir, {
      mode: req.body?.mode === 'overwrite' ? 'overwrite' : 'merge'
    });
    const syncPayload = buildMutationSyncPayload(req);
    res.json({
      ...result,
      ...syncPayload
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/workflows/sync', (req, res) => {
  try {
    const targets = Array.isArray(req.body?.targets) ? req.body.targets : null;
    res.json(syncFlowSkill(targets));
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/workflows/unsync', (req, res) => {
  try {
    res.json(unsyncFlowSkill(req.body?.target));
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/workflows', (req, res) => {
  try {
    const workflow = createWorkflow(req.body || {});
    res.json({
      workflow,
      ...buildMutationSyncPayload(req)
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.put('/workflows/:id', (req, res) => {
  try {
    const workflow = updateWorkflow(req.params.id, req.body || {});
    res.json({
      workflow,
      ...buildMutationSyncPayload(req)
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.patch('/workflows/:id/toggle', (req, res) => {
  try {
    const rawActive = req.body?.isActive !== undefined ? req.body.isActive : req.body?.is_active;
    const workflow = toggleWorkflow(req.params.id, rawActive);
    res.json({
      workflow,
      ...buildMutationSyncPayload(req)
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/workflows/:id/duplicate', (req, res) => {
  try {
    const workflow = duplicateWorkflow(req.params.id);
    res.json({
      workflow,
      ...buildMutationSyncPayload(req)
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.get('/workflows/:id/versions', (req, res) => {
  try {
    res.json({
      versions: listWorkflowVersions(req.params.id)
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.post('/workflows/:id/versions/:versionId/restore', (req, res) => {
  try {
    const restored = restoreWorkflowVersion(req.params.id, req.params.versionId);
    const syncPayload = buildMutationSyncPayload(req);
    res.json({
      ...restored,
      ...syncPayload
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

router.delete('/workflows/:id', (req, res) => {
  try {
    const result = deleteWorkflow(req.params.id);
    res.json({
      ...result,
      ...buildMutationSyncPayload(req)
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

module.exports = router;
