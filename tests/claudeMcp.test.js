/**
 * Claude app connection: the stdio MCP server against a fake router, and the config service
 * against temp directories with an injected CLI runner. Only 127.0.0.1 is contacted.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const http = require('http');
const { spawn } = require('child_process');

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `ai-router-mcp-${name}-`));
const home = tmp('home');
process.env.AI_ROUTER_HOME_DIR = home;
process.env.DATA_DIR = tmp('db');
process.env.CLAUDE_DESKTOP_CONFIG_DIR = tmp('desktop');
delete process.env.CLAUDE_CONFIG_DIR;
// createApp() starts an Antigravity watcher that reads os.homedir() and %APPDATA% (credentials too): keep it in temp dirs
process.env.HOME = process.env.USERPROFILE = home;
process.env.APPDATA = process.env.LOCALAPPDATA = tmp('appdata');

const express = require('express');
const { getDb } = require('../server/db');
const { createApp } = require('../server/index');
const service = require('../server/services/claudeMcpConfigService');
const { getDesktopConfigPath } = require('../server/services/claudeDesktopPaths');
const cli = require('../server/services/claudeCliRunner');
const apiRoutes = require('../server/routes/apiRoutes');
const upstreamAdapter = require('../server/services/upstreamAdapter');
const { stopAntigravityWatcher } = require('../server/services/antigravitySyncService');

// Any outbound HTTPS from the router under test is a bug: block it, record it, fail at the end
const outboundAttempts = [];
require('https').request = (opts) => {
  outboundAttempts.push(String(opts?.hostname || opts?.host || opts));
  throw new Error('outbound HTTPS blocked in test');
};

const SCRIPT = path.resolve(__dirname, '..', 'bin', 'mcp-server.mjs');
const KEY = 'sk-test-mcp-router-key-000000';
// Multi-byte characters so a 400 KB reply crosses stdout chunk boundaries mid-character.
// The reply cap (MAX_REPLY_CHARS in bin/mcp-server.mjs) is 100000 characters.
const REPLY_LIMIT = 100000;
const BIG_REPLY = 'λ'.repeat(200000);
const configFile = () => path.join(process.env.CLAUDE_DESKTOP_CONFIG_DIR, 'claude_desktop_config.json');
const readConfig = () => JSON.parse(fs.readFileSync(configFile(), 'utf8'));

const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(server));
});
const close = (server) => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });

function fakeRouter(seen) {
  return (req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      seen.push({ url: req.url, auth: req.headers.authorization, body });
      const send = (status, data, headers = {}) => {
        res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
        res.end(JSON.stringify(data));
      };
      if (req.url === '/v1/models') {
        return send(200, { data: [
          { id: 'gemini-x', owned_by: 'gemini', name: 'Gemini X' },
          { id: 'combo-code', owned_by: 'ai-router-combo', description: 'Virtual Combo' }
        ] });
      }
      if (body.model === 'slow') return;
      if (body.model === 'big' || body.model === 'exact') {
        const content = body.model === 'big' ? BIG_REPLY : BIG_REPLY.slice(0, REPLY_LIMIT);
        return send(200, { choices: [{ message: { content } }] }, { 'X-AI-Router-Model': 'gemini-x' });
      }
      if (body.model === 'bad') return send(400, { error: { message: `Unknown model, key ${KEY}` } });
      if (body.model === 'boom') return send(503, { error: { message: 'All accounts exhausted' } });
      return send(200, { choices: [{ message: { content: 'hello from fake' } }] },
        { 'X-AI-Router-Model': 'gemini-x', 'X-AI-Router-Account': 'acct-1' });
    });
  };
}

/** Minimal newline-delimited JSON-RPC client; fails on any non-protocol stdout line. */
async function startMcp(url, extraEnv = {}) {
  const child = spawn(process.execPath, [SCRIPT], {
    env: { ...process.env, AI_ROUTER_URL: url, AI_ROUTER_KEY: KEY, ...extraEnv },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  const pending = new Map();
  const garbage = [];
  let buffer = '';
  let stderr = '';
  child.stderr.on('data', (c) => { stderr += c; });
  child.stdout.setEncoding('utf8'); // multi-byte characters can straddle chunk boundaries
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      try {
        const msg = JSON.parse(line);
        assert.strictEqual(msg.jsonrpc, '2.0');
        pending.get(msg.id)?.(msg);
      } catch (_) {
        garbage.push(line);
      }
    }
  });

  let nextId = 0;
  const write = (msg) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  const rpc = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => reject(new Error(`MCP ${method} timed out: ${stderr}`)), 10000);
    pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    write({ id, method, params });
  });

  const init = await rpc('initialize', {
    protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' }
  });
  assert.strictEqual(init.result.serverInfo.name, 'brakthroonam-router');
  write({ method: 'notifications/initialized' });

  const call = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).result;
  const stop = async () => {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 3000);
    await exited;
    clearTimeout(timer);
    assert.deepStrictEqual(garbage, [], 'stdout must carry only JSON-RPC');
    assert.strictEqual(buffer, '');
    assert.ok(!stderr.includes(KEY), 'key leaked to stderr');
  };
  return { rpc, call, stop };
}

async function testMcpServer() {
  const seen = [];
  const router = await listen(fakeRouter(seen));
  const url = `http://127.0.0.1:${router.address().port}`;
  const mcp = await startMcp(url);

  const { result } = await mcp.rpc('tools/list');
  assert.deepStrictEqual(result.tools.map((t) => t.name).sort(), ['ask_model', 'list_models']);
  assert.deepStrictEqual(result.tools.find((t) => t.name === 'ask_model').inputSchema.required.sort(), ['model', 'prompt']);

  const list = (await mcp.call('list_models')).content[0].text;
  assert.ok(list.indexOf('combo-code') < list.indexOf('gemini-x'), 'combos come first');

  const ok = await mcp.call('ask_model', { model: 'combo-code', prompt: 'hi', system: 'be brief' });
  assert.ok(!ok.isError);
  // Reply carries the model only; the router's account header is deliberately not forwarded to the chat
  assert.strictEqual(ok.content[0].text, 'hello from fake\n\n[model: gemini-x]');
  assert.ok(!ok.content[0].text.includes('acct-1'), 'account must not leak into tool output');
  const sent = seen.at(-1);
  assert.strictEqual(sent.auth, `Bearer ${KEY}`);
  assert.deepStrictEqual(sent.body, {
    model: 'combo-code',
    messages: [{ role: 'system', content: 'be brief' }, { role: 'user', content: 'hi' }],
    max_tokens: 4096,
    stream: false
  });

  const bad = await mcp.call('ask_model', { model: 'bad', prompt: 'hi' });
  assert.ok(bad.isError);
  assert.match(bad.content[0].text, /HTTP 400: Unknown model/);
  assert.ok(!bad.content[0].text.includes(KEY));
  const boom = await mcp.call('ask_model', { model: 'boom', prompt: 'hi' });
  assert.ok(boom.isError);
  assert.match(boom.content[0].text, /HTTP 503: All accounts exhausted/);
  await mcp.stop();

  const impatient = await startMcp(url, { AI_ROUTER_TIMEOUT_MS: '300' });
  const slow = await impatient.call('ask_model', { model: 'slow', prompt: 'hi' });
  assert.ok(slow.isError);
  assert.match(slow.content[0].text, /không trả lời sau/);
  await impatient.stop();
  await close(router);

  const offline = await startMcp(url); // the port is closed now
  for (const res of [await offline.call('list_models'), await offline.call('ask_model', { model: 'x', prompt: 'y' })]) {
    assert.ok(res.isError);
    assert.match(res.content[0].text, /Router chưa chạy.*khởi động/);
  }
  await offline.stop();
  console.log('  ok - MCP server over stdio');
}

async function testConfigService() {
  const calls = [];
  const runClaude = async (cliPath, args) => {
    calls.push({ cliPath, args });
    if (args[1] === 'remove') throw new Error('No MCP server found with name: brakthroonam-router');
    return { stdout: '', stderr: '' };
  };
  service._setTestOverrides({ findClaude: () => 'fake-claude', runClaude });

  const original = JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } });
  fs.writeFileSync(configFile(), original);
  const first = await service.configure(4567);
  assert.deepStrictEqual(first.targets, { desktop: 'configured', claudeCode: 'configured' });

  const key = getDb().prepare("SELECT key FROM api_keys WHERE id = 'key_claude_mcp' AND is_active = 1").get().key;
  const entry = { command: process.execPath, args: [SCRIPT], env: { AI_ROUTER_URL: 'http://127.0.0.1:4567', AI_ROUTER_KEY: key } };
  assert.deepStrictEqual(readConfig(), { theme: 'dark', mcpServers: { other: { command: 'x' }, 'brakthroonam-router': entry } });
  assert.deepStrictEqual(calls.map((c) => c.args.slice(0, 5)), [
    ['mcp', 'remove', '--scope', 'user', 'brakthroonam-router'],
    ['mcp', 'add-json', '--scope', 'user', 'brakthroonam-router']
  ]);
  assert.deepStrictEqual(JSON.parse(calls[1].args[5]), { type: 'stdio', ...entry });
  assert.ok(!JSON.stringify(first).includes(key), 'key must not be returned');

  await service.configure(4568);
  assert.strictEqual(fs.readFileSync(`${configFile()}.ai-router-backup`, 'utf8'), original, 'backup made once');
  assert.strictEqual(service.getStatus(4568).desktopConfigured, true);
  assert.strictEqual(service.getStatus(9999).desktopConfigured, false);
  assert.strictEqual(service.getStatus(4568).claudeCodeCli, 'not_configured');
  fs.writeFileSync(path.join(process.env.AI_ROUTER_HOME_DIR, '.claude.json'),
    JSON.stringify({ mcpServers: { 'brakthroonam-router': readConfig().mcpServers['brakthroonam-router'] } }));
  assert.strictEqual(service.getStatus(4568).claudeCodeCli, 'configured');

  const restored = await service.restore();
  assert.strictEqual(restored.targets.claudeCode, 'removed', '"not found" counts as removed');
  assert.deepStrictEqual(readConfig(), JSON.parse(original));
  assert.strictEqual(service.getStatus(4568).hasBackup, false);
  console.log('  ok - merge, backup, status, restore');

  for (const damaged of ['{ not json', '[]', '{"mcpServers": []}']) {
    calls.length = 0;
    fs.writeFileSync(configFile(), damaged);
    await assert.rejects(service.configure(4567), /Chưa ghi gì/);
    await assert.rejects(service.restore(), /Chưa ghi gì/);
    assert.strictEqual(fs.readFileSync(configFile(), 'utf8'), damaged);
    assert.ok(!fs.existsSync(`${configFile()}.ai-router-backup`));
    assert.strictEqual(calls.length, 0);
  }
  fs.rmSync(configFile());
  console.log('  ok - damaged config refused');

  service._setTestOverrides({ findClaude: () => null, runClaude });
  const noCli = await service.configure(4567);
  assert.strictEqual(noCli.targets.claudeCode, 'cli_missing');
  assert.strictEqual(service.getStatus(1).claudeCodeCli, 'cli_missing');
  assert.strictEqual(calls.length, 0);

  service._setTestOverrides({
    findClaude: () => 'fake-claude',
    runClaude: async (_, args) => { throw new Error(`failed ${args.join(' ')}`); }
  });
  const failed = await service.configure(4567);
  assert.strictEqual(failed.targets.claudeCode, 'failed');
  assert.ok(!failed.message.includes(key), 'CLI errors must be redacted');

  service._setTestOverrides({ isSea: () => true, findClaude: () => null });
  const before = fs.readFileSync(configFile(), 'utf8');
  await assert.rejects(service.configure(4567), /chưa hỗ trợ bản \.exe/);
  await assert.rejects(service.restore(), /chưa hỗ trợ bản \.exe/);
  assert.strictEqual(fs.readFileSync(configFile(), 'utf8'), before);
  console.log('  ok - CLI missing/failing and SEA build');
}

async function testRoutes() {
  service._setTestOverrides({ findClaude: () => null });
  const app = express();
  app.use('/api', apiRoutes);
  const server = await listen(app);
  const base = `http://127.0.0.1:${server.address().port}/api/clients`;
  const post = async (action) => {
    const res = await fetch(`${base}/claude-mcp/${action}`, { method: 'POST' });
    return { status: res.status, data: await res.json() };
  };
  assert.strictEqual((await post('configure')).status, 200);
  const status = await (await fetch(`${base}/status`)).json();
  assert.strictEqual(status.claudeMcp.desktopConfigured, true);
  assert.strictEqual(status.claudeMcp.scriptPath, SCRIPT);
  assert.strictEqual((await post('restore')).status, 200);
  fs.writeFileSync(configFile(), 'broken');
  const bad = await post('configure');
  assert.strictEqual(bad.status, 500);
  assert.match(bad.data.error, /Chưa ghi gì/);
  await close(server);
  console.log('  ok - /api/clients routes');
}

function testDesktopPathResolution() {
  const saved = process.env.CLAUDE_DESKTOP_CONFIG_DIR;
  delete process.env.CLAUDE_DESKTOP_CONFIG_DIR;
  try {
    if (process.platform !== 'win32') return;
    const home = process.env.AI_ROUTER_HOME_DIR;
    const file = 'claude_desktop_config.json';
    const classic = path.join(home, 'AppData', 'Roaming', 'Claude', file);
    assert.strictEqual(getDesktopConfigPath(), classic);
    const packaged = path.join(home, 'AppData', 'Local', 'Packages', 'Claude_abc', 'LocalCache', 'Roaming', 'Claude');
    fs.mkdirSync(packaged, { recursive: true });
    assert.strictEqual(getDesktopConfigPath(), path.join(packaged, file));
    const data = path.join(home, 'AppData', 'Local', 'Claude-Data', 'claude_abc');
    fs.mkdirSync(data, { recursive: true });
    assert.strictEqual(getDesktopConfigPath(), path.join(data, file));
    console.log('  ok - desktop config path resolution');
  } finally {
    process.env.CLAUDE_DESKTOP_CONFIG_DIR = saved;
  }
}

/** Real round trip through a .cmd shim like the npm install creates. */
async function testCmdShim() {
  if (process.platform !== 'win32') return;
  const dir = path.join(tmp('shim'), 'a b & (c)');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'echo.js'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)))');
  const shim = path.join(dir, 'claude.cmd');
  fs.writeFileSync(shim, `@"${process.execPath}" "%~dp0echo.js" %*\r\n`);
  const args = ['mcp', 'add-json', JSON.stringify({ args: ['C:\\x y\\A&B\\s.mjs'], env: { P: '%PATH% ^ | > ! "q"' } })];
  const { stdout } = await cli.runClaudeCli(shim, args);
  assert.deepStrictEqual(JSON.parse(stdout), args);

  fs.writeFileSync(path.join(dir, 'echo.js'), 'process.stderr.write("nope"); process.exit(1)');
  await assert.rejects(cli.runClaudeCli(shim, args), (err) => err.message === 'nope');
  console.log('  ok - .cmd shim argument quoting');
}

/** Points the desktop config at an empty temp folder; returns the config file path. */
function freshDesktopDir() {
  process.env.CLAUDE_DESKTOP_CONFIG_DIR = tmp('desktop-case');
  return configFile();
}

/** Records argument lists; `failWith(args)` returns an error message to throw, or null. */
function recordingRunner(failWith = () => null) {
  const calls = [];
  const runClaude = async (cliPath, args) => {
    calls.push(args);
    const message = failWith(args);
    if (message) throw new Error(message);
    return { stdout: '', stderr: '' };
  };
  return { calls, runClaude };
}

const NOT_FOUND = (args) => (args[1] === 'remove' ? 'No MCP server found with name: brakthroonam-router' : null);

async function testMcpProtocolEdges() {
  const seen = [];
  const router = await listen(fakeRouter(seen));
  const url = `http://127.0.0.1:${router.address().port}`;
  const mcp = await startMcp(url);
  const isProtocolError = (msg) => Boolean(msg.error) || msg.result?.isError === true;

  const unknown = await mcp.rpc('tools/call', { name: 'delete_everything', arguments: {} });
  assert.ok(isProtocolError(unknown), `unknown tool must fail: ${JSON.stringify(unknown)}`);

  const invalid = [
    { model: 'combo-code' }, // prompt missing
    { model: 'combo-code', prompt: '' },
    { model: 'combo-code', prompt: 42 },
    { model: 'combo-code', prompt: 'hi', max_tokens: -5 },
    { model: 'combo-code', prompt: 'hi', max_tokens: 70000 }, // above the 65536 cap
    { model: 'combo-code', prompt: 'hi', max_tokens: 1.5 },
    { model: '', prompt: 'hi' }
  ];
  for (const args of invalid) {
    const msg = await mcp.rpc('tools/call', { name: 'ask_model', arguments: args });
    assert.ok(isProtocolError(msg), `invalid args ${JSON.stringify(args)} must fail: ${JSON.stringify(msg)}`);
  }
  assert.strictEqual(seen.length, 0, 'rejected calls must never reach the router');

  const alive = await mcp.call('ask_model', { model: 'combo-code', prompt: 'still running' });
  assert.ok(!alive.isError, 'server keeps serving after bad calls');
  await mcp.stop();

  const big = await startMcp(url);
  const truncated = await big.call('ask_model', { model: 'big', prompt: 'long' });
  assert.ok(!truncated.isError);
  assert.strictEqual(truncated.content[0].text,
    `${BIG_REPLY.slice(0, REPLY_LIMIT)}\n\n[đã cắt bớt, câu trả lời dài ${BIG_REPLY.length} ký tự]\n\n[model: gemini-x]`,
    'over-cap reply cut at the limit with a notice, multi-byte text intact');
  const exact = await big.call('ask_model', { model: 'exact', prompt: 'edge' });
  assert.strictEqual(exact.content[0].text, `${BIG_REPLY.slice(0, REPLY_LIMIT)}\n\n[model: gemini-x]`,
    'reply exactly at the cap is not cut');
  await big.stop();

  const impatient = await startMcp(url, { AI_ROUTER_TIMEOUT_MS: '300' });
  assert.ok((await impatient.call('ask_model', { model: 'slow', prompt: 'hi' })).isError);
  const recovered = await impatient.call('ask_model', { model: 'combo-code', prompt: 'hi' });
  assert.ok(!recovered.isError, 'server survives a timed-out request');
  assert.match(recovered.content[0].text, /^hello from fake/);
  await impatient.stop();
  await close(router);
  console.log('  ok - unknown tool, invalid args, large reply, timeout recovery');
}

/** Real createApp() with requireApiKey=true; the Claude upstream is replaced by a local stand-in. */
async function testAskAgainstRealRouterApp() {
  const REAL_KEY = 'sk-test-real-router-key-111111';
  const upstreamHits = [];
  const fakeAnthropic = await listen((req, res) => {
    req.resume();
    req.on('end', () => {
      upstreamHits.push(req.url);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5',
        content: [{ type: 'text', text: 'real router ok' }], stop_reason: 'end_turn',
        usage: { input_tokens: 1, output_tokens: 3 }
      }));
    });
  });
  const fakePort = fakeAnthropic.address().port;
  upstreamAdapter._setTestOverrides({
    urlRewriter: (urlStr) => {
      const u = new URL(urlStr);
      return `http://127.0.0.1:${fakePort}${u.pathname}${u.search}`;
    }
  });

  const db = getDb();
  db.prepare("INSERT OR REPLACE INTO api_keys (id, name, key, is_active) VALUES ('k_mcp_real', 'mcp real test', ?, 1)").run(REAL_KEY);
  db.prepare(`INSERT OR REPLACE INTO provider_accounts (id, provider, name, email, auth_type, api_key, priority, is_active, probed_models)
    VALUES ('acc_mcp_real', 'claude', 'acc_mcp_real', 'acc@example.com', 'api_key', 'sk-ant-fake-upstream', 1, 1, NULL)`).run();
  const originalSettings = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get()?.value;
  const settings = originalSettings ? JSON.parse(originalSettings) : {};
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('app_config', ?)")
    .run(JSON.stringify({ ...settings, requireApiKey: true }));

  const server = await listen(createApp());
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const authorized = await startMcp(url, { AI_ROUTER_KEY: REAL_KEY });
    const reply = await authorized.call('ask_model', { model: 'claude-sonnet-5-5', prompt: 'ping' });
    assert.ok(!reply.isError, `Bearer key must be accepted: ${reply.content[0].text}`);
    assert.match(reply.content[0].text, /^real router ok/);
    await authorized.stop();

    const wrong = await startMcp(url, { AI_ROUTER_KEY: 'sk-wrong-key-0000000' });
    const denied = await wrong.call('ask_model', { model: 'claude-sonnet-5-5', prompt: 'ping' });
    assert.ok(denied.isError);
    assert.match(denied.content[0].text, /HTTP 401/);
    assert.ok(!denied.content[0].text.includes('sk-wrong-key'));
    await wrong.stop();

    const anonymous = await startMcp(url, { AI_ROUTER_KEY: '' });
    const none = await anonymous.call('ask_model', { model: 'claude-sonnet-5-5', prompt: 'ping' });
    assert.ok(none.isError);
    assert.match(none.content[0].text, /HTTP 401/);
    await anonymous.stop();

    assert.strictEqual(upstreamHits.length, 1, 'only the authorized call reaches the upstream');
    console.log('  ok - ask_model through real createApp with requireApiKey=true');
  } finally {
    stopAntigravityWatcher();
    upstreamAdapter._setTestOverrides(null);
    // Later routes read every active Claude key account for model discovery; this one must not survive
    db.prepare("DELETE FROM provider_accounts WHERE id = 'acc_mcp_real'").run();
    db.prepare("DELETE FROM api_keys WHERE id = 'k_mcp_real'").run();
    db.prepare("UPDATE settings SET value = ? WHERE key = 'app_config'").run(originalSettings ?? JSON.stringify(settings));
    await close(server);
    await close(fakeAnthropic);
  }
}

async function testRestoreWhenNeverConfigured() {
  const file = freshDesktopDir();
  const { calls, runClaude } = recordingRunner(NOT_FOUND);
  service._setTestOverrides({ findClaude: () => 'fake-claude', runClaude });
  const res = await service.restore();
  assert.deepStrictEqual(res.targets, { desktop: 'removed', claudeCode: 'removed' });
  assert.ok(!fs.existsSync(file), 'restore must not create a desktop config');
  assert.ok(!fs.existsSync(`${file}.ai-router-backup`));
  assert.deepStrictEqual(calls, [['mcp', 'remove', '--scope', 'user', 'brakthroonam-router']]);
  console.log('  ok - restore without prior configure is a no-op');
}

async function testRoundTripKeepsFormatting() {
  const file = freshDesktopDir();
  const { runClaude } = recordingRunner();
  service._setTestOverrides({ findClaude: () => 'fake-claude', runClaude });
  const original = '{\n    "zeta": {"nested": [1, 2.50, null]},\n    "mcpServers": {\n        "zz-first": {"command": "z"},\n'
    + '        "aa-second": {"command": "a", "args": []}\n    },\n    "name": "Tiếng Việt ✓"\n}';
  fs.writeFileSync(file, original);

  await service.configure(4567);
  assert.deepStrictEqual(Object.keys(readConfig()), ['zeta', 'mcpServers', 'name']);
  assert.deepStrictEqual(Object.keys(readConfig().mcpServers), ['zz-first', 'aa-second', 'brakthroonam-router']);

  await service.restore();
  assert.deepStrictEqual(readConfig(), JSON.parse(original));
  assert.deepStrictEqual(Object.keys(readConfig().mcpServers), ['zz-first', 'aa-second'], 'sibling order kept');
  assert.ok(!fs.existsSync(`${file}.ai-router-backup`), 'restore drops the backup');
  console.log('  ok - configure then restore keeps content, key order and unicode');
}

async function testConfigureIsIdempotent() {
  const file = freshDesktopDir();
  const { calls, runClaude } = recordingRunner();
  service._setTestOverrides({ findClaude: () => 'fake-claude', runClaude });
  const original = JSON.stringify({ mcpServers: { other: { command: 'x' } } });
  fs.writeFileSync(file, original);

  await service.configure(4567);
  const keyAfterFirst = getDb().prepare("SELECT key FROM api_keys WHERE id = 'key_claude_mcp' AND is_active = 1").get().key;
  await service.configure(4999);

  const cfg = readConfig();
  assert.deepStrictEqual(Object.keys(cfg.mcpServers), ['other', 'brakthroonam-router'], 'one entry, sibling kept');
  assert.strictEqual(cfg.mcpServers['brakthroonam-router'].env.AI_ROUTER_URL, 'http://127.0.0.1:4999', 'new port applied');
  assert.strictEqual(cfg.mcpServers['brakthroonam-router'].env.AI_ROUTER_KEY, keyAfterFirst, 'dedicated key reused');
  assert.strictEqual(fs.readFileSync(`${file}.ai-router-backup`, 'utf8'), original, 'backup unchanged by second configure');
  assert.deepStrictEqual(calls.map((args) => args.slice(0, 2).join(' ')),
    ['mcp remove', 'mcp add-json', 'mcp remove', 'mcp add-json']);
  assert.match(calls.at(-1)[5], /127\.0\.0\.1:4999/);
  console.log('  ok - configure twice is idempotent');
}

async function testCliMissingKeepsDesktop() {
  const file = freshDesktopDir();
  service._setTestOverrides({
    findClaude: () => null,
    runClaude: async () => { throw new Error('CLI must not run when it is missing'); }
  });
  const res = await service.configure(4567);
  assert.strictEqual(res.targets.desktop, 'configured');
  assert.strictEqual(res.targets.claudeCode, 'cli_missing');
  assert.ok(readConfig().mcpServers['brakthroonam-router'], 'desktop entry written despite missing CLI');
  assert.strictEqual(service.getStatus(4567).desktopConfigured, true);
  assert.strictEqual(service.getStatus(4567).claudeCodeCli, 'cli_missing');

  const off = await service.restore();
  assert.strictEqual(off.targets.claudeCode, 'cli_missing');
  assert.strictEqual(readConfig().mcpServers['brakthroonam-router'], undefined, 'desktop entry removed');
  assert.ok(fs.existsSync(file));
  console.log('  ok - missing CLI reported, desktop still configured');
}

async function testRouteRedactsCliFailureAndStatusSkipsCli() {
  freshDesktopDir();
  const calls = [];
  service._setTestOverrides({
    findClaude: () => 'fake-claude',
    runClaude: async (cliPath, args) => {
      calls.push(args);
      throw new Error(`CLI exploded while running: ${args.join(' ')}`); // echoes the key, like a real failure
    }
  });
  const app = express();
  app.use('/api', apiRoutes);
  const server = await listen(app);
  const base = `http://127.0.0.1:${server.address().port}/api/clients`;
  try {
    const res = await fetch(`${base}/claude-mcp/configure`, { method: 'POST' });
    const body = await res.json();
    assert.strictEqual(res.status, 200, 'CLI failure is reported, not a 500');
    assert.strictEqual(body.targets.claudeCode, 'failed');
    const key = getDb().prepare("SELECT key FROM api_keys WHERE id = 'key_claude_mcp' AND is_active = 1").get().key;
    assert.ok(!JSON.stringify(body).includes(key), 'router key must not appear in the API response');
    assert.ok(JSON.stringify(body).includes('***'), 'key replaced by redaction marker');

    calls.length = 0;
    const status = await (await fetch(`${base}/status`)).json();
    assert.strictEqual(calls.length, 0, 'GET /clients/status must not invoke the Claude CLI runner');
    assert.ok(status.claudeMcp, 'status still reports claudeMcp');
  } finally {
    await close(server);
  }
  console.log('  ok - CLI failure redacted in route; status never runs CLI');
}

(async () => {
  console.log('claudeMcp');
  testDesktopPathResolution();
  await testCmdShim();
  await testMcpServer();
  await testConfigService();
  await testRoutes();
  await testMcpProtocolEdges();
  await testAskAgainstRealRouterApp();
  await testRestoreWhenNeverConfigured();
  await testRoundTripKeepsFormatting();
  await testConfigureIsIdempotent();
  await testCliMissingKeepsDesktop();
  await testRouteRedactsCliFailureAndStatusSkipsCli();
  assert.deepStrictEqual(outboundAttempts, [], 'tests must not reach external hosts');
  console.log('claudeMcp: all passed');
  service._setTestOverrides();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
