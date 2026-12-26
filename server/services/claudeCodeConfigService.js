/**
 * 1-click setup of Claude Code: points its settings.json at the router's Anthropic gateway.
 * Only four `env` variables are touched; their previous values are kept for restore.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { getDb } = require('../db');

const KEY_ID = 'key_claude_code';
const MANAGED_VARS = [
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY',
  'ANTHROPIC_API_KEY'
];
const ROUTER_URL_PATTERN = /^http:\/\/127\.0\.0\.1:\d+\/anthropic$/;

function getPaths() {
  const dir = process.env.CLAUDE_CONFIG_DIR ||
    path.join(process.env.AI_ROUTER_HOME_DIR || os.homedir(), '.claude');
  const settings = path.join(dir, 'settings.json');
  return { dir, settings, backup: `${settings}.ai-router-backup` };
}

const gatewayUrl = (port) => `http://127.0.0.1:${port}/anthropic`;
const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Returns null when the file is absent; throws rather than guess about a damaged file. */
function readJsonObject(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  if (!raw.trim()) return {};
  let data = null;
  try { data = JSON.parse(raw); } catch (_) {} // the parser message would quote file content
  if (!isPlainObject(data) || (data.env !== undefined && !isPlainObject(data.env))) {
    throw new Error(`File ${file} không phải JSON hợp lệ. Chưa ghi gì; hãy sửa file rồi thử lại.`);
  }
  return data;
}

// Temp file + rename so a crash never leaves Claude Code with half a config
function writeJsonAtomic(file, data) {
  let target = file;
  let mode = 0o600; // holds a credential
  if (fs.existsSync(file)) {
    target = fs.realpathSync(file); // keep a symlinked dotfile a symlink
    mode = fs.statSync(target).mode & 0o777;
  }
  const temp = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode });
    fs.renameSync(temp, target);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

/** `corrupt` means a backup exists but cannot be trusted to hold the original values. */
function readBackup(file) {
  try {
    const data = readJsonObject(file);
    if (data === null) return { backup: null, corrupt: false };
    if (typeof data.fileExisted === 'boolean' && isPlainObject(data.env)) return { backup: data, corrupt: false };
  } catch (_) {}
  return { backup: null, corrupt: true };
}

// Without the originals, only values the router itself wrote are safe to remove
function removeRouterValues(env) {
  const key = getDb().prepare('SELECT key FROM api_keys WHERE id = ?').get(KEY_ID)?.key;
  if (ROUTER_URL_PATTERN.test(env.ANTHROPIC_BASE_URL || '')) delete env.ANTHROPIC_BASE_URL;
  if (key && env.ANTHROPIC_AUTH_TOKEN === key) delete env.ANTHROPIC_AUTH_TOKEN;
  if (env.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY === '1') delete env.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY;
}

function findActiveKey(id = KEY_ID) {
  return getDb().prepare('SELECT key FROM api_keys WHERE id = ? AND is_active = 1').get(id)?.key || null;
}

// A dedicated random key: the built-in master key is a public constant
function ensureDedicatedKey(id, name, prefix) {
  const existing = findActiveKey(id);
  if (existing) return existing;
  const key = `${prefix}${crypto.randomBytes(24).toString('hex')}`;
  getDb().prepare(`
    INSERT INTO api_keys (id, name, key, is_active) VALUES (?, ?, ?, 1)
    ON CONFLICT(id) DO UPDATE SET key = excluded.key, is_active = 1
  `).run(id, name, key);
  return key;
}

function getClaudeCodeStatus(port = 20129) {
  const paths = getPaths();
  const status = {
    installed: fs.existsSync(paths.dir),
    isConfigured: false,
    hasBackup: fs.existsSync(paths.backup),
    configPath: paths.settings,
    baseUrl: gatewayUrl(port)
  };
  try {
    const env = readJsonObject(paths.settings)?.env || {};
    const key = findActiveKey();
    status.isConfigured = env.ANTHROPIC_BASE_URL === status.baseUrl &&
      Boolean(key) && env.ANTHROPIC_AUTH_TOKEN === key &&
      env.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY === '1' &&
      env.ANTHROPIC_API_KEY === undefined;
  } catch (err) {
    status.error = err.message;
  }
  return status;
}

function configureClaudeCode(port = 20129) {
  const paths = getPaths();
  const current = readJsonObject(paths.settings);
  const settings = current || {};
  const env = { ...(settings.env || {}) };

  fs.mkdirSync(paths.dir, { recursive: true });
  // Only the first run sees the user's own values
  if (!fs.existsSync(paths.backup)) {
    const previous = {};
    for (const name of MANAGED_VARS) {
      if (env[name] !== undefined) previous[name] = env[name];
    }
    writeJsonAtomic(paths.backup, {
      fileExisted: current !== null,
      hadEnv: settings.env !== undefined,
      env: previous
    });
  }

  env.ANTHROPIC_BASE_URL = gatewayUrl(port);
  env.ANTHROPIC_AUTH_TOKEN = ensureDedicatedKey(KEY_ID, 'Claude Code', 'sk-airouter-cc-');
  env.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY = '1';
  delete env.ANTHROPIC_API_KEY; // would compete with the auth token
  writeJsonAtomic(paths.settings, { ...settings, env });

  return {
    success: true,
    message: `Đã cấu hình Claude Code trỏ về Router tại cổng ${port}. Hãy mở lại phiên Claude Code.`,
    configPath: paths.settings,
    baseUrl: gatewayUrl(port)
  };
}

function restoreClaudeCode() {
  const paths = getPaths();
  const { backup, corrupt } = readBackup(paths.backup);
  const settings = readJsonObject(paths.settings) || {};
  const env = { ...(settings.env || {}) };
  const done = (message) => ({ success: true, message, configPath: paths.settings });

  if (corrupt) {
    const hadEnv = settings.env !== undefined;
    removeRouterValues(env);
    if (hadEnv) writeJsonAtomic(paths.settings, { ...settings, env: Object.keys(env).length ? env : undefined });
    const aside = `${paths.backup}.corrupt`;
    fs.renameSync(paths.backup, aside); // kept for manual recovery, and no longer blocks restore
    return done(`Đã gỡ cấu hình Router khỏi Claude Code. Bản sao lưu bị hỏng nên không khôi phục được giá trị gốc (đã đổi tên thành ${aside}).`);
  }

  // Without a backup, only remove values that are recognisably the router's
  if (!backup && !ROUTER_URL_PATTERN.test(env.ANTHROPIC_BASE_URL || '')) {
    return done('Claude Code không trỏ về Router, không có gì để khôi phục.');
  }

  for (const name of MANAGED_VARS) {
    if (backup?.env?.[name] !== undefined) env[name] = backup.env[name];
    else delete env[name];
  }
  const next = { ...settings, env };
  if (Object.keys(env).length === 0 && !backup?.hadEnv) delete next.env;

  if (backup && !backup.fileExisted && Object.keys(next).length === 0) {
    fs.rmSync(paths.settings, { force: true });
  } else {
    writeJsonAtomic(paths.settings, next);
  }
  fs.rmSync(paths.backup, { force: true });
  return done('Đã khôi phục cấu hình Claude Code.');
}

module.exports = {
  getClaudeCodeStatus,
  configureClaudeCode,
  restoreClaudeCode,
  readJsonObject,
  writeJsonAtomic,
  findActiveKey,
  ensureDedicatedKey
};
