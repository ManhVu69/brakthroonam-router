const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');

const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const TMP_DIR = path.join(DIST_DIR, '.tmp');
const WEB_DIST_DIR = path.join(ROOT_DIR, 'web', 'dist');
const NATIVE_BINDING_SRC = path.join(
  ROOT_DIR,
  'node_modules',
  'better-sqlite3',
  'prebuilds',
  `${process.platform}-${process.arch}.node`
);

function collectFiles(dir, baseDir = dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, baseDir));
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, fullPath).replace(/\\/g, '/');
      results.push({ rel, fullPath });
    }
  }
  return results;
}

async function main() {
  const shouldRebuildWeb = process.argv.includes('--build-web') || !fs.existsSync(path.join(WEB_DIST_DIR, 'index.html'));
  if (shouldRebuildWeb) {
    console.log('[build-exe] Building web frontend...');
    execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--prefix', path.join(ROOT_DIR, 'web'), 'run', 'build'], {
      cwd: ROOT_DIR,
      stdio: 'inherit'
    });
  }

  if (!fs.existsSync(NATIVE_BINDING_SRC)) {
    throw new Error(`Missing native SQLite binding at ${NATIVE_BINDING_SRC}`);
  }

  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const buildId = `${pkg.version || '1.0.0'}-${Date.now()}`;
  const bundlePath = path.join(TMP_DIR, 'app.cjs');
  const seaConfigPath = path.join(TMP_DIR, 'sea-config.json');
  const outputExe = path.join(DIST_DIR, 'BrakthroonamRouter.exe');

  console.log('[build-exe] Bundling server & CLI with esbuild...');
  await esbuild.build({
    entryPoints: [path.join(ROOT_DIR, 'bin', 'cli.js')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    minify: true,
    sourcemap: false,
    outfile: bundlePath,
    define: {
      'globalThis.__AI_ROUTER_BUILD_ID__': JSON.stringify(buildId)
    },
    logLevel: 'info'
  });

  const assets = {
    'better_sqlite3.node': NATIVE_BINDING_SRC
  };
  for (const file of collectFiles(WEB_DIST_DIR)) {
    assets[`web/dist/${file.rel}`] = file.fullPath;
  }

  const seaConfig = {
    main: bundlePath,
    output: outputExe,
    mainFormat: 'commonjs',
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
    assets
  };
  fs.writeFileSync(seaConfigPath, JSON.stringify(seaConfig, null, 2), 'utf8');

  console.log(`[build-exe] Packaging standalone executable -> ${outputExe}`);
  execFileSync(process.execPath, [`--build-sea=${seaConfigPath}`], {
    cwd: ROOT_DIR,
    stdio: 'inherit'
  });

  fs.rmSync(TMP_DIR, { recursive: true, force: true });

  const stats = fs.statSync(outputExe);
  const sizeMb = (stats.size / (1024 * 1024)).toFixed(2);
  console.log(`\n✅ Build thành công: ${outputExe} (${sizeMb} MB)`);
}

main().catch((err) => {
  console.error('❌ Build failed:', err);
  process.exit(1);
});
