/**
 * Secrets stay on this machine: /api answers only local connections, account lists never
 * carry raw keys or OAuth credentials, the provider path parameter cannot change the SQL,
 * and the old built-in client key (public in the source) is retired on startup.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const h = require('./gateway-harness');
const { adminApiSameOriginGuard } = require('../../server/routes/admin-api-same-origin-guard');
const clientConfig = require('../../server/services/clientConfigService');

const LEGACY_KEY = clientConfig.LEGACY_MASTER_KEYS[0];

function runGuard(remoteAddress) {
  let result = { nextCalled: false, status: null, body: null };
  const res = {
    status(code) { result.status = code; return this; },
    json(body) { result.body = body; return this; }
  };
  const req = { socket: { remoteAddress }, headers: { host: '127.0.0.1:20129' }, method: 'GET', path: '/keys' };
  adminApiSameOriginGuard(req, res, () => { result.nextCalled = true; });
  return result;
}

module.exports = async function securityCases(testCase, port) {
  const codexDir = path.join(h.tmpHome, '.codex');
  const tomlPath = path.join(codexDir, 'config.toml');
  const authPath = path.join(codexDir, 'auth.json');
  const masterKey = () => h.getDb().prepare("SELECT key, is_active FROM api_keys WHERE id = 'key_master_codex'").get();

  await testCase('Security: /api refuses connections from other machines, even with no browser headers', async () => {
    for (const remote of ['192.0.2.10', '::ffff:198.51.100.7', '2001:db8::5', undefined]) {
      const out = runGuard(remote);
      assert.strictEqual(out.nextCalled, false, String(remote));
      assert.strictEqual(out.status, 403);
      assert.strictEqual(out.body.code, 'ADMIN_API_REMOTE_REJECTED');
    }
    for (const local of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
      assert.strictEqual(runGuard(local).nextCalled, true, local);
    }
  });

  await testCase('Security: /v1 waives the key only for this machine while Require API Key is off', async () => {
    const { checkApiKey } = require('../../server/routes/proxyRoutes');
    const db = h.getDb();
    const saved = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
    const setRequire = (on) => db.prepare(`
      INSERT INTO settings (key, value) VALUES ('app_config', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(JSON.stringify({ ...(saved ? JSON.parse(saved.value) : {}), requireApiKey: on }));
    const run = (remoteAddress, headers = {}) => {
      const out = { next: false, status: null };
      const res = { status(code) { out.status = code; return this; }, json() { return this; } };
      checkApiKey({ socket: { remoteAddress }, headers, baseUrl: '/v1', path: '/chat/completions' }, res, () => { out.next = true; });
      return out;
    };
    try {
      setRequire(false);
      assert.strictEqual(run('127.0.0.1').next, true, 'local IDE with dummy-key');
      const remote = run('192.0.2.44', { authorization: 'Bearer dummy-key' });
      assert.strictEqual(remote.next, false);
      assert.strictEqual(remote.status, 401);
      assert.strictEqual(run('192.0.2.44', { authorization: `Bearer ${h.ROUTER_KEY}` }).next, true);

      setRequire(true);
      assert.strictEqual(run('127.0.0.1').status, 401, 'Require API Key on covers local too');
      assert.strictEqual(run('127.0.0.1', { 'x-api-key': h.ROUTER_KEY }).next, true);
    } finally {
      if (saved) db.prepare("UPDATE settings SET value = ? WHERE key = 'app_config'").run(saved.value);
      else db.prepare("DELETE FROM settings WHERE key = 'app_config'").run();
    }
  });

  await testCase('Security: account list and account responses never include raw keys or credentials', async () => {
    h.reset();
    h.addAccount('sec1', { key: 'sk-ant-secret-value-123456' });
    h.getDb().prepare("UPDATE provider_accounts SET credentials = ? WHERE id = 'sec1'").run(JSON.stringify({ refreshToken: 'rt-secret' }));

    const list = await h.request(port, 'GET', '/api/providers/claude/accounts');
    assert.strictEqual(list.status, 200, list.raw);
    assert.strictEqual(list.data.length, 1);
    assert.ok(list.data[0].masked_key.includes('••••'));
    for (const res of [list, await h.request(port, 'PATCH', '/api/providers/claude/accounts/sec1', { name: 'renamed' })]) {
      assert.strictEqual(res.status, 200, res.raw);
      assert.ok(!res.raw.includes('secret-value'), res.raw);
      assert.ok(!res.raw.includes('rt-secret'), res.raw);
      assert.ok(!res.raw.includes('raw_key') && !res.raw.includes('"credentials"'), res.raw);
    }

    const revealed = await h.request(port, 'POST', '/api/providers/claude/accounts/sec1/reveal-key');
    assert.strictEqual(revealed.status, 200, revealed.raw);
    assert.strictEqual(revealed.data.key, 'sk-ant-secret-value-123456');
    assert.strictEqual(revealed.headers['cache-control'], 'no-store');
    const wrongProvider = await h.request(port, 'POST', '/api/providers/codex/accounts/sec1/reveal-key');
    assert.strictEqual(wrongProvider.status, 404);
  });

  await testCase('Security: provider path parameter is bound, not spliced into SQL', async () => {
    h.reset();
    h.addAccount('sec2', { key: 'sk-ant-other-account-999' });
    const injected = encodeURIComponent("x') OR 1=1 --");
    const res = await h.request(port, 'GET', `/api/providers/${injected}/accounts`);
    assert.strictEqual(res.status, 200, res.raw);
    assert.deepStrictEqual(res.data, []);
  });

  await testCase('Security: new client keys are long random values', async () => {
    const a = await h.request(port, 'POST', '/api/keys', { name: 'k1' });
    const b = await h.request(port, 'POST', '/api/keys', { name: 'k2' });
    assert.ok(/^sk-airouter-[0-9a-f]{48}$/.test(a.data.key), a.raw);
    assert.notStrictEqual(a.data.key, b.data.key);
    h.getDb().prepare('DELETE FROM api_keys WHERE id IN (?, ?)').run(a.data.id, b.data.id);
  });

  await testCase('Security: legacy built-in key is rotated and Codex config follows; the old key stops working', async () => {
    h.getDb().prepare(`
      INSERT INTO api_keys (id, name, key, is_active) VALUES ('key_master_codex', 'Master', ?, 1)
      ON CONFLICT(id) DO UPDATE SET key = excluded.key, is_active = 1
    `).run(LEGACY_KEY);
    fs.mkdirSync(codexDir, { recursive: true });
    fs.writeFileSync(tomlPath, `model_provider = "brakthroonam"\n\n[model_providers.brakthroonam.http_headers]\nAuthorization = "Bearer ${LEGACY_KEY}"\n`);
    fs.writeFileSync(authPath, JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: LEGACY_KEY, keep: 1 }));

    assert.strictEqual(clientConfig.retireLegacyMasterKeys(), true);
    const row = masterKey();
    assert.ok(/^sk-airouter-master-[0-9a-f]{48}$/.test(row.key), row.key);
    assert.strictEqual(row.is_active, 1);
    assert.ok(fs.readFileSync(tomlPath, 'utf8').includes(`Bearer ${row.key}"`));
    assert.ok(!fs.readFileSync(tomlPath, 'utf8').includes(LEGACY_KEY));
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(authPath, 'utf8')), { auth_mode: 'apikey', OPENAI_API_KEY: row.key, keep: 1 });

    const old = await h.request(port, 'GET', '/anthropic/v1/models', null, { 'x-api-key': LEGACY_KEY });
    assert.strictEqual(old.status, 401, old.raw);

    // Nothing left to rotate the second time
    assert.strictEqual(clientConfig.retireLegacyMasterKeys(), false);
    assert.strictEqual(masterKey().key, row.key);
  });

  await testCase('Security: Codex 1-click writes the install key, reuses it, and status/restore recognise it', async () => {
    const before = masterKey().key;
    clientConfig.configureCodex(20129);
    clientConfig.configureCodex(20129);
    assert.strictEqual(masterKey().key, before);
    assert.strictEqual(JSON.parse(fs.readFileSync(authPath, 'utf8')).OPENAI_API_KEY, before);
    assert.strictEqual(clientConfig.getCodexStatus(20129).authClean, true);

    clientConfig.restoreCodex();
    fs.rmSync(codexDir, { recursive: true, force: true });
    h.getDb().prepare("DELETE FROM api_keys WHERE id = 'key_master_codex'").run();
  });
};
