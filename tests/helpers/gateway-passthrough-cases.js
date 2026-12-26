const assert = require('assert');
const http = require('http');
const https = require('https');
const h = require('./gateway-harness');
const { makeRequest } = require('../../server/services/upstreamAdapter');

const RICH_BODY = {
  model: 'claude/claude-sonnet-5-5',
  max_tokens: 100,
  system: [{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral' } }],
  tools: [{ name: 'read', input_schema: { type: 'object' } }],
  thinking: { type: 'enabled', budget_tokens: 2048 },
  temperature: 0.2,
  messages: [
    { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'read', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'done' }] }
  ]
};

const PING = { model: 'claude-sonnet-5-5', max_tokens: 5, stream: true, messages: [{ role: 'user', content: 'hi' }] };

/** Resolves once `predicate` holds, failing after a second. */
async function waitFor(predicate) {
  for (let i = 0; i < 100 && !predicate(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(predicate(), 'condition not reached');
}

module.exports = async function passthroughCases(testCase, port) {
  await testCase('Body reaches Anthropic intact apart from the model; client credentials and oauth betas do not', async () => {
    h.reset();
    h.addAccount('acc_a');
    const res = await h.request(port, 'POST', '/anthropic/v1/messages', RICH_BODY, {
      authorization: `Bearer ${h.ROUTER_KEY}`, 'x-api-key': 'client-key',
      'anthropic-version': '2023-01-01', 'anthropic-beta': 'tools-x, oauth-2025-04-20,cache-y'
    });
    assert.strictEqual(res.status, 200, res.raw);
    const [call] = h.upstream.calls;
    assert.deepStrictEqual(call.body, { ...RICH_BODY, model: 'claude-sonnet-5-5' });
    assert.strictEqual(call.url, '/v1/messages');
    assert.strictEqual(call.key, 'sk-acc_a');
    assert.strictEqual(call.headers.authorization, undefined);
    assert.strictEqual(call.headers['anthropic-version'], '2023-01-01');
    assert.strictEqual(call.headers['anthropic-beta'], 'tools-x,cache-y');
  });

  await testCase('SSE is relayed byte for byte with headers, and cached input tokens count as prompt tokens', async () => {
    h.reset();
    h.addAccount('acc_a');
    const sse = Buffer.from([
      'event: message_start',
      'data: {"type":"message_start","message":{"usage":{"input_tokens":10,"cache_creation_input_tokens":5,"cache_read_input_tokens":7,"output_tokens":1}}}',
      '', 'event: content_block_delta',
      'data: {"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"tiếng Việt"}}',
      '', 'event: message_delta', 'data: {"type":"message_delta","usage":{"output_tokens":42}}', '', ''
    ].join('\n'));
    const split = sse.indexOf(Buffer.from('ế')) + 1; // inside a multi-byte character
    h.upstream.handler = (call, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'request-id': 'req_up', 'anthropic-ratelimit-requests-remaining': '9', 'set-cookie': 'a=b' });
      res.write(sse.subarray(0, split));
      setTimeout(() => res.end(sse.subarray(split)), 20);
    };
    const res = await h.request(port, 'POST', '/v1/messages', PING);
    assert.ok(res.buffer.equals(sse) && res.complete);
    assert.strictEqual(res.headers['request-id'], 'req_up');
    assert.strictEqual(res.headers['anthropic-ratelimit-requests-remaining'], '9');
    assert.strictEqual(res.headers['set-cookie'], undefined);
    const log = h.getDb().prepare('SELECT * FROM usage_logs').get();
    assert.deepStrictEqual([log.prompt_tokens, log.completion_tokens], [22, 42]);
  });

  await testCase('Upstream errors keep status, body and retry headers', async () => {
    for (const [status, type, message] of [
      [400, 'invalid_request_error', 'thinking.budget_tokens: not supported, request 429'],
      [429, 'rate_limit_error', 'slow down'],
      [529, 'overloaded_error', 'Overloaded']
    ]) {
      h.reset();
      h.addAccount('acc_a');
      h.addAccount('acc_b', { priority: 2 });
      const body = JSON.stringify({ type: 'error', error: { type, message } });
      h.upstream.handler = (call, res) => h.sendJson(res, status, body, { 'retry-after': '7', 'x-should-retry': 'true' });
      const res = await h.request(port, 'POST', '/anthropic/v1/messages', PING);
      assert.strictEqual(res.status, status, res.raw);
      assert.strictEqual(res.raw, body);
      assert.strictEqual(res.headers['retry-after'], '7');
      assert.strictEqual(res.headers['x-should-retry'], 'true');
      assert.strictEqual(h.upstream.calls.length, status === 400 ? 1 : 2, `attempts for ${status}`);
    }
  });

  await testCase('Upstream cut mid-stream is not presented as a complete answer', async () => {
    h.reset();
    h.addAccount('acc_a');
    h.upstream.handler = (call, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('event: message_start\ndata: {}\n\n');
      setTimeout(() => res.socket.destroy(), 20);
    };
    const res = await h.request(port, 'POST', '/anthropic/v1/messages', PING);
    assert.strictEqual(res.complete, false);
  });

  for (const stage of ['before the response headers', 'mid-stream']) {
    await testCase(`Client abort ${stage}: upstream is closed, no account error, no rotation`, async () => {
      h.reset();
      h.addAccount('acc_a');
      h.addAccount('acc_b', { priority: 2 });
      let upstreamClosed = false;
      h.upstream.handler = (call, res) => {
        res.on('close', () => { upstreamClosed = true; });
        if (stage === 'mid-stream') {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write('event: ping\ndata: {}\n\n');
        }
      };
      const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/anthropic/v1/messages', agent: false, headers: { 'content-type': 'application/json', 'x-api-key': h.ROUTER_KEY } });
      let received = false;
      req.on('response', (res) => res.on('data', () => { received = true; }).on('error', () => {}));
      req.on('error', () => {});
      req.end(JSON.stringify(PING));
      await waitFor(() => (stage === 'mid-stream' ? received : h.upstream.calls.length === 1));
      req.destroy();
      await waitFor(() => upstreamClosed);
      await new Promise((r) => setTimeout(r, 50));
      assert.strictEqual(h.upstream.calls.length, 1);
      assert.strictEqual(h.account('acc_a').last_error, null);
      assert.strictEqual(h.account('acc_a').priority, 1);
    });
  }

  await testCase('makeRequest verifies TLS only for callers that ask for it', async () => {
    const realRequest = https.request;
    const seen = [];
    https.request = (opts, cb) => { seen.push(opts.rejectUnauthorized); return http.request({ ...opts, protocol: 'http:', port }, cb); };
    const adapter = require('../../server/services/upstreamAdapter');
    adapter._setTestOverrides({ urlRewriter: (url) => url });
    try {
      for (const options of [{ method: 'GET', rejectUnauthorized: true }, { method: 'GET' }]) {
        (await makeRequest('https://127.0.0.1/anthropic/none', options)).resume();
      }
      assert.deepStrictEqual(seen, [true, false]);
    } finally {
      https.request = realRequest;
      h.useFakeUpstream();
    }
  });
};
