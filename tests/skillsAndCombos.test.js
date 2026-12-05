const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const http = require('http');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-skills-home-'));
const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-skills-db-'));
process.env.AI_ROUTER_HOME_DIR = tmpHome;
process.env.DATA_DIR = tmpDb;

const express = require('express');
const { getDb } = require('../server/db');
const skillSync = require('../server/services/skillSyncService');
const comboService = require('../server/services/comboService');
const apiRoutes = require('../server/routes/apiRoutes');
const proxyRoutes = require('../server/routes/proxyRoutes');

function requestJson(baseUrl, method, reqPath, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, baseUrl);
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = http.request(
      url,
      {
        method,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
          : {}
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: raw ? JSON.parse(raw) : null });
          } catch {
            resolve({ status: res.statusCode, data: raw });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runTests() {
  getDb();
  let passed = 0;

  async function testCase(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`✅ PASS: ${name}`);
    } catch (err) {
      console.error(`❌ FAIL: ${name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }

  const paths = skillSync.getTargetPaths();

  await testCase('Test 1 - Scan skips helper dirs & parses YAML folded descriptions', () => {
    // Seed valid skills + non-skill helper folders
    const tasteDir = path.join(paths.antigravity, 'design-taste-frontend');
    fs.mkdirSync(tasteDir, { recursive: true });
    fs.writeFileSync(
      path.join(tasteDir, 'SKILL.md'),
      '---\r\nname: design-taste-frontend\r\ndescription: >-\r\n  tasteskill 2.5.1,\r\n  the anti-slop skill.\r\nhooks:\r\n  Stop: []\r\nmetadata:\r\n  version: "2.5.1"\r\n---\r\n\r\n# Body\r\n',
      'utf8'
    );

    const claudeShared = path.join(paths.claude, '_shared', 'lib');
    const claudeCommon = path.join(paths.claude, 'common');
    const codexSystem = path.join(paths.codex, '.system');
    fs.mkdirSync(claudeShared, { recursive: true });
    fs.mkdirSync(claudeCommon, { recursive: true });
    fs.mkdirSync(codexSystem, { recursive: true });

    skillSync.syncSkills('antigravity');

    const catalog = skillSync.listAllGlobalSkills();
    assert.strictEqual(catalog.summary.total, 5);
    assert.strictEqual(catalog.summary.coreCount, 4);
    assert.strictEqual(catalog.summary.customCount, 1);

    const taste = catalog.skills.find((s) => s.id === 'design-taste-frontend');
    assert(taste, 'design-taste-frontend should be scanned');
    assert.strictEqual(taste.description, 'tasteskill 2.5.1, the anti-slop skill.');
    assert.strictEqual(taste.version, '2.5.1');
    assert.strictEqual(taste.installedTargets.antigravity, true);
    assert.strictEqual(taste.installedTargets.codex, false);
    assert(!catalog.skills.some((s) => ['_shared', 'common', '.system'].includes(s.id)));
  });

  await testCase('Test 2 - createGlobalSkill validates ID, blocks traversal & duplicates', () => {
    assert.throws(
      () => skillSync.createGlobalSkill({ id: '../evil', description: 'bad' }),
      (err) => err.statusCode === 400
    );

    const created = skillSync.createGlobalSkill({
      id: 'my-custom-skill',
      name: 'My Custom Skill',
      description: 'Custom automation helper',
      version: '1.0.0',
      body: '# Custom Skill\nStep 1\n',
      targets: ['antigravity', 'codex']
    });

    assert.strictEqual(created.id, 'my-custom-skill');
    assert.strictEqual(created.installedTargets.antigravity, true);
    assert.strictEqual(created.installedTargets.codex, true);
    assert.strictEqual(created.installedTargets.claude, false);

    assert.throws(
      () => skillSync.createGlobalSkill({ id: 'my-custom-skill', description: 'dup' }),
      (err) => err.statusCode === 409
    );
  });

  await testCase('Test 3 - updateOrUpgradeGlobalSkill bumps version, preserves hooks & syncs', () => {
    const res = skillSync.updateOrUpgradeGlobalSkill('design-taste-frontend', {
      description: 'Updated description',
      version: '2.5.2',
      body: '# Updated Body\n',
      syncToInstalledApps: true
    });
    assert.strictEqual(res.skill.version, '2.5.2');
    assert.strictEqual(res.skill.description, 'Updated description');
    assert(res.skill.content.includes('hooks:'), 'extra frontmatter hooks should be preserved');
  });

  await testCase('Test 4 - syncSingleSkill installs/uninstalls per app & archives last active copy', () => {
    // Install custom skill to claude
    const inst = skillSync.syncSingleSkill('my-custom-skill', 'claude', 'install');
    assert.strictEqual(inst.skill.installedTargets.claude, true);
    assert.strictEqual(inst.skill.installedTargets.antigravity, true);
    assert.strictEqual(inst.skill.installedTargets.codex, true);

    // Uninstall from codex and claude (antigravity still active)
    skillSync.syncSingleSkill('my-custom-skill', 'codex', 'uninstall');
    const afterCodexOff = skillSync.syncSingleSkill('my-custom-skill', 'claude', 'uninstall');
    assert.strictEqual(afterCodexOff.skill.status, 'active');
    assert.strictEqual(afterCodexOff.skill.installedTargets.antigravity, true);
    assert.strictEqual(afterCodexOff.skill.installedTargets.codex, false);
    assert.strictEqual(afterCodexOff.skill.installedTargets.claude, false);

    // Uninstall from last remaining app (antigravity) -> safely disables instead of deleting!
    const lastOff = skillSync.syncSingleSkill('my-custom-skill', 'antigravity', 'uninstall');
    assert.strictEqual(lastOff.status, 'disabled');
    assert.strictEqual(lastOff.skill.status, 'disabled');
    assert(fs.existsSync(path.join(skillSync.getDisabledSkillsDir(), 'my-custom-skill', 'SKILL.md')));
  });

  await testCase('Test 5 - toggleGlobalSkill disables & restores exact previously installed apps', () => {
    // Re-enable my-custom-skill
    const enabled = skillSync.toggleGlobalSkill('my-custom-skill', true);
    assert.strictEqual(enabled.status, 'active');
    assert.strictEqual(enabled.skill.installedTargets.antigravity, true);

    // Sync todo to codex then toggle todo off and back on
    skillSync.syncSingleSkill('todo', 'codex', 'install');
    assert(fs.existsSync(path.join(tmpHome, '.codex', 'AGENTS_RULES.md')));

    const disabledTodo = skillSync.toggleGlobalSkill('todo', false);
    assert.strictEqual(disabledTodo.status, 'disabled');
    assert(!fs.existsSync(path.join(paths.antigravity, 'todo')));
    assert(!fs.existsSync(path.join(paths.codex, 'todo')));

    const restoredTodo = skillSync.toggleGlobalSkill('todo', true);
    assert.strictEqual(restoredTodo.status, 'active');
    assert.strictEqual(restoredTodo.skill.installedTargets.antigravity, true);
    assert.strictEqual(restoredTodo.skill.installedTargets.codex, true);
  });

  await testCase('Test 6 - upgradeCoreOrSyncSkill updates core template & syncs drift', () => {
    // Modify antigravity todo SKILL.md to simulate outdated version
    const todoFile = path.join(paths.antigravity, 'todo', 'SKILL.md');
    fs.writeFileSync(todoFile, '---\nname: todo\ndescription: "old"\n---\nold body\n', 'utf8');

    const before = skillSync.listAllGlobalSkills().skills.find((s) => s.id === 'todo');
    assert.strictEqual(before.hasUpdate, true);

    const upgraded = skillSync.upgradeCoreOrSyncSkill('todo');
    assert.strictEqual(upgraded.skill.hasUpdate, false);
    assert.strictEqual(upgraded.skill.hasDrift, false);
  });

  await testCase('Test 7 - deleteGlobalSkill removes permanently from all dirs & archive', () => {
    const res = skillSync.deleteGlobalSkill('my-custom-skill');
    assert.strictEqual(res.success, true);
    assert(!fs.existsSync(path.join(paths.antigravity, 'my-custom-skill')));
    assert(!fs.existsSync(path.join(skillSync.getDisabledSkillsDir(), 'my-custom-skill')));
    const catalog = skillSync.listAllGlobalSkills();
    assert(!catalog.skills.some((s) => s.id === 'my-custom-skill'));
  });

  await testCase('Test 8 - Combo is_active toggle & HTTP API / proxy filtering', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', apiRoutes);
    app.use('/v1', proxyRoutes);

    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Create combo via API
      const createRes = await requestJson(baseUrl, 'POST', '/api/combos', {
        name: 'combo-custom-test',
        strategy: 'fallback',
        models: ['gemini-3.8-flash-high', 'gpt-4o'],
        is_active: 1
      });
      assert.strictEqual(createRes.status, 200);
      assert.strictEqual(createRes.data.is_active, 1);

      // Should appear in /v1/models
      const modelsActive = await requestJson(baseUrl, 'GET', '/v1/models');
      assert(modelsActive.data.data.some((m) => m.id === 'combo-custom-test'));

      // Toggle off via API
      const toggleOff = await requestJson(baseUrl, 'PATCH', `/api/combos/${createRes.data.id}/toggle`, { is_active: 0 });
      assert.strictEqual(toggleOff.status, 200);
      assert.strictEqual(toggleOff.data.is_active, 0);

      // Should NOT appear in /v1/models when disabled
      const modelsDisabled = await requestJson(baseUrl, 'GET', '/v1/models');
      assert(!modelsDisabled.data.data.some((m) => m.id === 'combo-custom-test'));

      // Calling disabled combo in /v1/chat/completions should return 400 cleanly
      const chatDisabled = await requestJson(baseUrl, 'POST', '/v1/chat/completions', {
        model: 'combo-custom-test',
        messages: [{ role: 'user', content: 'hi' }]
      });
      assert.strictEqual(chatDisabled.status, 400);
      assert(chatDisabled.data.error.message.includes('disabled'));

      // Verify GET /api/skills and /api/skills/status routes don't collide
      const skillsStatusRes = await requestJson(baseUrl, 'GET', '/api/skills/status');
      assert.strictEqual(skillsStatusRes.status, 200);
      assert(skillsStatusRes.data.targets.antigravity);

      const skillsListRes = await requestJson(baseUrl, 'GET', '/api/skills');
      assert.strictEqual(skillsListRes.status, 200);
      assert(Array.isArray(skillsListRes.data.skills));

      // Test 9 inside same HTTP context: POST /api/skills/sync-all
      const bulkSelectedRes = await requestJson(baseUrl, 'POST', '/api/skills/sync-all', {
        target: 'claude',
        skillIds: ['design-taste-frontend']
      });
      assert.strictEqual(bulkSelectedRes.status, 200);
      assert.strictEqual(bulkSelectedRes.data.syncedCount, 1);
      assert(fs.existsSync(path.join(paths.claude, 'design-taste-frontend', 'SKILL.md')));

      const bulkAllRes = await requestJson(baseUrl, 'POST', '/api/skills/sync-all', {
        target: 'codex'
      });
      assert.strictEqual(bulkAllRes.status, 200);
      assert.strictEqual(bulkAllRes.data.syncedCount, 5);
      assert(fs.existsSync(path.join(paths.codex, 'design-taste-frontend', 'SKILL.md')));

      comboService.deleteCombo(createRes.data.id);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  if (process.exitCode) {
    process.exit(1);
  }
  console.log(`\n🎉 ALL ${passed}/8 SKILLS & COMBOS TESTS (INCLUDING BULK SYNC-ALL) PASSED!`);
}

runTests().finally(() => {
  try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(tmpDb, { recursive: true, force: true }); } catch {}
});
