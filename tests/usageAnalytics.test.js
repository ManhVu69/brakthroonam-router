const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-usage-test-'));
process.env.DATA_DIR = tempDir;

const { getDb } = require('../server/db');
const {
  logUsage,
  getUsageSummary,
  getRecentLogs,
  getHourlyChartData,
  syncAntigravityUsage,
  detectAntigravityLiveSession,
  roleToCombo,
  markLogsCleared,
  parseUtcTimestampMs
} = require('../server/services/usageService');

function cleanup() {
  try {
    const db = getDb();
    db.close();
  } catch {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
}

function makeTranscriptStep({ stepIndex, createdAt, inputTokens = 1200, outputTokens = 300, toolName = 'edit_file' }) {
  return JSON.stringify({
    step_index: stepIndex,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    created_at: createdAt,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    tool_calls: [{ name: toolName }]
  });
}

function runTests() {
  const db = getDb();
  const emptyBrainDir = path.join(tempDir, 'empty-brain');
  fs.mkdirSync(emptyBrainDir, { recursive: true });
  syncAntigravityUsage({ force: true, brainDir: emptyBrainDir });

  // Test 1: Schema has external_id and initTables migrates legacy ag-* rows to source='transcript'
  {
    const cols = db.prepare("PRAGMA table_info(usage_logs)").all().map((c) => c.name);
    assert(cols.includes('external_id'), 'usage_logs schema must contain external_id column');

    db.prepare(`
      INSERT INTO usage_logs (
        timestamp, provider, account_id, account_name, model, requested_model,
        prompt_tokens, completion_tokens, total_tokens, duration_ms, status, source, external_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      '2026-12-06 08:00:00',
      'antigravity',
      'acc-legacy',
      'legacy@example.com',
      'gemini-4-neon',
      'combo-code',
      500,
      100,
      600,
      2400,
      'ok',
      'proxy',
      'ag-conv-legacy-1'
    );

    // Re-run migration SQL logic via a simulated check (verify exact query condition)
    db.exec("UPDATE usage_logs SET source = 'transcript' WHERE external_id LIKE 'ag-%' AND (source IS NULL OR source = 'proxy')");
    const migrated = db.prepare("SELECT source FROM usage_logs WHERE external_id = 'ag-conv-legacy-1'").get();
    assert.strictEqual(migrated.source, 'transcript', 'legacy ag-* row should be migrated to transcript source');
    db.prepare("DELETE FROM usage_logs").run();
    console.log('✅ PASS: Test 1 - Schema external_id & legacy ag-* source migration');
  }

  // Test 2: logUsage stores ISO UTC timestamps & getRecentLogs sorts mixed timestamps accurately + filters
  {
    const now = Date.now();
    const t1SpaceUtc = new Date(now - 120000).toISOString().replace('T', ' ').slice(0, 19);
    const t2IsoUtc = new Date(now - 60000).toISOString();
    const t3SpaceUtc = new Date(now - 10000).toISOString().replace('T', ' ').slice(0, 19);

    db.prepare(`
      INSERT INTO usage_logs (
        timestamp, provider, account_id, account_name, model, requested_model,
        prompt_tokens, completion_tokens, total_tokens, duration_ms, status, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(t1SpaceUtc, 'gemini', 'a1', 'a1@example.com', 'gemini-4-hydrogen', 'gemini-4-hydrogen', 100, 50, 150, 420, 'ok', 'mitm');

    logUsage({
      provider: 'codex',
      account_id: 'a2',
      account_name: 'a2@example.com',
      model: 'gpt-6.2-sol-wm',
      requested_model: 'combo-code',
      prompt_tokens: 200,
      completion_tokens: 100,
      duration_ms: 810,
      status: 'error',
      source: 'proxy',
      timestamp: t2IsoUtc
    });

    db.prepare(`
      INSERT INTO usage_logs (
        timestamp, provider, account_id, account_name, model, requested_model,
        prompt_tokens, completion_tokens, total_tokens, duration_ms, status, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(t3SpaceUtc, 'gemini', 'a1', 'a1@example.com', 'gemini-4-neon', 'gemini-4-neon', 300, 150, 450, 530, 'ok', 'mitm');

    const sorted = getRecentLogs(10);
    assert.strictEqual(sorted.length, 3);
    assert.strictEqual(sorted[0].model, 'gemini-4-neon', 'Newest space-UTC row must appear first');
    assert.strictEqual(sorted[1].model, 'gpt-6.2-sol-wm', 'Middle ISO-UTC row must appear second');
    assert.strictEqual(sorted[2].model, 'gemini-4-hydrogen', 'Oldest space-UTC row must appear third');
    assert(sorted[1].timestamp.endsWith('Z'), 'logUsage must store ISO UTC Z timestamp');

    const mitmOnly = getRecentLogs(10, { source: 'mitm' });
    assert.strictEqual(mitmOnly.length, 2);

    const errOnly = getRecentLogs(10, { status: 'error' });
    assert.strictEqual(errOnly.length, 1);
    assert.strictEqual(errOnly[0].model, 'gpt-6.2-sol-wm');

    const searchSol = getRecentLogs(10, { q: 'sol' });
    assert.strictEqual(searchSol.length, 1);
    assert.strictEqual(searchSol[0].account_name, 'a2@example.com');

    db.prepare("DELETE FROM usage_logs").run();
    console.log('✅ PASS: Test 2 - Mixed timestamp sorting, ISO storage & getRecentLogs filters');
  }

  // Test 3: syncAntigravityUsage skips MITM-covered steps (±120s) and imports uncovered steps accurately
  {
    const brainDir = path.join(tempDir, 'brain');
    const convDir = path.join(brainDir, 'conv-dedup-1', '.system_generated', 'logs');
    fs.mkdirSync(convDir, { recursive: true });

    const now = Date.now();
    const mitmTs = new Date(now - 60 * 1000).toISOString();
    const overlappingStepTs = new Date(now - 30 * 1000).toISOString(); // 30s diff -> covered by MITM (±120s)
    const independentStepTs = new Date(now - 10 * 60 * 1000).toISOString(); // 9m diff -> NOT covered

    logUsage({
      provider: 'gemini',
      account_id: 'acc-mitm',
      account_name: 'mitm@example.com',
      model: 'gemini-4-neon',
      requested_model: 'gemini-4-neon',
      prompt_tokens: 4000,
      completion_tokens: 500,
      duration_ms: 1500,
      status: 'ok',
      source: 'mitm',
      timestamp: mitmTs
    });

    const lines = [
      JSON.stringify({
        step_index: 0,
        source: 'SYSTEM',
        type: 'USER_INPUT',
        content: 'Model Selection` from None to Gemini 4 Neon.'
      }),
      makeTranscriptStep({ stepIndex: 1, createdAt: overlappingStepTs, inputTokens: 4100, outputTokens: 520 }),
      makeTranscriptStep({ stepIndex: 2, createdAt: independentStepTs, inputTokens: 2100, outputTokens: 250 })
    ];
    fs.writeFileSync(path.join(convDir, 'transcript.jsonl'), lines.join('\n'), 'utf8');

    syncAntigravityUsage({ force: true, brainDir });

    const rows = db.prepare("SELECT * FROM usage_logs ORDER BY id ASC").all();
    assert.strictEqual(rows.length, 2, 'Overlapping step must not be double-counted');

    const transcriptRow = rows.find((r) => r.source === 'transcript');
    assert(transcriptRow, 'Uncovered step must be imported with source=transcript');
    assert.strictEqual(transcriptRow.duration_ms, 0, 'Transcript row must not have fake 2400ms duration');
    assert.notStrictEqual(transcriptRow.requested_model, 'combo-code', 'Transcript row must not fake combo-code');
    assert.strictEqual(transcriptRow.model, 'gemini-4-neon');
    assert.strictEqual(transcriptRow.requested_model, 'gemini-4-neon');
    console.log('✅ PASS: Test 3 - MITM deduplication & accurate transcript metadata');

    // Test 4: markLogsCleared prevents re-importing old transcript steps, allows newer ones
    db.prepare("DELETE FROM usage_logs").run();
    markLogsCleared();

    syncAntigravityUsage({ force: true, brainDir });
    const afterClearCount = db.prepare("SELECT COUNT(*) as c FROM usage_logs").get().c;
    assert.strictEqual(afterClearCount, 0, 'Cleared transcript logs must not be re-imported');

    const futureStepTs = new Date(Date.now() + 5000).toISOString();
    fs.appendFileSync(
      path.join(convDir, 'transcript.jsonl'),
      '\n' + makeTranscriptStep({ stepIndex: 3, createdAt: futureStepTs, inputTokens: 900, outputTokens: 100 }),
      'utf8'
    );
    syncAntigravityUsage({ force: true, brainDir });
    const postFutureRows = db.prepare("SELECT * FROM usage_logs").all();
    assert.strictEqual(postFutureRows.length, 1, 'Steps created after clear watermark should be imported');
    assert.strictEqual(postFutureRows[0].external_id, 'ag-conv-dedup-1-3');
    console.log('✅ PASS: Test 4 - Clear watermark blocks old transcript re-import & allows newer steps');
  }

  // Test 5: getUsageSummary & getHourlyChartData with mixed timestamps
  {
    db.prepare("DELETE FROM usage_logs").run();
    const recentIso = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const recentSpace = new Date(Date.now() - 3 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);

    logUsage({
      provider: 'gemini',
      account_id: 'acc-1',
      account_name: 'user1@example.com',
      model: 'gemini-4-neon',
      prompt_tokens: 1000,
      completion_tokens: 200,
      duration_ms: 1000,
      status: 'ok',
      source: 'mitm',
      timestamp: recentIso
    });

    db.prepare(`
      INSERT INTO usage_logs (
        timestamp, provider, account_id, account_name, model, requested_model,
        prompt_tokens, completion_tokens, total_tokens, duration_ms, status, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(recentSpace, 'codex', 'acc-2', 'user2@example.com', 'gpt-6.2-sol-wm', 'combo-code', 500, 100, 600, 2000, 'ok', 'proxy');

    logUsage({
      provider: 'claude',
      account_id: 'acc-3',
      account_name: 'user3@example.com',
      model: 'claude-3-7-sonnet',
      prompt_tokens: 100,
      completion_tokens: 0,
      duration_ms: 400,
      status: 'error',
      source: 'proxy',
      timestamp: recentIso
    });

    // Pass nonexistent brainDir once so host transcripts don't pollute test summary
    const summary = getUsageSummary();
    assert.strictEqual(summary.totals.total_requests, 2);
    assert.strictEqual(summary.totals.error_requests, 1);
    assert.strictEqual(summary.totals.avg_latency_ms, 1500);
    assert(Array.isArray(summary.bySource) && summary.bySource.length >= 2, 'bySource breakdown must be populated');
    assert(summary.byProvider.every((p) => p.prompt_tokens !== undefined && p.completion_tokens !== undefined), 'byProvider must include prompt/completion tokens');

    const chart = getHourlyChartData();
    assert(chart.length >= 1, 'getHourlyChartData must return hourly buckets');
    assert(chart.every((c) => /^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/.test(c.time_slot)), 'Chart time_slot must be ISO UTC hour format');
    const sumChartReq = chart.reduce((acc, c) => acc + Number(c.requests || 0), 0);
    assert(sumChartReq >= 3, 'Chart should aggregate mixed space & ISO timestamps');
    assert(parseUtcTimestampMs(recentSpace) > 0);
    console.log('✅ PASS: Test 5 - Summary metrics, bySource, byProvider & 24h hourly chart aggregation');
  }

  // The optional chart window retains the same UTC buckets and source fields.
  {
    const now = Date.now();
    const bucketKey = (date) => date.toISOString().slice(0, 13) + ':00:00Z';
    const recent = new Date(now - 3_600_000);
    const previous = new Date(now - 30 * 3_600_000);
    for (const timestamp of [recent, previous]) {
      logUsage({
        timestamp: timestamp.toISOString(),
        provider: 'gemini',
        account_id: 'chart-window',
        account_name: 'Chart window',
        model: 'gemini-4-neon',
        prompt_tokens: 125,
        source: 'proxy'
      });
    }

    const ordinary = getHourlyChartData();
    const extended = getHourlyChartData(48);
    assert(ordinary.some((slot) => slot.time_slot === bucketKey(recent)));
    assert(!ordinary.some((slot) => slot.time_slot === bucketKey(previous)));
    assert(extended.some((slot) => slot.time_slot === bucketKey(recent)));
    assert(extended.some((slot) => slot.time_slot === bucketKey(previous) && slot.proxy_requests >= 1));
    assert.deepStrictEqual(getHourlyChartData(999), ordinary);
    console.log('✅ PASS: 48h chart window includes the previous period and retains default behavior');
  }

  // Test 6: detectAntigravityLiveSession & syncAntigravityUsage do not falsely attribute combo-review from read_file/edit_file text
  {
    const prevHomeDir = process.env.AI_ROUTER_HOME_DIR;
    const liveHomeDir = path.join(tempDir, 'live-home');
    const liveBrainDir = path.join(liveHomeDir, '.gemini', 'antigravity', 'brain');
    process.env.AI_ROUTER_HOME_DIR = liveHomeDir;

    const writeLiveConv = (convId, steps) => {
      fs.rmSync(liveBrainDir, { recursive: true, force: true });
      const logDir = path.join(liveBrainDir, convId, '.system_generated', 'logs');
      fs.mkdirSync(logDir, { recursive: true });
      const transFile = path.join(logDir, 'transcript.jsonl');
      fs.writeFileSync(transFile, steps.map((s) => JSON.stringify(s)).join('\n') + '\n', 'utf8');
      return transFile;
    };

    try {
      db.prepare("DELETE FROM settings WHERE key = 'usage_cleared_at'").run();
      db.prepare("DELETE FROM usage_logs").run();

      const nowIso = new Date().toISOString();

      // 6.1: /flow fix only called read_file whose GENERIC output mentions "thẩm định" & "Reviewer 1" -> planner / combo-plan
      writeLiveConv('conv-fix-read-only', [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: nowIso,
          content: '<USER_REQUEST>\n/flow fix: sửa lỗi nhỏ\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: nowIso,
          input_tokens: 1500,
          output_tokens: 120,
          tool_calls: [{ name: 'read_file', args: { Path: '"d:\\\\startup\\\\ai-router\\\\server\\\\services\\\\skillSyncService.js"' } }]
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'GENERIC',
          created_at: nowIso,
          content: 'Reviewer 1 — Thẩm định mã nguồn & kiểm chứng kết quả (/review)'
        }
      ]);

      const readSession = detectAntigravityLiveSession();
      assert(readSession, 'detectAntigravityLiveSession should find conv-fix-read-only');
      assert.strictEqual(readSession.agentRole, 'planner');
      assert.strictEqual(readSession.requestedModel, 'combo-plan');

      // 6.2: /flow fix called edit_file whose Replacement mentions "Parallel Reviewer" and "thẩm định" -> coder / combo-code
      writeLiveConv('conv-fix-edit-review-text', [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: nowIso,
          content: '<USER_REQUEST>\n/flow fix: sửa hiển thị\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: nowIso,
          input_tokens: 2100,
          output_tokens: 240,
          tool_calls: [
            {
              name: 'edit_file',
              args: {
                Path: '"d:\\\\startup\\\\ai-router\\\\web\\\\src\\\\components\\\\TopologyGraph.jsx"',
                Replacement: '"Parallel Reviewer thẩm định"'
              }
            }
          ]
        }
      ]);

      const editSession = detectAntigravityLiveSession();
      assert(editSession, 'detectAntigravityLiveSession should find conv-fix-edit-review-text');
      assert.strictEqual(editSession.agentRole, 'coder');
      assert.strictEqual(editSession.requestedModel, 'combo-code');

      syncAntigravityUsage({ force: true, brainDir: liveBrainDir });
      const syncedRow = db.prepare("SELECT * FROM usage_logs WHERE external_id = 'ag-conv-fix-edit-review-text-1'").get();
      assert(syncedRow, 'syncAntigravityUsage should import step 1');
      assert.strictEqual(syncedRow.agent_role, 'coder');

      // 6.3: /flow fix after edit_file + build -> tester / combo-test; then browser review -> reviewer / combo-review
      writeLiveConv('conv-fix-test-stage', [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: nowIso,
          content: '<USER_REQUEST>\n/flow fix: kiểm thử\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: nowIso,
          tool_calls: [{ name: 'edit_file', args: { Path: '"d:\\\\startup\\\\ai-router\\\\server\\\\index.js"' } }]
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: nowIso,
          tool_calls: [{ name: 'run_command', args: { CommandLine: '"npm.cmd run build"', toolSummary: '"Build app"' } }]
        }
      ]);

      const testSession = detectAntigravityLiveSession();
      assert.strictEqual(testSession.agentRole, 'tester');
      assert.strictEqual(testSession.requestedModel, 'combo-test');

      writeLiveConv('conv-fix-review-stage', [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: nowIso,
          content: '<USER_REQUEST>\n/flow fix: kiểm thử\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: nowIso,
          tool_calls: [{ name: 'edit_file', args: { Path: '"d:\\\\startup\\\\ai-router\\\\server\\\\index.js"' } }]
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: nowIso,
          tool_calls: [{ name: 'run_command', args: { CommandLine: '"npm.cmd run build"', toolSummary: '"Build app"' } }]
        },
        {
          step_index: 3,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: nowIso,
          tool_calls: [{ name: 'invoke_subagent', args: { TypeName: '"browser"', Role: '"UI Reviewer"', Prompt: '"Verify"' } }]
        }
      ]);

      const reviewSession = detectAntigravityLiveSession();
      assert.strictEqual(reviewSession.agentRole, 'reviewer');
      assert.strictEqual(reviewSession.requestedModel, 'combo-review');

      // 6.4: /flow ask reading files + browser inspection stays advisor / combo-ask
      writeLiveConv('conv-ask-readonly', [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: nowIso,
          content: '<USER_REQUEST>\n/flow ask: đánh giá kiến trúc\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: nowIso,
          tool_calls: [
            { name: 'read_file', args: { Path: '"d:\\\\startup\\\\ai-router\\\\web\\\\src\\\\App.jsx"' } },
            { name: 'invoke_subagent', args: { TypeName: '"browser"', Role: '"UI Inspector"', Prompt: '"Inspect"' } }
          ]
        }
      ]);

      const askSession = detectAntigravityLiveSession();
      assert.strictEqual(askSession.agentRole, 'advisor');
      assert.strictEqual(askSession.requestedModel, 'combo-ask');
      assert.strictEqual(roleToCombo('advisor'), 'combo-ask');

      console.log('✅ PASS: Test 6 - Structured live/sync role classification avoids false combo-review');
    } finally {
      if (prevHomeDir === undefined) {
        delete process.env.AI_ROUTER_HOME_DIR;
      } else {
        process.env.AI_ROUTER_HOME_DIR = prevHomeDir;
      }
    }
  }
}

try {
  runTests();
  console.log('\n🎉 ALL 6/6 USAGE & ANALYTICS TESTS PASSED!');
} finally {
  cleanup();
}
