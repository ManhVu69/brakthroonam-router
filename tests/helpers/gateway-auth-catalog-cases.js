const assert = require('assert');
const https = require('https');
const http = require('http');
const h = require('./gateway-harness');
const { probeAccountModels } = require('../../server/services/connectionVerifier');

const MESSAGE = { model: 'claude-sonnet-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] };

module.exports = async function authCatalogCases(testCase, port) {
  const db = h.getDb();
  const post = (path, body, headers) => h.request(port, 'POST', path, body, headers);
  const listModels = (headers) => h.request(port, 'GET', '/anthropic/v1/models?limit=1000', null, headers);

  const setRequireApiKey = (on) => {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
    db.prepare("UPDATE settings SET value = ? WHERE key = 'app_config'")
      .run(JSON.stringify({ ...JSON.parse(row.value), requireApiKey: on }));
    return row.value;
  };

  await testCase('requireApiKey: wrong or inactive keys get an Anthropic 401; a valid x-api-key works; the client key never goes upstream', async () => {
    h.reset();
    h.addAccount('ac_acc');
    db.prepare("INSERT OR REPLACE INTO api_keys (id, name, key, is_active) VALUES ('k_edge', 'edge', 'sk-gw-edge', 1)").run();
    db.prepare("INSERT OR REPLACE INTO api_keys (id, name, key, is_active) VALUES ('k_off', 'off', 'sk-gw-off', 0)").run();
    const original = setRequireApiKey(true);
    try {
      for (const headers of [{ 'x-api-key': 'sk-wrong' }, { authorization: 'Bearer sk-gw-off' }]) {
        const res = await post('/anthropic/v1/messages', MESSAGE, headers);
        assert.strictEqual(res.status, 401, JSON.stringify(headers));
        assert.deepStrictEqual(res.data, { type: 'error', error: { type: 'authentication_error', message: 'Invalid API Key' } });
      }
      assert.strictEqual(h.upstream.calls.length, 0, 'rejected requests reach nobody');

      const ok = await post('/anthropic/v1/messages', MESSAGE, { 'x-api-key': 'sk-gw-edge' });
      assert.strictEqual(ok.status, 200, ok.raw);
      const leaked = JSON.stringify(h.upstream.calls.map((c) => c.headers));
      assert.ok(!leaked.includes('sk-gw-edge') && !leaked.includes('sk-gw-off'), 'client key forwarded upstream');
      assert.strictEqual(h.upstream.calls[0].key, 'sk-ac_acc');

      const models = await listModels({ authorization: 'Bearer sk-gw-edge' });
      assert.strictEqual(models.status, 200, 'Claude Code discovery sends the same token as messages');

      const v1 = await post('/v1/messages', MESSAGE, {});
      assert.strictEqual(v1.status, 401);
      assert.strictEqual(v1.data.type, 'error', 'plain /v1/messages uses the Anthropic error shape too');
    } finally {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'app_config'").run(original);
    }
  });

  await testCase('count_tokens on the gateway forwards the model verbatim; /v1 refuses a model with no Claude candidate', async () => {
    h.reset();
    h.addAccount('ac_ct');
    h.upstream.handler = (call, res) => h.sendJson(res, 200, { input_tokens: 7 });
    const msg = { model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }] };
    const gateway = await post('/anthropic/v1/messages/count_tokens', msg);
    assert.deepStrictEqual(gateway.data, { input_tokens: 7 });
    assert.strictEqual(h.upstream.calls[0].body.model, 'gemini-2.5-flash', 'gateway must not substitute the model');

    h.upstream.calls.length = 0;
    const v1 = await post('/v1/messages/count_tokens', msg);
    assert.strictEqual(v1.status, 400, v1.raw);
    assert.strictEqual(v1.data.error.type, 'invalid_request_error');
    assert.strictEqual(h.upstream.calls.length, 0, 'never counted with a substituted model');

    const dated = await post('/v1/messages/count_tokens', { ...msg, model: 'claude-sonnet-5-5-20260101' });
    assert.strictEqual(dated.status, 200, dated.raw);
    assert.strictEqual(h.upstream.calls[0].body.model, 'claude-sonnet-5-5-20260101');
  });

  await testCase('Models: a key that gets 404 for a model hides it even when the live list still shows it', async () => {
    h.reset();
    h.addAccount('ac_404', { probed: [{ modelId: 'claude-retired', statusCode: 404 }] });
    h.upstream.handler = (call, res) => h.sendJson(res, 200, { data: [{ id: 'claude-retired' }, { id: 'claude-live' }] });
    const res = await listModels();
    assert.deepStrictEqual(res.data.data.map((m) => m.id), ['claude-live']);
  });

  await testCase('Models: the live list is refetched once the five-minute cache window has passed', async () => {
    h.reset();
    h.addAccount('ac_ttl');
    h.upstream.handler = (call, res) => h.sendJson(res, 200, { data: [{ id: 'claude-ttl' }] });
    await listModels();
    const realNow = Date.now;
    Date.now = () => realNow() + 5 * 60 * 1000 + 1000;
    try {
      await listModels();
    } finally {
      Date.now = realNow;
    }
    assert.strictEqual(h.upstream.calls.length, 2);
  });

  await testCase('Models: a failed live list is remembered for 30 seconds, probed models still served', async () => {
    h.reset();
    h.addAccount('ac_neg', { probed: [{ modelId: 'claude-probed', statusCode: 200 }] });
    h.upstream.handler = (call, res) => h.sendJson(res, 500, {});
    const realNow = Date.now;
    try {
      for (const [offset, calls] of [[0, 1], [20000, 1], [31000, 2]]) {
        Date.now = () => realNow() + offset;
        const res = await listModels();
        assert.deepStrictEqual(res.data.data.map((m) => m.id), ['claude-probed']);
        assert.strictEqual(h.upstream.calls.length, calls, `after ${offset}ms`);
      }
    } finally {
      Date.now = realNow;
    }
  });

  await testCase('Models: no Claude key at all gives an empty list with null cursors, not an error', async () => {
    h.reset();
    const res = await listModels();
    assert.strictEqual(res.status, 200, res.raw);
    assert.deepStrictEqual(res.data, { data: [], has_more: false, first_id: null, last_id: null });
  });

  await testCase('Models: OAuth Claude accounts are not used to list models', async () => {
    h.reset();
    db.prepare(`INSERT INTO provider_accounts (id, provider, name, email, auth_type, api_key, credentials, priority, is_active)
      VALUES ('ac_oauth_list', 'claude', 'x', 'x@example.com', 'oauth', NULL, '{"accessToken":"tok"}', 1, 1)`).run();
    const res = await listModels();
    assert.strictEqual(res.data.data.length, 0);
    assert.strictEqual(h.upstream.calls.length, 0);
  });

  await testCase('Scan with a key the listing refuses: no model is stored as usable', async () => {
    h.reset();
    h.addAccount('ac_scan_bad');
    const realRequest = https.request;
    const realFetch = global.fetch;
    global.fetch = async () => new Response('{"error":"unauthorized"}', { status: 401 });
    // Every ping lands on the local router, which answers 404: nothing may count as ready
    https.request = (opts, cb) => http.request({ host: '127.0.0.1', port, method: 'POST', path: '/anthropic/none' }, cb);
    try {
      const result = await probeAccountModels('ac_scan_bad');
      assert.ok(result.probeResults.length > 0, 'static catalog is still pinged when the listing fails');
      assert.strictEqual(result.probeResults.filter((r) => r.statusCode === 200).length, 0);
    } finally {
      https.request = realRequest;
      global.fetch = realFetch;
    }
  });
};
