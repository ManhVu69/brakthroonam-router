/**
 * 1-click connection of the Claude app to the router's local MCP server: an entry in
 * claude_desktop_config.json (chat) and a user-scope server registered in Claude Code (Code tab).
 * The app keeps its own Claude plan login; only the `brakthroonam-router` entry is managed.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { isSeaRuntime } = require('../seaRuntime');
const { readJsonObject, writeJsonAtomic, ensureDedicatedKey, findActiveKey } = require('./claudeCodeConfigService');
const { getDesktopConfigPath } = require('./claudeDesktopPaths');
const cli = require('./claudeCliRunner');

const SERVER_NAME = 'brakthroonam-router';
const KEY_ID = 'key_claude_mcp';
const SCRIPT_PATH = path.resolve(__dirname, '..', '..', 'bin', 'mcp-server.mjs');
const defaults = { findClaude: cli.findClaudeCli, runClaude: cli.runClaudeCli, isSea: isSeaRuntime };
let deps = { ...defaults };

function _setTestOverrides(overrides = null) {
  deps = { ...defaults, ...(overrides || {}) };
}

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const routerUrl = (port) => `http://127.0.0.1:${port}`;

function assertSupported() {
  if (deps.isSea()) {
    throw new Error('Kết nối app Claude chưa hỗ trợ bản .exe, hãy chạy Router bằng node (npm start).');
  }
}

/** null when absent; throws on anything that cannot be merged into safely. */
function readDesktopConfig(file) {
  const data = readJsonObject(file);
  if (data?.mcpServers !== undefined && !isPlainObject(data.mcpServers)) {
    throw new Error(`Trường mcpServers trong ${file} không hợp lệ. Chưa ghi gì; hãy sửa file rồi thử lại.`);
  }
  return data;
}

function readCodeState(port, key) {
  const dir = process.env.CLAUDE_CONFIG_DIR || process.env.AI_ROUTER_HOME_DIR || os.homedir();
  try {
    // Read-only: `claude mcp get` would start the server just to report status
    const entry = readJsonObject(path.join(dir, '.claude.json'))?.mcpServers?.[SERVER_NAME];
    if (matchesEntry(entry, port, key)) return 'configured';
    return deps.findClaude() ? 'not_configured' : 'cli_missing';
  } catch (_) {
    return 'unknown';
  }
}

function matchesEntry(entry, port, key) {
  // command is checked too: after a Node upgrade/switch the saved node path stops existing
  return Boolean(key) && entry?.command === process.execPath && entry?.args?.[0] === SCRIPT_PATH &&
    entry.env?.AI_ROUTER_URL === routerUrl(port) && entry.env?.AI_ROUTER_KEY === key;
}

function getStatus(port = 20129) {
  const desktopConfigPath = getDesktopConfigPath();
  const key = findActiveKey(KEY_ID);
  const status = {
    supported: !deps.isSea(),
    desktopConfigPath,
    desktopConfigured: false,
    claudeCodeCli: readCodeState(port, key),
    hasBackup: fs.existsSync(`${desktopConfigPath}.ai-router-backup`),
    scriptPath: SCRIPT_PATH
  };
  try {
    status.desktopConfigured = matchesEntry(readDesktopConfig(desktopConfigPath)?.mcpServers?.[SERVER_NAME], port, key);
  } catch (err) {
    status.error = err.message;
  }
  return status;
}

/** Returns 'cli_missing' | 'done' | 'failed'; a CLI failure must not undo the desktop setup. */
async function updateClaudeCode(entry, key) {
  const cliPath = deps.findClaude();
  if (!cliPath) return { state: 'cli_missing' };
  const remove = () => deps.runClaude(cliPath, ['mcp', 'remove', '--scope', 'user', SERVER_NAME]);
  try {
    if (!entry) {
      await remove();
    } else {
      await remove().catch(() => {}); // usually "not found"; a real problem resurfaces on add
      await deps.runClaude(cliPath, ['mcp', 'add-json', '--scope', 'user', SERVER_NAME, JSON.stringify(entry)]);
    }
    return { state: 'done' };
  } catch (err) {
    if (!entry && /no .*mcp server.*found|mcp server .*not found/i.test(err.message)) return { state: 'done' };
    return { state: 'failed', error: key ? err.message.split(key).join('***') : err.message };
  }
}

async function configure(port = 20129) {
  assertSupported();
  if (!fs.existsSync(SCRIPT_PATH)) throw new Error(`Không tìm thấy ${SCRIPT_PATH}.`);
  const file = getDesktopConfigPath();
  const current = readDesktopConfig(file); // validate before creating anything
  const key = ensureDedicatedKey(KEY_ID, 'Claude App MCP', 'sk-airouter-mcp-');
  const entry = {
    type: 'stdio',
    command: process.execPath,
    args: [SCRIPT_PATH],
    env: { AI_ROUTER_URL: routerUrl(port), AI_ROUTER_KEY: key }
  };

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const backup = `${file}.ai-router-backup`;
  if (current !== null && !fs.existsSync(backup)) fs.copyFileSync(file, backup); // first run only
  const { type, ...desktopEntry } = entry; // the desktop file has no transport field
  writeJsonAtomic(file, { ...current, mcpServers: { ...current?.mcpServers, [SERVER_NAME]: desktopEntry } });

  const code = await updateClaudeCode(entry, key);
  const codeNote = {
    done: 'đã đăng ký cho tab Code',
    cli_missing: 'tab Code: bỏ qua vì chưa cài Claude CLI',
    failed: `tab Code: lỗi (${code.error})`
  }[code.state];
  return {
    success: true,
    message: `Đã kết nối Chat; ${codeNote}. Hãy thoát hẳn app Claude (kể cả ở khay hệ thống) rồi mở lại.`,
    targets: { desktop: 'configured', claudeCode: code.state === 'done' ? 'configured' : code.state },
    desktopConfigPath: file
  };
}

async function restore() {
  assertSupported();
  const file = getDesktopConfigPath();
  const current = readDesktopConfig(file);
  if (current?.mcpServers?.[SERVER_NAME]) {
    const { [SERVER_NAME]: removed, ...others } = current.mcpServers;
    writeJsonAtomic(file, { ...current, mcpServers: others });
  }
  fs.rmSync(`${file}.ai-router-backup`, { force: true });

  const code = await updateClaudeCode(null);
  const codeNote = {
    done: 'đã gỡ khỏi tab Code',
    cli_missing: 'tab Code: bỏ qua vì chưa cài Claude CLI',
    failed: `tab Code: chưa gỡ được (${code.error})`
  }[code.state];
  return {
    success: true,
    message: `Đã gỡ khỏi Chat; ${codeNote}. Mở lại app Claude để áp dụng.`,
    targets: { desktop: 'removed', claudeCode: code.state === 'done' ? 'removed' : code.state },
    desktopConfigPath: file
  };
}

module.exports = { getStatus, configure, restore, SERVER_NAME, _setTestOverrides };
