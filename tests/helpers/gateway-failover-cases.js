const assert = require('assert');
const h = require('./gateway-harness');

const MESSAGE = { model: 'claude-sonnet-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] };
const errorBody = (type, message) => JSON.stringify({ type: 'error', error: { type, message } });
const replyWith = (status, body, headers = {}) => (call, res) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(body);
};

module.exports = async function failoverCases(testCase, port) {
  const post = (body = MESSAGE, headers = {}) => h.request(port, 'POST', '/anthropic/v1/messages', body, headers);

  await testCase('Single Claude account 429: status, retry headers, rate-limit headers and body relayed, not demoted', async () => {
    h.reset();
    h.addAccount('fo_solo');
    const body = errorBody('rate_limit_error', 'Number of request tokens has exceeded your rate limit');
    h.upstream.handler = replyWith(429, body, {
      'retry-after': '12',
      'request-id': 'req_429',
      'anthropic-ratelimit-input-tokens-remaining': '0',
      'x-should-retry': 'true'
    });
    const res = await post();
    assert.strictEqual(res.status, 429, res.raw);
    assert.strictEqual(res.raw, body);
    assert.strictEqual(res.headers['retry-after'], '12');
    assert.strictEqual(res.headers['request-id'], 'req_429');
    assert.strictEqual(res.headers['anthropic-ratelimit-input-tokens-remaining'], '0');
    assert.strictEqual(res.headers['x-should-retry'], 'true');
    assert.strictEqual(h.upstream.calls.length, 1, 'no retry loop on a lone account');
    assert.strictEqual(h.account('fo_solo').priority, 1);
  });

  await testCase('401 on the first account rotates to the second and returns its answer', async () => {
    h.reset();
    h.addAccount('fo_a');
    h.addAccount('fo_b', { priority: 2 });
    h.upstream.handler = (call, res) => (call.key === 'sk-fo_a'
      ? replyWith(401, errorBody('authentication_error', 'invalid x-api-key'))(call, res)
      : h.okMessage(res));
    const res = await post();
    assert.strictEqual(res.status, 200, res.raw);
    assert.deepStrictEqual(h.upstream.calls.map((c) => c.key), ['sk-fo_a', 'sk-fo_b']);
    assert.ok(h.account('fo_a').last_error, 'the 401 is recorded on the failing account');
  });

  await testCase('All accounts 401: 502 naming the rejected account, never the key', async () => {
    h.reset();
    h.addAccount('fo_c');
    h.addAccount('fo_d', { priority: 2 });
    const body = errorBody('authentication_error', 'invalid x-api-key');
    h.upstream.handler = replyWith(401, body);
    const res = await post();
    assert.strictEqual(res.status, 502, res.raw);
    assert.deepStrictEqual(res.data, { type: 'error', error: {
      type: 'api_error',
      message: 'Tài khoản Claude "fo_d" bị Anthropic từ chối (401): API key không hợp lệ hoặc đã bị thu hồi. Cập nhật key trong Router.'
    } });
    assert.ok(!res.raw.includes('sk-fo_'));
    assert.strictEqual(h.upstream.calls.length, 2);
  });

  await testCase('Mixed failures: the last attempted account decides the relayed status and body', async () => {
    h.reset();
    h.addAccount('fo_e');
    h.addAccount('fo_f', { priority: 2 });
    const body = errorBody('api_error', 'Internal server error');
    h.upstream.handler = (call, res) => (call.key === 'sk-fo_e'
      ? replyWith(401, errorBody('authentication_error', 'bad key'))(call, res)
      : replyWith(500, body)(call, res));
    const res = await post();
    assert.strictEqual(res.status, 500, res.raw);
    assert.strictEqual(res.raw, body);
  });

  await testCase('400, 413 and 422 are relayed once and leave no error on the account', async () => {
    for (const status of [400, 413, 422]) {
      h.reset();
      h.addAccount('fo_bad');
      h.addAccount('fo_bad_b', { priority: 2 });
      const body = errorBody('invalid_request_error', 'prompt is too long');
      h.upstream.handler = replyWith(status, body);
      const res = await post();
      assert.strictEqual(res.status, status, res.raw);
      assert.strictEqual(res.raw, body);
      assert.strictEqual(h.upstream.calls.length, 1);
      assert.strictEqual(h.account('fo_bad').last_error, null);
    }
  });

  await testCase('The client query string reaches Anthropic for messages and count_tokens on both mounts', async () => {
    for (const mount of ['/anthropic/v1', '/v1']) {
      for (const path of ['/messages', '/messages/count_tokens']) {
        h.reset();
        h.addAccount('fo_q');
        const res = await h.request(port, 'POST', `${mount}${path}?beta=true&x=a%20b`, MESSAGE);
        assert.strictEqual(res.status, 200, res.raw);
        assert.strictEqual(h.upstream.calls[0].url, `/v1${path}?beta=true&x=a%20b`);
      }
    }
  });

  await testCase('404 model-not-found on the first account rotates to the second', async () => {
    h.reset();
    h.addAccount('fo_g');
    h.addAccount('fo_h', { priority: 2 });
    h.upstream.handler = (call, res) => (call.key === 'sk-fo_g'
      ? replyWith(404, errorBody('not_found_error', 'model: claude-sonnet-5-5'))(call, res)
      : h.okMessage(res));
    assert.strictEqual((await post()).status, 200);
    assert.strictEqual(h.upstream.calls.length, 2);
  });

  await testCase('Legacy Claude OAuth account is never contacted; the API key account serves', async () => {
    h.reset();
    const db = h.getDb();
    const secret = 'sk-ant-oat01-SECRET-OAUTH-TOKEN';
    db.prepare(`INSERT INTO provider_accounts (id, provider, name, email, auth_type, api_key, credentials, priority, is_active)
      VALUES ('fo_oauth', 'claude', 'fo_oauth', 'fo_oauth@example.com', 'oauth', NULL, ?, 1, 1)`)
      .run(JSON.stringify({ accessToken: secret, refreshToken: 'rt', expiresAt: Date.now() + 3600000 }));
    h.addAccount('fo_key', { priority: 2 });
    h.upstream.handler = (call, res) => h.okMessage(res);
    const res = await post();
    assert.strictEqual(res.status, 200, res.raw);
    assert.deepStrictEqual(h.upstream.calls.map((c) => c.key), ['sk-fo_key']);
    assert.ok(!JSON.stringify(h.upstream.calls.map((c) => c.headers)).includes(secret));
  });

  await testCase('Only a legacy OAuth Claude account: nothing is sent upstream and the client gets an error', async () => {
    h.reset();
    h.getDb().prepare(`INSERT INTO provider_accounts (id, provider, name, email, auth_type, api_key, credentials, priority, is_active)
      VALUES ('fo_oauth_only', 'claude', 'fo_oauth_only', 'oo@example.com', 'oauth', NULL, '{"accessToken":"x"}', 1, 1)`).run();
    const res = await post();
    assert.ok(res.status >= 400, res.raw);
    assert.strictEqual(h.upstream.calls.length, 0);
    assert.strictEqual(res.data.type, 'error');
  });
};
