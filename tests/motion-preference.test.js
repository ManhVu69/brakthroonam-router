const assert = require('node:assert/strict');

async function run() {
  const { resolveEffectiveMotion, nextMotionMode } =
    await import('../web/src/utils/motion-preference.js');

  assert.equal(resolveEffectiveMotion(undefined, true), 'full');
  assert.equal(resolveEffectiveMotion('unknown', true), 'full');
  assert.equal(resolveEffectiveMotion('on', true), 'full');
  assert.equal(resolveEffectiveMotion('off', false), 'reduce');
  assert.equal(resolveEffectiveMotion('system', true), 'reduce');
  assert.equal(resolveEffectiveMotion('system', false), 'full');

  assert.equal(nextMotionMode('on'), 'system');
  assert.equal(nextMotionMode('system'), 'off');
  assert.equal(nextMotionMode('off'), 'on');
  assert.equal(nextMotionMode('unknown'), 'on');

  console.log('PASS: Motion preference resolution and mode cycling');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
