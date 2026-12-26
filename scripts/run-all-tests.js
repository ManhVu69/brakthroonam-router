#!/usr/bin/env node
/**
 * Runs every tests/*.test.js in its own Node process. Each suite sets up its own temp data
 * and home directories at require time, so they cannot share one process. New suites are
 * picked up automatically instead of having to be listed in package.json.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const testsDir = path.join(__dirname, '..', 'tests');
const files = fs.readdirSync(testsDir).filter((f) => f.endsWith('.test.js')).sort();

const failed = [];
for (const file of files) {
  const started = Date.now();
  const run = spawnSync(process.execPath, [path.join(testsDir, file)], { stdio: 'inherit' });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (run.status === 0) {
    console.log(`\n[run-all-tests] PASS ${file} (${seconds}s)\n`);
  } else {
    failed.push(file);
    console.error(`\n[run-all-tests] FAIL ${file} (exit ${run.status ?? run.signal}, ${seconds}s)\n`);
  }
}

console.log(`[run-all-tests] ${files.length - failed.length}/${files.length} suites passed`);
if (failed.length) {
  console.error(`[run-all-tests] Failed: ${failed.join(', ')}`);
  process.exit(1);
}
