const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

// Isolate SQLite DB in a temporary directory BEFORE importing any server module
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-router-swr-test-'));
process.env.DATA_DIR = tmpDir;

const { getDb } = require('../server/db');
const liveQuota = require('../server/services/liveQuotaService');

function buildAccount(id, email, provider = 'gemini') {
  return {
    id,
    provider,
    name: email,
    email,
    credentials: JSON.stringify({
      accessToken: `tok-${id}`,
      refreshToken: `rf-${id}`,
      projectId: `proj-${id}`,
      expiresAt: Date.now() + 3600 * 1000
    })
  };
}

function makeAntigravityPayload(gemini5hFrac) {
  return {
    groups: [
      {
        displayName: 'Gemini',
        buckets: [
          { window: '5h', remainingFraction: gemini5hFrac },
          { window: 'weekly', remainingFraction: 1.0 }
        ]
      },
      {
        displayName: 'Claude & GPT',
        buckets: [
          { window: '5h', remainingFraction: 1.0 },
          { window: 'weekly', remainingFraction: 1.0 }
        ]
      }
    ]
  };
}

async function runTests() {
  const db = getDb();
  let fakeNow = 1_000_000;
  let passed = 0;

  async function testCase(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`✅ PASS: ${name}`);
    } catch (err) {
      console.error(`❌ FAIL: ${name}`);
      console.error(err);
      throw err;
    }
  }

  try {
    // TEST 1: Cold cache awaits live fetch and caches result
    await testCase('Test 1 - Cold cache awaits live fetch and caches result', async () => {
      liveQuota.clearQuotaCache();
      fakeNow = 1_000_000;
      let calls = 0;
      const acc = buildAccount('acc_1', 'user1@example.com');

      liveQuota._setTestOverrides({
        now: () => fakeNow,
        cacheTtlMs: 100,
        staleTtlMs: 1000,
        requestDirectGoogle: async () => {
          calls++;
          return {
            ok: true,
            status: 200,
            json: async () => makeAntigravityPayload(0.8)
          };
        }
      });

      const res = await liveQuota.fetchAntigravityLiveQuota(acc, db, false);
      assert.strictEqual(res.message, null);
      assert.strictEqual(res.quotas.find(q => q.name === 'Gemini (5h)').remainingPercentage, 80);
      assert.strictEqual(calls, 1);
    });

    // TEST 2: Fresh hit returns cached data immediately with 0 extra upstream calls
    await testCase('Test 2 - Fresh cache hit (< TTL) skips upstream fetch', async () => {
      let calls = 0;
      const acc = buildAccount('acc_1', 'user1@example.com');
      fakeNow += 50; // still < 100ms fresh TTL

      liveQuota._setTestOverrides({
        now: () => fakeNow,
        cacheTtlMs: 100,
        staleTtlMs: 1000,
        requestDirectGoogle: async () => {
          calls++;
          return {
            ok: true,
            status: 200,
            json: async () => makeAntigravityPayload(0.5)
          };
        }
      });

      const res = await liveQuota.fetchAntigravityLiveQuota(acc, db, false);
      assert.strictEqual(res.quotas.find(q => q.name === 'Gemini (5h)').remainingPercentage, 80);
      assert.strictEqual(calls, 0);
    });

    // TEST 3: Stale hit returns stale data immediately, triggers 1 background refresh, updates cache
    await testCase('Test 3 - Stale hit (SWR) returns stale immediately and refreshes in background', async () => {
      let calls = 0;
      let releaseFetch;
      const fetchGate = new Promise((resolve) => { releaseFetch = resolve; });
      const acc = buildAccount('acc_1', 'user1@example.com');

      fakeNow += 150; // age = 200ms (>= 100ms fresh, < 1000ms stale)

      liveQuota._setTestOverrides({
        now: () => fakeNow,
        cacheTtlMs: 100,
        staleTtlMs: 1000,
        requestDirectGoogle: async () => {
          calls++;
          await fetchGate;
          return {
            ok: true,
            status: 200,
            json: async () => makeAntigravityPayload(0.6)
          };
        }
      });

      // Must return stale 80% immediately without waiting for fetchGate!
      const staleRes = await liveQuota.fetchAntigravityLiveQuota(acc, db, false);
      assert.strictEqual(staleRes.quotas.find(q => q.name === 'Gemini (5h)').remainingPercentage, 80);
      assert.strictEqual(calls, 1, 'Background refresh should have started');

      // Second stale call while background refresh is in flight must deduplicate (calls still 1)
      const staleRes2 = await liveQuota.fetchAntigravityLiveQuota(acc, db, false);
      assert.strictEqual(staleRes2.quotas.find(q => q.name === 'Gemini (5h)').remainingPercentage, 80);
      assert.strictEqual(calls, 1, 'Concurrent stale hit must reuse in-flight background fetch');

      // Finish background refresh
      releaseFetch();
      await liveQuota._waitForBackgroundRefreshes();

      const freshRes = await liveQuota.fetchAntigravityLiveQuota(acc, db, false);
      assert.strictEqual(freshRes.quotas.find(q => q.name === 'Gemini (5h)').remainingPercentage, 60);
      assert.strictEqual(calls, 1);
    });

    // TEST 4: Concurrent cold calls deduplicate into a single upstream request
    await testCase('Test 4 - Concurrent cold calls deduplicate into 1 upstream request', async () => {
      liveQuota.clearQuotaCache();
      let calls = 0;
      const acc = buildAccount('acc_dedupe', 'dedupe@example.com');

      liveQuota._setTestOverrides({
        now: () => fakeNow,
        cacheTtlMs: 100,
        staleTtlMs: 1000,
        requestDirectGoogle: async () => {
          calls++;
          await new Promise(r => setTimeout(r, 20));
          return {
            ok: true,
            status: 200,
            json: async () => makeAntigravityPayload(0.75)
          };
        }
      });

      const [r1, r2, r3] = await Promise.all([
        liveQuota.fetchAntigravityLiveQuota(acc, db, false),
        liveQuota.fetchAntigravityLiveQuota(acc, db, false),
        liveQuota.fetchAntigravityLiveQuota(acc, db, false)
      ]);

      assert.strictEqual(calls, 1);
      assert.strictEqual(r1.quotas.find(q => q.name === 'Gemini (5h)').remainingPercentage, 75);
      assert.strictEqual(r2.quotas.find(q => q.name === 'Gemini (5h)').remainingPercentage, 75);
      assert.strictEqual(r3.quotas.find(q => q.name === 'Gemini (5h)').remainingPercentage, 75);
    });

    // TEST 5: forceRefresh = true bypasses fresh/stale cache
    await testCase('Test 5 - forceRefresh=true bypasses fresh cache and updates value', async () => {
      let calls = 0;
      const acc = buildAccount('acc_dedupe', 'dedupe@example.com');

      liveQuota._setTestOverrides({
        now: () => fakeNow,
        cacheTtlMs: 100,
        staleTtlMs: 1000,
        requestDirectGoogle: async () => {
          calls++;
          return {
            ok: true,
            status: 200,
            json: async () => makeAntigravityPayload(0.45)
          };
        }
      });

      const forced = await liveQuota.fetchAntigravityLiveQuota(acc, db, true);
      assert.strictEqual(calls, 1);
      assert.strictEqual(forced.quotas.find(q => q.name === 'Gemini (5h)').remainingPercentage, 45);
    });

    // TEST 6: Background error / invalid JSON preserves cache; invalidateAccountQuotaCache blocks stale write-back
    await testCase('Test 6 - Background failure keeps valid cache & invalidation prevents stale write-back', async () => {
      liveQuota.clearQuotaCache();
      fakeNow = 2_000_000;
      const acc = buildAccount('acc_safe', 'safe@example.com');
      let mode = 'ok';

      liveQuota._setTestOverrides({
        now: () => fakeNow,
        cacheTtlMs: 100,
        staleTtlMs: 1000,
        requestDirectGoogle: async () => {
          if (mode === 'ok') {
            return { ok: true, status: 200, json: async () => makeAntigravityPayload(0.9) };
          }
          if (mode === 'bad_json') {
            return {
              ok: true,
              status: 200,
              json: async () => { throw new SyntaxError('Unexpected token <'); }
            };
          }
          throw new Error('ECONNRESET');
        }
      });

      const initial = await liveQuota.fetchAntigravityLiveQuota(acc, db, false);
      assert.strictEqual(initial.quotas.find(q => q.name === 'Gemini (5h)').remainingPercentage, 90);

      // Move to stale window and simulate bad JSON in background
      fakeNow += 200;
      mode = 'bad_json';
      const staleDuringErr = await liveQuota.fetchAntigravityLiveQuota(acc, db, false);
      assert.strictEqual(staleDuringErr.quotas.find(q => q.name === 'Gemini (5h)').remainingPercentage, 90);
      await liveQuota._waitForBackgroundRefreshes();

      // Cache must still hold 90% (bad_json must not overwrite valid cache)
      const stillValid = await liveQuota.fetchAntigravityLiveQuota(acc, db, false);
      assert.strictEqual(stillValid.quotas.find(q => q.name === 'Gemini (5h)').remainingPercentage, 90);
      await liveQuota._waitForBackgroundRefreshes();

      // Now test invalidateAccountQuotaCache while an in-flight request is pending
      let releaseSlow;
      const slowGate = new Promise((resolve) => { releaseSlow = resolve; });
      liveQuota._setTestOverrides({
        now: () => fakeNow,
        cacheTtlMs: 100,
        staleTtlMs: 1000,
        requestDirectGoogle: async () => {
          await slowGate;
          return { ok: true, status: 200, json: async () => makeAntigravityPayload(0.1) };
        }
      });

      liveQuota.clearQuotaCache();
      const pendingOld = liveQuota.fetchAntigravityLiveQuota(acc, db, false);
      // Account updated / deleted while old fetch is in-flight
      liveQuota.invalidateAccountQuotaCache(acc.id);
      releaseSlow();
      await pendingOld;

      // Subsequent fetch must NOT see stale 10% written to cache by invalidated in-flight request
      let freshCalls = 0;
      liveQuota._setTestOverrides({
        now: () => fakeNow,
        cacheTtlMs: 100,
        staleTtlMs: 1000,
        requestDirectGoogle: async () => {
          freshCalls++;
          return { ok: true, status: 200, json: async () => makeAntigravityPayload(0.95) };
        }
      });
      const afterInvalidate = await liveQuota.fetchAntigravityLiveQuota(acc, db, false);
      assert.strictEqual(freshCalls, 1);
      assert.strictEqual(afterInvalidate.quotas.find(q => q.name === 'Gemini (5h)').remainingPercentage, 95);
    });

    // TEST 7: fetchCodexLiveQuota SWR + invalid JSON safety
    await testCase('Test 7 - fetchCodexLiveQuota SWR & invalid JSON safety', async () => {
      liveQuota.clearQuotaCache();
      fakeNow = 3_000_000;
      const codexAcc = buildAccount('acc_cx', 'codex@example.com', 'codex');
      let usedPct = 15;
      let calls = 0;
      let returnBadJson = false;

      liveQuota._setTestOverrides({
        now: () => fakeNow,
        cacheTtlMs: 100,
        staleTtlMs: 1000,
        fetch: async () => {
          calls++;
          if (returnBadJson) {
            return {
              ok: true,
              status: 200,
              json: async () => { throw new SyntaxError('Bad JSON'); }
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              rate_limit: {
                primary_window: {
                  used_percent: usedPct,
                  reset_at: Date.now() + 3600 * 1000
                }
              }
            })
          };
        }
      });

      const r1 = await liveQuota.fetchCodexLiveQuota(codexAcc, db, false);
      assert.strictEqual(r1.message, null);
      assert.strictEqual(r1.quotas[0].remainingPercentage, 85);
      assert.strictEqual(calls, 1);

      // Stale window -> returns 85%, triggers background refresh to 60%
      fakeNow += 200;
      usedPct = 40;
      const r2 = await liveQuota.fetchCodexLiveQuota(codexAcc, db, false);
      assert.strictEqual(r2.quotas[0].remainingPercentage, 85);
      assert.strictEqual(calls, 2);
      await liveQuota._waitForBackgroundRefreshes();

      const r3 = await liveQuota.fetchCodexLiveQuota(codexAcc, db, false);
      assert.strictEqual(r3.quotas[0].remainingPercentage, 60);

      // Invalid JSON on forced refresh returns structured error without throwing
      returnBadJson = true;
      const badRes = await liveQuota.fetchCodexLiveQuota(codexAcc, db, true);
      assert.strictEqual(badRes.quotas.length, 0);
      assert(badRes.message.includes('Invalid JSON'));
    });

    console.log(`\n🎉 ALL ${passed}/7 LIVE QUOTA SWR TESTS PASSED!`);
  } finally {
    await liveQuota._waitForBackgroundRefreshes();
    liveQuota._setTestOverrides(null);
    liveQuota.clearQuotaCache();
    try { db.close(); } catch (_) {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

runTests().catch(() => {
  process.exit(1);
});
