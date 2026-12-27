const assert = require('node:assert/strict');

async function run() {
  const { buildHourlyBuckets } = await import('../web/src/components/usage/hourly-buckets.js');
  const now = new Date('2026-12-27T04:19:51Z');
  const rows = [
    { time_slot: '2026-12-27T04:00:00Z', requests: 2, total_tokens: 32, proxy_requests: 2 },
    { time_slot: '2026-12-26T05:00:00Z', requests: 7, total_tokens: 81 },
    { time_slot: '2026-12-26T04:00:00Z', requests: 4, total_tokens: 53 },
    { time_slot: '2026-12-25T05:00:00Z', requests: 3, total_tokens: 49 },
    { time_slot: '2026-12-25T04:00:00Z', requests: 100 },
    { time_slot: '2026-12-27T05:00:00Z', requests: 100 },
    { time_slot: 'malformed', requests: 100 },
    null
  ];
  const current = buildHourlyBuckets(rows, { now });
  const previous = buildHourlyBuckets(rows, { offsetHours: 24, now });

  assert.equal(current.length, 24);
  assert.equal(previous.length, 24);
  assert.equal(current[0].slotKey, '2026-12-26T05:00:00Z');
  assert.equal(current.at(-1).slotKey, '2026-12-27T04:00:00Z');
  assert.equal(previous[0].slotKey, '2026-12-25T05:00:00Z');
  assert.equal(previous.at(-1).slotKey, '2026-12-26T04:00:00Z');
  assert.equal(current.at(-1).totalTokens, 32);
  assert.equal(current.at(-1).proxyRequests, 2);
  assert.equal(previous.at(-1).totalTokens, 53);
  assert.equal(current.reduce((sum, bucket) => sum + bucket.requests, 0), 9);
  assert.equal(previous.reduce((sum, bucket) => sum + bucket.requests, 0), 7);
  assert.equal(current[1].requests, 0);
  assert.match(current.at(-1).localLabel, /^\d{2}:\d{2}$/);
  assert.ok(buildHourlyBuckets(null, { now }).every((bucket) => bucket.requests === 0));
  console.log('PASS: Hourly buckets align comparison windows across UTC day boundaries');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
