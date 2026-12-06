const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const http = require('http');
const { execFileSync } = require('child_process');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-codex-home-'));
const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-codex-db-'));
process.env.AI_ROUTER_HOME_DIR = tmpHome;
process.env.DATA_DIR = tmpDb;

const express = require('express');
const { getDb } = require('../server/db');
const openAiAuth = require('../server/services/openAiAuthService');
const googleAuthService = require('../server/services/googleAuthService');
const liveQuota = require('../server/services/liveQuotaService');
const connectionVerifier = require('../server/services/connectionVerifier');
const accountService = require('../server/services/accountService');
const apiRoutes = require('../server/routes/apiRoutes');

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig-test_123-456`;
}

function buildJwtPair({ email, planType, accountId, userId = 'user-123' }) {
  const accessToken = makeJwt({
    sub: userId,
    'https://api.openai.com/auth': {
      chatgpt_account_id: accountId,
      chatgpt_plan_type: planType,
      chatgpt_user_id: userId,
      user_id: userId
    }
  });
  const idToken = makeJwt({
    email,
    name: `Test ${planType}`,
    'https://api.openai.com/auth': {
      chatgpt_account_id: accountId,
      chatgpt_plan_type: planType,
      chatgpt_user_id: userId,
      user_id: userId
    }
  });
  return { accessToken, idToken };
}

function requestJson(baseUrl, method, reqPath, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, baseUrl);
    const payload = body !== null ? JSON.stringify(body) : null;
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(url, { method, headers }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: raw ? JSON.parse(raw) : null });
        } catch {
          resolve({ status: res.statusCode, data: raw });
        }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function makeMockCodexCatalog() {
  return [
    {
      slug: 'gpt-6.2-sol',
      display_name: 'GPT-6.2-Sol',
      description: 'Fast coding flagship',
      context_window: 500000,
      visibility: 'list',
      supported_in_api: true,
      priority: 1,
      available_in_plans: ['plus', 'pro', 'team']
    },
    {
      slug: 'gpt-6.2-astra',
      display_name: 'GPT-6.2-Astra',
      description: 'Complex reasoning flagship',
      context_window: 272000,
      visibility: 'list',
      supported_in_api: true,
      priority: 2,
      available_in_plans: ['plus', 'pro', 'team']
    },
    {
      slug: 'gpt-6.1-sol',
      display_name: 'GPT-6.1-Sol',
      description: 'Coding everyday work',
      context_window: 500000,
      visibility: 'list',
      supported_in_api: true,
      priority: 3,
      available_in_plans: ['free', 'plus', 'pro', 'team']
    },
    {
      slug: 'gpt-6-luna',
      display_name: 'GPT-6-Luna',
      description: 'Fast lightweight model',
      context_window: 272000,
      visibility: 'list',
      supported_in_api: true,
      priority: 4,
      available_in_plans: ['free', 'plus', 'pro', 'team']
    },
    {
      slug: 'codex-auto-review',
      display_name: 'Codex Auto Review',
      description: 'Internal approval review model',
      context_window: 272000,
      visibility: 'hide',
      supported_in_api: true,
      priority: 5,
      available_in_plans: ['plus', 'pro', 'team']
    }
  ];
}

async function runTests() {
  const db = getDb();
  let passed = 0;

  async function testCase(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`✅ PASS: ${name}`);
    } catch (err) {
      console.error(`❌ FAIL: ${name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }

  const app = express();
  app.use(express.json());
  app.use('/api', apiRoutes);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // TEST 1: Base64url JWT parsing & extractCodexAccountMeta
    await testCase('Test 1 - Base64url JWT parsing & extractCodexAccountMeta (plus, free, pro, team)', async () => {
      // Unpadded base64url payload with '-' and '_' characters
      const specialPayload = {
        sub: 'user?>>??>>',
        'https://api.openai.com/auth': {
          chatgpt_account_id: 'acct-plus-999',
          chatgpt_plan_type: 'plus',
          chatgpt_user_id: 'usr-abc'
        }
      };
      const jwt = makeJwt(specialPayload);
      assert(jwt.includes('-') || jwt.includes('_') || !jwt.includes('='));
      const decoded = openAiAuth.parseJwt(jwt);
      assert.strictEqual(decoded.sub, 'user?>>??>>');

      const plusPair = buildJwtPair({ email: 'plus@example.com', planType: 'plus', accountId: 'acct-plus' });
      const metaPlus = openAiAuth.extractCodexAccountMeta(JSON.stringify(plusPair));
      assert.strictEqual(metaPlus.tier, 'plus');
      assert.strictEqual(metaPlus.tierLabel, 'ChatGPT Plus');
      assert.strictEqual(metaPlus.chatgptAccountId, 'acct-plus');
      assert.strictEqual(metaPlus.email, 'plus@example.com');

      const freePair = buildJwtPair({ email: 'free@example.com', planType: 'free', accountId: 'acct-free' });
      const metaFree = openAiAuth.extractCodexAccountMeta(freePair);
      assert.strictEqual(metaFree.tier, 'free');
      assert.strictEqual(metaFree.tierLabel, 'ChatGPT Free');

      const proMeta = openAiAuth.normalizeCodexPlan('pro');
      assert.strictEqual(proMeta.tier, 'pro');
      assert.strictEqual(proMeta.tierLabel, 'ChatGPT Pro');

      const teamMeta = openAiAuth.normalizeCodexPlan('team');
      assert.strictEqual(teamMeta.tier, 'team');
      assert.strictEqual(teamMeta.tierLabel, 'ChatGPT Team');
    });

    // TEST 2: refreshOpenAIAccessToken & ensureFreshOpenAiCredentials preserve rotated refreshToken & idToken
    await testCase('Test 2 - refreshOpenAIAccessToken & ensureFreshOpenAiCredentials persist rotated tokens', async () => {
      const oldPair = buildJwtPair({ email: 'rotate@example.com', planType: 'free', accountId: 'acct-rot' });
      const newPair = buildJwtPair({ email: 'rotate@example.com', planType: 'plus', accountId: 'acct-rot' });

      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, credentials, priority, is_active)
        VALUES ('acc_rot', 'codex', 'Rotate User', 'rotate@example.com', 'oauth', ?, 1, 1)
      `).run(JSON.stringify({
        accessToken: oldPair.accessToken,
        refreshToken: 'rf_old_1',
        idToken: oldPair.idToken,
        expiresAt: Date.now() - 10000
      }));

      const account = db.prepare('SELECT * FROM provider_accounts WHERE id = ?').get('acc_rot');
      const mockFetch = async (url, opts) => {
        assert.strictEqual(url, 'https://auth.openai.com/oauth/token');
        assert.strictEqual(opts.method, 'POST');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: newPair.accessToken,
            refresh_token: 'rf_rotated_2',
            id_token: newPair.idToken,
            expires_in: 7200
          })
        };
      };

      const res = await openAiAuth.ensureFreshOpenAiCredentials(account, db, { fetchImpl: mockFetch });
      assert.strictEqual(res.refreshed, true);
      assert.strictEqual(res.refreshFailed, false);
      assert.strictEqual(res.accessToken, newPair.accessToken);
      assert.strictEqual(res.creds.refreshToken, 'rf_rotated_2');
      assert.strictEqual(res.creds.idToken, newPair.idToken);
      assert.strictEqual(res.meta.tier, 'plus');

      const stored = db.prepare('SELECT credentials, account_tier, account_tier_label FROM provider_accounts WHERE id = ?').get('acc_rot');
      const storedCreds = JSON.parse(stored.credentials);
      assert.strictEqual(storedCreds.accessToken, newPair.accessToken);
      assert.strictEqual(storedCreds.refreshToken, 'rf_rotated_2');
      assert.strictEqual(storedCreds.idToken, newPair.idToken);
      assert.strictEqual(stored.account_tier, 'plus');
      assert.strictEqual(stored.account_tier_label, 'ChatGPT Plus');
    });

    // TEST 3: fetchCodexLiveQuota parses 5h & Weekly + plan_type, persists to SQLite, handles 401->refresh->retry
    await testCase('Test 3 - fetchCodexLiveQuota parses 5h + Weekly + plan_type & retries 401 once', async () => {
      liveQuota.clearQuotaCache();
      const pair1 = buildJwtPair({ email: 'quota@example.com', planType: 'plus', accountId: 'acct-q' });
      const pair2 = buildJwtPair({ email: 'quota@example.com', planType: 'plus', accountId: 'acct-q' });

      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, credentials, priority, is_active)
        VALUES ('acc_quota', 'codex', 'Quota User', 'quota@example.com', 'oauth', ?, 1, 1)
      `).run(JSON.stringify({
        accessToken: pair1.accessToken,
        refreshToken: 'rf_q_1',
        idToken: pair1.idToken,
        expiresAt: Date.now() + 3600 * 1000
      }));

      let usageCalls = 0;
      let refreshCalls = 0;
      liveQuota._setTestOverrides({
        fetch: async (url, opts) => {
          if (url.includes('/oauth/token')) {
            refreshCalls++;
            return {
              ok: true,
              status: 200,
              json: async () => ({
                access_token: pair2.accessToken,
                refresh_token: 'rf_q_2',
                expires_in: 3600
              })
            };
          }
          if (url.includes('/wham/usage')) {
            usageCalls++;
            assert.strictEqual(opts.headers['ChatGPT-Account-Id'], 'acct-q');
            if (usageCalls === 1) {
              return { ok: false, status: 401, json: async () => ({ detail: 'Unauthorized' }) };
            }
            return {
              ok: true,
              status: 200,
              json: async () => ({
                plan_type: 'plus',
                rate_limit: {
                  allowed: true,
                  limit_reached: false,
                  primary_window: {
                    used_percent: 0,
                    limit_window_seconds: 18000,
                    reset_after_seconds: 18000,
                    reset_at: Math.floor(Date.now() / 1000) + 18000
                  },
                  secondary_window: {
                    used_percent: 11,
                    limit_window_seconds: 604800,
                    reset_after_seconds: 394832,
                    reset_at: Math.floor(Date.now() / 1000) + 394832
                  }
                }
              })
            };
          }
          throw new Error(`Unexpected URL: ${url}`);
        }
      });

      const acc = db.prepare('SELECT * FROM provider_accounts WHERE id = ?').get('acc_quota');
      const live = await liveQuota.fetchCodexLiveQuota(acc, db, true);
      assert.strictEqual(live.message, null);
      assert.strictEqual(usageCalls, 2);
      assert.strictEqual(refreshCalls, 1);
      assert.strictEqual(live.accountTier, 'plus');
      assert.strictEqual(live.accountTierLabel, 'ChatGPT Plus');
      assert.strictEqual(live.quotas.length, 2);
      assert.strictEqual(live.quotas[0].window, '5h');
      assert.strictEqual(live.quotas[0].remainingPercentage, 100);
      assert.strictEqual(live.quotas[1].window, 'Weekly');
      assert.strictEqual(live.quotas[1].remainingPercentage, 89);

      const saved = db.prepare('SELECT quotas, account_tier, account_tier_label, credentials FROM provider_accounts WHERE id = ?').get('acc_quota');
      assert.strictEqual(saved.account_tier, 'plus');
      assert.strictEqual(saved.account_tier_label, 'ChatGPT Plus');
      const savedQuotas = JSON.parse(saved.quotas);
      assert.strictEqual(savedQuotas.length, 2);
      assert.strictEqual(savedQuotas[1].remainingPercentage, 89);
      assert.strictEqual(JSON.parse(saved.credentials).refreshToken, 'rf_q_2');
      liveQuota._setTestOverrides(null);
    });

    // TEST 4: probeAccountModels on Plus OAuth account
    await testCase('Test 4 - probeAccountModels on ChatGPT Plus OAuth uses codex/models & records public ready models', async () => {
      liveQuota.clearQuotaCache();
      const plusPair = buildJwtPair({ email: 'plus-user@example.com', planType: 'plus', accountId: 'acct-plus-probe' });
      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, credentials, priority, is_active)
        VALUES ('acc_plus_probe', 'codex', 'Plus User', 'plus-user@example.com', 'oauth', ?, 2, 1)
      `).run(JSON.stringify({
        accessToken: plusPair.accessToken,
        refreshToken: 'rf_plus',
        idToken: plusPair.idToken,
        expiresAt: Date.now() + 3600 * 1000
      }));

      const seenUrls = [];
      connectionVerifier._setTestOverrides({
        fetch: async (url, opts) => {
          seenUrls.push(url);
          if (url.includes('/wham/usage')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                plan_type: 'plus',
                rate_limit: {
                  allowed: true,
                  limit_reached: false,
                  primary_window: { used_percent: 0, limit_window_seconds: 18000, reset_after_seconds: 18000 },
                  secondary_window: { used_percent: 11, limit_window_seconds: 604800, reset_after_seconds: 394832 }
                }
              })
            };
          }
          if (url.includes('/codex/models')) {
            assert(url.includes('client_version='), 'codex/models must include client_version');
            assert.strictEqual(opts.headers['ChatGPT-Account-Id'], 'acct-plus-probe');
            return {
              ok: true,
              status: 200,
              json: async () => ({ models: makeMockCodexCatalog() })
            };
          }
          throw new Error(`Unexpected URL: ${url}`);
        }
      });

      const res = await connectionVerifier.probeAccountModels('acc_plus_probe');
      assert(seenUrls.some(u => u.includes('/backend-api/codex/models')), 'Must hit /backend-api/codex/models');
      assert(!seenUrls.some(u => u.endsWith('/backend-api/models')), 'Must NOT hit web /backend-api/models');
      assert.strictEqual(res.tier, 'plus');
      assert.strictEqual(res.tierLabel, 'ChatGPT Plus');
      assert.strictEqual(res.readyCount, 4, '4 visible list models should be ready');
      assert.strictEqual(res.lockedCount, 0);
      assert.strictEqual(res.probeResults.length, 5);
      const hidden = res.probeResults.find(p => p.modelId === 'codex-auto-review');
      assert.strictEqual(hidden.isInternal, true);
      assert.strictEqual(hidden.statusCode, 200);

      const disc = db.prepare("SELECT id FROM discovered_models WHERE provider = 'codex'").all().map(r => r.id);
      assert(disc.includes('gpt-6.2-sol'));
      assert(!disc.includes('codex-auto-review'), 'Internal hidden model must not pollute discovered_models');

      const row = db.prepare('SELECT account_tier, account_tier_label, models_count, quotas, test_status FROM provider_accounts WHERE id = ?').get('acc_plus_probe');
      assert.strictEqual(row.account_tier, 'plus');
      assert.strictEqual(row.account_tier_label, 'ChatGPT Plus');
      assert.strictEqual(row.models_count, 4);
      assert.strictEqual(row.test_status, 'verified');
      assert.strictEqual(JSON.parse(row.quotas).length, 2);
      connectionVerifier._setTestOverrides(null);
    });

    // TEST 5: probeAccountModels on Free OAuth account locks Plus-only models
    await testCase('Test 5 - probeAccountModels on ChatGPT Free OAuth locks Plus-only models (403)', async () => {
      const freePair = buildJwtPair({ email: 'free-user@example.com', planType: 'free', accountId: 'acct-free-probe' });
      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, credentials, priority, is_active)
        VALUES ('acc_free_probe', 'codex', 'Free User', 'free-user@example.com', 'oauth', ?, 1, 1)
      `).run(JSON.stringify({
        accessToken: freePair.accessToken,
        refreshToken: 'rf_free',
        idToken: freePair.idToken,
        expiresAt: Date.now() + 3600 * 1000
      }));

      connectionVerifier._setTestOverrides({
        fetch: async (url) => {
          if (url.includes('/wham/usage')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                plan_type: 'free',
                rate_limit: {
                  allowed: true,
                  limit_reached: false,
                  primary_window: { used_percent: 20, limit_window_seconds: 18000, reset_after_seconds: 10000 }
                }
              })
            };
          }
          if (url.includes('/codex/models')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({ models: makeMockCodexCatalog() })
            };
          }
          throw new Error(`Unexpected URL: ${url}`);
        }
      });

      const res = await connectionVerifier.probeAccountModels('acc_free_probe');
      assert.strictEqual(res.tier, 'free');
      assert.strictEqual(res.tierLabel, 'ChatGPT Free');
      assert.strictEqual(res.readyCount, 2, 'Only 2 free-enabled visible models ready');
      assert.strictEqual(res.lockedCount, 2, '2 Plus-only visible models locked');

      const sol = res.probeResults.find(p => p.modelId === 'gpt-6.2-sol');
      assert.strictEqual(sol.statusCode, 403);
      assert.strictEqual(sol.entitlement, 'disabled');
      assert.strictEqual(sol.tagTitle, 'Plus/Pro');

      const luna = res.probeResults.find(p => p.modelId === 'gpt-6-luna');
      assert.strictEqual(luna.statusCode, 200);
      assert.strictEqual(luna.entitlement, 'enabled');
      connectionVerifier._setTestOverrides(null);
    });

    // TEST 6: probeAccountModels on expired/401 OAuth account when refresh fails -> fails cleanly, no fake 12 models, no duplicate refresh
    await testCase('Test 6 - probeAccountModels fails cleanly on 401/dead refresh (0 fake models, single refresh)', async () => {
      const deadPair = buildJwtPair({ email: 'dead@example.com', planType: 'free', accountId: 'acct-dead' });
      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, credentials, priority, is_active, models_count, probed_models)
        VALUES ('acc_dead', 'codex', 'Dead User', 'dead@example.com', 'oauth', ?, 1, 1, 12, '[{"modelId":"gpt-6.2-sol-wm","statusCode":200}]')
      `).run(JSON.stringify({
        accessToken: deadPair.accessToken,
        refreshToken: 'rf_dead',
        idToken: deadPair.idToken,
        expiresAt: Date.now() - 86400 * 1000
      }));

      let refreshCalls = 0;
      connectionVerifier._setTestOverrides({
        fetch: async (url) => {
          if (url.includes('/oauth/token')) {
            refreshCalls++;
            return { ok: false, status: 401, json: async () => ({ error: 'invalid_grant' }) };
          }
          if (url.includes('/wham/usage') || url.includes('/codex/models')) {
            return { ok: false, status: 401, json: async () => ({ detail: 'Token expired' }) };
          }
          throw new Error(`Unexpected URL: ${url}`);
        }
      });

      const res = await connectionVerifier.probeAccountModels('acc_dead');
      assert.strictEqual(refreshCalls, 1, 'Must attempt refresh at most once when refresh fails');
      assert.strictEqual(res.readyCount, 0);
      assert.strictEqual(res.probeResults.length, 0);
      assert.strictEqual(res.tier, 'free');
      assert(res.error && res.error.includes('401'), `Expected 401 error message, got: ${res.error}`);

      const row = db.prepare('SELECT test_status, models_count, probed_models, last_error, account_tier FROM provider_accounts WHERE id = ?').get('acc_dead');
      assert.strictEqual(row.test_status, 'failed');
      assert.strictEqual(row.models_count, 0);
      assert.strictEqual(row.probed_models, '[]');
      assert.strictEqual(row.account_tier, 'free');
      assert(row.last_error && row.last_error.includes('401'));
      connectionVerifier._setTestOverrides(null);
    });

    // TEST 7: verifyAccountConnection on Codex OAuth uses Codex endpoints (never Google)
    await testCase('Test 7 - verifyAccountConnection on Codex OAuth uses Codex APIs & persists tier/quotas', async () => {
      const plusPair = buildJwtPair({ email: 'verify-cx@example.com', planType: 'plus', accountId: 'acct-ver' });
      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, credentials, priority, is_active)
        VALUES ('acc_verify_cx', 'codex', 'Verify CX', 'verify-cx@example.com', 'oauth', ?, 1, 1)
      `).run(JSON.stringify({
        accessToken: plusPair.accessToken,
        refreshToken: 'rf_ver',
        idToken: plusPair.idToken,
        expiresAt: Date.now() + 3600 * 1000
      }));

      const seenUrls = [];
      connectionVerifier._setTestOverrides({
        fetch: async (url) => {
          seenUrls.push(url);
          if (url.includes('/wham/usage')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                plan_type: 'plus',
                rate_limit: {
                  allowed: true,
                  limit_reached: false,
                  primary_window: { used_percent: 5, limit_window_seconds: 18000, reset_after_seconds: 17000 },
                  secondary_window: { used_percent: 15, limit_window_seconds: 604800, reset_after_seconds: 300000 }
                }
              })
            };
          }
          if (url.includes('/codex/models')) {
            return { ok: true, status: 200, json: async () => ({ models: makeMockCodexCatalog() }) };
          }
          throw new Error(`Unexpected URL: ${url}`);
        }
      });

      const tested = await accountService.testAndSaveAccountStatus('acc_verify_cx');
      assert(seenUrls.some(u => u.includes('/codex/models')));
      assert(!seenUrls.some(u => u.includes('googleapis.com')));
      assert.strictEqual(tested.test_status, 'verified');
      assert.strictEqual(tested.account_tier, 'plus');
      assert.strictEqual(tested.account_tier_label, 'ChatGPT Plus');
      assert.strictEqual(tested.models_count, 4);
      assert.strictEqual(JSON.parse(tested.quotas).length, 2);
      assert(JSON.parse(tested.probed_models).length === 5);
      connectionVerifier._setTestOverrides(null);
    });

    // TEST 8: DB migration cleans stale -wm/web slugs, migrates combos, clears 'in 14d', backfills tier
    await testCase('Test 8 - DB migration cleans stale web slugs, migrates combos, clears in 14d & backfills tier', async () => {
      const legacyDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-legacy-db-'));
      const legacySqlitePath = path.join(legacyDbDir, 'data.sqlite');
      const plusPair = buildJwtPair({ email: 'mig-plus@example.com', planType: 'plus', accountId: 'acct-mig' });

      const script = `
        const Database = require('better-sqlite3');
        const db = new Database(${JSON.stringify(legacySqlitePath)});
        db.exec(\`
          CREATE TABLE provider_accounts (
            id TEXT PRIMARY KEY, provider TEXT NOT NULL, name TEXT NOT NULL, email TEXT,
            auth_type TEXT NOT NULL DEFAULT 'api_key', api_key TEXT, credentials TEXT, base_url TEXT,
            priority INTEGER DEFAULT 1, is_active INTEGER DEFAULT 1, consecutive_uses INTEGER DEFAULT 0,
            test_status TEXT DEFAULT 'untested', test_message TEXT, models_count INTEGER DEFAULT 0,
            quotas TEXT, probed_models TEXT, role TEXT DEFAULT 'all',
            account_tier TEXT, account_tier_label TEXT,
            last_used_at DATETIME, last_error TEXT, last_error_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );
          CREATE TABLE combos (
            id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, strategy TEXT DEFAULT 'fallback',
            models TEXT NOT NULL, weights TEXT DEFAULT '{}', is_active INTEGER DEFAULT 1,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );
          CREATE TABLE discovered_models (
            id TEXT PRIMARY KEY, provider TEXT NOT NULL, display_name TEXT,
            discovery_source TEXT NOT NULL DEFAULT 'api_scan',
            first_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP, last_verified_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            is_verified INTEGER DEFAULT 1, tier INTEGER DEFAULT 2, context_window INTEGER DEFAULT 128000,
            latency_ms INTEGER DEFAULT 120, raw_metadata TEXT
          );
        \`);
        db.prepare("INSERT INTO provider_accounts (id, provider, name, email, auth_type, credentials, quotas) VALUES ('acc_mig', 'codex', 'Mig', 'mig-plus@example.com', 'oauth', ?, ?)").run(
          ${JSON.stringify(JSON.stringify({ accessToken: plusPair.accessToken, idToken: plusPair.idToken }))},
          JSON.stringify([{ name: 'Codex (5h)', window: '5h', remainingPercentage: 96, resetTime: 'in 14d' }])
        );
        db.prepare("INSERT INTO combos (id, name, models) VALUES ('c1', 'combo-mig', ?)").run(
          JSON.stringify(['gpt-6.2-sol-wm', 'gpt-6-2', 'gpt-6.2-astra-wm'])
        );
        for (const id of ['gpt-6.2-sol-wm', 'chatgpt_alpha_model_external_access_reserved_gate_13', 'research', 'gpt-5-6', 'gpt-6-2', 'gpt-6.2-sol']) {
          db.prepare("INSERT INTO discovered_models (id, provider, is_verified) VALUES (?, 'codex', 1)").run(id);
        }
        db.close();

        const { getDb } = require(${JSON.stringify(path.resolve(__dirname, '../server/db'))});
        const migrated = getDb();
        const acc = migrated.prepare("SELECT quotas, account_tier, account_tier_label FROM provider_accounts WHERE id = 'acc_mig'").get();
        const combo = JSON.parse(migrated.prepare("SELECT models FROM combos WHERE id = 'c1'").get().models);
        const verifiedIds = migrated.prepare("SELECT id FROM discovered_models WHERE is_verified = 1").all().map(r => r.id);
        console.log(JSON.stringify({ acc, combo, verifiedIds }));
      `;

      const out = execFileSync(process.execPath, ['-e', script], {
        env: { ...process.env, DATA_DIR: legacyDbDir },
        encoding: 'utf8'
      });
      const parsed = JSON.parse(out.trim());
      assert.strictEqual(parsed.acc.quotas, null, 'Legacy in 14d placeholder must be cleared');
      assert.strictEqual(parsed.acc.account_tier, 'plus');
      assert.strictEqual(parsed.acc.account_tier_label, 'ChatGPT Plus');
      assert.deepStrictEqual(parsed.combo, ['gpt-6.2-sol', 'gpt-6.2-astra']);
      assert.deepStrictEqual(parsed.verifiedIds, ['gpt-6.2-sol']);

      try { fs.rmSync(legacyDbDir, { recursive: true, force: true }); } catch (_) {}
    });

    // TEST 9: HTTP API routes (/api/providers/codex/accounts, /api/quota-tracker, /api/quotas, /api/models/deep-scan, /api/providers/probe-all)
    await testCase('Test 9 - HTTP API routes return tier, 5h+Weekly quotas, and deep-scan probes ALL Codex accounts', async () => {
      liveQuota.clearQuotaCache();
      // Reset to 2 clean active Codex accounts: #1 Free and #2 Plus
      db.prepare("DELETE FROM provider_accounts WHERE provider = 'codex'").run();
      const freePair = buildJwtPair({ email: 'api-free@example.com', planType: 'free', accountId: 'acct-api-free' });
      const plusPair = buildJwtPair({ email: 'api-plus@example.com', planType: 'plus', accountId: 'acct-api-plus' });

      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, credentials, priority, is_active)
        VALUES
          ('acc_api_free', 'codex', 'API Free', 'api-free@example.com', 'oauth', ?, 1, 1),
          ('acc_api_plus', 'codex', 'API Plus', 'api-plus@example.com', 'oauth', ?, 2, 1)
      `).run(
        JSON.stringify({ accessToken: freePair.accessToken, refreshToken: 'rf_1', idToken: freePair.idToken, expiresAt: Date.now() + 3600000 }),
        JSON.stringify({ accessToken: plusPair.accessToken, refreshToken: 'rf_2', idToken: plusPair.idToken, expiresAt: Date.now() + 3600000 })
      );

      const mockFetch = async (url, opts) => {
        const acctId = opts?.headers?.['ChatGPT-Account-Id'];
        const isPlus = acctId === 'acct-api-plus';
        if (url.includes('/wham/usage')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              plan_type: isPlus ? 'plus' : 'free',
              rate_limit: {
                allowed: true,
                limit_reached: false,
                primary_window: { used_percent: isPlus ? 0 : 10, limit_window_seconds: 18000, reset_after_seconds: 18000 },
                secondary_window: { used_percent: isPlus ? 11 : 0, limit_window_seconds: 604800, reset_after_seconds: 394832 }
              }
            })
          };
        }
        if (url.includes('/codex/models')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ models: makeMockCodexCatalog() })
          };
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      liveQuota._setTestOverrides({ fetch: mockFetch });
      connectionVerifier._setTestOverrides({ fetch: mockFetch });

      // 9a. GET /api/providers/codex/accounts?live=false (backfills tier from JWT even without live call)
      const accsOffline = await requestJson(baseUrl, 'GET', '/api/providers/codex/accounts?live=false');
      assert.strictEqual(accsOffline.status, 200);
      assert.strictEqual(accsOffline.data.length, 2);
      assert.strictEqual(accsOffline.data[0].account_tier, 'free');
      assert.strictEqual(accsOffline.data[1].account_tier, 'plus');

      // 9b. GET /api/quota-tracker?refresh=true returns accountTier, accountTierLabel, priority, 5h & Weekly
      const qtRes = await requestJson(baseUrl, 'GET', '/api/quota-tracker?refresh=true');
      assert.strictEqual(qtRes.status, 200);
      const qtPlus = qtRes.data.accounts.find(a => a.id === 'acc_api_plus');
      assert.strictEqual(qtPlus.accountTier, 'plus');
      assert.strictEqual(qtPlus.accountTierLabel, 'ChatGPT Plus');
      assert.strictEqual(qtPlus.priority, 2);
      assert.strictEqual(qtPlus.quotas.length, 2);
      assert.strictEqual(qtPlus.quotas[1].window, 'Weekly');
      assert.strictEqual(qtPlus.quotas[1].remainingPercentage, 89);

      // 9c. GET /api/quotas preserves Weekly window & returns accountTier
      const quotasRes = await requestJson(baseUrl, 'GET', '/api/quotas');
      assert.strictEqual(quotasRes.status, 200);
      const qPlus = quotasRes.data.find(a => a.id === 'acc_api_plus');
      assert.strictEqual(qPlus.accountTier, 'plus');
      assert.strictEqual(qPlus.quotas[1].window, 'Weekly');
      assert.strictEqual(qPlus.quotas[1].name, 'Codex (Weekly)');

      // 9d. POST /api/models/deep-scan with provider: 'codex' scans BOTH Free & Plus accounts
      const deepRes = await requestJson(baseUrl, 'POST', '/api/models/deep-scan', { provider: 'codex' });
      assert.strictEqual(deepRes.status, 200);
      assert.strictEqual(deepRes.data.results.length, 2, 'Deep scan must probe ALL active codex accounts');
      assert.strictEqual(deepRes.data.results.find(r => r.account === 'api-free@example.com').readyCount, 2);
      assert.strictEqual(deepRes.data.results.find(r => r.account === 'api-plus@example.com').readyCount, 4);

      // 9e. POST /api/providers/probe-all probes all active accounts
      const probeAllRes = await requestJson(baseUrl, 'POST', '/api/providers/probe-all');
      assert.strictEqual(probeAllRes.status, 200);
      assert.strictEqual(probeAllRes.data.total, 2);
      assert.strictEqual(probeAllRes.data.results.length, 2);

      liveQuota._setTestOverrides(null);
      connectionVerifier._setTestOverrides(null);
    });

    // TEST 10: 1-click re-auth URL generation (login_hint & prompt=login)
    await testCase('Test 10 - OAuth re-auth URL generation sets login_hint & prompt=login for Codex & Google', async () => {
      const openAiReauthUrl = new URL(
        openAiAuth.getOpenAiAuthUrl({ loginHint: 'manh06092001@gmail.com', forceLogin: true })
      );
      assert.strictEqual(openAiReauthUrl.searchParams.get('login_hint'), 'manh06092001@gmail.com');
      assert.strictEqual(openAiReauthUrl.searchParams.get('prompt'), 'login');

      const openAiDefaultUrl = new URL(openAiAuth.getOpenAiAuthUrl());
      assert.strictEqual(openAiDefaultUrl.searchParams.get('login_hint'), null);
      assert.strictEqual(openAiDefaultUrl.searchParams.get('prompt'), null);

      const googleReauthUrl = new URL(
        googleAuthService.getAuthUrl('http://localhost:20129/api/auth/google/callback', 'gemini', {
          loginHint: 'user@gmail.com'
        })
      );
      assert.strictEqual(googleReauthUrl.searchParams.get('login_hint'), 'user@gmail.com');
      assert.strictEqual(googleReauthUrl.searchParams.get('prompt'), 'consent select_account');

      const openAiStartRes = await requestJson(
        baseUrl,
        'GET',
        '/api/auth/openai/start?email=manh06092001%40gmail.com&reauth=1'
      );
      assert.strictEqual(openAiStartRes.status, 200);
      const parsedOpenAiStart = new URL(openAiStartRes.data.authUrl);
      assert.strictEqual(parsedOpenAiStart.searchParams.get('login_hint'), 'manh06092001@gmail.com');
      assert.strictEqual(parsedOpenAiStart.searchParams.get('prompt'), 'login');

      const googleStartRes = await requestJson(
        baseUrl,
        'GET',
        '/api/auth/google/start?email=user%40gmail.com&reauth=1'
      );
      assert.strictEqual(googleStartRes.status, 200);
      const parsedGoogleStart = new URL(googleStartRes.data.authUrl);
      assert.strictEqual(parsedGoogleStart.searchParams.get('login_hint'), 'user@gmail.com');
    });

    if (!process.exitCode) {
      console.log(`\n🎉 ALL ${passed}/10 CODEX PROBE & TIER TESTS PASSED!`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    openAiAuth.closeCallbackServer();
    liveQuota._setTestOverrides(null);
    connectionVerifier._setTestOverrides(null);
    liveQuota.clearQuotaCache();
    try { db.close(); } catch (_) {}
    try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch (_) {}
    try { fs.rmSync(tmpDb, { recursive: true, force: true }); } catch (_) {}
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
