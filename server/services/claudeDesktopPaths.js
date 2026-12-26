/**
 * Locates claude_desktop_config.json. Current Windows builds keep it under
 * %LOCALAPPDATA%\Claude-Data\claude_<id>, Microsoft Store builds under the package's virtualized
 * AppData, and only older builds under %APPDATA%\Claude.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const CONFIG_NAME = 'claude_desktop_config.json';

function listSubdirs(dir, pattern) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && pattern.test(entry.name))
      .map((entry) => path.join(dir, entry.name));
  } catch (_) {
    return [];
  }
}

const hasConfig = (dir) => fs.existsSync(path.join(dir, CONFIG_NAME));

/** Prefers a folder that already holds a config, then the most recently touched one. */
function pickDir(dirs) {
  // The config file's own mtime shows which leftover folder the app still writes to
  const mtime = (file) => { try { return fs.statSync(file).mtimeMs; } catch (_) { return 0; } };
  const score = (dir) => (hasConfig(dir) ? 1e15 + mtime(path.join(dir, CONFIG_NAME)) : mtime(dir));
  return dirs.sort((a, b) => score(b) - score(a))[0] || null;
}

function getWindowsDir(home) {
  // An overridden home (tests) must never fall through to the real profile
  const overridden = Boolean(process.env.AI_ROUTER_HOME_DIR);
  const local = (!overridden && process.env.LOCALAPPDATA) || path.join(home, 'AppData', 'Local');
  const roaming = (!overridden && process.env.APPDATA) || path.join(home, 'AppData', 'Roaming');

  const dataDir = pickDir(listSubdirs(path.join(local, 'Claude-Data'), /^claude_/i));
  if (dataDir) return dataDir;

  const virtualized = listSubdirs(path.join(local, 'Packages'), /^Claude_/i)
    .map((pkg) => path.join(pkg, 'LocalCache', 'Roaming', 'Claude'))
    .filter((dir) => fs.existsSync(dir));
  const classic = path.join(roaming, 'Claude');
  const packaged = pickDir(virtualized);
  // A packaged app without its own copy still reads the classic file; creating one would hide it
  if (packaged && (hasConfig(packaged) || !hasConfig(classic))) return packaged;
  return classic;
}

function getDesktopConfigPath() {
  if (process.env.CLAUDE_DESKTOP_CONFIG_DIR) return path.join(process.env.CLAUDE_DESKTOP_CONFIG_DIR, CONFIG_NAME);
  const home = process.env.AI_ROUTER_HOME_DIR || os.homedir();
  if (process.platform === 'win32') return path.join(getWindowsDir(home), CONFIG_NAME);
  const dir = process.platform === 'darwin'
    ? path.join(home, 'Library', 'Application Support', 'Claude')
    : path.join(home, '.config', 'Claude');
  return path.join(dir, CONFIG_NAME);
}

module.exports = { getDesktopConfigPath };
