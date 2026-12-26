const assert = require('assert');
const fs = require('fs');
const path = require('path');
const h = require('./gateway-harness');
const { LEGACY_MASTER_KEYS } = require('../../server/services/clientConfigService');

module.exports = async function clientConfigCases(testCase, port) {
  const dir = path.join(h.tmpHome, '.claude');
  const file = path.join(dir, 'settings.json');
  const backup = `${file}.ai-router-backup`;
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const call = (action) => h.request(port, 'POST', `/api/clients/claude-code/${action}`);
  const status = async () => (await h.request(port, 'GET', '/api/clients/status')).data.claudeCode;
  const write = (data) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  };
  const original = { model: 'opus', env: { ANTHROPIC_API_KEY: 'sk-ant-user', ANTHROPIC_BASE_URL: 'https://proxy.example', KEEP: '1' } };

  await testCase('Configure sets only the gateway variables, with a private key that is never returned', async () => {
    h.reset();
    write(original);
    const res = await call('configure');
    assert.strictEqual(res.status, 200, res.raw);
    const { env, model } = read();
    assert.strictEqual(model, 'opus');
    assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/anthropic$/.test(env.ANTHROPIC_BASE_URL));
    assert.strictEqual(env.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY, '1');
    assert.strictEqual(env.KEEP, '1');
    assert.ok(!('ANTHROPIC_API_KEY' in env));
    const key = env.ANTHROPIC_AUTH_TOKEN;
    assert.ok(key.length > 40 && !LEGACY_MASTER_KEYS.includes(key));
    assert.strictEqual(h.getDb().prepare("SELECT key FROM api_keys WHERE id = 'key_claude_code' AND is_active = 1").get().key, key);
    const info = await status();
    assert.ok(info.isConfigured && info.hasBackup && info.modelCount === 0);
    assert.ok(!res.raw.includes(key) && !JSON.stringify(info).includes(key));
  });

  await testCase('Second configure reuses the key and keeps the original backup; restore keeps later edits', async () => {
    const key = read().env.ANTHROPIC_AUTH_TOKEN;
    const saved = fs.readFileSync(backup, 'utf8');
    await call('configure');
    assert.strictEqual(read().env.ANTHROPIC_AUTH_TOKEN, key);
    assert.strictEqual(fs.readFileSync(backup, 'utf8'), saved);
    const edited = read();
    write({ ...edited, theme: 'dark', env: { ...edited.env, ADDED: '2' } });
    assert.strictEqual((await call('restore')).status, 200);
    assert.deepStrictEqual(read(), { ...original, theme: 'dark', env: { ...original.env, ADDED: '2' } });
    assert.ok(!fs.existsSync(backup));
    assert.strictEqual((await status()).isConfigured, false);
  });

  await testCase('No settings file before: restore leaves none; restore without setup changes nothing', async () => {
    fs.rmSync(dir, { recursive: true, force: true });
    await call('configure');
    await call('restore');
    assert.ok(!fs.existsSync(file));
    write(original);
    await call('restore');
    assert.deepStrictEqual(read(), original);
  });

  await testCase('Damaged settings.json: error, nothing written', async () => {
    for (const damaged of ['{"env": {', '[1]', '{"env": "x"}']) {
      write(damaged);
      for (const action of ['configure', 'restore']) {
        const res = await call(action);
        if (action === 'configure' || damaged) assert.strictEqual(res.status, 500, `${action} ${damaged}`);
      }
      assert.strictEqual(fs.readFileSync(file, 'utf8'), damaged);
      assert.deepStrictEqual(fs.readdirSync(dir), ['settings.json']);
    }
  });

  await testCase('CLAUDE_CONFIG_DIR takes precedence', async () => {
    const other = path.join(h.tmpHome, 'custom-config');
    process.env.CLAUDE_CONFIG_DIR = other;
    try {
      await call('configure');
      assert.ok(fs.existsSync(path.join(other, 'settings.json')));
    } finally {
      delete process.env.CLAUDE_CONFIG_DIR;
    }
  });
};
