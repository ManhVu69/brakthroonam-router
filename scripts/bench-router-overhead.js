#!/usr/bin/env node
/**
 * Measures the latency the router adds to one request, with no network in the way:
 * a local stand-in for api.anthropic.com answers instantly, and the same request is sent
 * (a) straight to that stand-in and (b) through the router's /anthropic gateway.
 * The difference is the router's own cost: auth, account pick, routing, usage logging.
 *
 * Uses the test harness, so it runs against throwaway data and home directories.
 * Usage: node scripts/bench-router-overhead.js [requests=400] [concurrency=16]
 */
const http = require('http');
const h = require('../tests/helpers/gateway-harness'); // first: isolates data and home dirs

const REQUESTS = Math.max(50, Number(process.argv[2]) || 400);
const CONCURRENCY = Math.max(1, Number(process.argv[3]) || 16);
const BODY = { model: 'claude-sonnet-5-5', max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] };

function percentile(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return { p50: percentile(sorted, 50), p95: percentile(sorted, 95), p99: percentile(sorted, 99) };
}

async function timeOne(port, path, headers) {
  const started = process.hrtime.bigint();
  const res = await h.request(port, 'POST', path, BODY, headers);
  if (res.status !== 200) throw new Error(`${path} -> HTTP ${res.status}: ${res.raw.slice(0, 200)}`);
  return Number(process.hrtime.bigint() - started) / 1e6;
}

async function sequential(port, path, headers) {
  for (let i = 0; i < 30; i++) await timeOne(port, path, headers); // warm-up (JIT, sqlite cache)
  const samples = [];
  for (let i = 0; i < REQUESTS; i++) samples.push(await timeOne(port, path, headers));
  return summarize(samples);
}

async function throughput(port, path, headers) {
  let next = 0;
  const started = Date.now();
  const worker = async () => {
    while (next < REQUESTS) {
      next++;
      await timeOne(port, path, headers);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return Math.round(REQUESTS / ((Date.now() - started) / 1000));
}

async function main() {
  const direct = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => h.okMessage(res));
  });
  const directPort = await new Promise((resolve) => direct.listen(0, '127.0.0.1', () => resolve(direct.address().port)));
  const router = await h.start();
  h.reset();
  h.addAccount('bench_a');
  h.addAccount('bench_b', { priority: 2 });

  try {
    const base = await sequential(directPort, '/v1/messages', {});
    const routed = await sequential(router.port, '/anthropic/v1/messages', {});
    const baseRps = await throughput(directPort, '/v1/messages', {});
    const routedRps = await throughput(router.port, '/anthropic/v1/messages', {});

    const row = (label, s) => `${label.padEnd(22)} p50 ${s.p50.toFixed(2).padStart(7)} ms   p95 ${s.p95.toFixed(2).padStart(7)} ms   p99 ${s.p99.toFixed(2).padStart(7)} ms`;
    console.log(`\nRouter overhead benchmark: ${REQUESTS} requests, concurrency ${CONCURRENCY}, Node ${process.version}\n`);
    console.log(row('Direct to upstream', base));
    console.log(row('Through router', routed));
    console.log(row('Added by router', { p50: routed.p50 - base.p50, p95: routed.p95 - base.p95, p99: routed.p99 - base.p99 }));
    console.log(`\nThroughput (concurrency ${CONCURRENCY}): direct ${baseRps} req/s, through router ${routedRps} req/s`);
  } finally {
    router.close();
    direct.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
