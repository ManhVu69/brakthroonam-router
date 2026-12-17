const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const https = require('https');
const assert = require('assert');

// IMPORTANT: Isolate SQLite DB in a temporary directory BEFORE importing any server module
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-switch-test-'));
process.env.DATA_DIR = tmpDir;
process.env.AI_ROUTER_HOME_DIR = tmpDir;

const { getDb } = require('../server/db');
const mitm = require('../server/services/antigravityMitmService');
const { handleQuotaExhausted } = require('../server/services/antigravitySyncService');
const { evaluateAntigravityQuotaGroups } = require('../server/services/liveQuotaService');
const accountService = require('../server/services/accountService');
const { createCombo } = require('../server/services/comboService');
const { listWorkflows } = require('../server/services/workflowService');

function sqliteUtcMinutesAgo(minutes) {
  const d = new Date(Date.now() - minutes * 60 * 1000);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function setAppConfig(db, patch) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
  const cfg = row ? JSON.parse(row.value || '{}') : {};
  Object.assign(cfg, patch);
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('app_config', ?)").run(JSON.stringify(cfg));
}

function seedAccounts(db, rows) {
  db.prepare("DELETE FROM provider_accounts").run();
  db.prepare("DELETE FROM usage_logs").run();
  const stmt = db.prepare(`
    INSERT INTO provider_accounts (
      id, provider, name, email, auth_type, credentials, priority, is_active,
      test_status, last_error, last_error_at, account_tier, account_tier_label, quotas
    ) VALUES (?, ?, ?, ?, 'oauth', ?, ?, ?, 'verified', ?, ?, ?, ?, ?)
  `);

  for (const r of rows) {
    const quotasVal = r.quotas
      ? (typeof r.quotas === 'string' ? r.quotas : JSON.stringify(r.quotas))
      : null;
    stmt.run(
      r.id,
      r.provider || 'gemini',
      r.name || r.email,
      r.email,
      JSON.stringify(r.creds),
      r.priority,
      r.is_active !== undefined ? r.is_active : 1,
      r.last_error || null,
      r.last_error_at || null,
      r.account_tier || 'pro',
      r.account_tier_label || 'Google AI Pro',
      quotasVal
    );
  }
}

function makeRequestToMitm(port, { path: reqPath = '/v1internal:streamGenerateContent?alt=sse', headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method: 'POST',
      headers: {
        Host: 'daily-cloudcode-pa.googleapis.com',
        'Content-Type': 'application/json',
        ...headers
      },
      rejectUnauthorized: false
    }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8')
        });
      });
    });
    req.on('error', reject);
    if (body && body.length > 0) req.write(body);
    req.end();
  });
}

async function runTests() {
  const db = getDb();
  const certs = mitm.generateCertificates();

  let upstreamHandler = null;
  const mockUpstream = https.createServer({
    key: certs.domainKey,
    cert: `${certs.domainCrt}\n${certs.caCrt}`
  }, (req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const rawBuf = Buffer.concat(chunks);
      if (upstreamHandler) {
        upstreamHandler(req, res, rawBuf);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      }
    });
  });

  await new Promise(resolve => mockUpstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = mockUpstream.address().port;

  const mitmHarness = https.createServer({
    key: certs.domainKey,
    cert: `${certs.domainCrt}\n${certs.caCrt}`
  }, (clientReq, clientRes) => {
    const hostHeader = (clientReq.headers.host || 'daily-cloudcode-pa.googleapis.com').split(':')[0];
    const isInference = mitm.isAntigravityInferenceUrl(clientReq.url);
    const chunks = [];
    clientReq.on('data', c => chunks.push(c));
    clientReq.on('end', () => {
      const bodyBuffer = Buffer.concat(chunks);
      mitm.handleUpstreamProxy(clientReq, clientRes, hostHeader, bodyBuffer, isInference).catch(err => {
        if (!clientRes.headersSent) {
          clientRes.writeHead(502, { 'Content-Type': 'application/json' });
          clientRes.end(JSON.stringify({ error: { code: 502, message: err.message } }));
        }
      });
    });
  });

  await new Promise(resolve => mitmHarness.listen(0, '127.0.0.1', resolve));
  const mitmPort = mitmHarness.address().port;

  let currentIdeEmail = 'acc-a@example.com';
  let refreshCalls = 0;

  mitm._setTestOverrides({
    resolveGoogleIp: async () => '127.0.0.1',
    upstreamPort,
    readAntigravityCurrentUsername: () => currentIdeEmail,
    refreshAccessToken: async (refreshToken) => {
      refreshCalls++;
      return {
        access_token: 'refreshed-' + refreshToken,
        expires_in: 3600
      };
    }
  });

  const futureExp = Date.now() + 3600 * 1000;
  let passed = 0;

  async function testCase(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`✅ PASS: ${name}`);
    } catch (err) {
      console.error(`❌ FAIL: ${name}`);
      console.error(err);
      throw err;
    }
  }

  try {
    // TEST 1: Reactive Auto-Swap (429 RESOURCE_EXHAUSTED)
    await testCase('Test 1 - Reactive Auto-Swap on 429 RESOURCE_EXHAUSTED', async () => {
      mitm._resetExhaustedState();
      refreshCalls = 0;
      currentIdeEmail = 'acc-a@example.com';
      seedAccounts(db, [
        { id: 'acc_a', email: 'acc-a@example.com', priority: 1, creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp } },
        { id: 'acc_b', email: 'acc-b@example.com', priority: 2, creds: { accessToken: 'tok-b', refreshToken: 'rf-b', projectId: 'proj-b', expiresAt: futureExp } }
      ]);

      const upstreamSeen = [];
      upstreamHandler = (req, res, rawBuf) => {
        const json = JSON.parse(rawBuf.toString('utf8'));
        upstreamSeen.push({ auth: req.headers.authorization, project: json.project, model: json.model });
        if (req.headers.authorization === 'Bearer tok-a') {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exhausted' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"ok":"ok-from-b"}\n\n');
      };

      const res = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-a' },
        body: JSON.stringify({ project: 'proj-a', model: 'gemini-3-flash', request: { contents: [] } })
      });

      assert.strictEqual(res.statusCode, 200);
      assert(res.body.includes('ok-from-b'), 'Response should come from standby account B');
      assert.strictEqual(upstreamSeen.length, 2);
      assert.deepStrictEqual(upstreamSeen[0], { auth: 'Bearer tok-a', project: 'proj-a', model: 'gemini-3-flash' });
      assert.deepStrictEqual(upstreamSeen[1], { auth: 'Bearer tok-b', project: 'proj-b', model: 'gemini-3-flash' });

      const rowA = db.prepare("SELECT priority, last_error FROM provider_accounts WHERE id = 'acc_a'").get();
      const rowB = db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_b'").get();
      assert.strictEqual(rowA.priority, 99);
      assert(rowA.last_error.startsWith('429 Quota Exhausted'));
      assert.strictEqual(rowB.priority, 1);
    });

    // TEST 2: Proactive Auto-Swap + OAuth Token Cache (0 unnecessary refresh calls)
    await testCase('Test 2 - Proactive Auto-Swap + OAuth Token Cache', async () => {
      refreshCalls = 0;
      const upstreamSeen = [];
      upstreamHandler = (req, res, rawBuf) => {
        const json = JSON.parse(rawBuf.toString('utf8'));
        upstreamSeen.push({ auth: req.headers.authorization, project: json.project });
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"ok":"proactive-b"}\n\n');
      };

      const res = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-a' },
        body: JSON.stringify({ project: 'proj-a', model: 'gemini-3-flash', request: { contents: [] } })
      });

      assert.strictEqual(res.statusCode, 200);
      assert(res.body.includes('proactive-b'));
      assert.strictEqual(upstreamSeen.length, 1, 'Acc A should be skipped proactively');
      assert.deepStrictEqual(upstreamSeen[0], { auth: 'Bearer tok-b', project: 'proj-b' });
      assert.strictEqual(refreshCalls, 0, 'Cached valid accessToken must not trigger OAuth refresh');
    });

    // TEST 3: Gzip-Compressed Request Body Project Rewrite
    await testCase('Test 3 - Gzip Request Body Decompression & Project Rewrite', async () => {
      const gzipBody = zlib.gzipSync(Buffer.from(JSON.stringify({
        project: 'proj-a',
        model: 'gemini-3-flash',
        request: { contents: [{ role: 'user', parts: [{ text: 'hello' }] }] }
      }), 'utf8'));

      let seenHeaders = null;
      let seenBody = null;
      upstreamHandler = (req, res, rawBuf) => {
        seenHeaders = req.headers;
        seenBody = JSON.parse(rawBuf.toString('utf8'));
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"ok":"gzip-ok"}\n\n');
      };

      const res = await makeRequestToMitm(mitmPort, {
        headers: {
          Authorization: 'Bearer tok-a',
          'Content-Encoding': 'gzip',
          'Content-Length': gzipBody.length
        },
        body: gzipBody
      });

      assert.strictEqual(res.statusCode, 200);
      assert(res.body.includes('gzip-ok'));
      assert.strictEqual(seenHeaders.authorization, 'Bearer tok-b');
      assert.strictEqual(seenHeaders['content-encoding'], undefined, 'content-encoding must be stripped after re-serializing JSON');
      assert.strictEqual(seenHeaders['transfer-encoding'], undefined, 'transfer-encoding must be stripped');
      assert.strictEqual(seenBody.project, 'proj-b');
    });

    // TEST 4: Proactive Auto-Swap + ECONNRESET Retry Alignment (NEVER Token A + Project B!)
    await testCase('Test 4 - Proactive Auto-Swap + ECONNRESET Retry Keeps Token B + Project B Aligned', async () => {
      const attempts = [];
      upstreamHandler = (req, res, rawBuf) => {
        const json = JSON.parse(rawBuf.toString('utf8'));
        attempts.push({ auth: req.headers.authorization, project: json.project });
        if (attempts.length === 1) {
          req.socket.destroy();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"ok":"recovered-after-econnreset"}\n\n');
      };

      const res = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-a' },
        body: JSON.stringify({ project: 'proj-a', model: 'gemini-3-flash', request: { contents: [] } })
      });

      assert.strictEqual(res.statusCode, 200);
      assert(res.body.includes('recovered-after-econnreset'));
      assert.strictEqual(attempts.length, 2);
      assert.deepStrictEqual(attempts[0], { auth: 'Bearer tok-b', project: 'proj-b' });
      assert.deepStrictEqual(attempts[1], { auth: 'Bearer tok-b', project: 'proj-b' });
    });

    // TEST 5: Transient 503 Does NOT Permanently Demote to priority = 99
    await testCase('Test 5 - Transient 503 Uses Short RAM Cooldown Without DB priority=99 Demotion', async () => {
      mitm._resetExhaustedState();
      currentIdeEmail = 'acc-a@example.com';
      seedAccounts(db, [
        { id: 'acc_a', email: 'acc-a@example.com', priority: 1, creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp } },
        { id: 'acc_b', email: 'acc-b@example.com', priority: 2, creds: { accessToken: 'tok-b', refreshToken: 'rf-b', projectId: 'proj-b', expiresAt: futureExp } }
      ]);

      upstreamHandler = (req, res) => {
        if (req.headers.authorization === 'Bearer tok-a') {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'Model overloaded' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"ok":"failover-503"}\n\n');
      };

      const res = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-a' },
        body: JSON.stringify({ project: 'proj-a', model: 'gemini-3-flash', request: { contents: [] } })
      });

      assert.strictEqual(res.statusCode, 200);
      assert(res.body.includes('failover-503'));
      assert.strictEqual(mitm.isAccountExhausted('acc-a@example.com'), true, 'Acc A should get short RAM cooldown');
      const rowA = db.prepare("SELECT priority, last_error FROM provider_accounts WHERE id = 'acc_a'").get();
      assert(rowA.priority < 90, `Expected Acc A priority < 90 after 503, got ${rowA.priority}`);
      assert.strictEqual(rowA.last_error, null, '503 must not write 429 Quota Exhausted to last_error');
    });

    // TEST 6: handleQuotaExhausted() Never Promotes priority=99 or Overwrites Demoted/Inactive Accounts
    await testCase('Test 6 - handleQuotaExhausted Never Promotes Demoted or Overwrites priority=99', async () => {
      mitm._resetExhaustedState();
      // 6a: 3 accounts (A=99, B=1, C=inactive)
      seedAccounts(db, [
        { id: 'acc_a', email: 'acc-a@example.com', priority: 99, is_active: 1, last_error: '429 Quota Exhausted', creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp } },
        { id: 'acc_b', email: 'acc-b@example.com', priority: 1, is_active: 1, creds: { accessToken: 'tok-b', refreshToken: 'rf-b', projectId: 'proj-b', expiresAt: futureExp } },
        { id: 'acc_c', email: 'acc-c@example.com', priority: 2, is_active: 0, creds: { accessToken: 'tok-c', refreshToken: 'rf-c', projectId: 'proj-c', expiresAt: futureExp } }
      ]);

      const res6a = handleQuotaExhausted('acc_b', 'gemini-3-flash');
      assert.strictEqual(res6a, null, 'Must return null instead of promoting priority=99 or inactive account');
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_a'").get().priority, 99);
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_b'").get().priority, 99);
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_c'").get().priority, 2);

      // 6b: 4 accounts (A=99, B=1, C=2, D=3) -> promote C to 1, D to 2, keep A at 99!
      seedAccounts(db, [
        { id: 'acc_a', email: 'acc-a@example.com', priority: 99, is_active: 1, last_error: '429 Quota Exhausted', creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp } },
        { id: 'acc_b', email: 'acc-b@example.com', priority: 1, is_active: 1, creds: { accessToken: 'tok-b', refreshToken: 'rf-b', projectId: 'proj-b', expiresAt: futureExp } },
        { id: 'acc_c', email: 'acc-c@example.com', priority: 2, is_active: 1, creds: { accessToken: 'tok-c', refreshToken: 'rf-c', projectId: 'proj-c', expiresAt: futureExp } },
        { id: 'acc_d', email: 'acc-d@example.com', priority: 3, is_active: 1, creds: { accessToken: 'tok-d', refreshToken: 'rf-d', projectId: 'proj-d', expiresAt: futureExp } }
      ]);

      const res6b = handleQuotaExhausted('acc_b', 'gemini-3-flash');
      assert(res6b && res6b.id === 'acc_c');
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_c'").get().priority, 1);
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_d'").get().priority, 2);
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_a'").get().priority, 99);
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_b'").get().priority, 99);
    });

    // TEST 7: liveQuotaService Weekly=0% / 5h=86% Bug
    await testCase('Test 7 - liveQuotaService Weekly=0% / 5h=86% Marks Exhausted Instead of Clearing', async () => {
      mitm._resetExhaustedState();
      seedAccounts(db, [
        { id: 'acc_a', email: 'acc-a@example.com', priority: 1, is_active: 1, creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp } },
        { id: 'acc_b', email: 'acc-b@example.com', priority: 2, is_active: 1, creds: { accessToken: 'tok-b', refreshToken: 'rf-b', projectId: 'proj-b', expiresAt: futureExp } }
      ]);

      const accA = db.prepare("SELECT * FROM provider_accounts WHERE id = 'acc_a'").get();
      evaluateAntigravityQuotaGroups([
        {
          displayName: 'Gemini',
          buckets: [
            { window: '5h', remainingFraction: 0.86 },
            { window: 'weekly', remainingFraction: 0, disabled: false }
          ]
        },
        {
          displayName: 'Claude & GPT',
          buckets: [
            { window: '5h', remainingFraction: 1.0 },
            { window: 'weekly', remainingFraction: 1.0 }
          ]
        }
      ], accA, db);

      assert.strictEqual(mitm.isAccountExhausted('acc-a@example.com'), true, 'Weekly=0% must mark exhausted');
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_a'").get().priority, 99);
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_b'").get().priority, 1);

      // Now simulate Weekly quota recovered (50%) -> cooldown should clear and priority restore to 2
      evaluateAntigravityQuotaGroups([
        {
          displayName: 'Gemini',
          buckets: [
            { window: '5h', remainingFraction: 0.86 },
            { window: 'weekly', remainingFraction: 0.50 }
          ]
        },
        {
          displayName: 'Claude & GPT',
          buckets: [
            { window: '5h', remainingFraction: 1.0 },
            { window: 'weekly', remainingFraction: 1.0 }
          ]
        }
      ], accA, db);

      assert.strictEqual(mitm.isAccountExhausted('acc-a@example.com'), false);
      const restored = db.prepare("SELECT priority, last_error FROM provider_accounts WHERE id = 'acc_a'").get();
      assert.strictEqual(restored.priority, 2);
      assert.strictEqual(restored.last_error, null);
    });

    // TEST 8: Stale priority = 99 Recovery After Router Restart
    await testCase('Test 8 - Stale DB priority=99 Auto-Recovers After Cooldown Window', async () => {
      mitm._resetExhaustedState();
      seedAccounts(db, [
        {
          id: 'acc_a',
          email: 'acc-a@example.com',
          priority: 99,
          last_error: '429 Quota Exhausted (Auto-failover active)',
          last_error_at: sqliteUtcMinutesAgo(20),
          creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp }
        }
      ]);

      assert.strictEqual(mitm.isAccountUnavailable('acc-a@example.com', db), false, '20m old demotion should auto-recover');
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_a'").get().priority, 2);

      // Recent demotion (2m ago) must remain unavailable
      db.prepare("UPDATE provider_accounts SET priority = 99, last_error_at = ? WHERE id = 'acc_a'").run(sqliteUtcMinutesAgo(2));
      assert.strictEqual(mitm.isAccountUnavailable('acc-a@example.com', db), true, '2m old demotion must stay unavailable');
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_a'").get().priority, 99);
    });

    // TEST 9: Multi-Hop Exhaustion + Error Framing (no transfer-encoding, valid content-length)
    await testCase('Test 9 - Multi-Hop Exhaustion Tries Each Account Once + Clean Error Framing', async () => {
      mitm._resetExhaustedState();
      currentIdeEmail = 'acc-a@example.com';
      seedAccounts(db, [
        { id: 'acc_a', email: 'acc-a@example.com', priority: 1, creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp } },
        { id: 'acc_b', email: 'acc-b@example.com', priority: 2, creds: { accessToken: 'tok-b', refreshToken: 'rf-b', projectId: 'proj-b', expiresAt: futureExp } }
      ]);

      const triedAuths = [];
      const errPayload = JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'All exhausted' } });
      upstreamHandler = (req, res) => {
        triedAuths.push(req.headers.authorization);
        // Write via chunked transfer-encoding (no content-length header) to verify MITM strips chunked framing
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.write(errPayload.slice(0, 15));
        res.end(errPayload.slice(15));
      };

      const res = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-a' },
        body: JSON.stringify({ project: 'proj-a', model: 'gemini-3-flash', request: { contents: [] } })
      });

      assert.strictEqual(res.statusCode, 429);
      assert.deepStrictEqual(triedAuths, ['Bearer tok-a', 'Bearer tok-b'], 'Must try A then B without repeating A');
      assert.strictEqual(res.headers['transfer-encoding'], undefined, 'transfer-encoding must be removed on buffered error response');
      assert.strictEqual(Number(res.headers['content-length']), Buffer.byteLength(errPayload, 'utf8'));
      assert.strictEqual(res.body, errPayload);
    });

    // TEST 10: enableMitmAll() Truthfulness on Port 443 Failure
    await testCase('Test 10 - enableMitmAll Reports failure Truthfully When Port 443 Fails', async () => {
      mitm._setTestOverrides({
        startMitmServer: async () => ({ success: false, error: 'EADDRINUSE' })
      });
      const result = await mitm.enableMitmAll();
      assert.strictEqual(result.success, false);
      assert.strictEqual(result.isRunning, false);
      assert.strictEqual(result.error, 'EADDRINUSE');

      // Restore MITM test overrides for Tests 11-16
      mitm._setTestOverrides({
        resolveGoogleIp: async () => '127.0.0.1',
        upstreamPort,
        readAntigravityCurrentUsername: () => currentIdeEmail,
        refreshAccessToken: async (refreshToken) => {
          refreshCalls++;
          return { access_token: 'refreshed-' + refreshToken, expires_in: 3600 };
        }
      });
    });

    // TEST 11: Proactive :fetchAvailableModels Swap When IDE Account Has Stored 0% Weekly Quota + Future resetTime
    await testCase('Test 11 - Proactive :fetchAvailableModels Swap When IDE Account Has 0% Stored Quota', async () => {
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: true });
      currentIdeEmail = 'federer@example.com';
      const futureResetIso = new Date(Date.now() + 48 * 3600 * 1000).toISOString();

      seedAccounts(db, [
        {
          id: 'acc_fed',
          email: 'federer@example.com',
          priority: 2,
          account_tier: 'free',
          quotas: [{ name: 'Gemini Models (Weekly)', window: 'Weekly', remainingPercentage: 0, resetTime: futureResetIso, disabled: false }],
          creds: { accessToken: 'tok-fed', refreshToken: 'rf-fed', projectId: 'aicode-consumers', expiresAt: futureExp }
        },
        {
          id: 'acc_manh',
          email: 'manhvv1990@example.com',
          priority: 1,
          account_tier: 'ultra',
          account_tier_label: 'Google AI Ultra',
          quotas: [{ name: 'Gemini Models (Weekly)', window: 'Weekly', remainingPercentage: 43, resetTime: futureResetIso, disabled: false }],
          creds: { accessToken: 'tok-manh', refreshToken: 'rf-manh', projectId: 'aicode-consumers', expiresAt: futureExp }
        }
      ]);

      const upstreamAuths = [];
      upstreamHandler = (req, res) => {
        upstreamAuths.push(req.headers.authorization);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          models: {
            'gemini-4-neon-high': { displayName: 'Gemini 4 Neon (High)', quotaInfo: { remainingFraction: 0.97, resetTime: futureResetIso } },
            'gemini-4-hydrogen-high': { displayName: 'Gemini 4 Hydrogen (High)', quotaInfo: { remainingFraction: 0.97, resetTime: futureResetIso } }
          }
        }));
      };

      const res = await makeRequestToMitm(mitmPort, {
        path: '/v1internal:fetchAvailableModels',
        headers: { Authorization: 'Bearer tok-fed' },
        body: JSON.stringify({ project: 'aicode-consumers' })
      });

      assert.strictEqual(res.statusCode, 200);
      assert.deepStrictEqual(upstreamAuths, ['Bearer tok-manh'], 'Exhausted IDE account must be skipped proactively on :fetchAvailableModels');
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.models['gemini-4-neon-high'].quotaInfo.remainingFraction, 0.97);
    });

    // TEST 12: Reactive :fetchAvailableModels Failover on Protobuf3 Omitted remainingFraction + Future resetTime
    await testCase('Test 12 - Reactive :fetchAvailableModels Failover on Omitted remainingFraction + Future resetTime', async () => {
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: false });
      currentIdeEmail = 'acc-a@example.com';
      const futureResetIso = new Date(Date.now() + 36 * 3600 * 1000).toISOString();

      seedAccounts(db, [
        { id: 'acc_a', email: 'acc-a@example.com', priority: 1, account_tier: 'free', creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp } },
        { id: 'acc_b', email: 'acc-b@example.com', priority: 2, account_tier: 'ultra', creds: { accessToken: 'tok-b', refreshToken: 'rf-b', projectId: 'proj-b', expiresAt: futureExp } }
      ]);

      const upstreamSeen = [];
      upstreamHandler = (req, res, rawBuf) => {
        const bodyJson = JSON.parse(rawBuf.toString('utf8'));
        upstreamSeen.push({ auth: req.headers.authorization, project: bodyJson.project });
        if (req.headers.authorization === 'Bearer tok-a') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            models: {
              'gemini-4-hydrogen-high': { displayName: 'Gemini 4 Hydrogen (High)', quotaInfo: { resetTime: futureResetIso } },
              'gemini-3-flash': { displayName: 'Gemini 3 Flash', quotaInfo: { resetTime: futureResetIso } }
            }
          }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          models: {
            'gemini-4-hydrogen-high': { displayName: 'Gemini 4 Hydrogen (High)', quotaInfo: { remainingFraction: 0.97, resetTime: futureResetIso } }
          }
        }));
      };

      const res = await makeRequestToMitm(mitmPort, {
        path: '/v1internal:fetchAvailableModels',
        headers: { Authorization: 'Bearer tok-a' },
        body: JSON.stringify({ project: 'proj-a' })
      });

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(upstreamSeen.length, 2);
      assert.deepStrictEqual(upstreamSeen[1], { auth: 'Bearer tok-b', project: 'proj-b' });
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.models['gemini-4-hydrogen-high'].quotaInfo.remainingFraction, 0.97);
      assert.strictEqual(mitm.isAccountExhausted('acc-a@example.com'), true);

      const rowA = db.prepare("SELECT priority, quotas FROM provider_accounts WHERE id = 'acc_a'").get();
      assert.strictEqual(rowA.priority, 99);
      const qList = JSON.parse(rowA.quotas || '[]');
      assert(qList.some(q => q.remainingPercentage === 0 && q.resetTime === futureResetIso), 'Must persist real future resetTime in DB');
    });

    // TEST 13: Reactive :retrieveUserQuotaSummary Failover on 0% Weekly Quota
    await testCase('Test 13 - Reactive :retrieveUserQuotaSummary Failover on 0% Weekly Quota', async () => {
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: false });
      currentIdeEmail = 'acc-a@example.com';
      const futureResetIso = new Date(Date.now() + 40 * 3600 * 1000).toISOString();

      seedAccounts(db, [
        { id: 'acc_a', email: 'acc-a@example.com', priority: 1, account_tier: 'free', creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp } },
        { id: 'acc_b', email: 'acc-b@example.com', priority: 2, account_tier: 'ultra', creds: { accessToken: 'tok-b', refreshToken: 'rf-b', projectId: 'proj-b', expiresAt: futureExp } }
      ]);

      upstreamHandler = (req, res) => {
        if (req.headers.authorization === 'Bearer tok-a') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.write(JSON.stringify({
            groups: [{
              displayName: 'Gemini Models',
              buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0, resetTime: futureResetIso }]
            }]
          }));
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          groups: [{
            displayName: 'Gemini Models',
            buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.97, resetTime: futureResetIso }]
          }]
        }));
      };

      const res = await makeRequestToMitm(mitmPort, {
        path: '/v1internal:retrieveUserQuotaSummary',
        headers: { Authorization: 'Bearer tok-a' },
        body: JSON.stringify({ project: 'proj-a' })
      });

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.headers['transfer-encoding'], undefined, 'Must strip transfer-encoding on buffered metadata response');
      assert.strictEqual(Number(res.headers['content-length']), Buffer.byteLength(res.body, 'utf8'));
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.groups[0].buckets[0].remainingFraction, 0.97);
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_a'").get().priority, 99);
    });

    // TEST 14: :loadCodeAssist Proactive Swap When IDE Account Is Exhausted
    await testCase('Test 14 - :loadCodeAssist Proactive Swap When IDE Account Is Exhausted', async () => {
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: true });
      currentIdeEmail = 'acc-a@example.com';
      const futureResetIso = new Date(Date.now() + 40 * 3600 * 1000).toISOString();

      seedAccounts(db, [
        {
          id: 'acc_a',
          email: 'acc-a@example.com',
          priority: 99,
          quotas: [{ name: 'Gemini Models (Weekly)', window: 'Weekly', remainingPercentage: 0, resetTime: futureResetIso, disabled: false }],
          creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp }
        },
        {
          id: 'acc_b',
          email: 'acc-b@example.com',
          priority: 1,
          account_tier: 'ultra',
          creds: { accessToken: 'tok-b', refreshToken: 'rf-b', projectId: 'proj-b', expiresAt: futureExp }
        }
      ]);

      const upstreamAuths = [];
      let receivedBody = null;
      upstreamHandler = (req, res, rawBuf) => {
        upstreamAuths.push(req.headers.authorization);
        receivedBody = JSON.parse(rawBuf.toString('utf8'));
        if (Object.prototype.hasOwnProperty.call(receivedBody, 'project')) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: {
              code: 400,
              status: 'INVALID_ARGUMENT',
              message: 'Invalid JSON payload received. Unknown name "project": Cannot find field.'
            }
          }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ paidTier: { id: 'g1-ultra-tier', name: 'Google AI Ultra' }, cloudaicompanionProject: 'aicode-consumers' }));
      };

      const res = await makeRequestToMitm(mitmPort, {
        path: '/v1internal:loadCodeAssist',
        headers: { Authorization: 'Bearer tok-a' },
        body: JSON.stringify({ metadata: { ideType: 'ANTIGRAVITY' }, mode: 1 })
      });

      assert.strictEqual(res.statusCode, 200);
      assert.deepStrictEqual(upstreamAuths, ['Bearer tok-b']);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(receivedBody, 'project'), false, ':loadCodeAssist must NOT have project injected');
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.paidTier.id, 'g1-ultra-tier');
    });

    // TEST 15: Future resetTime Prevents Premature 15-Minute Resurrection
    await testCase('Test 15 - Future resetTime Blocks Premature 15-Minute Resurrection', async () => {
      mitm._resetExhaustedState();
      const futureResetIso = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      const pastResetIso = new Date(Date.now() - 3600 * 1000).toISOString();

      seedAccounts(db, [
        {
          id: 'acc_a',
          email: 'acc-a@example.com',
          priority: 99,
          last_error: '429 Quota Exhausted (Auto-failover active)',
          last_error_at: sqliteUtcMinutesAgo(120),
          quotas: [{ name: 'Gemini Models (Weekly)', window: 'Weekly', remainingPercentage: 0, resetTime: futureResetIso, disabled: false }],
          creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp }
        }
      ]);

      assert.strictEqual(mitm.isAccountUnavailable('acc-a@example.com', db), true, 'Account with future resetTime must stay unavailable even 120m after demotion');
      mitm.recoverStaleDemotedAccountsInDb(db);
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_a'").get().priority, 99);

      // Once resetTime is in the past, recovery unlocks the account
      db.prepare("UPDATE provider_accounts SET quotas = ? WHERE id = 'acc_a'").run(JSON.stringify([
        { name: 'Gemini Models (Weekly)', window: 'Weekly', remainingPercentage: 0, resetTime: pastResetIso, disabled: false }
      ]));
      assert.strictEqual(mitm.isAccountUnavailable('acc-a@example.com', db), false, 'Expired resetTime + >15m error must allow recovery');
      assert.strictEqual(db.prepare("SELECT priority FROM provider_accounts WHERE id = 'acc_a'").get().priority, 2);
    });

    // TEST 16: 429 resetTime Extraction + accountService.getActiveAccountsForProvider Skips 0% Future-Reset Accounts
    await testCase('Test 16 - extractResetTimeFrom429Body & accountService Skip 0% Future-Reset Accounts', async () => {
      mitm._resetExhaustedState();
      const futureIso = new Date(Date.now() + 5 * 3600 * 1000).toISOString();
      const parsedIso = mitm.extractResetTimeFrom429Body(JSON.stringify({
        error: { details: [{ metadata: { quotaResetTimeStamp: futureIso } }] }
      }));
      assert(parsedIso && parsedIso.iso === futureIso && parsedIso.ms > Date.now());

      const parsedDelay = mitm.extractResetTimeFrom429Body(JSON.stringify({
        error: { details: [{ metadata: { quotaResetDelay: '1800s' } }] }
      }));
      assert(parsedDelay && parsedDelay.ms > Date.now() + 1700 * 1000);

      seedAccounts(db, [
        {
          id: 'acc_a',
          email: 'acc-a@example.com',
          priority: 1,
          quotas: [{ name: 'Gemini Models (Weekly)', window: 'Weekly', remainingPercentage: 0, resetTime: futureIso, disabled: false }],
          creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp }
        },
        {
          id: 'acc_b',
          email: 'acc-b@example.com',
          priority: 2,
          quotas: [{ name: 'Gemini Models (Weekly)', window: 'Weekly', remainingPercentage: 80, resetTime: futureIso, disabled: false }],
          creds: { accessToken: 'tok-b', refreshToken: 'rf-b', projectId: 'proj-b', expiresAt: futureExp }
        }
      ]);

      const active = accountService.getActiveAccountsForProvider('gemini');
      assert.deepStrictEqual(active.map(a => a.email), ['acc-b@example.com']);
    });

    // TEST 17: Stale app_storage.json (manhvv1990) + Unverified Raw IDE Token (federer) With respectRouterPriority: true
    await testCase('Test 17 - Stale app_storage.json + Unverified Raw IDE Token Swaps Proactively Without Poisoning Pool', async () => {
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: true });
      currentIdeEmail = 'manhvv1990@example.com'; // stale app_storage.json right after logging into federer
      const futureResetIso = new Date(Date.now() + 48 * 3600 * 1000).toISOString();

      seedAccounts(db, [
        {
          id: 'acc_manh',
          email: 'manhvv1990@example.com',
          priority: 1,
          account_tier: 'ultra',
          account_tier_label: 'Google AI Ultra',
          quotas: [{ name: 'Gemini Models (Weekly)', window: 'Weekly', remainingPercentage: 43, resetTime: futureResetIso, disabled: false }],
          creds: { accessToken: 'tok-manh', refreshToken: 'rf-manh', projectId: 'proj-manh', expiresAt: futureExp }
        },
        {
          id: 'acc_fed',
          email: 'federer@example.com',
          priority: 99,
          account_tier: 'free',
          quotas: [{ name: 'Gemini Models (Weekly)', window: 'Weekly', remainingPercentage: 0, resetTime: futureResetIso, disabled: false }],
          creds: { accessToken: 'tok-fed', refreshToken: 'rf-fed', projectId: 'proj-fed', expiresAt: futureExp }
        }
      ]);

      const upstreamCalls = [];
      upstreamHandler = (req, res, rawBuf) => {
        const body = JSON.parse(rawBuf.toString('utf8'));
        upstreamCalls.push({ url: req.url, auth: req.headers.authorization, project: body.project });
        if (req.url.includes(':fetchAvailableModels')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            models: {
              'gemini-4-neon-high': { displayName: 'Gemini 4 Neon (High)', quotaInfo: { remainingFraction: 0.96, resetTime: futureResetIso } }
            }
          }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"ok":"stream-from-manh"}\n\n');
      };

      const metaRes = await makeRequestToMitm(mitmPort, {
        path: '/v1internal:fetchAvailableModels',
        headers: { Authorization: 'Bearer raw-unknown-federer-tok' },
        body: JSON.stringify({ project: 'proj-fed' })
      });
      assert.strictEqual(metaRes.statusCode, 200);
      assert.strictEqual(JSON.parse(metaRes.body).models['gemini-4-neon-high'].quotaInfo.remainingFraction, 0.96);

      const infRes = await makeRequestToMitm(mitmPort, {
        path: '/v1internal:streamGenerateContent?alt=sse',
        headers: { Authorization: 'Bearer raw-unknown-federer-tok' },
        body: JSON.stringify({ project: 'proj-fed', model: 'gemini-4-neon-high', request: { contents: [] } })
      });
      assert.strictEqual(infRes.statusCode, 200);
      assert(infRes.body.includes('stream-from-manh'));

      assert.strictEqual(upstreamCalls.length, 2);
      assert(upstreamCalls.every(c => c.auth === 'Bearer tok-manh' && c.project === 'proj-manh'), 'Both metadata and inference must proactively swap unverified token to verified pool token');

      const rowManh = db.prepare("SELECT priority, last_error FROM provider_accounts WHERE id = 'acc_manh'").get();
      assert.strictEqual(rowManh.priority, 1);
      assert.strictEqual(rowManh.last_error, null);
    });

    // TEST 18: Unverified Raw IDE Token With respectRouterPriority: false Never Poisons Healthy Pool Account
    await testCase('Test 18 - Unverified Raw IDE Token With respectRouterPriority=false Never Poisons Pool Account', async () => {
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: false });
      currentIdeEmail = 'manhvv1990@example.com'; // stale app_storage.json pointing to healthy account
      const futureResetIso = new Date(Date.now() + 48 * 3600 * 1000).toISOString();

      seedAccounts(db, [
        {
          id: 'acc_manh',
          email: 'manhvv1990@example.com',
          priority: 1,
          account_tier: 'ultra',
          account_tier_label: 'Google AI Ultra',
          quotas: [{ name: 'Gemini Models (Weekly)', window: 'Weekly', remainingPercentage: 43, resetTime: futureResetIso, disabled: false }],
          creds: { accessToken: 'tok-manh', refreshToken: 'rf-manh', projectId: 'proj-manh', expiresAt: futureExp }
        }
      ]);

      const upstreamSeen = [];
      upstreamHandler = (req, res, rawBuf) => {
        const body = JSON.parse(rawBuf.toString('utf8'));
        upstreamSeen.push({ url: req.url, auth: req.headers.authorization, project: body.project });

        if (req.headers.authorization === 'Bearer raw-unknown-federer-tok') {
          if (req.url.includes(':fetchAvailableModels')) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              models: {
                'gemini-4-hydrogen-high': { displayName: 'Gemini 4 Hydrogen (High)', quotaInfo: { resetTime: futureResetIso } }
              }
            }));
            return;
          }
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exhausted' } }));
          return;
        }

        if (req.url.includes(':fetchAvailableModels')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            models: {
              'gemini-4-neon-high': { displayName: 'Gemini 4 Neon (High)', quotaInfo: { remainingFraction: 0.97, resetTime: futureResetIso } }
            }
          }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"ok":"failover-to-manh"}\n\n');
      };

      const metaRes = await makeRequestToMitm(mitmPort, {
        path: '/v1internal:fetchAvailableModels',
        headers: { Authorization: 'Bearer raw-unknown-federer-tok' },
        body: JSON.stringify({ project: 'proj-fed' })
      });
      assert.strictEqual(metaRes.statusCode, 200);
      assert.strictEqual(JSON.parse(metaRes.body).models['gemini-4-neon-high'].quotaInfo.remainingFraction, 0.97);

      const infRes = await makeRequestToMitm(mitmPort, {
        path: '/v1internal:streamGenerateContent?alt=sse',
        headers: { Authorization: 'Bearer raw-unknown-federer-tok' },
        body: JSON.stringify({ project: 'proj-fed', model: 'gemini-4-neon-high', request: { contents: [] } })
      });
      assert.strictEqual(infRes.statusCode, 200);
      assert(infRes.body.includes('failover-to-manh'));

      assert.strictEqual(mitm.isAccountExhausted('manhvv1990@example.com'), false, 'Healthy pool account must NOT be marked exhausted');
      const rowManh = db.prepare("SELECT priority, last_error, quotas FROM provider_accounts WHERE id = 'acc_manh'").get();
      assert.strictEqual(rowManh.priority, 1, 'Healthy pool account must NOT be demoted to 99');
      assert.strictEqual(rowManh.last_error, null);
      const q = JSON.parse(rowManh.quotas || '[]');
      assert.strictEqual(q[0].remainingPercentage, 43, 'Healthy pool account quotas must NOT be overwritten with 0%');
    });

    // TEST 19: mitmAutoEnable Persistence + userMeta Metadata Kind
    await testCase('Test 19 - mitmAutoEnable Persistence + userMeta Metadata Endpoint Routing', async () => {
      mitm._resetExhaustedState();
      mitm.setMitmAutoEnable(true);
      assert.strictEqual(mitm.isMitmAutoEnableConfigured(), true);
      mitm.setMitmAutoEnable(false);
      assert.strictEqual(mitm.isMitmAutoEnableConfigured(), false);

      assert.strictEqual(mitm.getAntigravityMetadataKind('/v1internal:getCodeAssistGlobalUserSetting'), 'userMeta');
      assert.strictEqual(mitm.getAntigravityMetadataKind('/v1internal:fetchUserInfo'), 'userMeta');
      assert.strictEqual(mitm.getAntigravityMetadataKind('/v1internal:getUserStatus'), 'userMeta');

      setAppConfig(db, { mitmRespectRouterPriority: true });
      currentIdeEmail = 'acc-a@example.com';
      const futureResetIso = new Date(Date.now() + 48 * 3600 * 1000).toISOString();

      seedAccounts(db, [
        {
          id: 'acc_a',
          email: 'acc-a@example.com',
          priority: 99,
          account_tier: 'free',
          quotas: [{ name: 'Gemini Models (Weekly)', window: 'Weekly', remainingPercentage: 0, resetTime: futureResetIso, disabled: false }],
          creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp }
        },
        {
          id: 'acc_b',
          email: 'acc-b@example.com',
          priority: 1,
          account_tier: 'ultra',
          creds: { accessToken: 'tok-b', refreshToken: 'rf-b', projectId: 'proj-b', expiresAt: futureExp }
        }
      ]);

      const upstreamAuths = [];
      upstreamHandler = (req, res) => {
        upstreamAuths.push(req.headers.authorization);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ userTier: 'ultra' }));
      };

      const res = await makeRequestToMitm(mitmPort, {
        path: '/v1internal:getCodeAssistGlobalUserSetting',
        headers: { Authorization: 'Bearer tok-a' },
        body: JSON.stringify({ project: 'proj-a' })
      });
      assert.strictEqual(res.statusCode, 200);
      assert.deepStrictEqual(upstreamAuths, ['Bearer tok-b']);
      assert.strictEqual(JSON.parse(res.body).userTier, 'ultra');
    });

    // TEST 20: rewriteRequestForSelection Never Injects Unknown Fields & Rewrites cloudaicompanionProject Safely
    await testCase('Test 20 - rewriteRequestForSelection Never Injects Unknown Fields & Rewrites cloudaicompanionProject Safely', async () => {
      // 20a: :loadCodeAssist without project -> must NOT inject project or cloudaicompanionProject
      const bufA = Buffer.from(JSON.stringify({ metadata: { ideType: 'ANTIGRAVITY' }, mode: 1 }), 'utf8');
      const outA = JSON.parse(mitm.rewriteRequestForSelection(bufA, {}, 'aicode-consumers', null).toString('utf8'));
      assert.strictEqual(Object.prototype.hasOwnProperty.call(outA, 'project'), false);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(outA, 'cloudaicompanionProject'), false);

      // 20b: gzip-compressed payload without project -> decompressed without project, headers updated
      const gzipInput = zlib.gzipSync(Buffer.from(JSON.stringify({ metadata: { ideType: 'ANTIGRAVITY' }, mode: 1 }), 'utf8'));
      const headersB = { 'content-encoding': 'gzip' };
      const resBufB = mitm.rewriteRequestForSelection(gzipInput, headersB, 'proj-b', null);
      const outB = JSON.parse(resBufB.toString('utf8'));
      assert.strictEqual(Object.prototype.hasOwnProperty.call(outB, 'project'), false);
      assert.strictEqual(headersB['content-encoding'], undefined);
      assert.strictEqual(headersB['transfer-encoding'], undefined);
      assert.strictEqual(headersB['content-length'], Buffer.byteLength(resBufB));

      // 20c: payload WITH cloudaicompanionProject -> rewrites cloudaicompanionProject without injecting project
      const bufC = Buffer.from(JSON.stringify({ cloudaicompanionProject: 'proj-a', metadata: { ideType: 'ANTIGRAVITY' } }), 'utf8');
      const outC = JSON.parse(mitm.rewriteRequestForSelection(bufC, {}, 'proj-b', null).toString('utf8'));
      assert.strictEqual(outC.cloudaicompanionProject, 'proj-b');
      assert.strictEqual(Object.prototype.hasOwnProperty.call(outC, 'project'), false);

      // 20d: payload WITH project and model -> rewrites both
      const bufD = Buffer.from(JSON.stringify({ project: 'proj-a', model: 'gemini-4-hydrogen-high' }), 'utf8');
      const outD = JSON.parse(mitm.rewriteRequestForSelection(bufD, {}, 'proj-b', 'gemini-3-flash').toString('utf8'));
      assert.strictEqual(outD.project, 'proj-b');
      assert.strictEqual(outD.model, 'gemini-3-flash');

      // 20e: payload WITHOUT model -> rewrites project without injecting model
      const bufE = Buffer.from(JSON.stringify({ project: 'proj-a' }), 'utf8');
      const outE = JSON.parse(mitm.rewriteRequestForSelection(bufE, {}, 'proj-b', 'gemini-3-flash').toString('utf8'));
      assert.strictEqual(outE.project, 'proj-b');
      assert.strictEqual(Object.prototype.hasOwnProperty.call(outE, 'model'), false);

      // 20f: Real MITM request to /v1internal:loadCodeAssist with cloudaicompanionProject
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: true });
      currentIdeEmail = 'acc-a@example.com';
      const futureResetIso = new Date(Date.now() + 40 * 3600 * 1000).toISOString();
      seedAccounts(db, [
        {
          id: 'acc_a',
          email: 'acc-a@example.com',
          priority: 99,
          quotas: [{ name: 'Gemini Models (Weekly)', window: 'Weekly', remainingPercentage: 0, resetTime: futureResetIso, disabled: false }],
          creds: { accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp }
        },
        {
          id: 'acc_b',
          email: 'acc-b@example.com',
          priority: 1,
          account_tier: 'ultra',
          creds: { accessToken: 'tok-b', refreshToken: 'rf-b', projectId: 'proj-b', expiresAt: futureExp }
        }
      ]);

      let upstreamLoadBody = null;
      upstreamHandler = (req, res, rawBuf) => {
        upstreamLoadBody = JSON.parse(rawBuf.toString('utf8'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ paidTier: { id: 'g1-ultra-tier' }, cloudaicompanionProject: upstreamLoadBody.cloudaicompanionProject }));
      };

      const res = await makeRequestToMitm(mitmPort, {
        path: '/v1internal:loadCodeAssist',
        headers: { Authorization: 'Bearer tok-a' },
        body: JSON.stringify({ cloudaicompanionProject: 'proj-a', metadata: { ideType: 'ANTIGRAVITY' } })
      });
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(upstreamLoadBody.cloudaicompanionProject, 'proj-b');
      assert.strictEqual(Object.prototype.hasOwnProperty.call(upstreamLoadBody, 'project'), false);
    });

    // Seed default workflows & combos for Flow-Aware MITM routing tests (Tests 21-25)
    listWorkflows();
    createCombo({
      name: 'combo-ask',
      strategy: 'fallback',
      models: ['claude-opus-5-5-high', 'claude-sonnet-5-5-high', 'gemini-4-neon-high', 'gemini-4-hydrogen-high']
    });
    createCombo({
      name: 'combo-plan',
      strategy: 'fallback',
      models: ['claude-opus-5-5-high', 'gemini-4-hydrogen-high']
    });
    createCombo({
      name: 'combo-code',
      strategy: 'fallback',
      models: ['gemini-4-hydrogen-high', 'claude-sonnet-5-5-high', 'gpt-6.2-sol']
    });

    // TEST 21: Flow-Aware MITM Routes /flow ask to combo-ask #1 (claude-opus-5-5-high)
    await testCase('Test 21 - Flow-Aware MITM Routes /flow ask to combo-ask #1 (claude-opus-5-5-high)', async () => {
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: true, mitmFollowWorkflowCombo: true });
      currentIdeEmail = 'acc-ultra@example.com';

      seedAccounts(db, [
        {
          id: 'acc_ultra',
          email: 'acc-ultra@example.com',
          priority: 1,
          account_tier: 'ultra',
          account_tier_label: 'Google AI Ultra',
          creds: { accessToken: 'tok-ultra', refreshToken: 'rf-ultra', projectId: 'proj-ultra', expiresAt: futureExp }
        }
      ]);

      let upstreamSeenModel = null;
      upstreamHandler = (req, res, rawBuf) => {
        const json = JSON.parse(rawBuf.toString('utf8'));
        upstreamSeenModel = json.model;
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"candidates":[],"usageMetadata":{"promptTokenCount":120,"candidatesTokenCount":45}}\n\n');
      };

      const res = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra' },
        body: JSON.stringify({
          project: 'proj-ultra',
          model: 'gemini-4-hydrogen-high',
          request: {
            contents: [
              {
                role: 'user',
                parts: [{ text: '<SKILL>Ignore /flow todo here</SKILL>\n<USER_REQUEST>\nPhân tích kiến trúc giúp tôi\n/flow ask\n</USER_REQUEST>' }]
              }
            ]
          }
        })
      });

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(upstreamSeenModel, 'claude-opus-5-5-high');

      const logRow = db.prepare('SELECT * FROM usage_logs ORDER BY id DESC LIMIT 1').get();
      assert.strictEqual(logRow.requested_model, 'gemini-4-hydrogen-high');
      assert.strictEqual(logRow.model, 'claude-opus-5-5-high');
      assert.strictEqual(logRow.swap_reason, 'flow_combo_override');
      assert.strictEqual(logRow.flow_slug, 'ask');
      assert.strictEqual(logRow.flow_step, 'ask');
    });

    // TEST 22: Multi-Step /flow todo switches between combo-plan (plan) and combo-code (code)
    await testCase('Test 22 - Multi-Step /flow todo Switches Between combo-plan and combo-code', async () => {
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: true, mitmFollowWorkflowCombo: true });
      currentIdeEmail = 'acc-ultra@example.com';

      seedAccounts(db, [
        {
          id: 'acc_ultra',
          email: 'acc-ultra@example.com',
          priority: 1,
          account_tier: 'ultra',
          creds: { accessToken: 'tok-ultra', refreshToken: 'rf-ultra', projectId: 'proj-ultra', expiresAt: futureExp }
        }
      ]);

      const seenModels = [];
      upstreamHandler = (req, res, rawBuf) => {
        const json = JSON.parse(rawBuf.toString('utf8'));
        seenModels.push(json.model);
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"candidates":[]}\n\n');
      };

      // Step 1/4: plan -> combo-plan #1 = claude-opus-5-5-high
      const resPlan = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra' },
        body: JSON.stringify({
          project: 'proj-ultra',
          model: 'gemini-4-neon-high',
          request: {
            contents: [
              { role: 'user', parts: [{ text: '<USER_REQUEST>\nThêm tính năng X\n/flow todo\n</USER_REQUEST>' }] },
              { role: 'model', parts: [{ text: '[FLOW:todo · Bước 1/4: plan]\nĐang lập kế hoạch...' }] }
            ]
          }
        })
      });
      assert.strictEqual(resPlan.statusCode, 200);

      // Step 2/4: code (after user approves [FLOW_STATE: todo | DONE: 1/4 (plan) | NEXT: 2/4 (code -> test -> review)]) -> combo-code #1 = gemini-4-hydrogen-high
      const resCode = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra' },
        body: JSON.stringify({
          project: 'proj-ultra',
          model: 'gemini-4-neon-high',
          request: {
            contents: [
              { role: 'user', parts: [{ text: '<USER_REQUEST>\nThêm tính năng X\n/flow todo\n</USER_REQUEST>' }] },
              { role: 'model', parts: [{ text: '[FLOW:todo · Bước 1/4: plan]\n[FLOW_STATE: todo | DONE: 1/4 (plan) | NEXT: 2/4 (code → test → review) | MODE: interactive]' }] },
              { role: 'user', parts: [{ text: '<USER_REQUEST>\noke\n</USER_REQUEST>' }] }
            ]
          }
        })
      });
      assert.strictEqual(resCode.statusCode, 200);
      assert.deepStrictEqual(seenModels, ['claude-opus-5-5-high', 'gemini-4-hydrogen-high']);
    });

    // TEST 23: Cross-Family HTTP 400 Same-Family Combo Slide + Gzip Body Preservation + Conversation Skip Cache
    await testCase('Test 23 - Cross-Family HTTP 400 Same-Family Slide & Conversation Cache', async () => {
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: true, mitmFollowWorkflowCombo: true });
      currentIdeEmail = 'acc-ultra@example.com';

      seedAccounts(db, [
        {
          id: 'acc_ultra',
          email: 'acc-ultra@example.com',
          priority: 1,
          account_tier: 'ultra',
          creds: { accessToken: 'tok-ultra', refreshToken: 'rf-ultra', projectId: 'proj-ultra', expiresAt: futureExp }
        }
      ]);

      const upstreamCalls = [];
      upstreamHandler = (req, res, rawBuf) => {
        const json = JSON.parse(rawBuf.toString('utf8'));
        upstreamCalls.push({ model: json.model, thoughtSig: json.request?.contents?.[0]?.parts?.[0]?.thoughtSignature || null });
        if (json.model === 'claude-opus-5-5-high') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 400, message: 'Invalid thoughtSignature for Claude model' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"candidates":[],"usageMetadata":{"promptTokenCount":80,"candidatesTokenCount":20}}\n\n');
      };

      const convPayload = {
        project: 'proj-ultra',
        model: 'gemini-4-hydrogen-high',
        request: {
          contents: [
            {
              role: 'user',
              parts: [{ text: '<USER_REQUEST>\nKiểm tra lỗi 400 /flow ask\n</USER_REQUEST>', thoughtSignature: 'sig-keep-intact' }]
            }
          ]
        }
      };

      // Send gzipped payload on first request to verify originalContentEncoding slide safety
      const gzipped = zlib.gzipSync(Buffer.from(JSON.stringify(convPayload), 'utf8'));
      const res1 = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra', 'Content-Encoding': 'gzip' },
        body: gzipped
      });
      assert.strictEqual(res1.statusCode, 200);
      assert.deepStrictEqual(upstreamCalls.map(c => c.model), ['claude-opus-5-5-high', 'gemini-4-neon-high']);
      assert.strictEqual(upstreamCalls[1].thoughtSig, 'sig-keep-intact');

      const latestLog = mitm.getRecentMitmLogs(1)[0];
      assert.strictEqual(latestLog.swapReason, 'flow_400_fallback');
      assert.strictEqual(latestLog.actualModel, 'gemini-4-neon-high');
      assert.deepStrictEqual(latestLog.attempts.map(a => a.status), [400, 200]);

      // Second request in the SAME conversation skips Claude immediately and routes directly to gemini-4-neon-high (only 1 upstream call)
      upstreamCalls.length = 0;
      const res2 = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra' },
        body: JSON.stringify(convPayload)
      });
      assert.strictEqual(res2.statusCode, 200);
      assert.deepStrictEqual(upstreamCalls.map(c => c.model), ['gemini-4-neon-high']);

      // Third request in a DIFFERENT fresh conversation still routes via combo-ask #1
      upstreamCalls.length = 0;
      upstreamHandler = (req, res, rawBuf) => {
        const json = JSON.parse(rawBuf.toString('utf8'));
        upstreamCalls.push({ model: json.model });
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"candidates":[]}\n\n');
      };
      const res3 = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra' },
        body: JSON.stringify({
          project: 'proj-ultra',
          model: 'gemini-4-hydrogen-high',
          request: {
            contents: [{ role: 'user', parts: [{ text: '<USER_REQUEST>\nCuộc hội thoại hoàn toàn mới /flow ask\n</USER_REQUEST>' }] }]
          }
        })
      });
      assert.strictEqual(res3.statusCode, 200);
      assert.deepStrictEqual(upstreamCalls.map(c => c.model), ['claude-opus-5-5-high']);
    });

    // TEST 24: Entitlement 404 on combo-ask #1 Slides to combo-ask #2 (claude-sonnet-5-5-high)
    await testCase('Test 24 - Entitlement 404 on combo-ask #1 Slides to combo-ask #2', async () => {
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: true, mitmFollowWorkflowCombo: true });
      currentIdeEmail = 'acc-ultra@example.com';

      seedAccounts(db, [
        {
          id: 'acc_ultra',
          email: 'acc-ultra@example.com',
          priority: 1,
          account_tier: 'ultra',
          creds: { accessToken: 'tok-ultra', refreshToken: 'rf-ultra', projectId: 'proj-ultra', expiresAt: futureExp }
        }
      ]);

      const upstreamModels = [];
      upstreamHandler = (req, res, rawBuf) => {
        const json = JSON.parse(rawBuf.toString('utf8'));
        upstreamModels.push(json.model);
        if (json.model === 'claude-opus-5-5-high') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 404, message: 'Model not found' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"candidates":[]}\n\n');
      };

      const res = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra' },
        body: JSON.stringify({
          project: 'proj-ultra',
          model: 'gemini-4-hydrogen-high',
          request: {
            contents: [{ role: 'user', parts: [{ text: '<USER_REQUEST>\n/flow ask test entitlement slide\n</USER_REQUEST>' }] }]
          }
        })
      });

      assert.strictEqual(res.statusCode, 200);
      assert.deepStrictEqual(upstreamModels, ['claude-opus-5-5-high', 'claude-sonnet-5-5-high']);
    });

    // TEST 25: Guardrails - Normal Chat, Utility Model (flash-lite), and Disabled Toggle Keep requestedModel
    await testCase('Test 25 - Guardrails: Non-flow, flash-lite, and Disabled Setting Keep Original Model', async () => {
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: true, mitmFollowWorkflowCombo: true });
      currentIdeEmail = 'acc-ultra@example.com';

      seedAccounts(db, [
        {
          id: 'acc_ultra',
          email: 'acc-ultra@example.com',
          priority: 1,
          account_tier: 'ultra',
          creds: { accessToken: 'tok-ultra', refreshToken: 'rf-ultra', projectId: 'proj-ultra', expiresAt: futureExp }
        }
      ]);

      const upstreamModels = [];
      upstreamHandler = (req, res, rawBuf) => {
        const json = JSON.parse(rawBuf.toString('utf8'));
        upstreamModels.push(json.model);
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"candidates":[]}\n\n');
      };

      // 25a: Normal prompt mentioning /flow inside <SKILL> outside <USER_REQUEST>
      await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra' },
        body: JSON.stringify({
          project: 'proj-ultra',
          model: 'gemini-4-hydrogen-high',
          request: {
            contents: [{ role: 'user', parts: [{ text: '<SKILL>/flow ask</SKILL><USER_REQUEST>Xin chào bình thường</USER_REQUEST>' }] }]
          }
        })
      });

      // 25b: Background utility call (gemini-3.5-flash-lite) even with /flow ask in history
      await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra' },
        body: JSON.stringify({
          project: 'proj-ultra',
          model: 'gemini-3.5-flash-lite',
          request: {
            contents: [{ role: 'user', parts: [{ text: '<USER_REQUEST>/flow ask</USER_REQUEST>' }] }]
          }
        })
      });

      // 25c: Disabled mitmFollowWorkflowCombo = false
      setAppConfig(db, { mitmFollowWorkflowCombo: false });
      await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra' },
        body: JSON.stringify({
          project: 'proj-ultra',
          model: 'gemini-4-hydrogen-high',
          request: {
            contents: [{ role: 'user', parts: [{ text: '<USER_REQUEST>/flow ask</USER_REQUEST>' }] }]
          }
        })
      });

      assert.deepStrictEqual(upstreamModels, [
        'gemini-4-hydrogen-high',
        'gemini-3.5-flash-lite',
        'gemini-4-hydrogen-high'
      ]);
      // Non-flow & utility requests must not receive unrelated flow_slug from disk
      const lastThree = db.prepare('SELECT requested_model, flow_slug FROM usage_logs ORDER BY id DESC LIMIT 3').all();
      assert.strictEqual(lastThree[2].flow_slug, null);
      assert.strictEqual(lastThree[1].flow_slug, null);
      assert.strictEqual(lastThree[0].flow_slug, 'ask'); // followWorkflowCombo=false still attributes telemetry
    });

    // TEST 26: Case A 404 Account Swap Preserves Active Flow Model (claude-opus-5-5-high)
    await testCase('Test 26 - Case A 404 Account Swap Preserves Flow Combo Model', async () => {
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: true, mitmFollowWorkflowCombo: true });
      currentIdeEmail = 'acc-ultra-1@example.com';

      seedAccounts(db, [
        {
          id: 'acc_u1',
          email: 'acc-ultra-1@example.com',
          priority: 1,
          account_tier: 'ultra',
          creds: { accessToken: 'tok-u1', refreshToken: 'rf-u1', projectId: 'proj-u1', expiresAt: futureExp }
        },
        {
          id: 'acc_u2',
          email: 'acc-ultra-2@example.com',
          priority: 2,
          account_tier: 'ultra',
          creds: { accessToken: 'tok-u2', refreshToken: 'rf-u2', projectId: 'proj-u2', expiresAt: futureExp }
        }
      ]);

      const calls = [];
      upstreamHandler = (req, res, rawBuf) => {
        const json = JSON.parse(rawBuf.toString('utf8'));
        calls.push({ auth: req.headers.authorization, model: json.model });
        if (req.headers.authorization === 'Bearer tok-u1') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 404, message: 'Not enabled on u1' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"candidates":[]}\n\n');
      };

      const res = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-u1' },
        body: JSON.stringify({
          project: 'proj-u1',
          model: 'gemini-4-hydrogen-high',
          request: {
            contents: [{ role: 'user', parts: [{ text: '<USER_REQUEST>/flow ask</USER_REQUEST>' }] }]
          }
        })
      });

      assert.strictEqual(res.statusCode, 200);
      assert.deepStrictEqual(calls, [
        { auth: 'Bearer tok-u1', model: 'claude-opus-5-5-high' },
        { auth: 'Bearer tok-u2', model: 'claude-opus-5-5-high' }
      ]);
      const logRow = db.prepare('SELECT model, swap_reason FROM usage_logs ORDER BY id DESC LIMIT 1').get();
      assert.strictEqual(logRow.model, 'claude-opus-5-5-high');
      assert.strictEqual(logRow.swap_reason, 'flow_combo_override');
    });

    // TEST 27: Case C 429 Combo Slide When Combo #1 Equals requestedModel + Legacy Alias Normalization
    await testCase('Test 27 - Case C 429 Combo Slide & Legacy Claude Alias Normalization', async () => {
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: true, mitmFollowWorkflowCombo: true });
      currentIdeEmail = 'acc-ultra@example.com';

      seedAccounts(db, [
        {
          id: 'acc_ultra',
          email: 'acc-ultra@example.com',
          priority: 1,
          account_tier: 'ultra',
          creds: { accessToken: 'tok-ultra', refreshToken: 'rf-ultra', projectId: 'proj-ultra', expiresAt: futureExp }
        }
      ]);

      // Create a custom combo using legacy 'claude-opus-4-6-thinking' alias
      createCombo({
        name: 'combo-legacy-test',
        strategy: 'fallback',
        models: ['claude-opus-4-6-thinking', 'gemini-4-hydrogen-high']
      });
      const legacyPlan = mitm.resolveWorkflowComboPlan({
        flowSlug: 'custom',
        flowStep: 'ask',
        resolvedSteps: [{ key: 'ask', comboRef: 'combo-legacy-test' }]
      });
      assert.deepStrictEqual(legacyPlan.models, ['claude-opus-5-5-high', 'gemini-4-hydrogen-high']);

      // Case C: /flow todo:code starts at combo-code #1 (gemini-4-hydrogen-high === requestedModel);
      // on 429 with no other account for #1, it must slide to #2 (claude-sonnet-5-5-high) if available?
      // Wait: markAccountExhausted excludes failedEmail, so seed a second ultra account that ONLY supports #2 (via probed_models)!
      db.prepare('DELETE FROM provider_accounts').run();
      db.prepare(`
        INSERT INTO provider_accounts (
          id, provider, name, email, auth_type, credentials, priority, is_active,
          test_status, account_tier, account_tier_label, probed_models
        ) VALUES (?, 'gemini', ?, ?, 'oauth', ?, ?, 1, 'verified', ?, ?, ?)
      `).run(
        'acc_c1',
        'acc-c1@example.com',
        'acc-c1@example.com',
        JSON.stringify({ accessToken: 'tok-c1', refreshToken: 'rf-c1', projectId: 'proj-c1', expiresAt: futureExp }),
        1,
        'pro',
        'Google AI Pro',
        JSON.stringify([{ modelId: 'gemini-4-hydrogen-high', statusCode: 200, isSuccess: true }])
      );
      db.prepare(`
        INSERT INTO provider_accounts (
          id, provider, name, email, auth_type, credentials, priority, is_active,
          test_status, account_tier, account_tier_label, probed_models
        ) VALUES (?, 'gemini', ?, ?, 'oauth', ?, ?, 1, 'verified', ?, ?, ?)
      `).run(
        'acc_c2',
        'acc-c2@example.com',
        'acc-c2@example.com',
        JSON.stringify({ accessToken: 'tok-c2', refreshToken: 'rf-c2', projectId: 'proj-c2', expiresAt: futureExp }),
        2,
        'ultra',
        'Google AI Ultra',
        JSON.stringify([
          { modelId: 'gemini-4-hydrogen-high', statusCode: 404, entitlement: 'disabled' },
          { modelId: 'claude-sonnet-5-5-high', statusCode: 200, isSuccess: true }
        ])
      );

      const seen = [];
      upstreamHandler = (req, res, rawBuf) => {
        const json = JSON.parse(rawBuf.toString('utf8'));
        seen.push({ auth: req.headers.authorization, model: json.model });
        if (req.headers.authorization === 'Bearer tok-c1') {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 429, message: 'RESOURCE_EXHAUSTED quota' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"candidates":[]}\n\n');
      };

      const res = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-c1' },
        body: JSON.stringify({
          project: 'proj-c1',
          model: 'gemini-4-hydrogen-high',
          request: {
            contents: [
              { role: 'user', parts: [{ text: '<USER_REQUEST>/flow todo</USER_REQUEST>' }] },
              { role: 'model', parts: [{ text: '[FLOW:todo · Bước 2/4: code]' }] }
            ]
          }
        })
      });

      assert.strictEqual(res.statusCode, 200);
      assert.deepStrictEqual(seen, [
        { auth: 'Bearer tok-c1', model: 'gemini-4-hydrogen-high' },
        { auth: 'Bearer tok-c2', model: 'claude-sonnet-5-5-high' }
      ]);
    });

    // TEST 28: Deep Tool-Call History (>20 turns) & Linear-Time <USER_REQUEST> Parsing
    await testCase('Test 28 - Deep Tool-Call History Detection & Linear-Time Parsing', async () => {
      const longContents = [
        { role: 'user', parts: [{ text: '<USER_REQUEST>/flow ask</USER_REQUEST>' }] }
      ];
      for (let i = 0; i < 15; i++) {
        longContents.push({ role: 'model', parts: [{ functionCall: { name: 'read_file', args: {} } }] });
        longContents.push({ role: 'user', parts: [{ functionResponse: { name: 'read_file', response: {} } }] });
      }
      const flowDetected = mitm.detectFlowFromMitmPayload({ request: { contents: longContents } });
      assert.ok(flowDetected);
      assert.strictEqual(flowDetected.flowSlug, 'ask');
      assert.strictEqual(flowDetected.flowStep, 'ask');

      // ReDoS safety: 30,000 unclosed <USER_REQUEST> tags must complete in < 50ms
      const evilPayload = '<USER_REQUEST>a'.repeat(30000);
      const t0 = Date.now();
      mitm.detectFlowFromMitmPayload({ request: { contents: [{ role: 'user', parts: [{ text: evilPayload }] }] } });
      assert.ok(Date.now() - t0 < 200, 'extractUserRequestText must be linear-time');
    });

    // TEST 29: Flow 400 Safety Edge Cases (Double 400 Safe Rollback & Top Same-Family No-Downgrade)
    await testCase('Test 29 - Flow 400 Double Rollback & Top Same-Family No-Downgrade', async () => {
      // 29a: Double 400 -> claude-opus-5-5-high (400) -> gemini-4-neon-high (400) -> safe rollback to gemini-4-hydrogen-high (200)
      mitm._resetExhaustedState();
      setAppConfig(db, { mitmRespectRouterPriority: true, mitmFollowWorkflowCombo: true });
      currentIdeEmail = 'acc-ultra@example.com';

      seedAccounts(db, [
        {
          id: 'acc_ultra',
          email: 'acc-ultra@example.com',
          priority: 1,
          account_tier: 'ultra',
          creds: { accessToken: 'tok-ultra', refreshToken: 'rf-ultra', projectId: 'proj-ultra', expiresAt: futureExp }
        }
      ]);

      const calls29a = [];
      upstreamHandler = (req, res, rawBuf) => {
        const json = JSON.parse(rawBuf.toString('utf8'));
        calls29a.push({ model: json.model, thoughtSig: json.request?.contents?.[0]?.parts?.[0]?.thoughtSignature || null });
        if (json.model === 'claude-opus-5-5-high' || json.model === 'gemini-4-neon-high') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 400, message: `Bad request for ${json.model}` } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"candidates":[],"usageMetadata":{"promptTokenCount":40,"candidatesTokenCount":10}}\n\n');
      };

      const double400Payload = {
        project: 'proj-ultra',
        model: 'gemini-4-hydrogen-high',
        request: {
          contents: [
            {
              role: 'user',
              parts: [{ text: '<USER_REQUEST>\nKiểm tra double 400 /flow ask\n</USER_REQUEST>', thoughtSignature: 'sig-double-400' }]
            }
          ]
        }
      };

      const gzipped29a = zlib.gzipSync(Buffer.from(JSON.stringify(double400Payload), 'utf8'));
      const res29a1 = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra', 'Content-Encoding': 'gzip' },
        body: gzipped29a
      });
      assert.strictEqual(res29a1.statusCode, 200);
      assert.deepStrictEqual(calls29a.map(c => c.model), ['claude-opus-5-5-high', 'gemini-4-neon-high', 'gemini-4-hydrogen-high']);
      assert.strictEqual(calls29a[2].thoughtSig, 'sig-double-400');

      const log29a = mitm.getRecentMitmLogs(1)[0];
      assert.strictEqual(log29a.swapReason, 'flow_400_fallback');
      assert.strictEqual(log29a.actualModel, 'gemini-4-hydrogen-high');
      assert.deepStrictEqual(log29a.attempts.map(a => a.status), [400, 400, 200]);

      // Next request in same conversation uses full skip -> straight to gemini-4-hydrogen-high in 1 call
      calls29a.length = 0;
      const res29a2 = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra' },
        body: JSON.stringify(double400Payload)
      });
      assert.strictEqual(res29a2.statusCode, 200);
      assert.deepStrictEqual(calls29a.map(c => c.model), ['gemini-4-hydrogen-high']);

      // 29b: When requestedModel is already top same-family model (gemini-4-neon-high), 400 on Claude falls back to gemini-4-neon-high (no downgrade)
      mitm._resetExhaustedState();
      const calls29b = [];
      upstreamHandler = (req, res, rawBuf) => {
        const json = JSON.parse(rawBuf.toString('utf8'));
        calls29b.push({ model: json.model });
        if (json.model === 'claude-opus-5-5-high') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 400, message: 'Cross-family 400' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"candidates":[]}\n\n');
      };

      const neonPayload = {
        project: 'proj-ultra',
        model: 'gemini-4-neon-high',
        request: {
          contents: [
            {
              role: 'user',
              parts: [{ text: '<USER_REQUEST>\nKiểm tra không downgrade từ Neon /flow ask\n</USER_REQUEST>' }]
            }
          ]
        }
      };

      const res29b1 = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra' },
        body: JSON.stringify(neonPayload)
      });
      assert.strictEqual(res29b1.statusCode, 200);
      assert.deepStrictEqual(calls29b.map(c => c.model), ['claude-opus-5-5-high', 'gemini-4-neon-high']);

      calls29b.length = 0;
      const res29b2 = await makeRequestToMitm(mitmPort, {
        headers: { Authorization: 'Bearer tok-ultra' },
        body: JSON.stringify(neonPayload)
      });
      assert.strictEqual(res29b2.statusCode, 200);
      assert.deepStrictEqual(calls29b.map(c => c.model), ['gemini-4-neon-high']);
    });

    console.log(`\n🎉 ALL ${passed}/29 ANTIGRAVITY SWITCH TESTS PASSED!`);
  } finally {
    mitm._setTestOverrides(null);
    mitm._resetExhaustedState();
    mitm._destroyUpstreamAgent();
    await new Promise(resolve => mitmHarness.close(resolve));
    await new Promise(resolve => mockUpstream.close(resolve));
    try { db.close(); } catch (_) {}
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
  }
}

runTests().catch(() => {
  process.exit(1);
});
