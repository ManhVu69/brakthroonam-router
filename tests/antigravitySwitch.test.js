const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const https = require('https');
const assert = require('assert');

// IMPORTANT: Isolate SQLite DB in a temporary directory BEFORE importing any server module
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-switch-test-'));
process.env.DATA_DIR = tmpDir;

const { getDb } = require('../server/db');
const mitm = require('../server/services/antigravityMitmService');
const { handleQuotaExhausted } = require('../server/services/antigravitySyncService');
const { evaluateAntigravityQuotaGroups } = require('../server/services/liveQuotaService');

function sqliteUtcMinutesAgo(minutes) {
  const d = new Date(Date.now() - minutes * 60 * 1000);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function seedAccounts(db, rows) {
  db.prepare("DELETE FROM provider_accounts").run();
  db.prepare("DELETE FROM usage_logs").run();
  const stmt = db.prepare(`
    INSERT INTO provider_accounts (
      id, provider, name, email, auth_type, credentials, priority, is_active,
      test_status, last_error, last_error_at, account_tier, account_tier_label
    ) VALUES (?, ?, ?, ?, 'oauth', ?, ?, ?, 'verified', ?, ?, ?, ?)
  `);

  for (const r of rows) {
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
      r.account_tier_label || 'Google AI Pro'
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
    });

    console.log(`\n🎉 ALL ${passed}/10 ANTIGRAVITY SWITCH TESTS PASSED!`);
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
