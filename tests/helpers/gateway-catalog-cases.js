const assert = require('assert');
const https = require('https');
const http = require('http');
const h = require('./gateway-harness');
const { probeAccountModels } = require('../../server/services/connectionVerifier');

module.exports = async function catalogCases(testCase, port) {
  const listModels = () => h.request(port, 'GET', '/anthropic/v1/models?limit=1000');
  const liveList = (byKey) => (call, res) => h.sendJson(res, byKey[call.key] ? 200 : 500, { data: byKey[call.key] || [] });

  await testCase('Models: merged per key, refused and out-of-credit ones removed, nothing from the static catalog', async () => {
    h.reset();
    h.addAccount('cat_a', { probed: [{ modelId: 'claude-denied', statusCode: 403 }, { modelId: 'claude-one', statusCode: 200 }] });
    h.addAccount('cat_b');
    h.addAccount('cat_broke', { probed: [{ modelId: 'claude-broke', statusCode: 400, errorKind: 'insufficient_credit' }] });
    h.upstream.handler = liveList({
      'sk-cat_a': [{ id: 'claude-one', display_name: 'One', created_at: '2026-01-01T00:00:00Z' }, { id: 'claude-denied' }],
      'sk-cat_b': [{ id: 'claude-one' }, { id: 'claude-two' }],
      'sk-cat_broke': [{ id: 'claude-broke' }]
    });
    const res = await listModels();
    assert.deepStrictEqual(res.data.data.map((m) => m.id), ['claude-one', 'claude-two']);
    assert.deepStrictEqual(res.data.data[0], { type: 'model', id: 'claude-one', display_name: 'One', created_at: '2026-01-01T00:00:00Z' });
    assert.deepStrictEqual([res.data.has_more, res.data.first_id, res.data.last_id], [false, 'claude-one', 'claude-two']);
    assert.ok(h.upstream.calls.every((c) => c.url === '/v1/models?limit=1000'));
  });

  await testCase('Models: live list is cached per key and refetched when the key changes', async () => {
    h.reset();
    h.addAccount('cat_cache');
    h.upstream.handler = liveList({ 'sk-cat_cache': [{ id: 'claude-old' }], 'sk-new': [{ id: 'claude-new' }] });
    await listModels();
    await listModels();
    assert.strictEqual(h.upstream.calls.length, 1);
    h.getDb().prepare("UPDATE provider_accounts SET api_key = 'sk-new' WHERE id = 'cat_cache'").run();
    assert.strictEqual((await listModels()).data.first_id, 'claude-new');
  });

  await testCase('Models: a slow or failing live list falls back to probed models before Claude Code gives up', async () => {
    h.reset();
    h.addAccount('cat_slow', { probed: [
      { modelId: 'claude-ready', statusCode: 200, displayName: 'Ready' },
      { modelId: 'claude-limited', statusCode: 429 },
      { modelId: 'claude-gone', statusCode: 404 }
    ] });
    h.upstream.handler = () => {};
    const t0 = Date.now();
    const res = await listModels();
    assert.ok(Date.now() - t0 < 2950, `took ${Date.now() - t0}ms`);
    assert.deepStrictEqual(res.data.data.map((m) => [m.id, m.display_name]), [['claude-ready', 'Ready'], ['claude-limited', 'Claude Limited']]);
  });

  await testCase('Scan pings only what the key lists and stores display names', async () => {
    h.reset();
    h.addAccount('cat_scan');
    const realRequest = https.request;
    const realFetch = global.fetch;
    const listed = [];
    global.fetch = async (url) => {
      listed.push(String(url));
      return new Response(JSON.stringify({ data: [{ id: 'claude-listed', display_name: 'Listed Model' }] }));
    };
    https.request = (opts, cb) => http.request({ host: '127.0.0.1', port, method: 'POST', path: '/anthropic/none' }, cb);
    try {
      const result = await probeAccountModels('cat_scan');
      assert.deepStrictEqual(result.probeResults.map((r) => r.modelId), ['claude-listed']);
      assert.deepStrictEqual(listed, ['https://api.anthropic.com/v1/models?limit=1000']);
      assert.strictEqual(JSON.parse(h.account('cat_scan').probed_models)[0].displayName, 'Listed Model');
    } finally {
      https.request = realRequest;
      global.fetch = realFetch;
    }
  });
};
