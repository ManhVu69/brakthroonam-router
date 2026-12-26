const assert = require('assert');
const http = require('http');
const h = require('./gateway-harness');
const { ANTHROPIC_VERSION } = require('../../server/services/claudeAuthService');

// Shape of a real Claude Code turn: system blocks with cache_control, tools, thinking, tool loop, Vietnamese text
const CLAUDE_CODE_BODY = {
  model: 'claude-sonnet-5-5',
  max_tokens: 32000,
  stream: true,
  metadata: { user_id: 'user_0001_session_0002' },
  system: [
    { type: 'text', text: 'You are Claude Code, Anthropic\'s official CLI for Claude.', cache_control: { type: 'ephemeral' } },
    { type: 'text', text: 'Trả lời bằng tiếng Việt, giữ nguyên ký tự: ế ỗ ợ' }
  ],
  tools: [{
    name: 'Bash',
    description: 'Run a shell command',
    input_schema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
    cache_control: { type: 'ephemeral' }
  }],
  tool_choice: { type: 'auto' },
  thinking: { type: 'enabled', budget_tokens: 10000 },
  messages: [
    { role: 'user', content: [{ type: 'text', text: 'liệt kê file', cache_control: { type: 'ephemeral' } }] },
    { role: 'assistant', content: [
      { type: 'thinking', thinking: 'cần chạy ls', signature: 'c2ln' },
      { type: 'tool_use', id: 'toolu_01', name: 'Bash', input: { command: 'ls' } }
    ] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_01', content: 'a.txt' }] }
  ]
};
const CLAUDE_CODE_HEADERS = {
  authorization: `Bearer ${h.ROUTER_KEY}`,
  'anthropic-beta': 'claude-code-20250219,oauth-2025-04-20,interleaved-thinking-2025-05-14'
};
const EXPECTED_BETA = 'claude-code-20250219,interleaved-thinking-2025-05-14';

const SSE_EVENTS = [
  ['message_start', { type: 'message_start', message: { id: 'msg_1', role: 'assistant', content: [], model: 'claude-sonnet-5-5', usage: { input_tokens: 120, cache_creation_input_tokens: 0, cache_read_input_tokens: 900, output_tokens: 1 } } }],
  ['ping', { type: 'ping' }],
  ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }],
  ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'đang xem' } }],
  ['content_block_stop', { type: 'content_block_stop', index: 0 }],
  ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 57 } }],
  ['message_stop', { type: 'message_stop' }]
].map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join('');

const eventNames = (text) => [...text.matchAll(/^event: (\S+)/gm)].map((m) => m[1]);

module.exports = async function streamCases(testCase, port) {
  await testCase('Claude Code streaming turn: body, beta and length reach Anthropic intact; SSE incl. ping and message_stop relayed', async () => {
    h.reset();
    h.addAccount('acc_cc');
    const sse = Buffer.from(SSE_EVENTS);
    const cuts = [sse.indexOf('event: ping'), sse.indexOf('message_stop') - 20];
    h.upstream.handler = (call, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'request-id': 'req_cc' });
      // Chunks split mid-line to prove the relay does not depend on framing
      res.write(sse.subarray(0, cuts[0]));
      setTimeout(() => { res.write(sse.subarray(cuts[0], cuts[1])); res.end(sse.subarray(cuts[1])); }, 20);
    };
    const res = await h.request(port, 'POST', '/anthropic/v1/messages', CLAUDE_CODE_BODY, CLAUDE_CODE_HEADERS);
    assert.strictEqual(res.status, 200, res.raw);
    assert.ok(res.complete, 'client response ended cleanly');
    assert.ok(res.buffer.equals(sse), 'relayed SSE bytes differ');
    assert.deepStrictEqual(eventNames(res.raw), ['message_start', 'ping', 'content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']);
    assert.strictEqual(res.headers['request-id'], 'req_cc');

    const [call] = h.upstream.calls;
    assert.strictEqual(call.raw, JSON.stringify(CLAUDE_CODE_BODY), 'upstream body is not byte-equal');
    assert.strictEqual(Number(call.headers['content-length']), Buffer.byteLength(call.raw), 'content-length must count bytes, not characters');
    assert.strictEqual(call.headers['anthropic-beta'], EXPECTED_BETA);
    assert.strictEqual(call.headers['anthropic-version'], ANTHROPIC_VERSION, 'default version when the client sends none');
    assert.strictEqual(call.headers.authorization, undefined);

    const log = h.getDb().prepare('SELECT prompt_tokens, completion_tokens FROM usage_logs').get();
    assert.deepStrictEqual([log.prompt_tokens, log.completion_tokens], [1020, 57]);
  });

  await testCase('Upstream drops mid-stream with a standby account: client cut, no second attempt', async () => {
    h.reset();
    h.addAccount('acc_drop');
    h.addAccount('acc_drop_b', { priority: 2 });
    h.upstream.handler = (call, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('event: message_start\ndata: {"type":"message_start"}\n\n');
      setTimeout(() => res.socket.destroy(), 20);
    };
    const res = await h.request(port, 'POST', '/anthropic/v1/messages', { ...CLAUDE_CODE_BODY }, CLAUDE_CODE_HEADERS);
    assert.strictEqual(res.complete, false, 'truncated stream must not end cleanly');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(h.upstream.calls.map((c) => c.key), ['sk-acc_drop']);
  });

  await testCase('Connection reset before any upstream headers: rotates to the standby account', async () => {
    h.reset();
    h.addAccount('acc_reset');
    h.addAccount('acc_reset_b', { priority: 2 });
    h.upstream.handler = (call, res) => {
      if (call.key === 'sk-acc_reset') res.socket.destroy();
      else h.okMessage(res);
    };
    const res = await h.request(port, 'POST', '/anthropic/v1/messages', { model: 'claude-sonnet-5-5', max_tokens: 5, messages: [] }, CLAUDE_CODE_HEADERS);
    assert.strictEqual(res.status, 200, res.raw);
    assert.deepStrictEqual(h.upstream.calls.map((c) => c.key), ['sk-acc_reset', 'sk-acc_reset_b']);
    assert.ok(h.account('acc_reset').last_error, 'the reset is recorded on the failing account');
  });

  await testCase('Large non-stream answer is relayed byte for byte under backpressure', async () => {
    h.reset();
    h.addAccount('acc_big');
    const big = Buffer.from(JSON.stringify({ type: 'message', content: [{ type: 'text', text: 'ế'.repeat(1500000) }] }));
    h.upstream.handler = (call, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(big);
    };
    const res = await h.request(port, 'POST', '/anthropic/v1/messages', { model: 'claude-sonnet-5-5', max_tokens: 5, messages: [] });
    assert.ok(res.complete && res.buffer.equals(big), `got ${res.buffer.length} of ${big.length} bytes`);
  });

  await testCase('Parallel streams (subagents) stay isolated: each client gets its own answer and usage row', async () => {
    h.reset();
    h.addAccount('acc_par');
    h.upstream.handler = (call, res) => {
      const text = call.body.messages[0].content;
      const data = [
        'event: message_start',
        'data: {"type":"message_start","message":{"usage":{"input_tokens":4,"output_tokens":1}}}',
        '',
        'event: content_block_delta',
        `data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text } })}`,
        '',
        'event: message_delta',
        'data: {"type":"message_delta","usage":{"output_tokens":2}}',
        '',
        'event: message_stop',
        'data: {"type":"message_stop"}',
        '', ''
      ].join('\n');
      setTimeout(() => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(data); }, 5 + Math.floor(Math.random() * 30));
    };
    const jobs = Array.from({ length: 8 }, (_, i) => h.request(port, 'POST', '/anthropic/v1/messages',
      { model: 'claude-sonnet-5-5', max_tokens: 5, stream: true, messages: [{ role: 'user', content: 'job-' + i }] }));
    const results = await Promise.all(jobs);
    results.forEach((r, i) => {
      assert.strictEqual(r.status, 200);
      assert.ok(r.raw.includes('"text":"job-' + i + '"'), 'client ' + i + ' got another answer');
      assert.strictEqual(r.raw.match(/job-\d/g).length, 1);
    });
    assert.strictEqual(h.getDb().prepare('SELECT COUNT(*) AS n FROM usage_logs').get().n, 8);
  });

  await testCase('Client abort while the relay is backpressured: upstream closed, no account error, no rotation', async () => {
    h.reset();
    h.addAccount('acc_bp');
    h.addAccount('acc_bp_b', { priority: 2 });
    let upstreamClosed = false;
    const big = Buffer.alloc(16 * 1024 * 1024, 'a');
    h.upstream.handler = (call, res) => {
      res.on('close', () => { upstreamClosed = true; });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write(big);
    };
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/anthropic/v1/messages', agent: false, headers: { 'content-type': 'application/json', 'x-api-key': h.ROUTER_KEY } });
    req.on('error', () => {});
    req.on('response', (res) => { res.on('error', () => {}); res.pause(); }); // stop reading: the router must wait on drain
    req.end(JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 5, messages: [] }));
    await h.waitFor(() => h.upstream.calls.length === 1);
    await new Promise((r) => setTimeout(r, 150));
    req.destroy();
    await h.waitFor(() => upstreamClosed);
    assert.strictEqual(h.upstream.calls.length, 1);
    assert.strictEqual(h.account('acc_bp').last_error, null);
    assert.strictEqual(h.account('acc_bp').priority, 1);
  });
};
