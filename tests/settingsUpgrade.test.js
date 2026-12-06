const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const http = require('http');
const https = require('https');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-settings-home-'));
const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-settings-db-'));
process.env.AI_ROUTER_HOME_DIR = tmpHome;
process.env.DATA_DIR = tmpDb;

const express = require('express');
const { getDb, getDbPath } = require('../server/db');
const { resolveServerConfig } = require('../server/index');
const apiRoutes = require('../server/routes/apiRoutes');
const proxyRoutes = require('../server/routes/proxyRoutes');
const accountService = require('../server/services/accountService');
const mitmService = require('../server/services/antigravityMitmService');

function requestJson(baseUrl, method, reqPath, body = null, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, baseUrl);
    const payload = body !== null ? JSON.stringify(body) : null;
    const headers = { ...extraHeaders };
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
  app.use('/v1', proxyRoutes);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    await testCase('Test 1 - PATCH /api/settings validates port/host and deep-merges providerStrategies', async () => {
      // Reject invalid ports & host
      const badPortLow = await requestJson(baseUrl, 'PATCH', '/api/settings', { port: 80 });
      assert.strictEqual(badPortLow.status, 400);

      const badPortHigh = await requestJson(baseUrl, 'PATCH', '/api/settings', { port: 99999 });
      assert.strictEqual(badPortHigh.status, 400);

      const badHost = await requestJson(baseUrl, 'PATCH', '/api/settings', { host: 'evil.com' });
      assert.strictEqual(badHost.status, 400);

      // Seed existing heartbeat/autoEvict429 from ProviderDrawer flow
      const seedRes = await requestJson(baseUrl, 'PATCH', '/api/settings', {
        providerStrategies: {
          gemini: {
            fallbackStrategy: 'fill-first',
            stickyLimit: 4,
            heartbeat: '60s',
            autoEvict429: false
          }
        }
      });
      assert.strictEqual(seedRes.status, 200);
      assert.strictEqual(seedRes.data.providerStrategies.gemini.fallbackStrategy, 'priority');
      assert.strictEqual(seedRes.data.providerStrategies.gemini.stickyLimit, 4);
      assert.strictEqual(seedRes.data.providerStrategies.gemini.heartbeat, '60s');
      assert.strictEqual(seedRes.data.providerStrategies.gemini.autoEvict429, false);

      // Partial update from SettingsView must NOT wipe heartbeat/autoEvict429
      const mergeRes = await requestJson(baseUrl, 'PATCH', '/api/settings', {
        port: 22129,
        host: '127.0.0.1',
        providerStrategies: {
          gemini: { fallbackStrategy: 'round-robin', stickyLimit: 5 }
        }
      });
      assert.strictEqual(mergeRes.status, 200);
      assert.strictEqual(mergeRes.data.port, 22129);
      assert.strictEqual(mergeRes.data.host, '127.0.0.1');
      assert.strictEqual(mergeRes.data.providerStrategies.gemini.fallbackStrategy, 'round-robin');
      assert.strictEqual(mergeRes.data.providerStrategies.gemini.stickyLimit, 5);
      assert.strictEqual(mergeRes.data.providerStrategies.gemini.heartbeat, '60s');
      assert.strictEqual(mergeRes.data.providerStrategies.gemini.autoEvict429, false);
    });

    await testCase('Test 2 - resolveServerConfig reads DB port/host & respects CLI overrides', async () => {
      // DB currently has port=22129, host='127.0.0.1' from Test 1
      const fromDb = resolveServerConfig();
      assert.strictEqual(fromDb.port, 22129);
      assert.strictEqual(fromDb.host, '127.0.0.1');

      const cliOverride = resolveServerConfig({ cliPort: 23456, cliHost: '0.0.0.0' });
      assert.strictEqual(cliOverride.port, 23456);
      assert.strictEqual(cliOverride.host, '0.0.0.0');

      const partialCli = resolveServerConfig({ cliPort: 24000 });
      assert.strictEqual(partialCli.port, 24000);
      assert.strictEqual(partialCli.host, '127.0.0.1');
    });

    await testCase('Test 3 - GET /api/status reports configured network & diagnostic paths', async () => {
      const statusRes = await requestJson(baseUrl, 'GET', '/api/status');
      assert.strictEqual(statusRes.status, 200);
      assert.strictEqual(statusRes.data.configuredPort, 22129);
      assert.strictEqual(statusRes.data.configuredHost, '127.0.0.1');
      assert.strictEqual(typeof statusRes.data.port, 'number');
      assert.strictEqual(typeof statusRes.data.host, 'string');
      assert.strictEqual(typeof statusRes.data.restartRequired, 'boolean');
      assert.strictEqual(statusRes.data.dbPath, getDbPath());
      assert(typeof statusRes.data.skillsDir === 'string' && statusRes.data.skillsDir.length > 0);
    });

    await testCase('Test 4 - /api/keys CRUD & checkApiKey enforcement on /v1/models', async () => {
      // List default key
      const list1 = await requestJson(baseUrl, 'GET', '/api/keys');
      assert.strictEqual(list1.status, 200);
      assert(Array.isArray(list1.data) && list1.data.length >= 1);

      // Create new key
      const created = await requestJson(baseUrl, 'POST', '/api/keys', { name: 'Test Client Key' });
      assert.strictEqual(created.status, 200);
      assert.strictEqual(created.data.name, 'Test Client Key');
      assert(created.data.key.startsWith('sk-airouter-'));
      assert.strictEqual(created.data.is_active, 1);

      // Disable auth -> open access
      await requestJson(baseUrl, 'PATCH', '/api/settings', { requireApiKey: false });
      const openRes = await requestJson(baseUrl, 'GET', '/v1/models');
      assert.strictEqual(openRes.status, 200);

      // Enable auth -> requires valid active key
      await requestJson(baseUrl, 'PATCH', '/api/settings', { requireApiKey: true });
      const noKeyRes = await requestJson(baseUrl, 'GET', '/v1/models');
      assert.strictEqual(noKeyRes.status, 401);

      const bearerRes = await requestJson(baseUrl, 'GET', '/v1/models', null, {
        Authorization: `Bearer ${created.data.key}`
      });
      assert.strictEqual(bearerRes.status, 200);

      const xKeyRes = await requestJson(baseUrl, 'GET', '/v1/models', null, {
        'x-api-key': created.data.key
      });
      assert.strictEqual(xKeyRes.status, 200);

      // Toggle key off -> rejected with 401
      const toggleOff = await requestJson(baseUrl, 'PATCH', `/api/keys/${created.data.id}/toggle`);
      assert.strictEqual(toggleOff.status, 200);
      assert.strictEqual(toggleOff.data.is_active, 0);

      const disabledKeyRes = await requestJson(baseUrl, 'GET', '/v1/models', null, {
        Authorization: `Bearer ${created.data.key}`
      });
      assert.strictEqual(disabledKeyRes.status, 401);

      // Toggle key back on -> accepted
      await requestJson(baseUrl, 'PATCH', `/api/keys/${created.data.id}/toggle`);
      const reenabledRes = await requestJson(baseUrl, 'GET', '/v1/models', null, {
        Authorization: `Bearer ${created.data.key}`
      });
      assert.strictEqual(reenabledRes.status, 200);

      // Delete key -> removed & rejected
      const delRes = await requestJson(baseUrl, 'DELETE', `/api/keys/${created.data.id}`);
      assert.strictEqual(delRes.status, 200);
      const afterDelRes = await requestJson(baseUrl, 'GET', '/v1/models', null, {
        Authorization: `Bearer ${created.data.key}`
      });
      assert.strictEqual(afterDelRes.status, 401);

      await requestJson(baseUrl, 'PATCH', '/api/settings', { requireApiKey: false });
    });

    await testCase('Test 5 - accountService routing strategies (priority, round-robin + stickyLimit, least-quota, verified model)', async () => {
      mitmService._resetExhaustedState();
      db.prepare('DELETE FROM provider_accounts').run();

      const verifiedProbes = JSON.stringify([{ modelId: 'gemini-4-hydrogen-high', statusCode: 200 }]);
      const disabledProbes = JSON.stringify([{ modelId: 'gemini-4-hydrogen-high', statusCode: 403, entitlement: 'disabled' }]);

      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, api_key, priority, is_active, quotas, probed_models, consecutive_uses)
        VALUES
          ('acc_a', 'gemini', 'A', 'a@example.com', 'api_key', 'ka', 1, 1, ?, ?, 0),
          ('acc_b', 'gemini', 'B', 'b@example.com', 'api_key', 'kb', 2, 1, ?, ?, 0),
          ('acc_c', 'gemini', 'C', 'c@example.com', 'api_key', 'kc', 1, 1, ?, ?, 0)
      `).run(
        JSON.stringify([{ name: '5h', remainingPercentage: 30 }]), verifiedProbes,
        JSON.stringify([{ name: '5h', remainingPercentage: 95 }]), verifiedProbes,
        JSON.stringify([{ name: '5h', remainingPercentage: 100 }]), disabledProbes
      );

      // 5A. Priority strategy: verified bucket first (A prio 1 < B prio 2), disabled C last even though prio 1 & quota 100%
      await requestJson(baseUrl, 'PATCH', '/api/settings', {
        providerStrategies: { gemini: { fallbackStrategy: 'priority', stickyLimit: 2 } }
      });
      const prioOrder = accountService.getActiveAccountsForProvider('gemini', 'gemini-4-hydrogen-high');
      assert.deepStrictEqual(prioOrder.map((x) => x.id), ['acc_a', 'acc_b', 'acc_c']);

      // 5B. Least-quota strategy: verified B (95%) > verified A (30%), disabled C remains last
      await requestJson(baseUrl, 'PATCH', '/api/settings', {
        providerStrategies: { gemini: { fallbackStrategy: 'least-quota', stickyLimit: 2 } }
      });
      const quotaOrder = accountService.getActiveAccountsForProvider('gemini', 'gemini-4-hydrogen-high');
      assert.deepStrictEqual(quotaOrder.map((x) => x.id), ['acc_b', 'acc_a', 'acc_c']);

      // 5C. Round-robin with stickyLimit = 2 across 5 rapid synchronous calls (verified bucket: A and B)
      await requestJson(baseUrl, 'PATCH', '/api/settings', {
        providerStrategies: { gemini: { fallbackStrategy: 'round-robin', stickyLimit: 2 } }
      });

      const picks = [];
      for (let i = 0; i < 5; i++) {
        const list = accountService.getActiveAccountsForProvider('gemini', 'gemini-4-hydrogen-high');
        assert.strictEqual(list[2].id, 'acc_c', 'Disabled probed account must stay behind verified accounts');
        picks.push(list[0].id);
        accountService.recordAccountSuccess(list[0].id);
      }
      assert.deepStrictEqual(picks, ['acc_a', 'acc_a', 'acc_b', 'acc_b', 'acc_a']);
    });

    await testCase('Test 6 - Antigravity MITM honors Điều phối strategy (round-robin + stickyLimit & least-quota)', async () => {
      mitmService._resetExhaustedState();
      const certs = mitmService.generateCertificates();
      let upstreamHandler = null;

      const mockUpstream = https.createServer({
        key: certs.domainKey,
        cert: `${certs.domainCrt}\n${certs.caCrt}`
      }, (req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const rawBuf = Buffer.concat(chunks);
          if (upstreamHandler) {
            upstreamHandler(req, res, rawBuf);
          } else {
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            res.end('data: {"ok":true}\n\n');
          }
        });
      });
      await new Promise((resolve) => mockUpstream.listen(0, '127.0.0.1', resolve));
      const upstreamPort = mockUpstream.address().port;

      const mitmHarness = https.createServer({
        key: certs.domainKey,
        cert: `${certs.domainCrt}\n${certs.caCrt}`
      }, (clientReq, clientRes) => {
        const hostHeader = (clientReq.headers.host || 'daily-cloudcode-pa.googleapis.com').split(':')[0];
        const isInference = mitmService.isAntigravityInferenceUrl(clientReq.url);
        const chunks = [];
        clientReq.on('data', (c) => chunks.push(c));
        clientReq.on('end', () => {
          mitmService.handleUpstreamProxy(clientReq, clientRes, hostHeader, Buffer.concat(chunks), isInference).catch((err) => {
            if (!clientRes.headersSent) {
              clientRes.writeHead(502, { 'Content-Type': 'application/json' });
              clientRes.end(JSON.stringify({ error: { code: 502, message: err.message } }));
            }
          });
        });
      });
      await new Promise((resolve) => mitmHarness.listen(0, '127.0.0.1', resolve));
      const mitmPort = mitmHarness.address().port;

      const sendMitmReq = (token) => new Promise((resolve, reject) => {
        const req = https.request({
          hostname: '127.0.0.1',
          port: mitmPort,
          path: '/v1internal:streamGenerateContent?alt=sse',
          method: 'POST',
          headers: {
            Host: 'daily-cloudcode-pa.googleapis.com',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          rejectUnauthorized: false
        }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ statusCode: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('error', reject);
        req.write(JSON.stringify({ project: 'proj-a', model: 'gemini-3-flash', request: { contents: [] } }));
        req.end();
      });

      const futureExp = Date.now() + 3600 * 1000;
      mitmService._setTestOverrides({
        resolveGoogleIp: async () => '127.0.0.1',
        upstreamPort,
        readAntigravityCurrentUsername: () => 'acc-a@example.com'
      });

      try {
        db.prepare('DELETE FROM provider_accounts').run();
        db.prepare(`
          INSERT INTO provider_accounts (
            id, provider, name, email, auth_type, credentials, priority, is_active, quotas, test_status, consecutive_uses
          ) VALUES (?, 'gemini', ?, ?, 'oauth', ?, ?, 1, ?, 'verified', 0)
        `).run(
          'mitm_a', 'acc-a', 'acc-a@example.com',
          JSON.stringify({ accessToken: 'tok-a', refreshToken: 'rf-a', projectId: 'proj-a', expiresAt: futureExp }),
          1,
          JSON.stringify([{ name: '5h', remainingPercentage: 25 }])
        );
        db.prepare(`
          INSERT INTO provider_accounts (
            id, provider, name, email, auth_type, credentials, priority, is_active, quotas, test_status, consecutive_uses
          ) VALUES (?, 'gemini', ?, ?, 'oauth', ?, ?, 1, ?, 'verified', 0)
        `).run(
          'mitm_b', 'acc-b', 'acc-b@example.com',
          JSON.stringify({ accessToken: 'tok-b', refreshToken: 'rf-b', projectId: 'proj-b', expiresAt: futureExp }),
          2,
          JSON.stringify([{ name: '5h', remainingPercentage: 90 }])
        );

        // 6A. Round-Robin with stickyLimit = 2 across 5 MITM requests
        await requestJson(baseUrl, 'PATCH', '/api/settings', {
          mitmRespectRouterPriority: true,
          providerStrategies: { gemini: { fallbackStrategy: 'round-robin', stickyLimit: 2 } }
        });

        const mitmStatusRr = mitmService.getMitmStatus();
        assert.strictEqual(mitmStatusRr.routingStrategy, 'round-robin');
        assert.strictEqual(mitmStatusRr.stickyLimit, 2);

        const authHistory = [];
        upstreamHandler = (req, res) => {
          authHistory.push(req.headers.authorization);
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.end('data: {"candidates":[]}\n\n');
        };

        for (let i = 0; i < 5; i++) {
          const r = await sendMitmReq('tok-a');
          assert.strictEqual(r.statusCode, 200);
        }
        assert.deepStrictEqual(authHistory, [
          'Bearer tok-a',
          'Bearer tok-a',
          'Bearer tok-b',
          'Bearer tok-b',
          'Bearer tok-a'
        ]);

        // 6B. Least-Quota picks acc-b (90%) over acc-a (25%)
        await requestJson(baseUrl, 'PATCH', '/api/settings', {
          mitmRespectRouterPriority: true,
          providerStrategies: { gemini: { fallbackStrategy: 'least-quota', stickyLimit: 2 } }
        });
        const mitmStatusLq = mitmService.getMitmStatus();
        assert.strictEqual(mitmStatusLq.routingStrategy, 'least-quota');

        let seenQuotaAuth = null;
        upstreamHandler = (req, res) => {
          seenQuotaAuth = req.headers.authorization;
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.end('data: {"candidates":[]}\n\n');
        };
        const rLq = await sendMitmReq('tok-a');
        assert.strictEqual(rLq.statusCode, 200);
        assert.strictEqual(seenQuotaAuth, 'Bearer tok-b');
      } finally {
        mitmService._setTestOverrides(null);
        mitmService._resetExhaustedState();
        mitmService._destroyUpstreamAgent();
        await new Promise((resolve) => mitmHarness.close(resolve));
        await new Promise((resolve) => mockUpstream.close(resolve));
      }
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  if (process.exitCode) {
    process.exit(1);
  }
  console.log(`\n🎉 ALL ${passed}/6 SETTINGS UPGRADE TESTS PASSED!`);
}

runTests().finally(() => {
  try { getDb().close(); } catch {}
  try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(tmpDb, { recursive: true, force: true }); } catch {}
});
