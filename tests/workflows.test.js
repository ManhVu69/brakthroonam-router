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
const proxyRoutes = require('../server/routes/proxyRoutes');
const taskTrackerService = require('../server/services/taskTrackerService');
const usageService = require('../server/services/usageService');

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

    await testCase('Test 6 - Rich Markdown, Output Contracts, Subagent guidance & Codex AGENTS_RULES.md sync', async () => {
      const codexSync = await requestJson(baseUrl, 'POST', '/api/workflows/sync', { targets: ['codex'] });
      assert.strictEqual(codexSync.status, 200);
      assert.strictEqual(codexSync.data.syncStatus.targets.codex.installed, true);

      const previewRes = await requestJson(baseUrl, 'GET', '/api/workflows/preview');
      assert.strictEqual(previewRes.status, 200);
      const todoFile = previewRes.data.flowFiles.find((f) => f.slug === 'todo');
      assert(todoFile, 'todo flow markdown should exist in preview');
      assert(todoFile.content.includes('[FLOW:todo · Bước 1/4: plan]'), 'should contain progress marker instruction');
      assert(todoFile.content.includes('Đầu ra bắt buộc (Output Contract)'), 'should contain Output Contract');
      assert(todoFile.content.includes('Thực thi Subagent độc lập'), 'default todo review step should include subagent instructions');
      assert(todoFile.content.includes('model gợi ý: `pro`'), 'default todo review subagent should specify pro model');
      assert(todoFile.content.includes('flow:todo'), 'should include Gateway model hint');

      const codexRulesPath = path.join(tmpHome, '.codex', 'AGENTS_RULES.md');
      assert(fs.existsSync(codexRulesPath), 'Codex AGENTS_RULES.md should exist after codex /flow sync');
      const rulesText = fs.readFileSync(codexRulesPath, 'utf8');
      assert(rulesText.includes('## 5. /flow (Multi-Flow Orchestrator)'), 'AGENTS_RULES.md should embed /flow orchestrator section');

      const codexUnsync = await requestJson(baseUrl, 'POST', '/api/workflows/unsync', { target: 'codex' });
      assert.strictEqual(codexUnsync.status, 200);
      assert(!fs.existsSync(codexRulesPath), 'AGENTS_RULES.md should be removed when codex has neither core skills nor /flow');
    });

    await testCase('Test 7 - /flow Simulator & Auto-Sync on Save', async () => {
      // Simulate registered flow
      const regSim = await requestJson(baseUrl, 'POST', '/api/workflows/simulate', {
        command: '/flow todo Thêm chức năng đăng nhập'
      });
      assert.strictEqual(regSim.status, 200);
      assert.strictEqual(regSim.data.matched, true);
      assert.strictEqual(regSim.data.mode, 'registered');
      assert.strictEqual(regSim.data.flowSlug, 'todo');
      assert.strictEqual(regSim.data.steps.length, 4);
      assert.strictEqual(regSim.data.promptRemainder, 'Thêm chức năng đăng nhập');
      assert.strictEqual(regSim.data.steps[3].runAsSubagent, true);
      assert.strictEqual(regSim.data.steps[3].subagentModel, 'pro');

      // Simulate ad-hoc chaining
      const adhocSim = await requestJson(baseUrl, 'POST', '/api/workflows/simulate', {
        command: '/flow plan code test Tối ưu bảng Usage'
      });
      assert.strictEqual(adhocSim.status, 200);
      assert.strictEqual(adhocSim.data.matched, true);
      assert.strictEqual(adhocSim.data.mode, 'adhoc');
      assert.deepStrictEqual(adhocSim.data.steps.map((s) => s.key), ['plan', 'code', 'test']);
      assert.strictEqual(adhocSim.data.promptRemainder, 'Tối ưu bảng Usage');

      // Simulate /flow list & unknown command
      const listSim = await requestJson(baseUrl, 'POST', '/api/workflows/simulate', { command: '/flow list' });
      assert.strictEqual(listSim.status, 200);
      assert.strictEqual(listSim.data.mode, 'list');

      const unknownSim = await requestJson(baseUrl, 'POST', '/api/workflows/simulate', { command: '/flow nonexistent hello' });
      assert.strictEqual(unknownSim.status, 200);
      assert.strictEqual(unknownSim.data.matched, false);

      // Simulate inactive flow
      const inactiveSim = await requestJson(baseUrl, 'POST', '/api/workflows/simulate', { command: '/flow ui-build Fix button' });
      assert.strictEqual(inactiveSim.status, 200);
      assert.strictEqual(inactiveSim.data.matched, false);
      assert.strictEqual(inactiveSim.data.mode, 'inactive');

      // Auto-sync on PUT when antigravity is already installed & claude is NOT installed
      const listRes = await requestJson(baseUrl, 'GET', '/api/workflows');
      const customWf = listRes.data.workflows.find((w) => w.slug === 'ui-build');
      const autoRes = await requestJson(baseUrl, 'PUT', `/api/workflows/${customWf.id}`, {
        isActive: true,
        name: 'UI Build Auto-Synced',
        steps: [
          ...customWf.steps,
          {
            key: 'benchmark',
            title: 'Đo tốc độ dựng trang',
            instruction: 'Đo LCP và kiểm tra bundle size.',
            outputContract: 'Bảng LCP <= 1.2s',
            comboRef: 'combo-test',
            runAsSubagent: true,
            subagentModel: 'flash'
          }
        ],
        autoSync: true
      });
      assert.strictEqual(autoRes.status, 200);
      assert.strictEqual(autoRes.data.autoSync.synced, true);
      assert.deepStrictEqual(autoRes.data.autoSync.targets, ['antigravity']);
      assert.strictEqual(autoRes.data.syncStatus.targets.antigravity.inSync, true);
      assert.strictEqual(autoRes.data.syncStatus.targets.claude.installed, false);

      const paths = skillSync.getTargetPaths();
      const syncedCustomMd = fs.readFileSync(path.join(paths.antigravity, 'flow', 'flows', 'ui-build.md'), 'utf8');
      assert(syncedCustomMd.includes('Đo LCP và kiểm tra bundle size.'), 'autoSync should immediately write updated flow to installed target');
      assert(syncedCustomMd.includes('Bảng LCP <= 1.2s'), 'autoSync markdown should contain custom outputContract');
    });

    await testCase('Test 8 - Export & Import JSON (merge & overwrite)', async () => {
      const exportRes = await requestJson(baseUrl, 'GET', '/api/workflows/export');
      assert.strictEqual(exportRes.status, 200);
      assert(Array.isArray(exportRes.data.workflows) && exportRes.data.workflows.length >= 5);

      // Merge mode skips existing 'todo' and creates 'perf-audit'
      const mergeRes = await requestJson(baseUrl, 'POST', '/api/workflows/import', {
        mode: 'merge',
        workflows: [
          {
            slug: 'todo',
            name: 'Should Be Skipped In Merge',
            steps: [{ key: 'plan', title: 'X', instruction: 'Y' }]
          },
          {
            slug: 'perf-audit',
            name: 'Performance Audit Flow',
            description: 'Audit SQL & React rendering.',
            mode: 'readonly',
            steps: [
              {
                key: 'profile',
                title: 'Profile CPU & Queries',
                instruction: 'Collect slow query timings',
                outputContract: 'Top 5 bottlenecks table',
                comboRef: 'combo-plan',
                runAsSubagent: true,
                subagentModel: 'flash_lite'
              }
            ]
          }
        ]
      });
      assert.strictEqual(mergeRes.status, 200);
      assert.strictEqual(mergeRes.data.created, 1);
      assert.strictEqual(mergeRes.data.skipped, 1);
      assert.strictEqual(mergeRes.data.updated, 0);
      assert.strictEqual(mergeRes.data.workflows.find((w) => w.slug === 'todo').name, 'Feature Pipeline');

      // Overwrite mode updates existing 'perf-audit'
      const overwriteRes = await requestJson(baseUrl, 'POST', '/api/workflows/import', {
        mode: 'overwrite',
        workflows: [
          {
            slug: 'perf-audit',
            name: 'Performance Audit V2',
            mode: 'readonly',
            steps: [
              {
                key: 'profile',
                title: 'Deep Flamegraph Audit',
                instruction: 'Analyze flamegraphs & bundles',
                comboRef: 'combo-review'
              }
            ]
          }
        ]
      });
      assert.strictEqual(overwriteRes.status, 200);
      assert.strictEqual(overwriteRes.data.updated, 1);
      assert.strictEqual(overwriteRes.data.workflows.find((w) => w.slug === 'perf-audit').name, 'Performance Audit V2');

      // Invalid import returns 400
      const badImport = await requestJson(baseUrl, 'POST', '/api/workflows/import', { workflows: [] });
      assert.strictEqual(badImport.status, 400);
    });

    await testCase('Test 9 - taskTrackerService builds dynamic /flow stages & parses [FLOW:...] markers', () => {
      const stagesResult = taskTrackerService.buildPipelineStages({
        commandType: '/flow ui-build',
        isAgentActuallyWorking: true,
        lastUserPrompt: '/flow ui-build Thiết kế lại trang Checkout',
        rawStepsAfterPrompt: [
          {
            step_index: 2,
            content: '[FLOW:ui-build · Bước 1/3: design] Đã chốt layout\n[FLOW:ui-build · Bước 2/3: code] Đang viết Checkout.jsx',
            created_at: '2026-12-08T10:00:00Z'
          }
        ],
        recentToolCalls: [
          { stepIndex: 2, name: 'read_file', args: { Path: 'DESIGN.md' }, createdAt: '2026-12-08T10:00:01Z' },
          { stepIndex: 3, name: 'edit_file', args: { Path: 'Checkout.jsx' }, createdAt: '2026-12-08T10:00:05Z' }
        ]
      });

      assert.strictEqual(stagesResult.workflowMeta.isCustomFlow, true);
      assert.strictEqual(stagesResult.workflowMeta.flowSlug, 'ui-build');
      assert.strictEqual(stagesResult.stages.length, 3);
      assert.strictEqual(stagesResult.stages[0].status, 'completed');
      assert.strictEqual(stagesResult.stages[1].status, 'running');
      assert.strictEqual(stagesResult.stages[2].status, 'pending');
      assert.strictEqual(stagesResult.stages[2].key || stagesResult.stages[2].stepKey, 'benchmark');
      assert.strictEqual(stagesResult.stages[2].runAsSubagent, true);

      // Ad-hoc flow stages
      const adhocStages = taskTrackerService.buildPipelineStages({
        commandType: '/flow plan code test',
        isAgentActuallyWorking: false,
        lastUserPrompt: 'Làm ơn chạy /flow plan code test Bổ sung dark mode',
        rawStepsAfterPrompt: [
          { step_index: 5, content: '[FLOW:custom · Bước 3/3: test] Tất cả test đã pass', created_at: '2026-12-08T10:05:00Z' }
        ],
        recentToolCalls: []
      });
      assert.strictEqual(adhocStages.stages.length, 3);
      assert.deepStrictEqual(adhocStages.stages.map((s) => s.stepKey), ['plan', 'code', 'test']);
      assert.strictEqual(adhocStages.stages[2].status, 'completed');
    });

    await testCase('Test 10 - proxyRoutes flow:<slug>:<step> routing & usageService byFlow attribution', () => {
      const routeReview = proxyRoutes.resolveFlowRouting('flow:todo:review', {});
      assert.strictEqual(routeReview.isFlowModel, true);
      assert.strictEqual(routeReview.flowSlug, 'todo');
      assert.strictEqual(routeReview.flowStep, 'review');
      assert.strictEqual(routeReview.effectiveModelTarget, 'combo-review');

      const routeHeader = proxyRoutes.resolveFlowRouting('gemini-4-hydrogen-high', {
        'x-ai-router-flow': 'ui-build',
        'x-ai-router-step': 'benchmark'
      });
      assert.strictEqual(routeHeader.isFlowModel, false);
      assert.strictEqual(routeHeader.flowSlug, 'ui-build');
      assert.strictEqual(routeHeader.flowStep, 'benchmark');
      assert.strictEqual(routeHeader.effectiveModelTarget, 'gemini-4-hydrogen-high');

      const routeMissing = proxyRoutes.resolveFlowRouting('flow:does-not-exist', {});
      assert(routeMissing.error, 'missing flow virtual model should return an error');

      usageService.logUsage({
        provider: 'gemini',
        account_id: 'acc_flow_1',
        account_name: 'flow@example.com',
        model: 'gemini-3.8-flash-high',
        requested_model: 'flow:todo:review',
        agent_role: 'reviewer',
        prompt_tokens: 1200,
        completion_tokens: 400,
        duration_ms: 850,
        status: 'ok'
      });

      usageService.logUsage({
        provider: 'claude',
        account_id: 'acc_flow_2',
        account_name: 'claude-flow@example.com',
        model: 'claude-sonnet-5-5',
        requested_model: 'combo-code',
        agent_role: 'coder',
        prompt_tokens: 600,
        completion_tokens: 200,
        duration_ms: 510,
        status: 'ok',
        flow_slug: 'ui-build',
        flow_step: 'code'
      });

      const summary = usageService.getUsageSummary();
      assert(Array.isArray(summary.byFlow), 'getUsageSummary should return byFlow array');
      const todoBucket = summary.byFlow.find((r) => r.flow_slug === 'todo');
      const uiBucket = summary.byFlow.find((r) => r.flow_slug === 'ui-build');
      assert(todoBucket && todoBucket.total_tokens === 1600, 'todo bucket should aggregate 1600 tokens');
      assert(uiBucket && uiBucket.total_tokens === 800, 'ui-build bucket should aggregate 800 tokens');

      const filteredLogs = usageService.getRecentLogs(20, { flow_slug: 'todo' });
      assert.strictEqual(filteredLogs.length, 1);
      assert.strictEqual(filteredLogs[0].flow_slug, 'todo');
      assert.strictEqual(filteredLogs[0].flow_step, 'review');

      const detectedTranscriptFlow = usageService.detectRoleFromTranscript([
        JSON.stringify({ source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '/flow perf-audit Kiểm tra query' })
      ]);
      assert.strictEqual(detectedTranscriptFlow.flowSlug, 'perf-audit');
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  if (process.exitCode) {
    process.exit(1);
  }
  console.log(`\n🎉 ALL ${passed}/10 WORKFLOW MULTI-FLOW TESTS PASSED!`);
}

runTests().finally(() => {
  try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(tmpDb, { recursive: true, force: true }); } catch {}
});
