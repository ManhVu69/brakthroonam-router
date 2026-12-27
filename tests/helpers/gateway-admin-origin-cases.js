/**
 * The admin API must only answer the dashboard on the router's own origin: other web pages
 * (cross-site, or another localhost port) and DNS-rebound hostnames are refused, while
 * curl/CLI calls, OAuth provider redirects and the /v1 + /anthropic proxies keep working.
 */
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const h = require('./gateway-harness');

module.exports = async function adminOriginCases(testCase, port) {
  const self = `127.0.0.1:${port}`;
  const get = (p, headers) => h.request(port, 'GET', p, null, headers);
  const settingsFile = path.join(h.tmpHome, '.claude', 'settings.json');

  await testCase('Usage chart: preserves the default and accepts only 24h or 48h', async () => {
    const headers = { origin: `http://${self}`, 'sec-fetch-site': 'same-origin' };
    const defaultChart = await get('/api/usage/chart', headers);
    const explicit24 = await get('/api/usage/chart?hours=24', headers);
    const explicit48 = await get('/api/usage/chart?hours=48', headers);

    assert.strictEqual(defaultChart.status, 200);
    assert.strictEqual(explicit24.status, 200);
    assert.strictEqual(explicit48.status, 200);
    assert.ok(Array.isArray(defaultChart.data));
    assert.deepStrictEqual(defaultChart.data, explicit24.data);
    assert.ok(Array.isArray(explicit48.data));
    for (const query of ['hours=abc', 'hours=72', 'hours=', 'hours=24&hours=48']) {
      const result = await get(`/api/usage/chart?${query}`, headers);
      assert.strictEqual(result.status, 400);
      assert.strictEqual(result.data.error, 'hours must be 24 or 48');
    }
  });

  await testCase('Admin API: other web pages cannot read keys (cross-site, same-site port, foreign Origin)', async () => {
    const attempts = [
      { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
      { origin: 'http://localhost:3000', 'sec-fetch-site': 'same-site' },
      { origin: 'http://localhost:3000' },
      { origin: 'null' },
      { 'sec-fetch-site': 'cross-site' }
    ];
    for (const headers of attempts) {
      const res = await get('/api/keys', headers);
      assert.strictEqual(res.status, 403, JSON.stringify(headers));
      assert.strictEqual(res.data.code, 'ADMIN_API_CROSS_ORIGIN');
      assert.ok(!res.raw.includes(h.ROUTER_KEY));
      assert.ok(!('access-control-allow-origin' in res.headers));
    }
  });

  await testCase('Admin API: cross-site POST cannot rewrite ~/.claude/settings.json', async () => {
    h.reset();
    fs.rmSync(settingsFile, { force: true });
    h.getDb().prepare("DELETE FROM api_keys WHERE id = 'key_claude_code'").run();
    for (const action of ['configure', 'restore']) {
      const res = await h.request(port, 'POST', `/api/clients/claude-code/${action}`, {}, {
        origin: 'https://evil.example', 'sec-fetch-site': 'cross-site'
      });
      assert.strictEqual(res.status, 403, res.raw);
    }
    const codex = await h.request(port, 'POST', '/api/clients/codex/configure', {}, { origin: 'http://localhost:5173' });
    assert.strictEqual(codex.status, 403, codex.raw);
    assert.ok(!fs.existsSync(settingsFile));
    assert.strictEqual(h.getDb().prepare("SELECT 1 FROM api_keys WHERE id = 'key_claude_code'").get(), undefined);
  });

  await testCase('Admin API: DNS-rebound hostname is refused even when the browser calls it same-origin', async () => {
    const res = await get('/api/keys', { host: `evil.example:${port}`, origin: `http://evil.example:${port}`, 'sec-fetch-site': 'same-origin' });
    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.data.code, 'ADMIN_API_HOST_REJECTED');

    process.env.AI_ROUTER_ALLOWED_HOSTS = 'router.lan, other.lan';
    try {
      const allowed = await get('/api/keys', { host: `router.lan:${port}`, origin: `http://router.lan:${port}`, 'sec-fetch-site': 'same-origin' });
      assert.strictEqual(allowed.status, 200, allowed.raw);
    } finally {
      delete process.env.AI_ROUTER_ALLOWED_HOSTS;
    }
  });

  await testCase('Admin API: own dashboard, LAN host names, curl and OAuth redirects still work', async () => {
    const ok = [
      { origin: `http://${self}`, 'sec-fetch-site': 'same-origin' },
      { 'sec-fetch-site': 'same-origin' },
      { 'sec-fetch-site': 'none' },
      {},
      { host: `localhost:${port}`, origin: `http://localhost:${port}` },
      { host: `192.168.1.20:${port}`, origin: `http://192.168.1.20:${port}` },
      { host: `[::1]:${port}`, origin: `http://[::1]:${port}` }
    ];
    for (const headers of ok) {
      const res = await get('/api/keys', headers);
      assert.strictEqual(res.status, 200, `${JSON.stringify(headers)} -> ${res.raw}`);
      assert.ok(Array.isArray(res.data));
    }
    const write = await h.request(port, 'POST', '/api/keys', { name: 'dash' }, { origin: `http://${self}`, 'sec-fetch-site': 'same-origin' });
    assert.strictEqual(write.status, 200, write.raw);

    // Provider redirect: top-level cross-site navigation to the callback must reach the handler
    const callback = await get('/api/auth/claude/callback?code=x', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' });
    assert.strictEqual(callback.status, 410);
  });

  await testCase('Server app: CORS stays open for /v1 and /anthropic, absent for /api', async () => {
    const { createApp } = require('../../server/index');
    const { stopAntigravityWatcher } = require('../../server/services/antigravitySyncService');
    const server = http.createServer(createApp());
    const appPort = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
    try {
      const preflight = { origin: 'https://some-web-client.example', 'access-control-request-method': 'POST' };
      for (const p of ['/v1/chat/completions', '/anthropic/v1/messages']) {
        const res = await h.request(appPort, 'OPTIONS', p, null, preflight);
        assert.strictEqual(res.headers['access-control-allow-origin'], '*', p);
      }
      const models = await h.request(appPort, 'GET', '/anthropic/v1/models', null, { origin: 'https://some-web-client.example' });
      assert.strictEqual(models.status, 200, models.raw);
      assert.strictEqual(models.headers['access-control-allow-origin'], '*');

      const api = await h.request(appPort, 'OPTIONS', '/api/keys', null, preflight);
      assert.ok(!('access-control-allow-origin' in api.headers));
      const read = await h.request(appPort, 'GET', '/api/keys', null, { origin: 'https://some-web-client.example' });
      assert.strictEqual(read.status, 403);
      assert.ok(!('access-control-allow-origin' in read.headers));
    } finally {
      stopAntigravityWatcher();
      server.closeAllConnections();
      server.close();
    }
  });
};
