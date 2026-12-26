/**
 * Claude Code through the router: native passthrough, routing, per-key model discovery and
 * 1-click settings. api.anthropic.com is replaced by a local server.
 */
const h = require('./helpers/gateway-harness'); // first: isolates data and home directories

const suites = [
  require('./helpers/gateway-passthrough-cases'),
  require('./helpers/gateway-routing-cases'),
  require('./helpers/gateway-catalog-cases'),
  require('./helpers/gateway-client-config-cases'),
  require('./helpers/gateway-stream-cases'),
  require('./helpers/gateway-failover-cases'),
  require('./helpers/gateway-auth-catalog-cases'),
  require('./helpers/gateway-claude-code-edge-cases'),
  require('./helpers/gateway-admin-origin-cases'),
  require('./helpers/gateway-security-cases')
];

async function run() {
  const router = await h.start();
  let passed = 0;
  let total = 0;
  async function testCase(name, fn) {
    total++;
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
  try {
    for (const suite of suites) await suite(testCase, router.port);
  } finally {
    router.close();
  }
  console.log(`\n${passed}/${total} tests passed`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
