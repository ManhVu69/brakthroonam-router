const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const http = require('http');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-tasks-home-'));
const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-tasks-db-'));
process.env.AI_ROUTER_HOME_DIR = tmpHome;
process.env.DATA_DIR = tmpDb;

const express = require('express');
const { getDb } = require('../server/db');
const comboService = require('../server/services/comboService');
const apiRoutes = require('../server/routes/apiRoutes');
const {
  getLiveTaskExecution,
  resolveModelForCombo,
  maskSecrets,
  clearSessionCache
} = require('../server/services/taskTrackerService');

function writeTranscript(convId, steps) {
  const logDir = path.join(tmpHome, '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  const transFile = path.join(logDir, 'transcript.jsonl');
  const content = steps.map((s) => JSON.stringify(s)).join('\n') + '\n';
  fs.writeFileSync(transFile, content, 'utf8');
  return transFile;
}

function requestJson(baseUrl, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, baseUrl);
    const req = http.request(url, { method: 'GET', headers }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, data: raw ? JSON.parse(raw) : null });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, data: raw });
        }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function probeSseHeaders(baseUrl, reqPath, origin) {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, baseUrl);
    const headers = origin ? { Origin: origin } : {};
    const req = http.request(url, { method: 'GET', headers }, (res) => {
      let chunkBuf = '';
      const timer = setTimeout(() => {
        req.destroy();
        resolve({ status: res.statusCode, headers: res.headers, body: chunkBuf });
      }, 400);

      res.on('data', (chunk) => {
        chunkBuf += chunk.toString('utf8');
        if (chunkBuf.includes('data:')) {
          clearTimeout(timer);
          req.destroy();
          resolve({ status: res.statusCode, headers: res.headers, body: chunkBuf });
        }
      });
    });
    req.on('error', (err) => {
      if (err.code !== 'ECONNRESET') reject(err);
    });
    req.end();
  });
}

async function runTests() {
  getDb();
  let passed = 0;

  async function testCase(name, fn) {
    try {
      clearSessionCache();
      await fn();
      passed++;
      console.log(`✅ PASS: ${name}`);
    } catch (err) {
      console.error(`❌ FAIL: ${name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }

  try {
    await testCase('Test 1 - /ask workflow produces 2 readonly stages with honest zero-edit metrics', async () => {
      const convId = '11111111-1111-1111-1111-111111111111';
      writeTranscript(convId, [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-07T10:00:00Z',
          content: '<USER_REQUEST>\nReview kiến trúc trang #tasks /ask\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:00:05Z',
          tool_calls: [
            { name: 'read_file', args: { Path: '"d:\\\\startup\\\\ai-router\\\\web\\\\src\\\\App.jsx"' } }
          ]
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:00:20Z',
          content: 'Architecture analysis complete.'
        }
      ]);

      const data = getLiveTaskExecution(convId);
      assert.strictEqual(data.workflowMeta.command, '/ask');
      assert.strictEqual(data.workflowMeta.mode, 'readonly');
      assert.strictEqual(data.pipelineStages.length, 2);
      assert.deepStrictEqual(data.pipelineStages.map((s) => s.id), ['research', 'advise']);
      assert.strictEqual(data.pipelineStages[0].status, 'completed');
      assert.strictEqual(data.pipelineStages[1].status, 'completed');
      assert.strictEqual(data.parentCombo.id, 'combo-ask');
      assert.strictEqual(data.metrics.editedFilesCount, 0);
      assert.strictEqual(data.metrics.totalToolCalls, 1);
      assert.strictEqual(data.subagents.length, 0);
    });

    await testCase('Test 2 - /planning workflow tracks waiting_approval and completed accurately', async () => {
      const convWait = '22222222-2222-2222-2222-222222222221';
      writeTranscript(convWait, [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-07T10:05:00Z',
          content: '<USER_REQUEST>\nThiết kế module mới /planning\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:05:04Z',
          tool_calls: [
            { name: 'read_file', args: { Path: '"d:\\\\startup\\\\ai-router\\\\server\\\\index.js"' } },
            { name: 'ask_question', args: { questions: [{ question: 'Chọn phương án?' }] } }
          ]
        }
      ]);

      const waitData = getLiveTaskExecution(convWait);
      assert.strictEqual(waitData.workflowMeta.command, '/planning');
      assert.strictEqual(waitData.pipelineStages.length, 2);
      assert.deepStrictEqual(waitData.pipelineStages.map((s) => s.id), ['analyze', 'plan']);
      assert.strictEqual(waitData.pipelineStages[0].status, 'completed');
      assert.strictEqual(waitData.pipelineStages[1].status, 'waiting_approval');
      assert.strictEqual(waitData.task.status, 'waiting_approval');

      const convDone = '22222222-2222-2222-2222-222222222222';
      writeTranscript(convDone, [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-07T10:06:00Z',
          content: '<USER_REQUEST>\nThiết kế module mới /planning\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:06:12Z',
          content: 'Kế hoạch hoàn tất.'
        }
      ]);

      const doneData = getLiveTaskExecution(convDone);
      assert.strictEqual(doneData.pipelineStages.length, 2);
      assert.strictEqual(doneData.pipelineStages[0].status, 'completed');
      assert.strictEqual(doneData.pipelineStages[1].status, 'completed');
      assert.strictEqual(doneData.metrics.editedFilesCount, 0);
    });

    await testCase('Test 3 - /fix workflow renders 3 stages (no bypassed plan/approval) with honest status', async () => {
      const convEditOnly = '33333333-3333-3333-3333-333333333331';
      writeTranscript(convEditOnly, [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-07T10:10:00Z',
          content: '<USER_REQUEST>\nSửa lỗi crash /fix\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:10:05Z',
          tool_calls: [
            { name: 'edit_file', args: { Path: '"d:\\\\startup\\\\ai-router\\\\server\\\\index.js"' } }
          ]
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:10:10Z',
          content: 'Đã sửa file.'
        }
      ]);

      const partial = getLiveTaskExecution(convEditOnly);
      assert.strictEqual(partial.pipelineStages.length, 3);
      assert.deepStrictEqual(partial.pipelineStages.map((s) => s.id), ['code', 'test', 'review']);
      assert.strictEqual(partial.pipelineStages[0].status, 'completed');
      assert.strictEqual(partial.pipelineStages[1].status, 'pending');
      assert.strictEqual(partial.pipelineStages[2].status, 'pending');

      const convFull = '33333333-3333-3333-3333-333333333332';
      writeTranscript(convFull, [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-07T10:11:00Z',
          content: '<USER_REQUEST>\nSửa lỗi crash /fix\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:11:05Z',
          tool_calls: [
            { name: 'edit_file', args: { Path: '"d:\\\\startup\\\\ai-router\\\\server\\\\index.js"' } },
            { name: 'run_command', args: { CommandLine: '"npm.cmd run build"', toolSummary: '"Build app"' } },
            { name: 'invoke_subagent', args: { TypeName: '"browser"', Role: '"Visual Check"', Prompt: '"Verify UI"' } }
          ]
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:11:20Z',
          content: 'Done.'
        }
      ]);

      const full = getLiveTaskExecution(convFull);
      assert.strictEqual(full.pipelineStages.length, 3);
      assert.deepStrictEqual(full.pipelineStages.map((s) => s.status), ['completed', 'completed', 'completed']);
    });

    await testCase('Test 4 - /todo workflow ignores brain/*.md edits, avoids fake completes, and computes Adaptive Risk', async () => {
      const convBrainOnly = '44444444-4444-4444-4444-444444444441';
      writeTranscript(convBrainOnly, [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-07T10:15:00Z',
          content: '<USER_REQUEST>\nNâng cấp UI CSS giao diện /todo\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:15:05Z',
          tool_calls: [
            { name: 'write_file', args: { Path: '"C:\\\\Users\\\\tmp\\\\.gemini\\\\antigravity\\\\brain\\\\44444444\\\\plan.md"' } }
          ]
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:15:10Z',
          content: 'Đã viết plan.'
        }
      ]);

      const brainOnly = getLiveTaskExecution(convBrainOnly);
      assert.strictEqual(brainOnly.pipelineStages.length, 5);
      assert.strictEqual(brainOnly.metrics.editedFilesCount, 0);
      assert.strictEqual(brainOnly.pipelineStages[0].status, 'completed');
      assert.strictEqual(brainOnly.pipelineStages[1].risk.level, 'low');
      assert.strictEqual(brainOnly.pipelineStages[2].status, 'pending');
      assert.strictEqual(brainOnly.pipelineStages[3].status, 'pending');
      assert.strictEqual(brainOnly.pipelineStages[4].status, 'pending');

      const convHighRiskFull = '44444444-4444-4444-4444-444444444442';
      writeTranscript(convHighRiskFull, [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-07T10:16:00Z',
          content: '<USER_REQUEST>\nCập nhật database auth security /todo\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:16:05Z',
          tool_calls: [
            { name: 'edit_file', args: { Path: '"d:\\\\startup\\\\ai-router\\\\server\\\\db\\\\index.js"' } },
            { name: 'run_command', args: { CommandLine: '"node tests/auth.test.js"', toolSummary: '"Run auth tests"' } },
            { name: 'invoke_subagent', args: { TypeName: '"browser"', Role: '"QA Inspector"', Prompt: '"Verify"' } }
          ]
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:16:25Z',
          content: 'Hoàn tất.'
        }
      ]);

      const highFull = getLiveTaskExecution(convHighRiskFull);
      assert.strictEqual(highFull.pipelineStages[1].risk.level, 'high');
      assert.strictEqual(highFull.pipelineStages[1].status, 'completed');
      assert.strictEqual(highFull.pipelineStages[2].status, 'completed');
      assert.strictEqual(highFull.pipelineStages[3].status, 'completed');
      assert.strictEqual(highFull.pipelineStages[4].status, 'completed');
      assert.strictEqual(highFull.metrics.editedFilesCount, 1);
    });

    await testCase('Test 5 - Real Subagents & Timeline telemetry extracted cleanly', async () => {
      const convId = '55555555-5555-5555-5555-555555555555';
      const longPrompt = 'Inspect all dashboard cards carefully across 1024px and 1440px viewports without breaking layout alignment';
      writeTranscript(convId, [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-07T10:20:00Z',
          content: '<USER_REQUEST>\nKiểm tra giao diện /todo\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:20:05Z',
          tool_calls: [
            {
              name: 'invoke_subagent',
              args: { TypeName: '"browser"', Role: '"Visual Inspector"', Model: '"flash"', Prompt: JSON.stringify(longPrompt) }
            }
          ]
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'GENERIC',
          created_at: '2026-12-07T10:20:06Z',
          content: 'Created the following subagent:\n{"conversationId":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}'
        },
        {
          step_index: 3,
          source: 'SYSTEM',
          type: 'SYSTEM_MESSAGE',
          created_at: '2026-12-07T10:20:30Z',
          content: '[Message] sender=aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa content=COMPLETED'
        },
        {
          step_index: 4,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:20:35Z',
          tool_calls: [
            { name: 'read_file', args: { Path: '"d:\\\\startup\\\\ai-router\\\\web\\\\src\\\\App.jsx"' } }
          ]
        }
      ]);

      const data = getLiveTaskExecution(convId);
      assert.strictEqual(data.subagents.length, 1);
      assert.strictEqual(data.subagents[0].name, 'Subagent: Visual Inspector');
      assert.strictEqual(data.subagents[0].prompt, longPrompt);
      assert.strictEqual(data.subagents[0].status, 'completed');
      assert.strictEqual(data.subagents[0].conversationId, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
      assert.strictEqual(data.timeline.length, 2);
      assert.strictEqual(data.timeline[0].type, 'invoke_subagent');
      assert.strictEqual(data.timeline[1].type, 'read_file');
      assert(data.timeline[0].timeLabel.length > 0);
    });

    await testCase('Test 6 - maskSecrets redacts API keys, GitHub tokens, AWS keys, Bearer, JWT and passwords', async () => {
      const sample = [
        'AIzaSyD1234567890abcdefghijklmnopqrstuvwx',
        'sk-proj-1234567890abcdefghijklmnopqrstuv',
        'sk-ant-1234567890abcdefghijklmnopqrstuv',
        'ghp_1234567890abcdefghijklmnopqrstuv',
        'AKIA1234567890ABCDEF',
        'Bearer abcdefghijklmnopqrstuvwxyz1234',
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
        'password=supersecretvalue123'
      ].join(' | ');

      const masked = maskSecrets(sample);
      assert(!masked.includes('AIzaSyD123'));
      assert(!masked.includes('sk-proj-'));
      assert(!masked.includes('sk-ant-'));
      assert(!masked.includes('ghp_1234'));
      assert(!masked.includes('AKIA1234'));
      assert(!masked.includes('abcdefghijklmnopqrstuvwxyz1234'));
      assert(!masked.includes('eyJhbGciOi'));
      assert(!masked.includes('supersecretvalue123'));
    });

    await testCase('Test 7 - mtime/size cache hits on repeated reads and invalidates when transcript appends', async () => {
      const convId = '77777777-7777-7777-7777-777777777777';
      const transFile = writeTranscript(convId, [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-07T10:30:00Z',
          content: '<USER_REQUEST>\nKiểm tra cache /ask\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-07T10:30:05Z',
          tool_calls: [
            { name: 'read_file', args: { Path: '"d:\\\\startup\\\\ai-router\\\\package.json"' } }
          ]
        }
      ]);

      const origOpenSync = fs.openSync;
      let openCount = 0;
      fs.openSync = function patchedOpenSync(filePath, ...rest) {
        if (path.resolve(String(filePath)) === path.resolve(transFile)) {
          openCount += 1;
        }
        return origOpenSync.call(fs, filePath, ...rest);
      };

      try {
        const first = getLiveTaskExecution(convId);
        assert.strictEqual(first.metrics.totalToolCalls, 1);
        const opensAfterFirst = openCount;
        assert(opensAfterFirst >= 1);

        const second = getLiveTaskExecution(convId);
        assert.strictEqual(second.metrics.totalToolCalls, 1);
        assert.strictEqual(openCount, opensAfterFirst, 'Second call should reuse mtime+size cache with 0 file opens');

        fs.appendFileSync(
          transFile,
          JSON.stringify({
            step_index: 2,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            created_at: '2026-12-07T10:30:10Z',
            tool_calls: [
              { name: 'read_file', args: { Path: '"d:\\\\startup\\\\ai-router\\\\DESIGN.md"' } }
            ]
          }) + '\n',
          'utf8'
        );

        const third = getLiveTaskExecution(convId);
        assert.strictEqual(third.metrics.totalToolCalls, 2);
        assert(openCount > opensAfterFirst, 'Cache should invalidate after transcript update');
      } finally {
        fs.openSync = origOpenSync;
      }
    });

    await testCase('Test 8 - HTTP /api/tasks/live returns new contract and /api/tasks/stream restricts CORS to localhost', async () => {
      const app = express();
      app.use(express.json());
      app.use('/api', apiRoutes);

      const server = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const baseUrl = `http://127.0.0.1:${server.address().port}`;

      try {
        const liveRes = await requestJson(baseUrl, '/api/tasks/live');
        assert.strictEqual(liveRes.status, 200);
        assert(liveRes.data.workflowMeta);
        assert(Array.isArray(liveRes.data.pipelineStages));
        assert(Array.isArray(liveRes.data.timeline));
        assert(liveRes.data.metrics);

        const evilSse = await probeSseHeaders(baseUrl, '/api/tasks/stream', 'https://evil.example');
        assert.strictEqual(evilSse.status, 200);
        assert.strictEqual(evilSse.headers['access-control-allow-origin'], undefined);

        const localSse = await probeSseHeaders(baseUrl, '/api/tasks/stream', 'http://localhost:20129');
        assert.strictEqual(localSse.status, 200);
        assert.strictEqual(localSse.headers['access-control-allow-origin'], 'http://localhost:20129');
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });

    await testCase('Test 9 - /flow ask resolves real combo primary model without echoing combo name', async () => {
      comboService.createCombo({
        name: 'combo-ask',
        models: ['claude-opus-5-5-high', 'gemini-3-flash']
      });

      const convId = '99999999-9999-9999-9999-999999999999';
      writeTranscript(convId, [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-08T08:00:00Z',
          content: '<USER_REQUEST>\n/flow ask: kiểm tra model combo\n</USER_REQUEST>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-08T08:00:10Z',
          content: 'Đã phân tích.'
        }
      ]);

      const data = getLiveTaskExecution(convId);
      assert.strictEqual(data.workflowMeta.command, '/flow ask');
      assert.strictEqual(data.pipelineStages.length, 1);
      assert.strictEqual(data.pipelineStages[0].combo, 'combo-ask');
      assert.strictEqual(data.pipelineStages[0].model, 'claude-opus-5-5-high');
      assert.strictEqual(data.parentCombo.id, 'combo-ask');
      assert.strictEqual(data.parentCombo.model, 'claude-opus-5-5-high');
      assert.strictEqual(resolveModelForCombo('combo-unmapped-custom', ''), '');
    });
  } finally {
    try {
      fs.rmSync(tmpHome, { recursive: true, force: true });
      fs.rmSync(tmpDb, { recursive: true, force: true });
    } catch {}
  }

  if (process.exitCode && process.exitCode !== 0) {
    process.exit(process.exitCode);
  }
  console.log(`\n🎉 ALL ${passed}/9 TASK TRACKER TESTS PASSED!`);
}

runTests();
