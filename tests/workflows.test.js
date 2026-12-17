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
      assert(todoFile.content.includes('[FLOW_STATE: todo | DONE: 1/4 (plan) | NEXT: 2/4 (code → test → review) | MODE: interactive]'), 'should contain concrete FLOW_STATE checkpoint for plan step');
      assert(todoFile.content.includes('--auto'), 'todo markdown should document --auto mode');
      assert(todoFile.content.includes('Nhận lệnh tiếp tục ở lượt sau (Resume)'), 'todo markdown should instruct resume without repeating DONE step');
      assert(todoFile.content.includes('Chạy liền mạch sau khi duyệt'), 'todo markdown should instruct continuous execution after approval');
      assert(todoFile.content.includes('Quy tắc kế thừa `Skill tham chiếu`'), 'todo markdown should state skillRef precedence');
      assert(todoFile.content.includes('Đầu ra bắt buộc (Output Contract)'), 'should contain Output Contract');
      assert(todoFile.content.includes('Thực thi Subagent độc lập'), 'default todo review step should include subagent instructions');
      assert(todoFile.content.includes('model gợi ý: `pro`'), 'default todo review subagent should specify pro model');
      assert(todoFile.content.includes('flow:todo'), 'should include Gateway model hint');

      assert(previewRes.data.masterMarkdown.includes('[FLOW_STATE:'), 'master SKILL.md should document FLOW_STATE checkpoint');
      assert(previewRes.data.masterMarkdown.includes('Quy tắc Resume ở lượt kế tiếp'), 'master SKILL.md should document resume rules');
      assert(previewRes.data.masterMarkdown.includes('--auto'), 'master SKILL.md should document --auto flag');

      const codexRulesPath = path.join(tmpHome, '.codex', 'AGENTS_RULES.md');
      assert(fs.existsSync(codexRulesPath), 'Codex AGENTS_RULES.md should exist after codex /flow sync');
      const rulesText = fs.readFileSync(codexRulesPath, 'utf8');
      assert(rulesText.includes('## 5. /flow (Multi-Flow Orchestrator)'), 'AGENTS_RULES.md should embed /flow orchestrator section');
      assert(rulesText.includes('Ưu tiên điều phối `/flow`'), 'AGENTS_RULES.md should include /flow precedence note');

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
      assert.strictEqual(regSim.data.autoApprove, false);
      assert.strictEqual(regSim.data.steps[0].effectiveApprovalMode, 'always');
      assert.strictEqual(regSim.data.steps[3].runAsSubagent, true);
      assert.strictEqual(regSim.data.steps[3].subagentModel, 'pro');

      // Simulate --auto variants (after slug, before slug, alias -y, ad-hoc)
      const autoAfterRes = await requestJson(baseUrl, 'POST', '/api/workflows/simulate', {
        command: '/flow todo --auto Thêm chức năng đăng nhập'
      });
      assert.strictEqual(autoAfterRes.status, 200);
      assert.strictEqual(autoAfterRes.data.matched, true);
      assert.strictEqual(autoAfterRes.data.flowSlug, 'todo');
      assert.strictEqual(autoAfterRes.data.autoApprove, true);
      assert.strictEqual(autoAfterRes.data.promptRemainder, 'Thêm chức năng đăng nhập');
      assert.strictEqual(autoAfterRes.data.steps[0].approvalMode, 'always');
      assert.strictEqual(autoAfterRes.data.steps[0].effectiveApprovalMode, 'off');
      assert.strictEqual(autoAfterRes.data.steps[0].effectiveRequireApproval, false);
      assert.strictEqual(autoAfterRes.data.steps[0].approvalBypassed, true);

      const autoBeforeRes = await requestJson(baseUrl, 'POST', '/api/workflows/simulate', {
        command: '/flow --auto todo Thêm chức năng đăng nhập'
      });
      assert.strictEqual(autoBeforeRes.status, 200);
      assert.strictEqual(autoBeforeRes.data.matched, true);
      assert.strictEqual(autoBeforeRes.data.flowSlug, 'todo');
      assert.strictEqual(autoBeforeRes.data.autoApprove, true);
      assert.strictEqual(autoBeforeRes.data.promptRemainder, 'Thêm chức năng đăng nhập');
      assert.strictEqual(autoBeforeRes.data.steps[0].effectiveApprovalMode, 'off');

      const autoShortFlagRes = await requestJson(baseUrl, 'POST', '/api/workflows/simulate', {
        command: '/flow todo -y Chạy nhanh'
      });
      assert.strictEqual(autoShortFlagRes.status, 200);
      assert.strictEqual(autoShortFlagRes.data.matched, true);
      assert.strictEqual(autoShortFlagRes.data.autoApprove, true);
      assert.strictEqual(autoShortFlagRes.data.promptRemainder, 'Chạy nhanh');

      const adhocAutoRes = await requestJson(baseUrl, 'POST', '/api/workflows/simulate', {
        command: '/flow plan code test --auto Tối ưu bảng Usage'
      });
      assert.strictEqual(adhocAutoRes.status, 200);
      assert.strictEqual(adhocAutoRes.data.matched, true);
      assert.strictEqual(adhocAutoRes.data.mode, 'adhoc');
      assert.strictEqual(adhocAutoRes.data.autoApprove, true);
      assert.strictEqual(adhocAutoRes.data.promptRemainder, 'Tối ưu bảng Usage');
      assert.strictEqual(adhocAutoRes.data.steps[0].effectiveApprovalMode, 'off');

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

    await testCase('Test 11 - Parallel steps, Adaptive Gate, Conditions & Guardrails Markdown', async () => {
      const createRes = await requestJson(baseUrl, 'POST', '/api/workflows', {
        slug: 'sec-parallel',
        name: 'Parallel Security Gate',
        mode: 'standard',
        guardrails: {
          testCmd: 'node tests/security.test.js',
          buildCmd: 'npm run build',
          lintCmd: 'npx oxlint',
          forbiddenPaths: ['.env', 'server/db/'],
          maxTokenBudget: 150000
        },
        steps: [
          {
            key: 'plan',
            title: 'Plan & Risk Check',
            instruction: 'Analyze architecture before editing',
            comboRef: 'combo-plan',
            approvalMode: 'adaptive'
          },
          {
            key: 'audit',
            title: 'Static Analysis',
            instruction: 'Run static audit',
            comboRef: 'combo-review',
            parallelGroup: 'checks',
            condition: 'Chỉ chạy khi có thay đổi backend hoặc auth',
            runAsSubagent: true,
            subagentModel: 'pro'
          },
          {
            key: 'test',
            title: 'Unit Tests',
            instruction: 'Run test suite',
            comboRef: 'combo-test',
            parallelGroup: 'checks',
            runAsSubagent: true,
            subagentModel: 'flash'
          }
        ]
      });
      assert.strictEqual(createRes.status, 200);
      const wf = createRes.data.workflow;
      assert.strictEqual(wf.guardrails.testCmd, 'node tests/security.test.js');
      assert.deepStrictEqual(wf.guardrails.forbiddenPaths, ['.env', 'server/db/']);
      assert.strictEqual(wf.guardrails.maxTokenBudget, 150000);
      assert.strictEqual(wf.steps[0].approvalMode, 'adaptive');
      assert.strictEqual(wf.steps[0].requireApproval, true);
      assert.strictEqual(wf.steps[1].parallelGroup, 'checks');
      assert.strictEqual(wf.steps[1].condition, 'Chỉ chạy khi có thay đổi backend hoặc auth');

      const previewRes = await requestJson(baseUrl, 'GET', '/api/workflows/preview');
      const secMd = previewRes.data.flowFiles.find((f) => f.slug === 'sec-parallel')?.content || '';
      assert(secMd.includes('Guardrails & Lệnh Chuẩn Dự Án'), 'Markdown should emit Guardrails section');
      assert(secMd.includes('node tests/security.test.js'), 'Markdown should list testCmd guardrail');
      assert(secMd.includes('150,000 tokens'), 'Markdown should include maxTokenBudget');
      assert(secMd.includes('Cổng duyệt thích ứng (Adaptive Gate)'), 'Markdown should emit Adaptive Gate rule');
      assert(secMd.includes('parallel:checks'), 'Markdown should emit parallel group guidance');
      assert(secMd.includes('Chỉ chạy khi có thay đổi backend hoặc auth'), 'Markdown should emit step condition');
    });

    await testCase('Test 12 - Auto-Versioning, Rollback & Reset Built-in Flows', async () => {
      const listRes = await requestJson(baseUrl, 'GET', '/api/workflows');
      const todoWf = listRes.data.workflows.find((w) => w.slug === 'todo');
      const origName = todoWf.name;

      // Update todo flow -> triggers snapshot of v1
      const updRes = await requestJson(baseUrl, 'PUT', `/api/workflows/${todoWf.id}`, {
        name: 'Feature Pipeline Custom V2',
        steps: todoWf.steps,
        versionNote: 'Đổi tên thử nghiệm'
      });
      assert.strictEqual(updRes.status, 200);
      assert.strictEqual(updRes.data.workflow.name, 'Feature Pipeline Custom V2');

      const verRes = await requestJson(baseUrl, 'GET', `/api/workflows/${todoWf.id}/versions`);
      assert.strictEqual(verRes.status, 200);
      assert(verRes.data.versions.length >= 1, 'PUT update should auto-record version snapshot');
      const firstSnap = verRes.data.versions[0];
      assert.strictEqual(firstSnap.name, origName);

      // Restore previous version -> restores origName & creates backup snapshot of V2
      const restoreRes = await requestJson(baseUrl, 'POST', `/api/workflows/${todoWf.id}/versions/${firstSnap.id}/restore`);
      assert.strictEqual(restoreRes.status, 200);
      assert.strictEqual(restoreRes.data.workflow.name, origName);
      assert(restoreRes.data.versions.length >= 2, 'restore should snapshot pre-restore state too');

      // Delete ask built-in flow & mutate fix flow, then reset-builtins
      const askWf = listRes.data.workflows.find((w) => w.slug === 'ask');
      await requestJson(baseUrl, 'DELETE', `/api/workflows/${askWf.id}`);
      const fixWf = listRes.data.workflows.find((w) => w.slug === 'fix');
      await requestJson(baseUrl, 'PUT', `/api/workflows/${fixWf.id}`, {
        name: 'Tampered Fix Name',
        steps: [{ key: 'only', title: 'Only One Step', instruction: 'Test' }]
      });

      const resetRes = await requestJson(baseUrl, 'POST', '/api/workflows/reset-builtins', {});
      assert.strictEqual(resetRes.status, 200);
      assert.strictEqual(resetRes.data.restoredCount, 4);
      const restoredAsk = resetRes.data.workflows.find((w) => w.slug === 'ask');
      const restoredFix = resetRes.data.workflows.find((w) => w.slug === 'fix');
      const keptCustom = resetRes.data.workflows.find((w) => w.slug === 'sec-parallel');
      assert(restoredAsk && restoredAsk.name === 'Technical Advisory', 'deleted ask built-in should be restored');
      assert(restoredFix && restoredFix.steps.length === 4, 'tampered fix built-in should restore 4 steps');
      assert(keptCustom, 'custom user flows must be preserved on reset-builtins');
    });

    await testCase('Test 13 - Live Preflight & Simulator Preflight diagnostics', async () => {
      const db = getDb();
      db.prepare(`
        INSERT OR IGNORE INTO combos (id, name, strategy, models, weights, is_active)
        VALUES (?, ?, 'fallback', ?, '{}', 0)
      `).run('cmb_disabled_wf', 'combo-disabled-test', JSON.stringify(['gemini-3-flash']));

      const preflightRes = await requestJson(baseUrl, 'POST', '/api/workflows/preflight', {
        steps: [
          { key: 'plan', title: 'Missing Combo', comboRef: 'combo-does-not-exist' },
          { key: 'code', title: 'Disabled Combo', comboRef: 'combo-disabled-test', skillRef: 'missing-skill-xyz' },
          { key: 'test', title: 'Existing Combo Without Active Accounts', comboRef: 'combo-test' }
        ]
      });
      assert.strictEqual(preflightRes.status, 200);
      assert.strictEqual(preflightRes.data.status, 'blocked');
      assert.strictEqual(preflightRes.data.errorCount, 2);
      assert.strictEqual(preflightRes.data.steps[0].comboHealth.status, 'error');
      assert.strictEqual(preflightRes.data.steps[1].comboHealth.status, 'error');
      assert.strictEqual(preflightRes.data.steps[1].skillHealth.status, 'warning');
      assert.strictEqual(preflightRes.data.steps[2].comboHealth.status, 'warning');

      const simRes = await requestJson(baseUrl, 'POST', '/api/workflows/simulate', {
        command: '/flow todo Kiểm tra preflight'
      });
      assert.strictEqual(simRes.status, 200);
      assert.strictEqual(simRes.data.matched, true);
      assert(simRes.data.preflight && Array.isArray(simRes.data.preflight.steps), 'simulate should include live preflight');
    });

    await testCase('Test 14 - Project-Scoped Flows (.ai-router/flows.json) & Import URL with SSRF Protection', async () => {
      const tmpProjDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-proj-wf-'));
      const remoteServer = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          workflows: [
            {
              slug: 'gist-shared',
              name: 'Gist Shared Flow',
              steps: [{ key: 'ask', title: 'Analyze From Gist', instruction: 'Shared advice', comboRef: 'combo-ask' }]
            }
          ]
        }));
      });
      await new Promise((resolve) => remoteServer.listen(0, '127.0.0.1', resolve));
      const remoteUrl = `http://127.0.0.1:${remoteServer.address().port}/flows.json`;
      const prevAllowLocal = process.env.ALLOW_LOCAL_WORKFLOW_IMPORT;

      try {
        // SSRF check rejects localhost by default
        delete process.env.ALLOW_LOCAL_WORKFLOW_IMPORT;
        const ssrfRes = await requestJson(baseUrl, 'POST', '/api/workflows/import-url', {
          url: remoteUrl,
          mode: 'merge'
        });
        assert.strictEqual(ssrfRes.status, 400);

        // With explicit test flag enabled, URL import succeeds
        process.env.ALLOW_LOCAL_WORKFLOW_IMPORT = '1';
        const urlImportRes = await requestJson(baseUrl, 'POST', '/api/workflows/import-url', {
          url: remoteUrl,
          mode: 'merge'
        });
        assert.strictEqual(urlImportRes.status, 200);
        assert.strictEqual(urlImportRes.data.created, 1);
        assert(urlImportRes.data.workflows.some((w) => w.slug === 'gist-shared'));

        // Save project flows to .ai-router/flows.json
        const saveProjRes = await requestJson(baseUrl, 'POST', '/api/workflows/project/save', {
          projectDir: tmpProjDir,
          slugs: ['gist-shared']
        });
        assert.strictEqual(saveProjRes.status, 200);
        assert.strictEqual(saveProjRes.data.count, 1);
        const savedProjPath = path.join(tmpProjDir, '.ai-router', 'flows.json');
        assert(fs.existsSync(savedProjPath), '.ai-router/flows.json should be written');

        // Delete gist-shared then reload from project
        const gistWf = urlImportRes.data.workflows.find((w) => w.slug === 'gist-shared');
        await requestJson(baseUrl, 'DELETE', `/api/workflows/${gistWf.id}`);

        const loadProjRes = await requestJson(baseUrl, 'POST', '/api/workflows/project/load', {
          projectDir: tmpProjDir,
          mode: 'merge'
        });
        assert.strictEqual(loadProjRes.status, 200);
        assert.strictEqual(loadProjRes.data.created, 1);
        assert(loadProjRes.data.workflows.some((w) => w.slug === 'gist-shared'));
      } finally {
        if (prevAllowLocal === undefined) delete process.env.ALLOW_LOCAL_WORKFLOW_IMPORT;
        else process.env.ALLOW_LOCAL_WORKFLOW_IMPORT = prevAllowLocal;
        await new Promise((resolve) => remoteServer.close(resolve));
        try { fs.rmSync(tmpProjDir, { recursive: true, force: true }); } catch {}
      }
    });

    await testCase('Test 15 - getFlowTelemetryMap & detectActiveFlowContext for MITM attribution', () => {
      const tel = usageService.getFlowTelemetryMap(7);
      assert(tel.todo && tel.todo.runs === 1 && tel.todo.okRate === 100 && tel.todo.avgTokens === 1600);
      assert.strictEqual(tel.todo.topStep, 'review');
      assert(tel['ui-build'] && tel['ui-build'].runs === 1 && tel['ui-build'].topStep === 'code');

      // Create synthetic live Antigravity transcript inside isolated tmpHome
      const convDir = path.join(tmpHome, '.gemini', 'antigravity', 'brain', 'conv-live-mitm-test', '.system_generated', 'logs');
      fs.mkdirSync(convDir, { recursive: true });
      const transPath = path.join(convDir, 'transcript.jsonl');
      fs.writeFileSync(
        transPath,
        [
          JSON.stringify({ source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '/flow ui-build Làm lại card giao diện' }),
          JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', content: '[FLOW:ui-build · Bước 2/3: code] Đang chỉnh CSS', input_tokens: 1200, output_tokens: 300 })
        ].join('\n') + '\n',
        'utf8'
      );

      usageService._clearFlowContextCache();
      const ctx = usageService.detectActiveFlowContext();
      assert(ctx, 'detectActiveFlowContext should find recent live /flow session');
      assert.strictEqual(ctx.flowSlug, 'ui-build');
      assert.strictEqual(ctx.flowStep, 'code');
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  if (process.exitCode) {
    process.exit(1);
  }
  console.log(`\n🎉 ALL ${passed}/14 WORKFLOW MULTI-FLOW TESTS PASSED!`);
}

runTests().finally(() => {
  try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(tmpDb, { recursive: true, force: true }); } catch {}
});
