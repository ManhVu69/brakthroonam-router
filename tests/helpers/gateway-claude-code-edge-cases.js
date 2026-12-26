const assert = require('assert');
const fs = require('fs');
const path = require('path');
const h = require('./gateway-harness');

module.exports = async function claudeCodeEdgeCases(testCase, port) {
  const home = path.join(h.tmpHome, '.claude');
  const file = path.join(home, 'settings.json');
  const backup = `${file}.ai-router-backup`;
  const call = (action) => h.request(port, 'POST', `/api/clients/claude-code/${action}`);
  const status = async () => (await h.request(port, 'GET', '/api/clients/status')).data.claudeCode;
  const reset = () => fs.rmSync(home, { recursive: true, force: true });
  const write = (text) => {
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(file, text);
  };

  await testCase('Damaged settings.json: configure writes no backup and leaves the file untouched', async () => {
    reset();
    const damaged = '{"env": {"ANTHROPIC_BASE_URL": "https://x" ';
    write(damaged);
    const res = await call('configure');
    assert.strictEqual(res.status, 500);
    assert.ok(!fs.existsSync(backup), 'no backup for a file that was never changed');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), damaged);
    assert.ok(!res.raw.includes('ANTHROPIC_BASE_URL'), 'error must not echo file content');
  });

  await testCase('Restore on a file damaged after configure: error, backup kept for a later retry', async () => {
    reset();
    write(JSON.stringify({ env: { KEEP: '1' } }));
    assert.strictEqual((await call('configure')).status, 200);
    assert.ok(fs.existsSync(backup));
    const damaged = '{"env": [';
    fs.writeFileSync(file, damaged);
    const res = await call('restore');
    assert.strictEqual(res.status, 500);
    assert.ok(fs.existsSync(backup), 'backup must survive a failed restore');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), damaged);
  });

  await testCase('Corrupt backup: restore removes only router values, sets the backup aside and succeeds', async () => {
    for (const damaged of ['{"env":', '', '[1]', '{}']) {
      reset();
      write(JSON.stringify({ env: { KEEP: '1' } }));
      await call('configure');
      fs.writeFileSync(backup, damaged);
      const res = await call('restore');
      assert.strictEqual(res.status, 200, res.raw);
      assert.ok(res.data.message.includes('không khôi phục được giá trị gốc'));
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { env: { KEEP: '1' } });
      assert.ok(!fs.existsSync(backup));
      assert.strictEqual(fs.readFileSync(`${backup}.corrupt`, 'utf8'), damaged);
    }
  });

  await testCase('Corrupt backup: values the user has since changed are kept', async () => {
    reset();
    await call('configure');
    const env = { ANTHROPIC_BASE_URL: 'https://proxy.example', ANTHROPIC_AUTH_TOKEN: 'sk-user', ANTHROPIC_API_KEY: 'sk-ant-user' };
    write(JSON.stringify({ env: { ...env, CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: '1' } }));
    fs.writeFileSync(backup, 'x');
    assert.strictEqual((await call('restore')).status, 200);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { env });
  });

  await testCase('CLAUDE_CONFIG_DIR set: the default ~/.claude is never created', async () => {
    reset();
    const other = path.join(h.tmpHome, 'alt-config');
    process.env.CLAUDE_CONFIG_DIR = other;
    try {
      assert.strictEqual((await call('configure')).status, 200);
      assert.ok(fs.existsSync(path.join(other, 'settings.json')));
      assert.ok(!fs.existsSync(file), 'default location must stay untouched');
      assert.strictEqual((await call('restore')).status, 200);
      assert.ok(!fs.existsSync(path.join(other, 'settings.json.ai-router-backup')));
    } finally {
      delete process.env.CLAUDE_CONFIG_DIR;
    }
  });

  await testCase('Configure and restore leave no temp files behind', async () => {
    reset();
    write(JSON.stringify({ env: { KEEP: '1' } }));
    await call('configure');
    assert.deepStrictEqual(fs.readdirSync(home).sort(), ['settings.json', 'settings.json.ai-router-backup']);
    await call('restore');
    assert.deepStrictEqual(fs.readdirSync(home), ['settings.json']);
  });

  await testCase('Status: user edits that move ANTHROPIC_BASE_URL away make it report not configured', async () => {
    reset();
    write(JSON.stringify({ env: { KEEP: '1' } }));
    await call('configure');
    assert.strictEqual((await status()).isConfigured, true);
    const edited = JSON.parse(fs.readFileSync(file, 'utf8'));
    edited.env.ANTHROPIC_BASE_URL = 'https://api.anthropic.com';
    fs.writeFileSync(file, JSON.stringify(edited));
    assert.strictEqual((await status()).isConfigured, false);
    await call('restore');
  });
};
