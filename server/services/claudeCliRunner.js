/**
 * Finds and runs the Claude Code CLI without a shell. The desktop installer puts claude.exe in
 * ~/.local/bin (often not on PATH); npm installs provide only a claude.cmd shim on Windows.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const TIMEOUT_MS = 20000;

function findClaudeCli() {
  const home = process.env.AI_ROUTER_HOME_DIR || os.homedir();
  const dirs = [
    ...String(process.env.PATH || '').split(path.delimiter),
    path.join(home, '.local', 'bin'),
    process.env.APPDATA ? path.join(process.env.APPDATA, 'npm') : ''
  ].filter((dir) => dir && path.isAbsolute(dir)); // a relative PATH entry would resolve against the router's cwd
  const names = process.platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude'];
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch (_) {}
    }
  }
  return null;
}

const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

// A .cmd shim parses its arguments twice (cmd.exe, then %* expansion), hence the double caret escape
function escapeCmdArgument(value) {
  const quoted = `"${String(value).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`;
  return quoted.replace(CMD_META, '^$1').replace(CMD_META, '^$1');
}

function runClaudeCli(cliPath, args) {
  let file = cliPath;
  let fileArgs = args;
  const options = { timeout: TIMEOUT_MS, windowsHide: true, encoding: 'utf8' };
  if (/\.(cmd|bat)$/i.test(cliPath)) {
    const line = [cliPath.replace(CMD_META, '^$1'), ...args.map(escapeCmdArgument)].join(' ');
    file = process.env.ComSpec || 'cmd.exe';
    fileArgs = ['/d', '/s', '/c', `"${line}"`];
    options.windowsVerbatimArguments = true;
  }
  return new Promise((resolve, reject) => {
    execFile(file, fileArgs, options, (err, stdout, stderr) => {
      if (!err) return resolve({ stdout, stderr });
      // err.message repeats the whole command line, which contains the router key
      const detail = String(stderr || stdout || '').trim().slice(0, 300);
      reject(new Error(detail || (err.killed ? 'Claude CLI quá thời gian chờ' : `Claude CLI thoát với mã ${err.code}`)));
    });
  });
}

module.exports = { findClaudeCli, runClaudeCli };
