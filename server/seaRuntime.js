const fs = require('fs');
const path = require('path');
const os = require('os');
const { createRequire } = require('module');

let seaModule = null;
try {
  seaModule = require('node:sea');
} catch (_) {
  seaModule = null;
}

let cachedRuntimeDir = null;
let cachedSqliteAddon = null;

function isSeaRuntime() {
  return Boolean(seaModule && typeof seaModule.isSea === 'function' && seaModule.isSea());
}

function getBuildId() {
  if (typeof globalThis.__AI_ROUTER_BUILD_ID__ === 'string' && globalThis.__AI_ROUTER_BUILD_ID__) {
    return globalThis.__AI_ROUTER_BUILD_ID__;
  }
  return 'default';
}

function ensureSeaAssetsExtracted() {
  if (!isSeaRuntime()) return null;
  if (cachedRuntimeDir) return cachedRuntimeDir;

  const baseDir = process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'ai-router', 'runtime')
    : path.join(os.homedir(), '.ai-router', 'runtime');
  const buildId = getBuildId();
  const runtimeDir = path.join(baseDir, buildId);
  const markerPath = path.join(runtimeDir, '.extracted');

  if (!fs.existsSync(markerPath)) {
    fs.mkdirSync(runtimeDir, { recursive: true });
    const keys = seaModule.getAssetKeys();
    for (const key of keys) {
      const normalizedRel = key.replace(/^\/+/, '');
      const targetPath = path.join(runtimeDir, normalizedRel);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      const raw = seaModule.getRawAsset(key);
      fs.writeFileSync(targetPath, Buffer.from(raw));
    }
    fs.writeFileSync(markerPath, new Date().toISOString(), 'utf8');
  }

  cachedRuntimeDir = runtimeDir;
  return runtimeDir;
}

function getNativeSqliteBinding() {
  if (!isSeaRuntime()) return null;
  if (cachedSqliteAddon) return cachedSqliteAddon;

  const runtimeDir = ensureSeaAssetsExtracted();
  const bindingPath = path.join(runtimeDir, 'better_sqlite3.node');
  const localRequire = createRequire(process.execPath);
  cachedSqliteAddon = localRequire(bindingPath);
  return cachedSqliteAddon;
}

function getPublicDir() {
  if (isSeaRuntime()) {
    const runtimeDir = ensureSeaAssetsExtracted();
    return path.join(runtimeDir, 'web', 'dist');
  }
  return path.join(__dirname, '..', 'web', 'dist');
}

module.exports = {
  isSeaRuntime,
  ensureSeaAssetsExtracted,
  getNativeSqliteBinding,
  getPublicDir
};
