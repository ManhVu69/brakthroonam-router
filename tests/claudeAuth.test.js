/**
 * Claude authentication: Claude.ai OAuth is rejected (not available to third-party apps),
 * Anthropic API keys are verified for real, legacy OAuth accounts are retired safely.
 * All Anthropic endpoints are mocked; no request leaves the machine.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const http = require('http');
const https = require('https');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-claude-home-'));
const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-claude-db-'));
process.env.AI_ROUTER_HOME_DIR = tmpHome;
process.env.DATA_DIR = tmpDb;

const express = require('express');
const { getDb } = require('../server/db');
const claudeAuth = require('../server/services/claudeAuthService');
const connectionVerifier = require('../server/services/connectionVerifier');
const upstreamAdapter = require('../server/services/upstreamAdapter');
const apiRoutes = require('../server/routes/apiRoutes');
const proxyRoutes = require('../server/routes/proxyRoutes');

const VALID_KEY = 'sk-ant-api03-valid-test-key-1234567890';
const INVALID_KEY = 'sk-ant-api03-revoked-test-key-0000000000';
const NO_CREDIT_KEY = 'sk-ant-api03-no-credit-test-key-111111';
const NO_CREDIT_BODY = JSON.stringify({
  type: 'error',
  error: {
    type: 'invalid_request_error',
    message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.'
  }
});
const LEGACY_ACCESS = 'legacy-access-token-should-be-dropped';
const LEGACY_REFRESH = 'legacy-refresh-token-should-be-dropped';
const CLAUDE_CODE_CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';

function request(baseUrl, method, reqPath, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, baseUrl);
    const payload = body !== null ? JSON.stringify(body) : null;
    const headers = payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {};
    const req = http.request(url, { method, headers }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        let data = raw;
        try { data = raw ? JSON.parse(raw) : null; } catch (_) {}
        resolve({ status: res.statusCode, data, raw, contentType: res.headers['content-type'] || '' });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

/** Mock of Anthropic GET /v1/models; records every call. */
function makeAnthropicMock() {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers || {} });
    const parsed = new URL(String(url));
    const key = init.headers && init.headers['x-api-key'];
    if (parsed.hostname === 'api.anthropic.com' && parsed.pathname === '/v1/messages') {
      return key === NO_CREDIT_KEY
        ? new Response(NO_CREDIT_BODY, { status: 400 })
        : new Response(JSON.stringify({ type: 'message', content: [] }), { status: 200 });
    }
    if (parsed.hostname !== 'api.anthropic.com' || parsed.pathname !== '/v1/models') {
      throw new Error(`Unexpected outbound request in test: ${url}`);
    }
    if (key === 'network-down') throw new Error('getaddrinfo ENOTFOUND api.anthropic.com');
    if (key === VALID_KEY || key === NO_CREDIT_KEY) {
      return new Response(JSON.stringify({ data: [{ id: 'claude-opus-5-5' }, { id: 'claude-sonnet-5-5' }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: 401 });
  };
  return { calls, fetchImpl };
}

function insertLegacyOAuthAccount(db, id, email) {
  db.prepare(`
    INSERT INTO provider_accounts (id, provider, name, email, auth_type, credentials, priority, is_active, test_status, test_message)
    VALUES (?, 'claude', ?, ?, 'oauth', ?, 1, 1, 'verified', 'Connected via Claude OAuth')
  `).run(id, email, email, JSON.stringify({ accessToken: LEGACY_ACCESS, refreshToken: LEGACY_REFRESH, expiresAt: Date.now() - 1000 }));
}

async function runTests() {
  const db = getDb();
  let passed = 0;
  let total = 0;

  // Capture logs so we can assert no secret ever reaches them
  const logged = [];
  const origLog = { log: console.log, warn: console.warn, error: console.error };
  for (const level of ['warn', 'error']) {
    console[level] = (...args) => { logged.push(args.map(String).join(' ')); origLog[level](...args); };
  }

  async function testCase(name, fn) {
    total++;
    try {
      await fn();
      passed++;
      origLog.log(`✅ PASS: ${name}`);
    } catch (err) {
      origLog.error(`❌ FAIL: ${name}`);
      origLog.error(err);
      process.exitCode = 1;
    }
  }

  const mock = makeAnthropicMock();
  connectionVerifier._setTestOverrides({ fetch: mock.fetchImpl });

  const app = express();
  app.use(express.json());
  app.use('/api', apiRoutes);
  app.use('/v1', proxyRoutes);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const countClaude = () => db.prepare("SELECT COUNT(*) AS n FROM provider_accounts WHERE provider = 'claude'").get().n;

  try {
    await testCase('OAuth start is refused with explicit code, no auth URL, no borrowed client_id', async () => {
      const res = await request(baseUrl, 'GET', '/api/auth/claude/start');
      assert.strictEqual(res.status, 410);
      assert.strictEqual(res.data.code, 'CLAUDE_OAUTH_UNSUPPORTED');
      assert.strictEqual(res.data.authMethod, 'api_key');
      assert.ok(!res.data.authUrl);
      assert.ok(/API Key/.test(res.data.error));
      assert.ok(!res.raw.includes(CLAUDE_CODE_CLIENT_ID));
    });

    await testCase('No source file still references the Claude Code OAuth client_id', async () => {
      const files = ['server/services/claudeAuthService.js', 'server/services/upstreamAdapter.js', 'server/routes/apiRoutes.js'];
      for (const f of files) {
        const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
        assert.ok(!src.includes(CLAUDE_CODE_CLIENT_ID), `${f} still contains the borrowed client_id`);
      }
    });

    await testCase('Callback with code + state: rejected, no token exchange, no account created', async () => {
      const before = countClaude();
      const callsBefore = mock.calls.length;
      const res = await request(baseUrl, 'GET', '/api/auth/claude/callback?code=auth-code-xyz&state=abc');
      assert.strictEqual(res.status, 410);
      assert.ok(res.contentType.includes('text/html'));
      assert.ok(res.raw.includes('CLAUDE_OAUTH_UNSUPPORTED'));
      assert.ok(!res.raw.includes('auth-code-xyz'), 'authorization code must not be echoed');
      assert.strictEqual(countClaude(), before);
      assert.strictEqual(mock.calls.length, callsBefore);
    });

    await testCase('Callback missing authorization code: handled safely', async () => {
      const before = countClaude();
      const res = await request(baseUrl, 'GET', '/api/auth/claude/callback');
      assert.strictEqual(res.status, 410);
      assert.ok(res.raw.includes('API Key'));
      assert.strictEqual(countClaude(), before);
    });

    await testCase('Callback with invalid/forged state: rejected and not reflected (XSS-safe)', async () => {
      const evil = encodeURIComponent('"><script>alert(1)</script>');
      const res = await request(baseUrl, 'GET', `/api/auth/claude/callback?code=x&state=${evil}`);
      assert.strictEqual(res.status, 410);
      assert.ok(!res.raw.includes('<script>alert(1)</script>'));
    });

    await testCase('User cancels login (error=access_denied): returns to initial state', async () => {
      const before = countClaude();
      const res = await request(baseUrl, 'GET', '/api/auth/claude/callback?error=access_denied&error_description=User+cancelled');
      assert.strictEqual(res.status, 410);
      assert.ok(res.raw.includes('Đã hủy đăng nhập Claude'));
      assert.ok(res.raw.includes("code: 'CANCELLED'"));
      assert.strictEqual(countClaude(), before);
    });

    await testCase('Valid API key: account verified against mocked GET /v1/models with x-api-key', async () => {
      const callsBefore = mock.calls.length;
      const res = await request(baseUrl, 'POST', '/api/providers/claude/accounts', {
        email: 'valid@example.com', name: 'Valid', api_key: VALID_KEY
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.test_status, 'verified');
      assert.strictEqual(res.data.models_count, 2);
      assert.strictEqual(res.data.auth_type, 'api_key');
      const call = mock.calls[callsBefore];
      assert.ok(call.url.startsWith('https://api.anthropic.com/v1/models'));
      assert.strictEqual(call.headers['x-api-key'], VALID_KEY);
      assert.strictEqual(call.headers['anthropic-version'], '2023-06-01');
    });

    await testCase('Invalid API key: stored as failed with a clear message', async () => {
      const res = await request(baseUrl, 'POST', '/api/providers/claude/accounts', {
        email: 'invalid@example.com', name: 'Invalid', api_key: INVALID_KEY
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.test_status, 'failed');
      assert.ok(/không hợp lệ/.test(res.data.test_message), res.data.test_message);
    });

    await testCase('Network failure while verifying API key: failed, not falsely verified', async () => {
      const result = await claudeAuth.verifyClaudeApiKey('network-down', mock.fetchImpl);
      assert.strictEqual(result.status, 'failed');
      assert.ok(/Không kết nối được/.test(result.message));
      const empty = await claudeAuth.verifyClaudeApiKey('   ', mock.fetchImpl);
      assert.strictEqual(empty.status, 'failed');
    });

    await testCase('Router restart: legacy OAuth accounts disabled and tokens wiped (idempotent)', async () => {
      insertLegacyOAuthAccount(db, 'acc_legacy1', 'legacy@example.com');
      const changed = claudeAuth.retireLegacyClaudeOAuthAccounts(db);
      assert.strictEqual(changed, 1);
      const row = db.prepare('SELECT * FROM provider_accounts WHERE id = ?').get('acc_legacy1');
      assert.strictEqual(row.is_active, 0);
      assert.strictEqual(row.credentials, null);
      assert.strictEqual(row.test_status, 'failed');
      assert.strictEqual(claudeAuth.retireLegacyClaudeOAuthAccounts(db), 0, 'second boot changes nothing');
      const valid = db.prepare("SELECT is_active, test_status FROM provider_accounts WHERE email = 'valid@example.com'").get();
      assert.strictEqual(valid.is_active, 1, 'API-key accounts untouched');
      assert.strictEqual(valid.test_status, 'verified');
    });

    await testCase('Expired legacy token: no refresh attempted, re-authentication with API key required', async () => {
      insertLegacyOAuthAccount(db, 'acc_legacy2', 'legacy2@example.com');
      const account = db.prepare('SELECT * FROM provider_accounts WHERE id = ?').get('acc_legacy2');
      await assert.rejects(
        () => upstreamAdapter.callClaude(account, 'claude-sonnet-5-5', { messages: [{ role: 'user', content: 'hi' }] }, null, {}),
        (err) => err.status === 401 && err.code === 'CLAUDE_OAUTH_UNSUPPORTED' && /API Key/.test(err.message)
      );
      const verify = await connectionVerifier.verifyAccountConnection(account);
      assert.strictEqual(verify.status, 'failed');
      assert.ok(/API Key/.test(verify.message));
      await assert.rejects(() => connectionVerifier.probeAccountModels('acc_legacy2'), (err) => err.code === 'CLAUDE_OAUTH_UNSUPPORTED');
    });

    await testCase('Creating a new Claude OAuth account via API is refused', async () => {
      const before = countClaude();
      const res = await request(baseUrl, 'POST', '/api/providers/claude/accounts', {
        email: 'x@example.com', auth_type: 'oauth', credentials: JSON.stringify({ accessToken: LEGACY_ACCESS })
      });
      assert.strictEqual(res.status, 410);
      assert.strictEqual(res.data.code, 'CLAUDE_OAUTH_UNSUPPORTED');
      assert.strictEqual(countClaude(), before);
    });

    await testCase('Legacy account given an invalid or blank key stays disabled', async () => {
      insertLegacyOAuthAccount(db, 'acc_legacy3', 'legacy3@example.com');
      claudeAuth.retireLegacyClaudeOAuthAccounts(db);
      const blank = await request(baseUrl, 'PATCH', '/api/providers/claude/accounts/acc_legacy3', { api_key: '   ' });
      assert.strictEqual(blank.status, 400);
      const bad = await request(baseUrl, 'PATCH', '/api/providers/claude/accounts/acc_legacy3', { api_key: INVALID_KEY });
      assert.strictEqual(bad.status, 200);
      assert.strictEqual(bad.data.test_status, 'failed');
      assert.strictEqual(bad.data.is_active, 0, 'mistyped key must not enter rotation');
    });

    await testCase('Anthropic rate limit / overload during verification is a warning, not an invalid key', async () => {
      const overloaded = async () => new Response(JSON.stringify({ error: { message: 'Overloaded' } }), { status: 529 });
      const result = await claudeAuth.verifyClaudeApiKey(VALID_KEY, overloaded);
      assert.strictEqual(result.status, 'warning');
    });

    await testCase('Updating a legacy OAuth account with an API key converts and re-enables it', async () => {
      const res = await request(baseUrl, 'PATCH', '/api/providers/claude/accounts/acc_legacy1', { api_key: `  ${VALID_KEY}  ` });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.auth_type, 'api_key');
      assert.strictEqual(res.data.is_active, 1);
      assert.strictEqual(res.data.test_status, 'verified');
      claudeAuth.retireLegacyClaudeOAuthAccounts(db); // simulate next restart
      const after = db.prepare('SELECT auth_type, is_active FROM provider_accounts WHERE id = ?').get('acc_legacy1');
      assert.strictEqual(after.auth_type, 'api_key');
      assert.strictEqual(after.is_active, 1, 'converted account survives the next restart');
    });

    await testCase('API-key Claude accounts resolve to x-api-key credential (no OAuth path)', async () => {
      const resolved = await upstreamAdapter.resolveAccountToken({ provider: 'claude', auth_type: 'api_key', api_key: VALID_KEY });
      assert.deepStrictEqual(resolved, { token: VALID_KEY, isOAuth: false });
    });

    // Local stand-in for POST /v1/messages, used by the probe and the proxy
    const messageCalls = [];
    let creditRestored = false;
    const upstream = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const key = req.headers['x-api-key'];
        if (!key) { // stands in for any non-Claude fallback provider
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { message: 'fallback provider down' } }));
        }
        messageCalls.push({ key, body: JSON.parse(raw) });
        const refused = key === NO_CREDIT_KEY && !creditRestored;
        res.writeHead(refused ? 400 : 200, { 'Content-Type': 'application/json' });
        res.end(refused ? NO_CREDIT_BODY : JSON.stringify({ content: [{ type: 'text', text: 'funded ok' }], usage: { input_tokens: 1, output_tokens: 1 } }));
      });
    });
    await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamPort = upstream.address().port;
    const accountRow = (id) => db.prepare('SELECT * FROM provider_accounts WHERE id = ?').get(id);
    const insertKeyAccount = (id, key, priority) => db.prepare(`
      INSERT INTO provider_accounts (id, provider, name, email, auth_type, api_key, priority, is_active, test_status)
      VALUES (?, 'claude', ?, ?, 'api_key', ?, ?, 1, 'untested')
    `).run(id, id, `${id}@example.com`, key, priority);
    const chat = (extra = {}) => request(baseUrl, 'POST', '/v1/messages', {
      model: 'claude-sonnet-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }], ...extra
    });

    try {
      await testCase('Out-of-credit key: Test reports billing, not healthy and not an invalid key', async () => {
        const res = await request(baseUrl, 'POST', '/api/providers/claude/accounts', { email: 'broke@example.com', api_key: NO_CREDIT_KEY });
        assert.strictEqual(res.data.test_status, 'warning');
        assert.strictEqual(res.data.test_message, claudeAuth.CLAUDE_NO_CREDIT_MESSAGE);
      });

      await testCase('Out-of-credit scan persists the reason; scan after top-up recovers', async () => {
        const id = db.prepare("SELECT id FROM provider_accounts WHERE email = 'broke@example.com'").get().id;
        const realRequest = https.request;
        const realFetch = global.fetch;
        https.request = (opts, cb) => http.request({ ...opts, hostname: '127.0.0.1', port: upstreamPort }, cb);
        global.fetch = mock.fetchImpl;
        try {
          const refused = await connectionVerifier.probeAccountModels(id);
          assert.strictEqual(refused.readyCount, 0);
          assert.strictEqual(refused.error, claudeAuth.CLAUDE_NO_CREDIT_MESSAGE);
          assert.ok(refused.probeResults.every((r) => r.errorKind === 'insufficient_credit'));
          assert.strictEqual(accountRow(id).test_status, 'warning');
          assert.strictEqual(accountRow(id).test_message, claudeAuth.CLAUDE_NO_CREDIT_MESSAGE);

          creditRestored = true;
          const funded = await connectionVerifier.probeAccountModels(id);
          assert.ok(funded.readyCount > 0);
          assert.strictEqual(accountRow(id).test_status, 'verified');
          assert.strictEqual(accountRow(id).last_error, null);
        } finally {
          creditRestored = false;
          https.request = realRequest;
          global.fetch = realFetch;
        }
      });

      upstreamAdapter._setTestOverrides({ urlRewriter: () => `http://127.0.0.1:${upstreamPort}/v1/messages` });

      await testCase('Proxy fails over from an out-of-credit account to a funded one and stops retrying it', async () => {
        db.prepare('DELETE FROM provider_accounts').run();
        insertKeyAccount('acc_broke', NO_CREDIT_KEY, 1);
        insertKeyAccount('acc_funded', VALID_KEY, 2);
        messageCalls.length = 0;
        const first = await chat();
        assert.strictEqual(first.status, 200, first.raw);
        assert.deepStrictEqual(messageCalls.map((c) => c.key), [NO_CREDIT_KEY, VALID_KEY]);
        assert.ok(accountRow('acc_broke').priority >= 90);
        messageCalls.length = 0;
        assert.strictEqual((await chat()).status, 200);
        assert.deepStrictEqual(messageCalls.map((c) => c.key), [VALID_KEY]);
      });

      await testCase('Only out-of-credit accounts: every request returns 402 with the billing reason', async () => {
        db.prepare('DELETE FROM provider_accounts').run();
        insertKeyAccount('acc_broke', NO_CREDIT_KEY, 1);
        insertKeyAccount('acc_broke2', NO_CREDIT_KEY, 2);
        for (let i = 0; i < 2; i++) {
          const res = await chat();
          assert.strictEqual(res.status, 402, res.raw);
          assert.ok(res.raw.includes('không có credit'));
        }
      });

      await testCase('Failing fallback provider does not hide the billing reason', async () => {
        db.prepare('DELETE FROM provider_accounts').run();
        insertKeyAccount('acc_broke', NO_CREDIT_KEY, 1);
        db.prepare(`INSERT INTO provider_accounts (id, provider, name, email, auth_type, api_key, priority, is_active)
          VALUES ('acc_gm', 'gemini', 'gm', 'gm@example.com', 'api_key', 'gemini-test-key', 1, 1)`).run();
        const res = await chat();
        assert.strictEqual(res.status, 502, res.raw);
        assert.ok(res.raw.includes('không có credit') && res.raw.includes('fallback provider down'), res.raw);
      });

      await testCase('temperature: never injected, dropped for new Claude models, kept for older ones', async () => {
        db.prepare('DELETE FROM provider_accounts').run();
        insertKeyAccount('acc_funded', VALID_KEY, 1);
        messageCalls.length = 0;
        await chat();
        await chat({ temperature: 0.3 });
        const sent = messageCalls.map((c) => [c.body.model, c.body.temperature]);
        assert.deepStrictEqual(sent, [['claude-sonnet-5-5', undefined], ['claude-sonnet-5-5', undefined]]);
        const account = accountRow('acc_funded');
        await upstreamAdapter.callClaude(account, 'claude-sonnet-4-6', { temperature: 0.3, messages: [{ role: 'user', content: 'hi' }] }, null, { captureOnly: true });
        assert.strictEqual(messageCalls.at(-1).body.temperature, 0.3);
      });
    } finally {
      upstreamAdapter._setTestOverrides(null);
      await new Promise((resolve) => upstream.close(resolve));
    }

    await testCase('Other providers unaffected: Google OAuth start still returns an auth URL', async () => {
      const res = await request(baseUrl, 'GET', '/api/auth/google/start');
      assert.strictEqual(res.status, 200);
      assert.ok(res.data.authUrl.startsWith('https://accounts.google.com/'));
    });

    await testCase('No API key, token or authorization code written to logs', async () => {
      const all = logged.join('\n');
      for (const secret of [VALID_KEY, INVALID_KEY, NO_CREDIT_KEY, LEGACY_ACCESS, LEGACY_REFRESH, 'auth-code-xyz']) {
        assert.ok(!all.includes(secret), `secret leaked to logs: ${secret.slice(0, 12)}...`);
      }
    });

    if (!process.exitCode) origLog.log(`\n🎉 ALL ${passed}/${total} CLAUDE AUTH TESTS PASSED!`);
  } finally {
    Object.assign(console, origLog);
    await new Promise((resolve) => server.close(resolve));
    connectionVerifier._setTestOverrides(null);
    try { db.close(); } catch (_) {}
    try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch (_) {}
    try { fs.rmSync(tmpDb, { recursive: true, force: true }); } catch (_) {}
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
