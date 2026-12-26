/**
 * Keeps the admin API (/api/*) usable only by the dashboard served from the router itself.
 *
 * The router listens on 0.0.0.0 and /api has no login, so without this any web page open in
 * the user's browser could read client keys and account secrets or rewrite ~/.claude and
 * ~/.codex config. Browsers label every request with Sec-Fetch-Site / Origin, which a page
 * cannot forge, so cross-site and cross-port ("same-site") requests are refused here.
 * The Host check blocks DNS rebinding (an attacker domain re-pointed at 127.0.0.1 looks
 * same-origin to the browser but still carries the attacker's hostname).
 *
 * The router may listen on 0.0.0.0 so other machines can use /v1, but /api is admin-only:
 * it is answered only for connections from this machine (the TCP peer address is loopback or
 * one of this machine's own interface addresses; a remote client cannot fake that, unlike
 * headers). Otherwise anyone on the same network could read keys with plain curl.
 *
 * Local requests with neither header (curl, scripts, the CLI) are not from a web page and pass.
 */
const net = require('net');
const os = require('os');

// Provider redirects arrive as cross-site top-level navigations and must still land
const OAUTH_CALLBACK_PATH = /^\/auth\/[a-z0-9_-]+\/callback\/?$/i;

function parseHostname(hostHeader) {
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch (_) {
    return null;
  }
}

/** Hostnames the dashboard can legitimately be opened under. */
function isAllowedHostname(hostname) {
  if (!hostname) return false;
  const bare = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(bare)) return true; // LAN access by IP; a rebinding attacker cannot present an IP literal
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) return true;

  const machine = String(os.hostname() || '').toLowerCase();
  if (machine && (hostname === machine || hostname === `${machine}.local`)) return true;

  const extra = String(process.env.AI_ROUTER_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return extra.includes(hostname);
}

/** True when the Origin header names the same scheme-less host:port the request was sent to. */
function originMatchesHost(origin, hostHeader) {
  try {
    const o = new URL(origin);
    if (o.protocol !== 'http:' && o.protocol !== 'https:') return false;
    return o.host.toLowerCase() === new URL(`${o.protocol}//${hostHeader}`).host.toLowerCase();
  } catch (_) {
    return false;
  }
}

function stripMappedPrefix(address) {
  return address.startsWith('::ffff:') ? address.slice(7) : address;
}

/** Peer address of a loopback connection (IPv4 127/8, ::1, or IPv4-mapped IPv6). */
function isLoopbackAddress(address) {
  if (!address) return false;
  const bare = stripMappedPrefix(address);
  return bare === '::1' || (net.isIPv4(bare) && bare.startsWith('127.'));
}

/** True when the peer is this machine: loopback, or opened via one of its own LAN addresses. */
function isLocalMachineAddress(address) {
  if (isLoopbackAddress(address)) return true;
  if (!address) return false;
  const bare = stripMappedPrefix(address).toLowerCase().split('%')[0];
  return Object.values(os.networkInterfaces())
    .flat()
    .some((iface) => iface && String(iface.address).toLowerCase().split('%')[0] === bare);
}

function reject(res, code, detail) {
  return res.status(403).json({
    error: `Admin API is only available to the Brakthroonam Router dashboard on its own address (${detail}).`,
    code
  });
}

function adminApiSameOriginGuard(req, res, next) {
  if (!isLocalMachineAddress(req.socket?.remoteAddress)) {
    return reject(res, 'ADMIN_API_REMOTE_REJECTED', 'open the dashboard on the machine running the router, e.g. http://localhost');
  }

  const hostHeader = req.headers.host;
  if (hostHeader && !isAllowedHostname(parseHostname(hostHeader))) {
    return reject(res, 'ADMIN_API_HOST_REJECTED', `host "${hostHeader}" is not allowed; set AI_ROUTER_ALLOWED_HOSTS to add it`);
  }

  if (req.method === 'GET' && OAUTH_CALLBACK_PATH.test(req.path)) return next();

  // "same-site" is rejected too: another port on localhost is same-site but not same-origin
  const fetchSite = req.headers['sec-fetch-site'];
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return reject(res, 'ADMIN_API_CROSS_ORIGIN', `${fetchSite} request refused`);
  }

  const origin = req.headers.origin;
  if (origin !== undefined && !(hostHeader && originMatchesHost(origin, hostHeader))) {
    return reject(res, 'ADMIN_API_CROSS_ORIGIN', `origin "${origin}" refused`);
  }

  return next();
}

module.exports = { adminApiSameOriginGuard, isAllowedHostname, originMatchesHost, isLoopbackAddress, isLocalMachineAddress };
