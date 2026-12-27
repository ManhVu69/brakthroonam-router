const assert = require('node:assert/strict');

async function run() {
  const { getWaffleCells, getWaffleUnit, getWaffleValue, WAFFLE_ROWS } =
    await import('../web/src/components/usage/waffle-scale.js');

  assert.equal(getWaffleUnit(0), 1);
  assert.equal(getWaffleUnit(10), 1);
  assert.equal(getWaffleUnit(11), 2);
  assert.equal(getWaffleUnit(51), 10);
  assert.equal(getWaffleUnit(999), 100);

  const bucket = { requests: 6, totalTokens: 500, proxyRequests: 3, mitmRequests: 2, transcriptRequests: 1 };
  assert.deepEqual(getWaffleCells(bucket, 'requests', 1), [
    'proxy', 'proxy', 'proxy', 'mitm', 'mitm', 'transcript'
  ]);
  assert.deepEqual(getWaffleCells(bucket, 'tokens', 100), [
    'proxy', 'proxy', 'mitm', 'mitm', 'transcript'
  ]);
  assert.deepEqual(getWaffleCells(bucket, 'requests', 20), ['proxy']);
  assert.equal(getWaffleCells(bucket, 'tokens', 1).length, WAFFLE_ROWS);
  assert.deepEqual(getWaffleCells({ totalTokens: 1 }, 'tokens', 1), ['unattributed']);
  assert.deepEqual(getWaffleCells({ requests: 0 }, 'requests', 1), []);
  assert.equal(getWaffleValue({ requests: -1 }, 'requests'), 0);
  assert.equal(getWaffleValue({ totalTokens: NaN }, 'tokens'), 0);

  console.log('PASS: Waffle scale, source allocation, empty and legacy buckets');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
