const assert = require('assert');
const h = require('./gateway-harness');
const comboService = require('../../server/services/comboService');

const text = (model, extra = {}) => ({ model, max_tokens: 5, messages: [{ role: 'user', content: 'hi' }], ...extra });
const TOOLS = { tools: [{ name: 'read', input_schema: { type: 'object' } }] };
const rateLimited = (call, res) => h.sendJson(res, 429, { type: 'error', error: { type: 'rate_limit_error', message: 'x' } }, { 'retry-after': '1' });
const geminiOk = (call, res) => h.sendJson(res, 200, { candidates: [{ content: { parts: [{ text: 'gm' }] } }] });

module.exports = async function routingCases(testCase, port) {
  comboService.createCombo({ name: 'gw-mixed', strategy: 'fallback', models: ['gemini-2.5-flash', 'claude-haiku-5-5'] });
  comboService.createCombo({ name: 'gw-no-claude', strategy: 'fallback', models: ['gemini-2.5-flash'] });
  const post = (path, body, headers) => h.request(port, 'POST', path, body, headers);
  const seed = () => {
    h.reset();
    h.addAccount('acc_a');
    h.addAccount('acc_gm', { provider: 'gemini' });
  };

  await testCase('/anthropic uses only Claude candidates and keeps the requested model', async () => {
    seed();
    assert.strictEqual((await post('/anthropic/v1/messages', text('gw-mixed'))).status, 200);
    assert.strictEqual((await post('/anthropic/v1/messages', text('gpt-4o'))).status, 200);
    assert.deepStrictEqual(h.upstream.calls.map((c) => [c.key, c.body.model]), [['sk-acc_a', 'claude-haiku-5-5'], ['sk-acc_a', 'gpt-4o']]);
    const res = await post('/anthropic/v1/messages', text('gw-no-claude'));
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.data.type, 'error');
    assert.strictEqual(h.upstream.calls.length, 2);
  });

  await testCase('Unknown paths under /anthropic are a JSON 404', async () => {
    for (const path of ['/anthropic', '/anthropic/v1/nope', '/anthropic/v1/chat/completions']) {
      const res = await post(path, {});
      assert.strictEqual(res.status, 404, path);
      assert.strictEqual(res.data.error.type, 'not_found_error');
    }
  });

  await testCase('/v1/messages: tools and images skip text-only adapters, plain text does not', async () => {
    seed();
    h.upstream.handler = (call, res) => (call.key ? h.okMessage(res) : geminiOk(call, res));
    assert.strictEqual((await post('/v1/messages', text('gw-mixed'))).headers['x-ai-router-provider'], 'gemini');
    assert.strictEqual((await post('/v1/messages', text('gw-mixed', TOOLS))).headers['x-ai-router-provider'], 'claude');
    const image = { messages: [{ role: 'user', content: [{ type: 'image', source: {} }] }] };
    assert.strictEqual((await post('/v1/messages', text('gw-mixed', image))).headers['x-ai-router-provider'], 'claude');
    const refused = await post('/v1/messages', text('gw-no-claude', TOOLS));
    assert.strictEqual(refused.status, 400, refused.raw);
    assert.strictEqual(refused.data.type, 'error');
  });

  await testCase('A dated id the key has probed goes to Claude although its name looks like Gemini', async () => {
    seed();
    const id = 'claude-sonnet-5-5-20260101';
    h.getDb().prepare("UPDATE provider_accounts SET probed_models = ? WHERE id = 'acc_a'").run(JSON.stringify([{ modelId: id, statusCode: 429 }]));
    const res = await post('/v1/messages', text(id));
    assert.strictEqual(res.headers['x-ai-router-provider'], 'claude', res.raw);
    assert.strictEqual(h.upstream.calls[0].body.model, id);
  });

  await testCase('429: the only Claude account is not demoted, one with a standby is', async () => {
    h.reset();
    h.addAccount('acc_a');
    h.upstream.handler = rateLimited;
    assert.strictEqual((await post('/anthropic/v1/messages', text('claude-sonnet-5-5'))).status, 429);
    assert.strictEqual(h.account('acc_a').priority, 1);
    h.addAccount('acc_b', { priority: 2 });
    h.upstream.handler = (call, res) => (call.key === 'sk-acc_a' ? rateLimited(call, res) : h.okMessage(res));
    assert.strictEqual((await post('/anthropic/v1/messages', text('claude-sonnet-5-5'))).status, 200);
    assert.strictEqual(h.account('acc_a').priority, 99);
  });

  await testCase('count_tokens on both mounts rotates accounts without usage logs or demotion', async () => {
    for (const path of ['/anthropic/v1/messages/count_tokens', '/v1/messages/count_tokens']) {
      h.reset();
      h.addAccount('acc_a');
      h.addAccount('acc_b', { priority: 2 });
      h.upstream.handler = (call, res) => (call.key === 'sk-acc_a' ? rateLimited(call, res) : h.sendJson(res, 200, { input_tokens: 12 }));
      const body = { model: 'claude-sonnet-5-5', messages: [{ role: 'user', content: 'hi' }] };
      const res = await post(path, body);
      assert.strictEqual(res.data.input_tokens, 12, res.raw);
      assert.deepStrictEqual(h.upstream.calls.map((c) => c.url), Array(2).fill('/v1/messages/count_tokens'));
      assert.deepStrictEqual(h.upstream.calls[1].body, body);
      assert.strictEqual(h.account('acc_a').priority, 1);
      assert.strictEqual(h.getDb().prepare('SELECT COUNT(*) AS n FROM usage_logs').get().n, 0);
    }
  });

  await testCase('/anthropic needs a router key even with requireApiKey off; /v1 does not', async () => {
    seed();
    for (const [method, path] of [['POST', '/anthropic/v1/messages'], ['POST', '/anthropic/v1/messages/count_tokens'],
      ['GET', '/anthropic/v1/models'], ['POST', '/Anthropic/v1/messages'], ['POST', '/anthropic/v1/nope']]) {
      for (const key of ['', 'sk-wrong']) {
        const res = await h.request(port, method, path, method === 'GET' ? null : text('claude-sonnet-5-5'), { 'x-api-key': key });
        assert.strictEqual(res.status, 401, `${method} ${path} '${key}'`);
        assert.strictEqual(res.data.error.type, 'authentication_error');
      }
    }
    assert.strictEqual(h.upstream.calls.length, 0);
    assert.strictEqual((await post('/v1/messages', text('claude-sonnet-5-5'))).status, 200);
  });

  await testCase('requireApiKey: gateway and count_tokens reject with Anthropic errors and accept a valid key', async () => {
    seed();
    const db = h.getDb();
    const original = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get().value;
    db.prepare("UPDATE settings SET value = ? WHERE key = 'app_config'").run(JSON.stringify({ ...JSON.parse(original), requireApiKey: true }));
    db.prepare("INSERT OR REPLACE INTO api_keys (id, name, key, is_active) VALUES ('k_gw', 'gw', 'sk-gw-test', 1)").run();
    try {
      for (const path of ['/anthropic/v1/messages', '/anthropic/v1/messages/count_tokens', '/v1/messages/count_tokens']) {
        const res = await post(path, text('claude-sonnet-5-5'), { 'x-api-key': '' });
        assert.strictEqual(res.status, 401, path);
        assert.strictEqual(res.data.type, 'error');
      }
      assert.strictEqual((await h.request(port, 'GET', '/anthropic/v1/models', null, { 'x-api-key': '' })).data.type, 'error');
      const ok = await post('/anthropic/v1/messages', text('claude-sonnet-5-5'), { authorization: 'Bearer sk-gw-test' });
      assert.strictEqual(ok.status, 200, ok.raw);
    } finally {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'app_config'").run(original);
    }
  });
};
