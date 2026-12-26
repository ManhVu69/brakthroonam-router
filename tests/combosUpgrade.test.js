const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const http = require('http');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-upgrade-home-'));
const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-upgrade-db-'));
process.env.AI_ROUTER_HOME_DIR = tmpHome;
process.env.DATA_DIR = tmpDb;

const express = require('express');
const { getDb } = require('../server/db');
const skillSync = require('../server/services/skillSyncService');
const comboService = require('../server/services/comboService');
const accountService = require('../server/services/accountService');
const upstreamAdapter = require('../server/services/upstreamAdapter');
const providerService = require('../server/services/providerService');
const mitm = require('../server/services/antigravityMitmService');
const apiRoutes = require('../server/routes/apiRoutes');
const proxyRoutes = require('../server/routes/proxyRoutes');

function requestHttp(baseUrl, method, reqPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, baseUrl);
    const payload = body !== null ? JSON.stringify(body) : null;
    const reqHeaders = { ...headers };
    if (payload) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request(url, { method, headers: reqHeaders }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        let parsed = raw;
        try {
          parsed = raw ? JSON.parse(raw) : null;
        } catch {}
        resolve({ status: res.statusCode, headers: res.headers, data: parsed, raw });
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

  // Local mock upstream HTTP server + hanging server for timeout test
  let mockUpstreamHandler = null;
  const mockUpstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let json = {};
      try { json = rawBody ? JSON.parse(rawBody) : {}; } catch {}
      if (mockUpstreamHandler) {
        mockUpstreamHandler(req, res, json);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      }
    });
  });
  await new Promise((resolve) => mockUpstream.listen(0, '127.0.0.1', resolve));
  const mockPort = mockUpstream.address().port;

  const openSockets = new Set();
  const hangServer = http.createServer((req, res) => {
    openSockets.add(res.socket);
    res.socket.on('close', () => openSockets.delete(res.socket));
    // Intentionally never respond to test request timeout
  });
  await new Promise((resolve) => hangServer.listen(0, '127.0.0.1', resolve));
  const hangPort = hangServer.address().port;

  try {
    await testCase('Test 1 - Combo validation & duplicate overwrite protection', async () => {
      const badName = await requestHttp(baseUrl, 'POST', '/api/combos', {
        name: 'invalid combo name',
        models: ['gpt-4o']
      });
      assert.strictEqual(badName.status, 400);

      const emptyModels = await requestHttp(baseUrl, 'POST', '/api/combos', {
        name: 'valid-empty-models',
        models: []
      });
      assert.strictEqual(emptyModels.status, 400);

      const created = await requestHttp(baseUrl, 'POST', '/api/combos', {
        name: 'combo-dup-check',
        models: ['gpt-4o', 'gemini-2.5-flash']
      });
      assert.strictEqual(created.status, 200);

      const dupBlocked = await requestHttp(baseUrl, 'POST', '/api/combos', {
        name: 'combo-dup-check',
        models: ['o3-mini']
      });
      assert.strictEqual(dupBlocked.status, 409);
      assert.strictEqual(dupBlocked.data.code, 'COMBO_EXISTS');

      const dupOverwritten = await requestHttp(baseUrl, 'POST', '/api/combos', {
        name: 'combo-dup-check',
        models: ['o3-mini'],
        overwrite: true
      });
      assert.strictEqual(dupOverwritten.status, 200);
      assert.deepStrictEqual(dupOverwritten.data.models, ['o3-mini']);

      comboService.deleteCombo(created.data.id);
    });

    await testCase('Test 2 - Strategy engine (fallback, round-robin, weighted)', () => {
      comboService._resetStrategyState();

      const fb = comboService.orderComboModels({
        name: 's-fb',
        strategy: 'fallback',
        models: ['m1', 'm2', 'm3']
      });
      assert.deepStrictEqual(fb, ['m1', 'm2', 'm3']);

      const rr1 = comboService.orderComboModels({ name: 's-rr', strategy: 'round-robin', models: ['m1', 'm2', 'm3'] });
      const rr2 = comboService.orderComboModels({ name: 's-rr', strategy: 'round-robin', models: ['m1', 'm2', 'm3'] });
      const rr3 = comboService.orderComboModels({ name: 's-rr', strategy: 'round-robin', models: ['m1', 'm2', 'm3'] });
      assert.deepStrictEqual(rr1, ['m1', 'm2', 'm3']);
      assert.deepStrictEqual(rr2, ['m2', 'm3', 'm1']);
      assert.deepStrictEqual(rr3, ['m3', 'm1', 'm2']);

      const wLow = comboService.orderComboModels(
        { name: 's-w', strategy: 'weighted', models: ['m1', 'm2', 'm3'], weights: { m1: 10, m2: 60, m3: 30 } },
        { randomFn: () => 0.05 }
      );
      assert.strictEqual(wLow[0], 'm1');
      assert.deepStrictEqual(wLow.slice(1), ['m2', 'm3']);

      const wMid = comboService.orderComboModels(
        { name: 's-w', strategy: 'weighted', models: ['m1', 'm2', 'm3'], weights: { m1: 10, m2: 60, m3: 30 } },
        { randomFn: () => 0.4 }
      );
      assert.strictEqual(wMid[0], 'm2');
      assert.deepStrictEqual(wMid.slice(1), ['m3', 'm1']);
    });

    await testCase('Test 3 - Bidirectional 2-way sync & Skill model propagation', async () => {
      skillSync.syncSkills('antigravity');
      const paths = skillSync.getTargetPaths();

      // Edit combo-plan via Tab 1 API -> updates combos.json & /planning SKILL.md
      const planCombo = comboService.getComboByName('combo-plan');
      assert(planCombo, 'combo-plan should exist');
      const patchRes = await requestHttp(baseUrl, 'PATCH', `/api/combos/${planCombo.id}`, {
        models: ['o3-mini', 'gemini-3.8-flash-high'],
        strategy: 'round-robin',
        weights: { 'o3-mini': 70, 'gemini-3.8-flash-high': 30 },
        is_active: 0
      });
      assert.strictEqual(patchRes.status, 200);

      const rolesAfterPatch = await requestHttp(baseUrl, 'GET', '/api/agent-roles');
      assert.strictEqual(rolesAfterPatch.status, 200);
      assert.strictEqual(rolesAfterPatch.data.planner.primaryModel, 'o3-mini');
      assert.deepStrictEqual(rolesAfterPatch.data.planner.fallbackChain, ['gemini-3.8-flash-high']);

      const planningSkill = fs.readFileSync(path.join(paths.antigravity, 'planning', 'SKILL.md'), 'utf8');
      assert(planningSkill.includes('`o3-mini`'), 'planning SKILL.md should reflect updated combo-plan primary');

      // Update ask role via Tab 2 PUT /api/agent-roles -> preserves combo-plan is_active=0, strategy, weights AND updates ask SKILL.md
      const updatedPayload = {
        ...rolesAfterPatch.data,
        ask: {
          ...rolesAfterPatch.data.ask,
          primaryModel: 'gpt-4o',
          fallbackChain: ['gemini-3.8-flash-high']
        }
      };
      const putRes = await requestHttp(baseUrl, 'PUT', '/api/agent-roles', updatedPayload);
      assert.strictEqual(putRes.status, 200);

      const preservedPlan = comboService.getComboByName('combo-plan');
      assert.strictEqual(preservedPlan.is_active, 0, 'combo-plan is_active=0 must be preserved across PUT /api/agent-roles');
      assert.strictEqual(preservedPlan.strategy, 'round-robin', 'combo-plan strategy must be preserved');
      assert.strictEqual(preservedPlan.weights['o3-mini'], 70, 'combo-plan weights must be preserved');

      const askCombo = comboService.getComboByName('combo-ask');
      assert.strictEqual(askCombo.models[0], 'gpt-4o');

      const askSkill = fs.readFileSync(path.join(paths.antigravity, 'ask', 'SKILL.md'), 'utf8');
      assert(askSkill.includes('`gpt-4o`'), 'ask SKILL.md must reflect updated ask.primaryModel without being shadowed');

      // Restore combo-plan active for subsequent tests
      comboService.updateCombo(preservedPlan.id, { is_active: 1, strategy: 'fallback' });
    });

    await testCase('Test 4 - Account rotation skips exhausted & prioritizes verified probes', () => {
      db.prepare("DELETE FROM provider_accounts").run();
      mitm._resetExhaustedState();

      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, api_key, priority, is_active, probed_models)
        VALUES
          ('acc_exh', 'gemini', 'exh', 'exh@example.com', 'api_key', 'k1', 1, 1, ?),
          ('acc_dis', 'gemini', 'dis', 'dis@example.com', 'api_key', 'k2', 2, 1, ?),
          ('acc_ok',  'gemini', 'ok',  'ok@example.com',  'api_key', 'k3', 3, 1, ?)
      `).run(
        JSON.stringify([{ modelId: 'gemini-3.8-flash-high', statusCode: 200 }]),
        JSON.stringify([{ modelId: 'gemini-3.8-flash-high', statusCode: 403, entitlement: 'disabled' }]),
        JSON.stringify([{ modelId: 'gemini-3.8-flash-high', statusCode: 200 }])
      );

      mitm.markAccountExhausted('exh@example.com', 60000, 'test_429');

      const active = accountService.getActiveAccountsForProvider('gemini', 'gemini-3.8-flash-high');
      assert.strictEqual(active.length, 2);
      assert.strictEqual(active[0].id, 'acc_ok', 'Verified 200 account must rank before disabled-probe account');
      assert.strictEqual(active[1].id, 'acc_dis');

      // When all remaining accounts were recently demoted to priority >= 90, returns empty []
      db.prepare("UPDATE provider_accounts SET priority = 99, last_error_at = CURRENT_TIMESTAMP WHERE id IN ('acc_ok', 'acc_dis')").run();
      const noneHealthy = accountService.getActiveAccountsForProvider('gemini', 'gemini-3.8-flash-high');
      assert.strictEqual(noneHealthy.length, 0);

      mitm._resetExhaustedState();
    });

    await testCase('Test 5 - upstreamAdapter: OAuth alias preservation, timeout, and Claude API-key header', async () => {
      const oauthHigh = upstreamAdapter.resolveGeminiUpstreamModel('gemini-4-hydrogen-high', true);
      assert.strictEqual(oauthHigh.upstreamModel, 'gemini-4-hydrogen-high');
      const oauthLow = upstreamAdapter.resolveGeminiUpstreamModel('gemini-4-hydrogen-low', true);
      assert.strictEqual(oauthLow.upstreamModel, 'gemini-4-hydrogen-low');
      const legacyHigh = upstreamAdapter.resolveGeminiUpstreamModel('gemini-3.8-flash-high', true);
      assert.strictEqual(legacyHigh.upstreamModel, 'gemini-4-hydrogen-high');
      const legacyBase = upstreamAdapter.resolveGeminiUpstreamModel('gemini-3.8-flash', true);
      assert.strictEqual(legacyBase.upstreamModel, 'gemini-3-flash');
      const legacyArgon = upstreamAdapter.resolveGeminiUpstreamModel('gemini-4-argon', true);
      assert.strictEqual(legacyArgon.upstreamModel, 'gemini-4-neon-high');

      const apiKeyHigh = upstreamAdapter.resolveGeminiUpstreamModel('gemini-4-hydrogen-high', false);
      assert.strictEqual(apiKeyHigh.upstreamModel, 'gemini-4-hydrogen');
      assert.strictEqual(apiKeyHigh.thinkingBudget, 64000);

      await assert.rejects(
        () => upstreamAdapter.makeRequest(`http://127.0.0.1:${hangPort}/hang`, { method: 'POST', timeoutMs: 120 }, { ping: 1 }),
        (err) => err.code === 'ETIMEDOUT' && err.status === 504
      );

      let seenAuthHeader = null;
      let seenXApiKey = null;
      let upstreamHits = 0;
      upstreamAdapter._setTestOverrides({
        urlRewriter: () => `http://127.0.0.1:${mockPort}/v1/messages`
      });
      mockUpstreamHandler = (req, res) => {
        upstreamHits++;
        seenAuthHeader = req.headers.authorization || null;
        seenXApiKey = req.headers['x-api-key'] || null;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text: 'claude api key ok' }],
          usage: { input_tokens: 5, output_tokens: 3 }
        }));
      };

      // Claude.ai OAuth tokens are not usable by third-party apps: rejected before any upstream call
      await assert.rejects(
        () => upstreamAdapter.callClaude(
          {
            id: 'acc_cl_oauth',
            provider: 'claude',
            auth_type: 'oauth',
            credentials: JSON.stringify({ accessToken: 'claude-oauth-tok-xyz', expiresAt: Date.now() + 3600000 })
          },
          'claude-3-7-sonnet',
          { messages: [{ role: 'user', content: 'hi' }], stream: false },
          null,
          { outputFormat: 'openai', captureOnly: true }
        ),
        (err) => err.status === 401 && err.code === 'CLAUDE_OAUTH_UNSUPPORTED'
      );
      assert.strictEqual(upstreamHits, 0);

      const claudeRes = await upstreamAdapter.callClaude(
        { id: 'acc_cl_key', provider: 'claude', auth_type: 'api_key', api_key: 'sk-ant-api03-test-key' },
        'claude-3-7-sonnet',
        { messages: [{ role: 'user', content: 'hi' }], stream: false },
        null,
        { outputFormat: 'openai', captureOnly: true }
      );
      assert.strictEqual(seenXApiKey, 'sk-ant-api03-test-key');
      assert.strictEqual(seenAuthHeader, null);
      assert.strictEqual(claudeRes.replyText, 'claude api key ok');
      upstreamAdapter._setTestOverrides(null);
    });

    await testCase('Test 6 - proxyRoutes: fail-fast 400, fallback 500, combo-ask advisor log, & /v1/messages', async () => {
      db.prepare("DELETE FROM provider_accounts").run();
      db.prepare("DELETE FROM usage_logs").run();
      mitm._resetExhaustedState();

      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, api_key, base_url, priority, is_active)
        VALUES
          ('acc_cx', 'codex', 'codex-test', 'cx@example.com', 'api_key', 'sk-cx', ?, 1, 1),
          ('acc_gm', 'gemini', 'gemini-test', 'gm@example.com', 'api_key', 'gm-key', NULL, 1, 1)
      `).run(`http://127.0.0.1:${mockPort}/v1`);

      upstreamAdapter._setTestOverrides({
        urlRewriter: (urlStr) => {
          const u = new URL(urlStr);
          return `http://127.0.0.1:${mockPort}${u.pathname}${u.search}`;
        }
      });

      comboService.createCombo({
        name: 'combo-ask',
        strategy: 'fallback',
        models: ['gpt-4o', 'gemini-3.8-flash-high'],
        is_active: 1
      });

      // 6a. Non-retriable 400 fails fast after 1 upstream call (no Model #2 fallback)
      let upstreamCallCount = 0;
      mockUpstreamHandler = (req, res) => {
        upstreamCallCount++;
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Invalid JSON schema in tool definition' } }));
      };
      const failFastRes = await requestHttp(baseUrl, 'POST', '/v1/chat/completions', {
        model: 'combo-ask',
        messages: [{ role: 'user', content: 'hi' }]
      });
      assert.strictEqual(failFastRes.status, 400);
      assert.strictEqual(upstreamCallCount, 1, 'Non-retriable 400 should not cascade to Model #2');

      // 6b. 500 on gpt-4o cascades to gemini-3.8-flash-high and logs agent_role='advisor'
      const seenModels = [];
      mockUpstreamHandler = (req, res, json) => {
        if (req.url.includes('/chat/completions')) {
          seenModels.push(json.model);
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Upstream 500 error' } }));
          return;
        }
        seenModels.push('gemini-upstream');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Advisor fallback ok' }] } }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 }
        }));
      };
      const advisorRes = await requestHttp(baseUrl, 'POST', '/v1/chat/completions', {
        model: 'combo-ask',
        messages: [{ role: 'user', content: 'review design' }]
      });
      assert.strictEqual(advisorRes.status, 200);
      assert.strictEqual(advisorRes.headers['x-ai-router-model'], 'gemini-3.8-flash-high');
      assert.strictEqual(advisorRes.headers['x-ai-router-strategy'], 'fallback');
      assert.deepStrictEqual(seenModels, ['gpt-4o', 'gemini-upstream']);

      const lastLog = db.prepare("SELECT * FROM usage_logs ORDER BY id DESC LIMIT 1").get();
      assert.strictEqual(lastLog.agent_role, 'advisor');

      // 6c. Enable requireApiKey + test POST /v1/messages (x-api-key auth, no duplicated system prompt, JSON + SSE)
      db.prepare("DELETE FROM api_keys").run();
      db.prepare("INSERT INTO api_keys (id, name, key, is_active) VALUES ('k_anth', 'Anthropic', 'sk-test-anth', 1)").run();
      const cfgRow = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
      const cfg = JSON.parse(cfgRow.value);
      db.prepare("UPDATE settings SET value = ? WHERE key = 'app_config'").run(JSON.stringify({ ...cfg, requireApiKey: true }));

      let capturedGeminiPayload = null;
      mockUpstreamHandler = (req, res, json) => {
        if (req.url.includes('streamGenerateContent')) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Hello ' }] } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Claude!' }] } }],
            usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 4 }
          })}\n\n`);
          res.end();
          return;
        }
        capturedGeminiPayload = json;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Anthropic JSON ok' }] } }],
          usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 4 }
        }));
      };

      comboService.createCombo({
        name: 'combo-anth-test',
        strategy: 'fallback',
        models: ['gemini-2.5-flash'],
        is_active: 1
      });

      const anthUnauth = await requestHttp(baseUrl, 'POST', '/v1/messages', {
        model: 'combo-anth-test',
        messages: [{ role: 'user', content: 'hi' }]
      });
      assert.strictEqual(anthUnauth.status, 401);

      const anthJson = await requestHttp(
        baseUrl,
        'POST',
        '/v1/messages',
        {
          model: 'combo-anth-test',
          system: 'Be concise.',
          max_tokens: 64,
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Ping' }] }]
        },
        { 'x-api-key': 'sk-test-anth' }
      );
      assert.strictEqual(anthJson.status, 200);
      assert.strictEqual(anthJson.data.type, 'message');
      assert.strictEqual(anthJson.data.role, 'assistant');
      assert.strictEqual(anthJson.data.content[0].text, 'Anthropic JSON ok');
      assert.strictEqual(
        capturedGeminiPayload.systemInstruction.parts[0].text,
        'Be concise.',
        'System prompt must NOT be duplicated'
      );

      const anthSse = await requestHttp(
        baseUrl,
        'POST',
        '/v1/messages',
        {
          model: 'combo-anth-test',
          stream: true,
          messages: [{ role: 'user', content: 'Stream ping' }]
        },
        { 'x-api-key': 'sk-test-anth' }
      );
      assert.strictEqual(anthSse.status, 200);
      assert(anthSse.raw.includes('event: message_start'), 'SSE must contain message_start');
      assert(anthSse.raw.includes('event: content_block_delta'), 'SSE must contain content_block_delta');
      assert(anthSse.raw.includes('Hello '), 'SSE must contain streamed text chunk');
      assert(anthSse.raw.includes('event: message_stop'), 'SSE must contain message_stop');

      // Reset requireApiKey back to false
      db.prepare("UPDATE settings SET value = ? WHERE key = 'app_config'").run(JSON.stringify({ ...cfg, requireApiKey: false }));
      upstreamAdapter._setTestOverrides(null);
    });

    await testCase('Test 7 - POST /api/combos/:id/test dry-run & live diagnostics', async () => {
      const combo = comboService.createCombo({
        name: 'combo-diag-test',
        strategy: 'fallback',
        models: ['gpt-4o', 'gemini-2.5-flash'],
        is_active: 1
      });

      const dryRes = await requestHttp(baseUrl, 'POST', `/api/combos/${combo.id}/test`, { mode: 'dry-run' });
      assert.strictEqual(dryRes.status, 200);
      assert.strictEqual(dryRes.data.ok, true);
      assert.strictEqual(dryRes.data.mode, 'dry-run');
      assert.strictEqual(dryRes.data.chainAudit.length, 2);

      upstreamAdapter._setTestOverrides({
        urlRewriter: (urlStr) => {
          const u = new URL(urlStr);
          return `http://127.0.0.1:${mockPort}${u.pathname}${u.search}`;
        }
      });
      mockUpstreamHandler = (req, res) => {
        if (req.url.includes('/chat/completions')) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Overloaded' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'OK' }] } }],
          usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 1 }
        }));
      };

      const liveRes = await requestHttp(baseUrl, 'POST', `/api/combos/${combo.id}/test`, { mode: 'live' });
      assert.strictEqual(liveRes.status, 200);
      assert.strictEqual(liveRes.data.ok, true);
      assert.strictEqual(liveRes.data.mode, 'live');
      assert.strictEqual(liveRes.data.selectedModel, 'gemini-2.5-flash');
      assert.strictEqual(liveRes.data.attempts.length, 2);
      assert.strictEqual(liveRes.data.attempts[0].ok, false);
      assert.strictEqual(liveRes.data.attempts[1].ok, true);

      upstreamAdapter._setTestOverrides(null);
      comboService.deleteCombo(combo.id);
    });

    await testCase('Test 8 - antigravityMitmService honors active mitmFallbackCombo', () => {
      const mitmCombo = comboService.createCombo({
        name: 'combo-mitm-custom',
        strategy: 'fallback',
        models: ['gemini-4-neon', 'gemini-4-hydrogen-low', 'gemini-2.5-pro'],
        is_active: 1
      });

      const cfgRow = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
      const cfg = JSON.parse(cfgRow.value);
      db.prepare("UPDATE settings SET value = ? WHERE key = 'app_config'").run(
        JSON.stringify({ ...cfg, mitmFallbackCombo: 'combo-mitm-custom' })
      );

      const proAcc = {
        id: 'pro_1',
        email: 'pro@example.com',
        account_tier: 'pro',
        probed_models: JSON.stringify([
          { modelId: 'gemini-4-hydrogen-low', statusCode: 200 },
          { modelId: 'gemini-4-hydrogen-high', statusCode: 200 }
        ])
      };

      const selected = mitm.resolveSmartDowngradeModel('gemini-4-neon', proAcc);
      assert.strictEqual(selected.model, 'gemini-4-hydrogen-low');
      assert.strictEqual(selected.isDowngraded, true);

      // Disabling combo reverts back to default downgrade hierarchy
      comboService.toggleCombo(mitmCombo.id, 0);
      const fallbackDefault = mitm.resolveSmartDowngradeModel('gemini-4-neon', proAcc);
      assert.strictEqual(fallbackDefault.model, 'gemini-4-hydrogen-high');

      db.prepare("UPDATE settings SET value = ? WHERE key = 'app_config'").run(
        JSON.stringify({ ...cfg, mitmFallbackCombo: '' })
      );
      comboService.deleteCombo(mitmCombo.id);
    });

    await testCase('Test 9 - GET /api/combos/recommend filters junk, diversifies families, & ranks per purpose', async () => {
      db.prepare("DELETE FROM provider_accounts").run();
      mitm._resetExhaustedState();

      const ultraProbed = [
        { modelId: 'claude-opus-5-5-high', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'claude-opus-5-5-medium', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'claude-sonnet-5-5-high', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'claude-sonnet-5-5-medium', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'claude-opus-5-5-disabled', statusCode: 403, entitlement: 'disabled' },
        { modelId: 'claude-opus-4.6', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-4-hydrogen-high', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-3.1-flash-image', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'chat_20706', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-4-hydrogen-sonar', statusCode: 200, isInternal: true },
        { modelId: 'gemini-2.5-flash', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-3-flash', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-3.5-flash-lite', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-3.1-flash-lite', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-2.5-flash-lite', statusCode: 200, entitlement: 'enabled' }
      ];
      const freeProbed1 = [
        { modelId: 'gemini-2.5-flash', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-3-flash', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-3.5-flash-lite', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-3.1-flash-lite', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-2.5-flash-lite', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-4-hydrogen-medium', statusCode: 200, entitlement: 'enabled' }
      ];
      const freeProbed2 = [
        { modelId: 'gemini-2.5-flash', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-3-flash', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-3.5-flash-lite', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-3.1-flash-lite', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-2.5-flash-lite', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-4-hydrogen-medium', statusCode: 200, entitlement: 'enabled' }
      ];
      const codexProbed = [
        { modelId: 'gpt-6.2-sol-wm', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gpt-6.2-astra-wm', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gpt-6-mini', statusCode: 200, entitlement: 'enabled' }
      ];

      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, api_key, priority, is_active, probed_models)
        VALUES
          ('acc_gm_ultra', 'gemini', 'ultra', 'ultra@example.com', 'api_key', 'k1', 1, 1, ?),
          ('acc_gm_free1', 'gemini', 'free1', 'free1@example.com', 'api_key', 'k2', 2, 1, ?),
          ('acc_gm_free2', 'gemini', 'free2', 'free2@example.com', 'api_key', 'k3', 2, 1, ?),
          ('acc_cx_1', 'codex', 'cx1', 'cx1@example.com', 'api_key', 'k4', 1, 1, ?)
      `).run(
        JSON.stringify(ultraProbed),
        JSON.stringify(freeProbed1),
        JSON.stringify(freeProbed2),
        JSON.stringify(codexProbed)
      );

      const assertNoJunkAndDiverseFamilies = (models, label) => {
        assert(models.length >= 4, `${label}: expected at least 4 recommended models`);
        const fams = new Set();
        for (const m of models) {
          assert(!/disabled$/i.test(m), `${label}: must exclude disabled model ${m}`);
          assert(!/image/i.test(m), `${label}: must exclude image model ${m}`);
          assert(!/^chat_/i.test(m), `${label}: must exclude chat_* model ${m}`);
          assert(!/sonar/i.test(m), `${label}: must exclude internal sonar model ${m}`);
          assert(!/4\.6/i.test(m), `${label}: must exclude retired 4.6 model ${m}`);
          const fam = comboService.extractModelFamily(m);
          assert(!fams.has(fam), `${label}: duplicate model family ${fam} (${m}) in [${models.join(', ')}]`);
          fams.add(fam);
        }
      };

      const reasoningRes = await requestHttp(baseUrl, 'GET', '/api/combos/recommend?purpose=reasoning&limit=5');
      assert.strictEqual(reasoningRes.status, 200);
      assertNoJunkAndDiverseFamilies(reasoningRes.data.models, 'reasoning');
      assert.strictEqual(reasoningRes.data.models[0], 'claude-opus-5-5-high');

      const codingRes = await requestHttp(baseUrl, 'GET', '/api/combos/recommend?purpose=coding&limit=5');
      assert.strictEqual(codingRes.status, 200);
      assertNoJunkAndDiverseFamilies(codingRes.data.models, 'coding');
      assert(
        codingRes.data.models.includes('claude-sonnet-5-5-high'),
        `coding must prefer claude-sonnet-5-5-high over -medium, got [${codingRes.data.models.join(', ')}]`
      );

      const fastRes = await requestHttp(baseUrl, 'GET', '/api/combos/recommend?purpose=fast&limit=5');
      assert.strictEqual(fastRes.status, 200);
      assertNoJunkAndDiverseFamilies(fastRes.data.models, 'fast');
      assert(
        !/lite/i.test(fastRes.data.models[0]),
        `fast #1 should pick smart multi-acc model (not flash-lite), got ${fastRes.data.models[0]}`
      );
      const liteCount = fastRes.data.models.filter((m) => /lite/i.test(m)).length;
      assert(liteCount <= 1, `fast must cap flash-lite to at most 1 variant, got ${liteCount}: [${fastRes.data.models.join(', ')}]`);
      assert(
        fastRes.data.reasons[0].readyAccounts >= 2,
        `fast #1 should have >=2 ready accounts, got ${fastRes.data.models[0]} (${fastRes.data.reasons[0].readyAccounts} accs)`
      );
      assert(!/opus|astra/i.test(fastRes.data.models[0]), `fast #1 should not be heavy opus/astra: ${fastRes.data.models[0]}`);
      assert(typeof fastRes.data.reasons[0].tag === 'string' && fastRes.data.reasons[0].tag.includes('acc'), 'recommend must include human-readable tag');
      assert(fastRes.data.poolStats.totalAccountHops > 0, 'recommend must include poolStats.totalAccountHops');

      const idx3Flash = fastRes.data.models.indexOf('gemini-3-flash');
      const idxLite = fastRes.data.models.findIndex((m) => /lite/i.test(m));
      assert(
        idx3Flash !== -1 && (idxLite === -1 || idx3Flash < idxLite),
        `fast must rank gemini-3-flash (${idx3Flash}) ahead of flash-lite (${idxLite}): [${fastRes.data.models.join(', ')}]`
      );

      // Live reliability signal: recent errors on gemini-3-flash drop its score
      const beforeErrScore = fastRes.data.reasons.find((r) => r.model === 'gemini-3-flash')?.score;
      assert(typeof beforeErrScore === 'number', 'gemini-3-flash should be scored in fast');
      const errStmt = db.prepare("INSERT INTO usage_logs (account_id, account_name, model, provider, status, duration_ms, timestamp) VALUES ('acc_gm_ultra', 'ultra@example.com', 'gemini-3-flash', 'gemini', 'error', 9000, datetime('now'))");
      for (let i = 0; i < 6; i++) errStmt.run();
      const fastAfterErrRes = await requestHttp(baseUrl, 'GET', '/api/combos/recommend?purpose=fast&limit=5');
      const afterErrScore = fastAfterErrRes.data.reasons.find((r) => r.model === 'gemini-3-flash')?.score;
      assert(
        afterErrScore === undefined || afterErrScore < beforeErrScore,
        `recent failures should penalize gemini-3-flash score (before=${beforeErrScore}, after=${afterErrScore})`
      );
      db.prepare("DELETE FROM usage_logs WHERE model = 'gemini-3-flash'").run();

      const resilientRes = await requestHttp(baseUrl, 'GET', '/api/combos/recommend?purpose=resilient&limit=5');
      assert.strictEqual(resilientRes.status, 200);
      assertNoJunkAndDiverseFamilies(resilientRes.data.models, 'resilient');
      assert.notStrictEqual(
        resilientRes.data.reasons[0].provider,
        resilientRes.data.reasons[1].provider,
        'resilient must interleave different providers (#1 vs #2)'
      );
      assert.notStrictEqual(
        resilientRes.data.reasons[1].provider,
        resilientRes.data.reasons[2].provider,
        'resilient must continue interleaving providers (#2 vs #3)'
      );
    });

    await testCase('Test 10 - Legacy 4.6 -> 5.5 aliases & fake 200 OK deprecation triggers 410 auto-fallback', async () => {
      const legacyOpus = upstreamAdapter.resolveGeminiUpstreamModel('claude-opus-4.6', true);
      assert.strictEqual(legacyOpus.upstreamModel, 'claude-opus-5-5-high');
      const legacySonnet = upstreamAdapter.resolveGeminiUpstreamModel('claude-sonnet-4.6', true);
      assert.strictEqual(legacySonnet.upstreamModel, 'claude-sonnet-5-5-high');

      assert.strictEqual(providerService.mapModelToProviderModel('claude-opus-5-5-high', 'gemini'), 'claude-opus-5-5-high');
      assert.strictEqual(providerService.mapModelToProviderModel('gemini-4-neon-high', 'gemini'), 'gemini-4-neon-high');

      assert(
        upstreamAdapter.detectDeprecatedModelStub('Claude Opus 4.6 is no longer available. Please switch to Claude Opus 5.5.'),
        'Must detect Google fake-200 deprecation stub'
      );
      assert.strictEqual(
        upstreamAdapter.detectDeprecatedModelStub('Long explanation '.repeat(30) + 'is no longer available. Please switch to newer API.'),
        null,
        'Must ignore normal long answers (>260 chars)'
      );

      db.prepare("DELETE FROM provider_accounts").run();
      mitm._resetExhaustedState();
      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, credentials, priority, is_active)
        VALUES ('acc_gm_dep', 'gemini', 'dep-oauth', 'dep@example.com', 'oauth', ?, 1, 1)
      `).run(JSON.stringify({ accessToken: 'tok-dep', expiresAt: Date.now() + 3600000, projectId: 'proj-dep' }));

      const depCombo = comboService.createCombo({
        name: 'combo-dep-fallback',
        strategy: 'fallback',
        models: ['claude-opus-5-5-high', 'gemini-2.5-flash'],
        is_active: 1
      });

      upstreamAdapter._setTestOverrides({
        urlRewriter: (urlStr) => {
          const u = new URL(urlStr);
          return `http://127.0.0.1:${mockPort}${u.pathname}${u.search}`;
        }
      });

      mockUpstreamHandler = (req, res, json) => {
        const isStreamReq = req.url.includes('streamGenerateContent');
        const targetModel = json?.model || '';
        const isFirst = targetModel.includes('claude-opus');

        if (isStreamReq) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          const text = isFirst
            ? 'Claude Opus 4.6 is no longer available. Please switch to Claude Opus 5.5.'
            : 'SSE Fallback ok';
          res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`);
          res.end();
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        const text = isFirst
          ? 'Claude Opus 4.6 is no longer available. Please switch to Claude Opus 5.5.'
          : 'Fallback Gemini 2.5 ok';
        res.end(JSON.stringify({
          candidates: [{ content: { parts: [{ text }] } }],
          usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4 }
        }));
      };

      // 10a. Non-streaming JSON proxy request falls back from deprecated Model #1 to #2
      const nonStreamRes = await requestHttp(baseUrl, 'POST', '/v1/chat/completions', {
        model: 'combo-dep-fallback',
        messages: [{ role: 'user', content: 'hi' }],
        stream: false
      });
      assert.strictEqual(nonStreamRes.status, 200);
      assert.strictEqual(nonStreamRes.headers['x-ai-router-model'], 'gemini-2.5-flash');
      assert.strictEqual(nonStreamRes.data.choices[0].message.content, 'Fallback Gemini 2.5 ok');

      // 10b. Streaming SSE request aborts deprecated Model #1 before headers and cascades cleanly
      const streamRes = await requestHttp(baseUrl, 'POST', '/v1/chat/completions', {
        model: 'combo-dep-fallback',
        messages: [{ role: 'user', content: 'hi' }],
        stream: true
      });
      assert.strictEqual(streamRes.status, 200);
      assert(streamRes.raw.includes('SSE Fallback ok'), 'SSE must contain fallback model output');
      assert(!streamRes.raw.includes('no longer available'), 'SSE must not leak deprecated notice');

      // 10c. Diagnostic runner captures 410 on Model #1 and PASS on Model #2
      const diagRes = await requestHttp(baseUrl, 'POST', `/api/combos/${depCombo.id}/test`, { mode: 'live' });
      assert.strictEqual(diagRes.status, 200);
      assert.strictEqual(diagRes.data.ok, true);
      assert.strictEqual(diagRes.data.selectedModel, 'gemini-2.5-flash');
      assert.strictEqual(diagRes.data.attempts.length, 2);
      assert.strictEqual(diagRes.data.attempts[0].ok, false);
      assert.strictEqual(diagRes.data.attempts[0].status, 410);
      assert.strictEqual(diagRes.data.attempts[1].ok, true);

      upstreamAdapter._setTestOverrides(null);
      comboService.deleteCombo(depCombo.id);
    });

    await testCase('Test 11 - GET /api/combos telemetry verifies per-model probed support accurately', async () => {
      db.prepare("DELETE FROM provider_accounts").run();
      mitm._resetExhaustedState();

      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, api_key, priority, is_active, probed_models)
        VALUES
          ('acc_tel_gm', 'gemini', 'tel-gm', 'tel-gm@example.com', 'api_key', 'k1', 1, 1, ?),
          ('acc_tel_cx', 'codex', 'tel-cx', 'tel-cx@example.com', 'api_key', 'k2', 1, 1, NULL)
      `).run(JSON.stringify([
        { modelId: 'claude-opus-5-5-high', statusCode: 200, entitlement: 'enabled' },
        { modelId: 'gemini-4-hydrogen-high', statusCode: 200, entitlement: 'enabled' }
      ]));

      const telCombo = comboService.createCombo({
        name: 'combo-tel-check',
        strategy: 'fallback',
        models: ['claude-opus-5-5-high', 'gemini-4-argon', 'gemini-3.8-flash-high', 'gpt-4o'],
        is_active: 1
      });

      const listRes = await requestHttp(baseUrl, 'GET', '/api/combos');
      assert.strictEqual(listRes.status, 200);
      const found = listRes.data.find((c) => c.id === telCombo.id);
      assert(found, 'combo-tel-check must exist in GET /api/combos');
      assert.strictEqual(found.readyModelsCount, 2, 'Only claude-opus-5-5-high and gpt-4o should be ready');

      const byModel = Object.fromEntries(found.modelHealth.map((h) => [h.model, h]));
      assert.strictEqual(byModel['claude-opus-5-5-high'].status, 'ready');
      assert.strictEqual(byModel['claude-opus-5-5-high'].readyAccounts, 1);
      assert.strictEqual(byModel['gemini-4-argon'].status, 'unsupported');
      assert.strictEqual(byModel['gemini-4-argon'].readyAccounts, 0);
      assert.strictEqual(byModel['gemini-3.8-flash-high'].status, 'unsupported');
      assert.strictEqual(byModel['gemini-3.8-flash-high'].readyAccounts, 0);
      assert.strictEqual(byModel['gpt-4o'].status, 'ready');
      assert.strictEqual(byModel['gpt-4o'].readyAccounts, 1);

      comboService.deleteCombo(telCombo.id);
    });

    await testCase('Test 12 - Cross-provider stale cooldown recovery & email isolation', () => {
      db.prepare("DELETE FROM provider_accounts").run();
      mitm._resetExhaustedState();

      const oldErrAt = new Date(Date.now() - 20 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
      db.prepare(`
        INSERT INTO provider_accounts (id, provider, name, email, auth_type, api_key, priority, is_active, last_error, last_error_at)
        VALUES
          ('acc_cx_stale', 'codex', 'cx-stale', 'shared@example.com', 'api_key', 'k1', 99, 1, '429 Quota Exhausted', ?),
          ('acc_gm_shared', 'gemini', 'gm-shared', 'shared@example.com', 'api_key', 'k2', 1, 1, NULL, NULL)
      `).run(oldErrAt);

      // Gemini cooldown on shared@example.com must NOT block Codex account with the same email
      mitm.markAccountExhausted('shared@example.com', 60000, 'test_iso');

      const codexHealthy = accountService.getActiveAccountsForProvider('codex');
      assert.strictEqual(codexHealthy.length, 1, 'Stale Codex priority=99 should recover and ignore Gemini cooldown');
      assert.strictEqual(codexHealthy[0].id, 'acc_cx_stale');
      assert.strictEqual(codexHealthy[0].priority, 2);

      const geminiHealthy = accountService.getActiveAccountsForProvider('gemini');
      assert.strictEqual(geminiHealthy.length, 0, 'Gemini account with active cooldown must stay excluded');

      mitm._resetExhaustedState();
    });
  } finally {
    upstreamAdapter._setTestOverrides(null);
    for (const sock of openSockets) {
      try { sock.destroy(); } catch {}
    }
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => mockUpstream.close(resolve));
    await new Promise((resolve) => hangServer.close(resolve));
  }

  if (process.exitCode) {
    process.exit(1);
  }
  console.log(`\n🎉 ALL ${passed}/12 COMBOS UPGRADE TESTS PASSED!`);
}

runTests().finally(() => {
  try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(tmpDb, { recursive: true, force: true }); } catch {}
});
