const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const http = require('http');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-wf-home-'));
const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-wf-db-'));
process.env.AI_ROUTER_HOME_DIR = tmpHome;
process.env.DATA_DIR = tmpDb;

const express = require('express');
const { getDb } = require('../server/db');
const skillSync = require('../server/services/skillSyncService');
const apiRoutes = require('../server/routes/apiRoutes');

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

  const app = express();
  app.use(express.json());
  app.use('/api', apiRoutes);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const paths = skillSync.getTargetPaths();

  try {
    let customId = null;
    let copyId = null;

    await testCase('Test 1 - Default 4 workflows seeded cleanly', async () => {
      const res = await requestJson(baseUrl, 'GET', '/api/workflows');
      assert.strictEqual(res.status, 200);
      assert(Array.isArray(res.data.workflows));
      const slugs = res.data.workflows.map((w) => w.slug);
      assert.deepStrictEqual(slugs, ['todo', 'fix', 'planning', 'ask']);
      assert.strictEqual(res.data.syncStatus.needsSync, true);
    });

    await testCase('Test 2 - POST /api/workflows validates slugs, duplicates & empty steps', async () => {
      const reservedRes = await requestJson(baseUrl, 'POST', '/api/workflows', {
        slug: 'list',
        name: 'Reserved',
        steps: [{ key: 'a', title: 'Step A' }]
      });
      assert.strictEqual(reservedRes.status, 400);

      const invalidRes = await requestJson(baseUrl, 'POST', '/api/workflows', {
        slug: '!!!',
        name: 'Invalid',
        steps: [{ key: 'a', title: 'Step A' }]
      });
      assert.strictEqual(invalidRes.status, 400);

      const emptyStepsRes = await requestJson(baseUrl, 'POST', '/api/workflows', {
        slug: 'empty-flow',
        name: 'Empty',
        steps: []
      });
      assert.strictEqual(emptyStepsRes.status, 400);

      const dupRes = await requestJson(baseUrl, 'POST', '/api/workflows', {
        slug: 'todo',
        name: 'Duplicate Todo',
        steps: [{ key: 'plan', title: 'Plan' }]
      });
      assert.strictEqual(dupRes.status, 409);

      const createRes = await requestJson(baseUrl, 'POST', '/api/workflows', {
        slug: 'ui-build',
        name: 'UI Build & Check',
        description: 'Build UI and verify in browser',
        mode: 'standard',
        loopEnabled: false,
        steps: [
          { key: 'design', title: 'Design layout', instruction: 'Plan layout tokens', comboRef: 'combo-plan' },
          { key: 'code', title: 'Code UI', instruction: 'Write components', comboRef: 'combo-code' },
          { key: 'verify', title: 'Verify UI', instruction: 'Check browser rendering', comboRef: 'combo-test' }
        ]
      });
      assert.strictEqual(createRes.status, 200);
      assert.strictEqual(createRes.data.workflow.slug, 'ui-build');
      assert.strictEqual(createRes.data.workflow.steps.length, 3);
      customId = createRes.data.workflow.id;
    });

    await testCase('Test 3 - Sync /flow writes master SKILL.md + per-flow files & updates syncStatus', async () => {
      const previewRes = await requestJson(baseUrl, 'GET', '/api/workflows/preview');
      assert.strictEqual(previewRes.status, 200);
      assert.strictEqual(previewRes.data.activeCount, 5);
      assert(previewRes.data.masterMarkdown.includes('/flow ui-build'));
      assert(previewRes.data.masterMarkdown.includes('| `verify` |'));

      const syncRes = await requestJson(baseUrl, 'POST', '/api/workflows/sync', {
        targets: ['antigravity']
      });
      assert.strictEqual(syncRes.status, 200);
      assert.strictEqual(syncRes.data.success, true);
      assert.strictEqual(syncRes.data.activeFlowCount, 5);
      assert.strictEqual(syncRes.data.syncStatus.needsSync, false);

      const flowDir = path.join(paths.antigravity, 'flow');
      const masterFile = path.join(flowDir, 'SKILL.md');
      const uiFlowFile = path.join(flowDir, 'flows', 'ui-build.md');
      assert(fs.existsSync(masterFile), 'flow/SKILL.md should exist');
      assert(fs.existsSync(uiFlowFile), 'flow/flows/ui-build.md should exist');
      const masterText = fs.readFileSync(masterFile, 'utf8');
      assert(masterText.includes('/flow ui-build'));
      assert(masterText.includes('Bước Ghép Nóng'));
    });

    await testCase('Test 4 - Update, duplicate, toggle & prune stale flow file on re-sync', async () => {
      const updateRes = await requestJson(baseUrl, 'PUT', `/api/workflows/${customId}`, {
        name: 'UI Build Updated',
        steps: [
          { key: 'design', title: 'Design updated', instruction: 'Updated design step' },
          { key: 'verify', title: 'Verify updated', instruction: 'Updated verify step' }
        ]
      });
      assert.strictEqual(updateRes.status, 200);
      assert.strictEqual(updateRes.data.workflow.name, 'UI Build Updated');
      assert.strictEqual(updateRes.data.syncStatus.needsSync, true);

      const dupRes = await requestJson(baseUrl, 'POST', `/api/workflows/${customId}/duplicate`);
      assert.strictEqual(dupRes.status, 200);
      assert.strictEqual(dupRes.data.workflow.slug, 'ui-build-copy');
      copyId = dupRes.data.workflow.id;

      // Toggle original ui-build off and re-sync -> ui-build.md must be pruned
      const toggleRes = await requestJson(baseUrl, 'PATCH', `/api/workflows/${customId}/toggle`, { isActive: false });
      assert.strictEqual(toggleRes.status, 200);
      assert.strictEqual(toggleRes.data.workflow.isActive, false);

      const resyncRes = await requestJson(baseUrl, 'POST', '/api/workflows/sync', { targets: ['antigravity'] });
      assert.strictEqual(resyncRes.status, 200);
      assert.strictEqual(resyncRes.data.syncStatus.needsSync, false);

      const flowDir = path.join(paths.antigravity, 'flow');
      assert(!fs.existsSync(path.join(flowDir, 'flows', 'ui-build.md')), 'disabled flow file should be pruned');
      assert(fs.existsSync(path.join(flowDir, 'flows', 'ui-build-copy.md')), 'active copy flow file should exist');

      const delRes = await requestJson(baseUrl, 'DELETE', `/api/workflows/${copyId}`);
      assert.strictEqual(delRes.status, 200);
      assert.strictEqual(delRes.data.success, true);

      // Test unsync removes /flow from target & re-sync restores it
      const unsyncRes = await requestJson(baseUrl, 'POST', '/api/workflows/unsync', { target: 'antigravity' });
      assert.strictEqual(unsyncRes.status, 200);
      assert.strictEqual(unsyncRes.data.success, true);
      assert.strictEqual(unsyncRes.data.syncStatus.targets.antigravity.installed, false);
      assert.strictEqual(unsyncRes.data.syncStatus.needsSync, true);
      assert(!fs.existsSync(flowDir), 'flow directory should be removed on unsync');

      const restoreRes = await requestJson(baseUrl, 'POST', '/api/workflows/sync', { targets: ['antigravity'] });
      assert.strictEqual(restoreRes.status, 200);
      assert.strictEqual(restoreRes.data.syncStatus.targets.antigravity.installed, true);
      assert.strictEqual(restoreRes.data.syncStatus.needsSync, false);
    });

    await testCase('Test 5 - skillSyncService.listAllGlobalSkills scans synced flow skill cleanly', () => {
      skillSync.syncSkills('antigravity');
      const catalog = skillSync.listAllGlobalSkills();
      assert.strictEqual(catalog.summary.coreCount, 4);
      const flowSkill = catalog.skills.find((s) => s.id === 'flow');
      assert(flowSkill, 'synced flow skill should appear in Skills Hub');
      assert.strictEqual(flowSkill.isCore, false);
      assert.strictEqual(flowSkill.installedTargets.antigravity, true);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  if (process.exitCode) {
    process.exit(1);
  }
  console.log(`\n🎉 ALL ${passed}/5 WORKFLOW MULTI-FLOW TESTS PASSED!`);
}

runTests().finally(() => {
  try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(tmpDb, { recursive: true, force: true }); } catch {}
});
