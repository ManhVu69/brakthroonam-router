const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const https = require('https');
const http2 = require('http2');
const tls = require('tls');
const zlib = require('zlib');
const { execSync, exec } = require('child_process');
const forge = require('node-forge');
const { getDb } = require('../db');
const { refreshAccessToken } = require('./googleAuthService');
const { resolveDirectHost, invalidateDnsCache } = require('./googleDnsHelper');

const defaultLocalCertDir = path.join(__dirname, '..', '..', 'data', 'certs');
const CERT_DIR = fs.existsSync(defaultLocalCertDir)
  ? defaultLocalCertDir
  : (process.platform === 'win32'
      ? path.join(process.env.APPDATA || require('os').homedir(), 'ai-router', 'certs')
      : path.join(require('os').homedir(), '.ai-router', 'certs'));
const CA_KEY_PATH = path.join(CERT_DIR, 'brakthroonam-ca.key');
const CA_CRT_PATH = path.join(CERT_DIR, 'brakthroonam-ca.crt');
const DOMAIN_KEY_PATH = path.join(CERT_DIR, 'brakthroonam-domain.key');
const DOMAIN_CRT_PATH = path.join(CERT_DIR, 'brakthroonam-domain.crt');
const HOSTS_PATH = process.platform === 'win32'
  ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts')
  : '/etc/hosts';

const TARGET_DOMAINS = [
  'cloudcode-pa.googleapis.com',
  'daily-cloudcode-pa.googleapis.com'
];

let mitmServer = null;
let isMitmRunning = false;

// Ensure certs directory exists
if (!fs.existsSync(CERT_DIR)) {
  fs.mkdirSync(CERT_DIR, { recursive: true });
}

function flushDnsCache() {
  try {
    if (process.platform === 'win32') {
      execSync('ipconfig /flushdns', { stdio: 'ignore', timeout: 1500 });
    } else if (process.platform === 'darwin') {
      execSync('killall -HUP mDNSResponder', { stdio: 'ignore', timeout: 1500 });
    } else {
      try { execSync('resolvectl flush-caches', { stdio: 'ignore', timeout: 1500 }); } catch {
        try { execSync('systemd-resolve --flush-caches', { stdio: 'ignore', timeout: 1500 }); } catch {}
      }
    }
  } catch {}
}

/**
 * 1. CERTIFICATE MANAGEMENT (Pure JavaScript via node-forge)
 */
function generateCertificates() {
  if (fs.existsSync(CA_KEY_PATH) && fs.existsSync(CA_CRT_PATH) &&
      fs.existsSync(DOMAIN_KEY_PATH) && fs.existsSync(DOMAIN_CRT_PATH)) {
    return {
      caKey: fs.readFileSync(CA_KEY_PATH, 'utf8'),
      caCrt: fs.readFileSync(CA_CRT_PATH, 'utf8'),
      domainKey: fs.readFileSync(DOMAIN_KEY_PATH, 'utf8'),
      domainCrt: fs.readFileSync(DOMAIN_CRT_PATH, 'utf8')
    };
  }

  console.log('[Brakthroonam MITM] 🔐 Generating internal Brakthroonam Root CA & Domain SSL Certificates...');
  const pki = forge.pki;

  // A. Generate Root CA
  const caKeys = pki.rsa.generateKeyPair(2048);
  const caCert = pki.createCertificate();
  caCert.publicKey = caKeys.publicKey;
  caCert.serialNumber = '01' + Date.now();
  caCert.validity.notBefore = new Date();
  caCert.validity.notAfter = new Date();
  caCert.validity.notAfter.setFullYear(caCert.validity.notBefore.getFullYear() + 10);

  const caAttrs = [
    { name: 'commonName', value: 'Brakthroonam Router Root CA' },
    { name: 'organizationName', value: 'Brakthroonam' },
    { name: 'countryName', value: 'VN' }
  ];
  caCert.setSubject(caAttrs);
  caCert.setIssuer(caAttrs);
  caCert.setExtensions([
    { name: 'basicConstraints', cA: true },
    { name: 'keyUsage', keyCertSign: true, digitalSignature: true, cRLSign: true }
  ]);
  caCert.sign(caKeys.privateKey, forge.md.sha256.create());

  const caPemKey = pki.privateKeyToPem(caKeys.privateKey);
  const caPemCrt = pki.certificateToPem(caCert);

  fs.writeFileSync(CA_KEY_PATH, caPemKey, 'utf8');
  fs.writeFileSync(CA_CRT_PATH, caPemCrt, 'utf8');

  // B. Generate Domain Certificate for Antigravity Endpoints
  const domainKeys = pki.rsa.generateKeyPair(2048);
  const domainCert = pki.createCertificate();
  domainCert.publicKey = domainKeys.publicKey;
  domainCert.serialNumber = '02' + Date.now();
  domainCert.validity.notBefore = new Date();
  domainCert.validity.notAfter = new Date();
  domainCert.validity.notAfter.setFullYear(domainCert.validity.notBefore.getFullYear() + 3);

  const domainAttrs = [
    { name: 'commonName', value: 'cloudcode-pa.googleapis.com' },
    { name: 'organizationName', value: 'Brakthroonam' }
  ];
  domainCert.setSubject(domainAttrs);
  domainCert.setIssuer(caAttrs);
  domainCert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true, clientAuth: true },
    {
      name: 'subjectAltName',
      altNames: TARGET_DOMAINS.map(d => ({ type: 2, value: d }))
    }
  ]);
  domainCert.sign(caKeys.privateKey, forge.md.sha256.create());

  const domainPemKey = pki.privateKeyToPem(domainKeys.privateKey);
  const domainPemCrt = pki.certificateToPem(domainCert);

  fs.writeFileSync(DOMAIN_KEY_PATH, domainPemKey, 'utf8');
  fs.writeFileSync(DOMAIN_CRT_PATH, domainPemCrt, 'utf8');

  console.log('[Brakthroonam MITM] ✅ Certificates generated successfully at:', CERT_DIR);
  return {
    caKey: caPemKey,
    caCrt: caPemCrt,
    domainKey: domainPemKey,
    domainCrt: domainPemCrt
  };
}

/**
 * Check if Brakthroonam Root CA is trusted in Windows Store
 */
let caTrustedCache = null;
let lastCaCheckTime = 0;

function isCaTrustedInWindows() {
  if (process.platform !== 'win32') return true;
  const now = Date.now();
  if (caTrustedCache === true || (now - lastCaCheckTime < 30000)) {
    return caTrustedCache !== null ? caTrustedCache : false;
  }
  lastCaCheckTime = now;
  try {
    const out = execSync('certutil -store "ROOT" "Brakthroonam Router Root CA"', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 });
    caTrustedCache = out.includes('Brakthroonam Router Root CA');
    return caTrustedCache;
  } catch {
    caTrustedCache = false;
    return false;
  }
}

/**
 * Install Root CA into Windows Trusted Store
 */
function installCaToWindows() {
  if (process.platform !== 'win32') return true;
  generateCertificates();
  try {
    execSync(`certutil -addstore -f "ROOT" "${CA_CRT_PATH}"`, { stdio: 'ignore' });
    process.env.NODE_EXTRA_CA_CERTS = CA_CRT_PATH;
    return true;
  } catch (err) {
    // If permission denied, trigger elevated PowerShell
    const psCmd = `Start-Process certutil -ArgumentList '-addstore', '-f', 'ROOT', '${CA_CRT_PATH}' -Verb RunAs -Wait`;
    execSync(`powershell -NoProfile -Command "${psCmd}"`, { stdio: 'ignore' });
    process.env.NODE_EXTRA_CA_CERTS = CA_CRT_PATH;
    return isCaTrustedInWindows();
  }
}

/**
 * 2. HOSTS FILE REDIRECTION
 */
function isHostsConfigured() {
  if (!fs.existsSync(HOSTS_PATH)) return false;
  try {
    const content = fs.readFileSync(HOSTS_PATH, 'utf8');
    const lines = content.split(/\r?\n/);
    const activeEntries = lines.filter(line => {
      const trimmed = line.trim();
      return !trimmed.startsWith('#') && TARGET_DOMAINS.some(d => trimmed.includes(d) && trimmed.includes('127.0.0.1'));
    });
    return activeEntries.length >= TARGET_DOMAINS.length;
  } catch {
    return false;
  }
}

function enableHosts() {
  if (isHostsConfigured()) return true;
  const content = fs.existsSync(HOSTS_PATH) ? fs.readFileSync(HOSTS_PATH, 'utf8') : '';

  // Clean old entries or commented lines of target domains
  const cleanLines = content.split(/\r?\n/).filter(line => {
    return !TARGET_DOMAINS.some(d => line.includes(d));
  });

  cleanLines.push('# --- BRAKTHROONAM ROUTER ANTIGRAVITY MITM ---');
  TARGET_DOMAINS.forEach(d => {
    cleanLines.push(`127.0.0.1 ${d}`);
  });
  cleanLines.push('# --- END BRAKTHROONAM ROUTER ---');
  cleanLines.push('');

  const newContent = cleanLines.join('\r\n');

  try {
    fs.writeFileSync(HOSTS_PATH, newContent, 'utf8');
    flushDnsCache();
    return true;
  } catch (err) {
    return isHostsConfigured();
  }
}

function disableHosts() {
  if (!fs.existsSync(HOSTS_PATH)) return true;
  const content = fs.readFileSync(HOSTS_PATH, 'utf8');
  const cleanLines = content.split(/\r?\n/).filter(line => {
    return !line.includes('BRAKTHROONAM') && !TARGET_DOMAINS.some(d => line.includes(d));
  });
  const newContent = cleanLines.join('\r\n');

  try {
    fs.writeFileSync(HOSTS_PATH, newContent, 'utf8');
    flushDnsCache();
    return true;
  } catch {
    return !isHostsConfigured();
  }
}

// Graceful shutdown hooks: If process is terminated, auto clean hosts so Antigravity never loses connectivity!
let isShuttingDown = false;
function registerGracefulShutdown() {
  const cleanup = () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    try {
      console.log('[Brakthroonam MITM] 🧹 Graceful shutdown: Restoring hosts to prevent Antigravity downtime...');
      disableHosts();
    } catch (_) {}
  };

  process.once('SIGINT', () => { cleanup(); process.exit(0); });
  process.once('SIGTERM', () => { cleanup(); process.exit(0); });
}
registerGracefulShutdown();

/**
 * 3. REAL GOOGLE IP RESOLUTION (Bypassing localhost hosts file)
 */
async function resolveGoogleIp(domain) {
  return await resolveDirectHost(domain);
}

const exhaustedAccounts = new Map();
const DB_COOLDOWN_RECOVERY_MS = 15 * 60 * 1000;
const runtimeUnsupportedModels = new Map();
const RUNTIME_UNSUPPORTED_TTL_MS = 30 * 60 * 1000;
const flow400SkipCache = new Map();
const FLOW_400_SKIP_TTL_MS = 10 * 60 * 1000;
const FLOW_400_SKIP_MAX_ENTRIES = 200;

let testOverrides = null;
function _setTestOverrides(overrides) {
  testOverrides = overrides || null;
}

function _resetExhaustedState() {
  exhaustedAccounts.clear();
  runtimeUnsupportedModels.clear();
  flow400SkipCache.clear();
}

function getAntigravityModelFamily(modelId = '') {
  const m = String(modelId || '').toLowerCase().trim();
  if (!m) return null;
  if (m.startsWith('claude')) return 'claude';
  if (m.startsWith('gemini')) return 'gemini';
  return null;
}

function markConversationFlow400Skip(convKey, options = {}) {
  if (!convKey) return;
  const key = String(convKey).trim();
  if (!key) return;
  const opts = (typeof options === 'number')
    ? { ttlMs: options, mode: 'full', allowedFamily: null }
    : (options || {});
  const ttlMs = typeof opts.ttlMs === 'number' && opts.ttlMs > 0 ? opts.ttlMs : FLOW_400_SKIP_TTL_MS;
  const mode = opts.mode === 'same_family_only' && opts.allowedFamily ? 'same_family_only' : 'full';
  const allowedFamily = mode === 'same_family_only' ? String(opts.allowedFamily).toLowerCase().trim() : null;

  if (flow400SkipCache.has(key)) {
    flow400SkipCache.delete(key);
  } else if (flow400SkipCache.size >= FLOW_400_SKIP_MAX_ENTRIES) {
    const oldestKey = flow400SkipCache.keys().next().value;
    if (oldestKey !== undefined) {
      flow400SkipCache.delete(oldestKey);
    }
  }
  flow400SkipCache.set(key, {
    exp: Date.now() + ttlMs,
    mode,
    allowedFamily
  });
}

function getConversationFlow400SkipState(convKey) {
  if (!convKey) return null;
  const key = String(convKey).trim();
  if (!key) return null;
  const entry = flow400SkipCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.exp) {
    flow400SkipCache.delete(key);
    return null;
  }
  return entry;
}

function isConversationFlow400Skipped(convKey) {
  const state = getConversationFlow400SkipState(convKey);
  return Boolean(state && state.mode === 'full');
}

function isUtilityModel(modelId = '') {
  const m = String(modelId || '').toLowerCase().trim();
  if (!m) return false;
  return /^(tab_|chat_)/.test(m) || /(-lite|-sonar|-image|-tiered)$/.test(m);
}

function markModelUnsupported(email, modelId, ttlMs = RUNTIME_UNSUPPORTED_TTL_MS) {
  if (!email || !modelId) return;
  const key = `${email.toLowerCase().trim()}::${String(modelId).toLowerCase().trim()}`;
  runtimeUnsupportedModels.set(key, Date.now() + ttlMs);
}

function isModelRuntimeUnsupported(email, modelId) {
  if (!email || !modelId) return false;
  const key = `${email.toLowerCase().trim()}::${String(modelId).toLowerCase().trim()}`;
  const exp = runtimeUnsupportedModels.get(key);
  if (!exp) return false;
  if (Date.now() > exp) {
    runtimeUnsupportedModels.delete(key);
    return false;
  }
  return true;
}

function parseIsoTimestampMs(val) {
  if (!val) return 0;
  const s = String(val).trim();
  const iso = s.includes('T') ? (s.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(s) ? s : `${s}Z`) : `${s.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function getActiveQuotaResetUntilMs(accRow, nowMs = Date.now()) {
  if (!accRow || !accRow.quotas) return 0;
  let list = [];
  try {
    list = typeof accRow.quotas === 'string' ? JSON.parse(accRow.quotas || '[]') : accRow.quotas;
  } catch (_) {
    return 0;
  }
  if (!Array.isArray(list) || list.length === 0) return 0;

  let maxResetMs = 0;
  for (const q of list) {
    if (!q || typeof q !== 'object') continue;
    const name = String(q.name || '');
    const isP3Only = /claude|gpt|3p/i.test(name) && !/gemini/i.test(name);
    if (isP3Only) continue;

    const rem = q.remainingPercentage === undefined || q.remainingPercentage === null || q.remainingPercentage === ''
      ? null
      : Number(q.remainingPercentage);
    const isExhaustedEntry = q.disabled === true || (rem !== null && Number.isFinite(rem) && rem <= 0);
    if (!isExhaustedEntry) continue;

    const resetMs = parseIsoTimestampMs(q.resetTime);
    if (resetMs > nowMs && resetMs > maxResetMs) {
      maxResetMs = resetMs;
    }
  }
  return maxResetMs;
}

function extractResetTimeFrom429Body(errBody = '') {
  const raw = String(errBody || '');
  if (!raw) return null;
  const nowMs = Date.now();

  // Check JSON fields or ISO strings (quotaResetTimeStamp / resetTime)
  const isoRegex = /"(?:quotaResetTimeStamp|resetTime)"\s*:\s*"([^"]+)"/gi;
  let match;
  let bestMs = 0;
  let bestIso = null;
  while ((match = isoRegex.exec(raw)) !== null) {
    const ms = parseIsoTimestampMs(match[1]);
    if (ms > nowMs && ms > bestMs) {
      bestMs = ms;
      bestIso = new Date(ms).toISOString();
    }
  }
  if (bestMs > nowMs) {
    return { iso: bestIso, ms: bestMs };
  }

  // Check quotaResetDelay e.g. "3600s" or "120.5s"
  const delayMatch = raw.match(/"quotaResetDelay"\s*:\s*"([0-9]+(?:\.[0-9]+)?)s"/i);
  if (delayMatch) {
    const sec = Number(delayMatch[1]);
    if (Number.isFinite(sec) && sec > 0) {
      const ms = nowMs + Math.ceil(sec * 1000);
      return { iso: new Date(ms).toISOString(), ms };
    }
  }
  return null;
}

function persistAccountQuotaExhaustedInDb(db, email, resetTimeIso) {
  if (!db || !email || !resetTimeIso) return;
  try {
    const acc = db.prepare("SELECT id, quotas FROM provider_accounts WHERE lower(email) = lower(?) AND provider IN ('gemini', 'antigravity')").get(email.trim());
    if (!acc) return;

    let list = [];
    try {
      const parsed = typeof acc.quotas === 'string' ? JSON.parse(acc.quotas || '[]') : acc.quotas;
      if (Array.isArray(parsed)) list = parsed;
    } catch (_) {}

    let updated = false;
    const nextList = list.map((q) => {
      if (!q || typeof q !== 'object') return q;
      const name = String(q.name || '');
      const win = String(q.window || '').toLowerCase();
      if (/gemini/i.test(name) && (win === 'weekly' || /weekly/i.test(name))) {
        updated = true;
        return { ...q, remainingPercentage: 0, resetTime: resetTimeIso, disabled: false };
      }
      return q;
    });

    if (!updated) {
      nextList.push({
        name: 'Gemini Models (Weekly)',
        window: 'Weekly',
        remainingPercentage: 0,
        resetTime: resetTimeIso,
        disabled: false
      });
    }

    db.prepare('UPDATE provider_accounts SET quotas = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(JSON.stringify(nextList), acc.id);
  } catch (_) {}
}

function markAccountExhausted(email, isBurst = false, customResetUntilMs = null) {
  if (!email) return;
  const key = email.toLowerCase().trim();
  const nowMs = Date.now();
  // Burst rate limit (RPM) resets in 60s; real quota uses Google's resetTime (clamped) or 15m default
  let ttlMs = isBurst ? 60 * 1000 : DB_COOLDOWN_RECOVERY_MS;
  if (!isBurst && customResetUntilMs && Number.isFinite(customResetUntilMs) && customResetUntilMs > nowMs) {
    ttlMs = Math.min(14 * 24 * 60 * 60 * 1000, Math.max(60 * 1000, customResetUntilMs - nowMs));
  }
  exhaustedAccounts.set(key, nowMs + ttlMs);
  console.warn(`[Brakthroonam MITM] 🚫 Marked ${key} on temporary cooldown for ${Math.round(ttlMs / 1000)}s (${isBurst ? 'Burst RPM' : 'Quota'}).`);
}

function isDbAccountStaleDemoted(accRow, nowMs = Date.now()) {
  if (!accRow || accRow.priority < 90) return false;
  if (getActiveQuotaResetUntilMs(accRow, nowMs) > nowMs) return false;
  if (!accRow.last_error_at) return true;
  const raw = String(accRow.last_error_at).trim();
  const iso = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return true;
  return (nowMs - ts) >= DB_COOLDOWN_RECOVERY_MS;
}

function restoreAccountPriorityIfDemoted(email) {
  if (!email) return;
  try {
    const db = getDb();
    const acc = db.prepare("SELECT id, priority, last_error FROM provider_accounts WHERE lower(email) = lower(?) AND provider IN ('gemini', 'antigravity')").get(email.trim());
    if (acc && acc.priority >= 90) {
      db.prepare(`
        UPDATE provider_accounts
        SET priority = 2,
            last_error = CASE WHEN last_error LIKE '429 Quota Exhausted%' OR last_error LIKE '403%' THEN NULL ELSE last_error END,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(acc.id);
    }
  } catch (_) {}
}

function recoverStaleDemotedAccountsInDb(db = getDb()) {
  try {
    const demoted = db.prepare("SELECT email, priority, last_error_at, quotas FROM provider_accounts WHERE provider IN ('gemini', 'antigravity') AND priority >= 90").all();
    const nowMs = Date.now();
    for (const row of demoted) {
      if (row.email && !isAccountExhausted(row.email) && isDbAccountStaleDemoted(row, nowMs)) {
        restoreAccountPriorityIfDemoted(row.email);
      }
    }
  } catch (_) {}
}

function clearAccountExhausted(email) {
  if (!email) return;
  const key = email.toLowerCase().trim();
  exhaustedAccounts.delete(key);
  restoreAccountPriorityIfDemoted(key);
}

function isAccountExhausted(email) {
  if (!email) return false;
  const key = email.toLowerCase().trim();
  const exp = exhaustedAccounts.get(key);
  if (!exp) return false;
  if (Date.now() > exp) {
    exhaustedAccounts.delete(key);
    restoreAccountPriorityIfDemoted(key);
    return false;
  }
  return true;
}

function isAccountUnavailable(email, db = getDb()) {
  if (!email) return false;
  if (isAccountExhausted(email)) return true;
  const accRow = db.prepare("SELECT * FROM provider_accounts WHERE lower(email) = lower(?) AND provider IN ('gemini', 'antigravity')").get(email);
  if (!accRow) return false;
  if (accRow.is_active === 0) return true;
  if (getActiveQuotaResetUntilMs(accRow) > Date.now()) return true;
  if (accRow.priority >= 90) {
    if (isDbAccountStaleDemoted(accRow)) {
      restoreAccountPriorityIfDemoted(email);
      return false;
    }
    return true;
  }
  return false;
}

function getAccountFromAuthHeader(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  const db = getDb();
  const accounts = db.prepare("SELECT * FROM provider_accounts WHERE provider IN ('gemini', 'antigravity')").all();
  for (const acc of accounts) {
    try {
      const c = JSON.parse(acc.credentials || '{}');
      if (c.accessToken === token) return acc;
    } catch (_) {}
  }
  return null;
}

/**
 * 4. TOKEN POOL, CAPABILITY MATCHING, SMART DOWNGRADE & REAL-TIME TELEMETRY
 */
const recentMitmLogs = [];
let latestMitmActivity = null;
const mitmSseClients = new Set();

function classifyModelTier(modelId = '') {
  const m = String(modelId || '').toLowerCase();
  if (/(neon|carbon|opus|sonnet|xhigh|high|pro|thinking|o1|o3|o4)/.test(m)) {
    if (m.includes('hydrogen-low')) return 3;
    if (m.includes('hydrogen-medium')) return 2;
    return 1;
  }
  if (/(low|lite|mini|micro|haiku|nano)/.test(m)) return 3;
  return 2;
}

function getGeminiRoutingStrategy(db) {
  try {
    const { getProviderStrategyConfig } = require('./accountService');
    return getProviderStrategyConfig(db, 'gemini');
  } catch (_) {
    return { fallbackStrategy: 'priority', stickyLimit: 3 };
  }
}

function getMitmSettings() {
  try {
    const db = getDb();
    const row = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
    const cfg = row ? JSON.parse(row.value || '{}') : {};
    return {
      failoverPolicy: cfg.mitmFailoverPolicy === 'strict' ? 'strict' : 'smart_downgrade',
      respectRouterPriority: cfg.mitmRespectRouterPriority !== false,
      fallbackCombo: typeof cfg.mitmFallbackCombo === 'string' ? cfg.mitmFallbackCombo.trim() : '',
      followWorkflowCombo: cfg.mitmFollowWorkflowCombo !== false
    };
  } catch (_) {
    return { failoverPolicy: 'smart_downgrade', respectRouterPriority: true, fallbackCombo: '', followWorkflowCombo: true };
  }
}

function getAccountTierInfo(accRow) {
  const tier = accRow?.account_tier || 'free';
  const tierLabel = accRow?.account_tier_label || (
    tier === 'ultra' ? 'Google AI Ultra' : tier === 'pro' ? 'Google AI Pro' : 'Free Tier'
  );
  return { tier, tierLabel };
}

function getAccountEnabledModels(accRow) {
  const enabled = new Set();
  const disabled = new Set();
  let hasScan = false;
  try {
    const list = typeof accRow?.probed_models === 'string'
      ? JSON.parse(accRow.probed_models || '[]')
      : (Array.isArray(accRow?.probed_models) ? accRow.probed_models : []);
    if (Array.isArray(list) && list.length > 0) {
      hasScan = true;
      for (const item of list) {
        const id = item?.modelId || item?.id;
        if (!id) continue;
        if (item.entitlement === 'disabled' || id.endsWith('-disabled')) {
          disabled.add(id);
        } else if (item.statusCode === 200 || item.isSuccess) {
          enabled.add(id);
        }
      }
    }
  } catch (_) {}
  return { enabled, disabled, hasScan };
}

function accountSupportsModel(accRow, modelId) {
  if (!modelId || !accRow) return true;
  if (accRow.email && isModelRuntimeUnsupported(accRow.email, modelId)) {
    return false;
  }

  const { enabled, disabled, hasScan } = getAccountEnabledModels(accRow);
  const m = String(modelId).toLowerCase();
  const isUltraFamily = /(neon|carbon|orchestrator|worker|claude-opus-5-5|claude-sonnet-5-5|claude-opus-4|claude-sonnet-4)/.test(m);
  const tier = String(accRow.account_tier || '').toLowerCase();

  // Ultra accounts have full entitlement unless explicitly disabled by scan or cached as runtime 404/403
  if (tier === 'ultra') {
    if (disabled.has(modelId)) return false;
    return true;
  }

  if (hasScan) {
    if (enabled.has(modelId)) return true;
    if (disabled.has(modelId)) return false;
    if (m.startsWith('gemini-4-neon') && disabled.has('gemini-4-neon-disabled')) return false;
    if (m.startsWith('gemini-4-carbon') && disabled.has('gemini-4-carbon-disabled')) return false;
    if (m.startsWith('claude-opus-5-5') && disabled.has('claude-opus-5-5-disabled')) return false;
    if (m.startsWith('claude-sonnet-5-5') && disabled.has('claude-sonnet-5-5-disabled')) return false;
    if (isUltraFamily && enabled.size > 0) return false;
    return enabled.size > 0 ? !disabled.has(modelId) : true;
  }

  if (isUltraFamily) return false;
  return true;
}

function normalizeAntigravityComboModel(modelId) {
  const m = String(modelId || '').trim();
  if (m === 'claude-opus-4.6' || m === 'claude-opus-4-6-thinking') return 'claude-opus-5-5-high';
  if (m === 'claude-sonnet-4.6' || m === 'claude-sonnet-4-6') return 'claude-sonnet-5-5-high';
  if (m === 'gemini-4-argon') return 'gemini-4-neon-high';
  if (m === 'gemini-3.8-flash-high') return 'gemini-4-hydrogen-high';
  if (m === 'gemini-3.8-flash-medium') return 'gemini-4-hydrogen-medium';
  if (m === 'gemini-3.8-flash-low') return 'gemini-4-hydrogen-low';
  if (m === 'gemini-3.8-flash') return 'gemini-3-flash';
  if (m === 'gpt-oss-120b') return 'gpt-oss-120b-medium';
  return m;
}

function extractPartsText(parts) {
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => p && typeof p.text === 'string' && !p.thought && !p.functionResponse && !p.functionCall)
    .map((p) => p.text)
    .join('\n')
    .trim();
}

function extractUserRequestText(rawText = '') {
  const str = String(rawText || '');
  const lower = str.toLowerCase();
  const closeIdx = lower.lastIndexOf('</user_request>');
  if (closeIdx !== -1) {
    const openIdx = lower.lastIndexOf('<user_request>', closeIdx);
    if (openIdx !== -1) {
      return str.slice(openIdx + 14, closeIdx).trim();
    }
  }
  return str.trim();
}

function extractConversationKeyFromPayload(parsedBody) {
  if (!parsedBody || typeof parsedBody !== 'object') return null;
  const directSession =
    parsedBody.session_id ||
    parsedBody.sessionId ||
    parsedBody.request?.session_id ||
    parsedBody.request?.sessionId;
  if (typeof directSession === 'string' && directSession.trim()) {
    return `sid:${directSession.trim()}`;
  }
  const contents = parsedBody.request?.contents || parsedBody.contents;
  if (!Array.isArray(contents) || contents.length === 0) return null;
  for (const entry of contents) {
    if (!entry || entry.role !== 'user') continue;
    const text = extractUserRequestText(extractPartsText(entry.parts));
    if (text) {
      const hash = crypto.createHash('sha1').update(text.slice(0, 256)).digest('hex').slice(0, 16);
      return `usr:${hash}`;
    }
  }
  return null;
}

function matchFlowCommandFromUserText(text, resolveFlowCommand) {
  if (!text) return null;
  const flowMatch = text.match(/(?:^|\s)([/#]flow(?=$|[\s:])[^\r\n]*)/i);
  if (flowMatch) {
    const normalized = flowMatch[1].replace(/^#flow\b/i, '/flow').trim();
    const cmdRes = resolveFlowCommand(normalized, { allowLegacy: false });
    if (cmdRes && cmdRes.matched && cmdRes.mode !== 'list') {
      return cmdRes;
    }
    return null;
  }
  const legacyMatch = text.match(/(?:^|\s)[/#](todo|fix|planning|ask)(?=$|[\s:])([^\r\n]*)/i);
  if (legacyMatch) {
    const legacyCmd = `/${legacyMatch[1].toLowerCase()}${legacyMatch[2] || ''}`.trim();
    const cmdRes = resolveFlowCommand(legacyCmd, { allowLegacy: true });
    if (cmdRes && cmdRes.matched) {
      return cmdRes;
    }
  }
  return null;
}

function detectFlowFromMitmPayload(parsedBody) {
  if (!parsedBody || typeof parsedBody !== 'object') return null;
  const contents = parsedBody.request?.contents || parsedBody.contents;
  if (!Array.isArray(contents) || contents.length === 0) return null;

  const scanFloor = Math.max(0, contents.length - 200);
  let lastUserIdx = -1;
  let lastUserText = '';
  for (let i = contents.length - 1; i >= scanFloor; i--) {
    const entry = contents[i];
    if (!entry || entry.role !== 'user') continue;
    const rawText = extractPartsText(entry.parts);
    if (!rawText) continue;
    lastUserIdx = i;
    lastUserText = extractUserRequestText(rawText);
    break;
  }
  if (lastUserIdx < 0 || !lastUserText) return null;

  let resolved = null;
  let resumeNextStep = null;

  try {
    const { resolveFlowCommand, getWorkflowBySlug, listWorkflows, collectStepBlocks } = require('./workflowService');
    resolved = matchFlowCommandFromUserText(lastUserText, resolveFlowCommand);

    if (!resolved) {
      const isShortResume =
        lastUserText.length <= 80 &&
        /^(ok|oke|okay|tiếp|tiếp tục|tiep|tiep tuc|duyệt|duyet|làm đi|lam di|triển khai|trien khai|yes|go|proceed|continue|run|start)\b/i.test(lastUserText);
      if (isShortResume) {
        const prevFloor = Math.max(0, lastUserIdx - 2);
        for (let i = lastUserIdx - 1; i >= prevFloor; i--) {
          const prevEntry = contents[i];
          if (!prevEntry || prevEntry.role !== 'model') continue;
          const prevText = extractPartsText(prevEntry.parts);
          const stateMatch = prevText.match(/\[FLOW_STATE:\s*([a-z0-9_-]+)\s*\|\s*DONE:[^|]*\|\s*NEXT:\s*\d+\/\d+\s*\(([^)]+)\)/i);
          if (stateMatch) {
            const resumeSlug = String(stateMatch[1] || '').toLowerCase().trim();
            const nextList = String(stateMatch[2] || '').split(/[→\->,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
            resumeNextStep = nextList[0] || null;
            if (resumeSlug === 'custom') {
              const histFloor = Math.max(0, lastUserIdx - 30);
              for (let j = lastUserIdx - 1; j >= histFloor; j--) {
                const histEntry = contents[j];
                if (!histEntry || histEntry.role !== 'user') continue;
                const histText = extractUserRequestText(extractPartsText(histEntry.parts));
                const histCmd = matchFlowCommandFromUserText(histText, resolveFlowCommand);
                if (histCmd) {
                  resolved = histCmd;
                  break;
                }
              }
              if (!resolved && nextList.length > 0) {
                const blocks = collectStepBlocks(listWorkflows().filter((w) => w.isActive));
                const blockMap = new Map(blocks.map((b) => [b.key, b]));
                const steps = nextList.map((k) => blockMap.get(k)).filter(Boolean);
                if (steps.length > 0) {
                  resolved = { matched: true, flowSlug: 'custom', steps };
                }
              }
            } else if (resumeSlug) {
              const wf = getWorkflowBySlug(resumeSlug);
              if (wf && wf.isActive) {
                resolved = {
                  matched: true,
                  flowSlug: wf.slug,
                  steps: wf.steps || []
                };
              }
            }
            break;
          }
        }
      }
    }
  } catch (_) {}

  let markerSlug = null;
  let markerStep = null;
  const markerRe = /\[FLOW:([a-z0-9_-]+)\s*[·\-|]\s*B(?:ước|uoc)\s*\d+\s*\/\s*\d+\s*:\s*([a-z0-9_-]+)\]/gi;
  for (let i = contents.length - 1; i > lastUserIdx; i--) {
    const entry = contents[i];
    if (!entry || entry.role !== 'model') continue;
    const text = extractPartsText(entry.parts);
    const allMatches = [...text.matchAll(markerRe)];
    if (allMatches.length > 0) {
      const lastMatch = allMatches[allMatches.length - 1];
      markerSlug = String(lastMatch[1] || '').toLowerCase().trim() || null;
      markerStep = String(lastMatch[2] || '').toLowerCase().trim() || null;
      break;
    }
  }

  if (!resolved && !markerSlug) return null;

  const flowSlug = markerSlug || resolved?.flowSlug || null;
  const flowStep = markerStep || resumeNextStep || resolved?.steps?.[0]?.key || null;
  return {
    flowSlug,
    flowStep,
    resolvedSteps: Array.isArray(resolved?.steps) ? resolved.steps : null
  };
}

function resolveWorkflowComboPlan(flowCtx) {
  if (!flowCtx || !flowCtx.flowSlug) return null;
  try {
    const { getWorkflowBySlug } = require('./workflowService');
    const { getComboByName, orderComboModels } = require('./comboService');
    const { detectProviderForModel } = require('./providerService');

    let steps = Array.isArray(flowCtx.resolvedSteps) ? flowCtx.resolvedSteps : null;
    if (flowCtx.flowSlug !== 'custom') {
      const wf = getWorkflowBySlug(flowCtx.flowSlug);
      if (!wf || !wf.isActive) return null;
      steps = Array.isArray(wf.steps) ? wf.steps : [];
    }
    if (!steps || steps.length === 0) return null;

    const targetStepKey = flowCtx.flowStep ? String(flowCtx.flowStep).toLowerCase().trim() : '';
    const matchedStep = (targetStepKey
      ? steps.find((s) => String(s?.key || '').toLowerCase().trim() === targetStepKey)
      : null) || steps[0];

    const comboName = String(
      matchedStep?.comboRef ||
      steps.find((s) => s?.comboRef)?.comboRef ||
      ''
    ).trim();
    if (!comboName) return null;

    const combo = getComboByName(comboName, { activeOnly: true });
    if (!combo || !Array.isArray(combo.models) || combo.models.length === 0) return null;

    const ordered = orderComboModels(combo);
    const seen = new Set();
    const models = [];
    for (const rawModel of ordered) {
      const norm = normalizeAntigravityComboModel(rawModel);
      if (!norm || detectProviderForModel(norm) !== 'gemini') continue;
      if (!seen.has(norm)) {
        seen.add(norm);
        models.push(norm);
      }
    }
    if (models.length === 0) return null;

    return {
      flowSlug: flowCtx.flowSlug,
      flowStep: matchedStep?.key || flowCtx.flowStep || null,
      comboName,
      models
    };
  } catch (_) {
    return null;
  }
}

async function findNextComboSlideCandidate(traceCtx, excludeEmails = [], options = {}) {
  if (!traceCtx || traceCtx.flowRollbackAttempted || isConversationFlow400Skipped(traceCtx.flowConvKey)) {
    return null;
  }
  const models = Array.isArray(traceCtx.flowComboModels) ? traceCtx.flowComboModels : [];
  if (models.length === 0) return null;

  const skipState = getConversationFlow400SkipState(traceCtx.flowConvKey);
  const requiredFamily = options.requiredFamily || (skipState?.mode === 'same_family_only' ? skipState.allowedFamily : null);

  for (let nextIdx = (traceCtx.flowModelIdx || 0) + 1; nextIdx < models.length; nextIdx++) {
    const candModel = models[nextIdx];
    if (!candModel || candModel === traceCtx.actualModel) continue;
    if (requiredFamily && getAntigravityModelFamily(candModel) !== requiredFamily) continue;
    const comboAcc = await getActiveStandbyAccount(excludeEmails, candModel, 'strict');
    if (comboAcc && comboAcc.accessToken) {
      return { candidate: comboAcc, idx: nextIdx, model: candModel };
    }
  }
  return null;
}

function prepareBodyForModelAndAccount(traceCtx, baseHeaders, fallbackBodyBuffer, targetProjectId, targetModel, accessToken) {
  const nextHeaders = { ...baseHeaders, authorization: `Bearer ${accessToken}` };
  const useOriginal = Boolean(traceCtx?.originalBodyBuffer);
  if (useOriginal && traceCtx.originalContentEncoding) {
    nextHeaders['content-encoding'] = traceCtx.originalContentEncoding;
  } else if (useOriginal) {
    delete nextHeaders['content-encoding'];
  }
  delete nextHeaders['content-length'];
  delete nextHeaders['transfer-encoding'];
  const sourceBuf = useOriginal ? traceCtx.originalBodyBuffer : fallbackBodyBuffer;
  const bodyBuffer = rewriteRequestForSelection(sourceBuf, nextHeaders, targetProjectId, targetModel);
  if (bodyBuffer && nextHeaders['content-length'] === undefined) {
    nextHeaders['content-length'] = Buffer.byteLength(bodyBuffer);
  }
  return { headers: nextHeaders, bodyBuffer };
}

function resolveSmartDowngradeModel(requestedModel, accRow) {
  const req = String(requestedModel || '');
  const lower = req.toLowerCase();

  // Consult user-bound MITM Fallback Combo first when configured and active
  const { fallbackCombo } = getMitmSettings();
  if (fallbackCombo) {
    try {
      const { getComboByName } = require('./comboService');
      const { detectProviderForModel } = require('./providerService');
      const combo = getComboByName(fallbackCombo, { activeOnly: true });
      if (combo && Array.isArray(combo.models) && combo.models.length > 0) {
        const seen = new Set();
        const comboCandidates = [];
        for (const rawModel of combo.models) {
          if (detectProviderForModel(rawModel) !== 'gemini') continue;
          const norm = normalizeAntigravityComboModel(rawModel);
          if (norm && !seen.has(norm)) {
            seen.add(norm);
            comboCandidates.push(norm);
          }
        }
        for (const cand of comboCandidates) {
          if (cand !== req && accountSupportsModel(accRow, cand)) {
            return { model: cand, isDowngraded: true };
          }
        }
        for (const cand of comboCandidates) {
          if (accountSupportsModel(accRow, cand)) {
            return { model: cand, isDowngraded: cand !== req };
          }
        }
      }
    } catch (_) {}
  }

  let candidates = ['gemini-4-hydrogen-high', 'gemini-4-hydrogen-medium', 'gemini-3-flash', 'gemini-3.5-flash-lite'];

  if (lower.endsWith('-xhigh')) {
    candidates = ['gemini-4-hydrogen-xhigh', 'gemini-4-hydrogen-high', 'gemini-4-hydrogen-medium', 'gemini-3-flash', 'gemini-3.5-flash-lite'];
  } else if (lower.endsWith('-high') || lower.includes('opus') || lower.includes('sonnet')) {
    candidates = ['gemini-4-hydrogen-high', 'gemini-4-hydrogen-medium', 'gemini-3-flash', 'gemini-3.5-flash-lite'];
  } else if (lower.endsWith('-medium')) {
    candidates = ['gemini-4-hydrogen-medium', 'gemini-4-hydrogen-high', 'gemini-3-flash', 'gemini-3.5-flash-lite'];
  } else if (lower.endsWith('-low')) {
    candidates = ['gemini-4-hydrogen-low', 'gemini-4-hydrogen-medium', 'gemini-3-flash', 'gemini-3.5-flash-lite'];
  }

  for (const cand of candidates) {
    if (accountSupportsModel(accRow, cand)) {
      return { model: cand, isDowngraded: cand !== req };
    }
  }

  const { enabled } = getAccountEnabledModels(accRow);
  for (const m of enabled) {
    if (!/^(tab_|chat_)/.test(m) && !m.endsWith('-sonar') && !m.endsWith('-tiered')) {
      return { model: m, isDowngraded: m !== req };
    }
  }

  return { model: 'gemini-4-hydrogen-medium', isDowngraded: req !== 'gemini-4-hydrogen-medium' };
}

async function ensureValidAccessToken(accRow, forceRefresh = false) {
  const db = getDb();
  let creds = {};
  try {
    creds = typeof accRow.credentials === 'string' ? JSON.parse(accRow.credentials || '{}') : (accRow.credentials || {});
  } catch (_) {}

  const isExpired = !creds.accessToken || !creds.expiresAt || Date.now() > (creds.expiresAt - 120000);
  if (!forceRefresh && !isExpired && creds.accessToken) {
    return { accessToken: creds.accessToken, projectId: creds.projectId || 'aicode-consumers' };
  }

  const refreshFn = (testOverrides && testOverrides.refreshAccessToken) || refreshAccessToken;
  if (creds.refreshToken) {
    try {
      const refreshed = await refreshFn(creds.refreshToken);
      creds.accessToken = refreshed.access_token || refreshed.accessToken;
      creds.expiresAt = Date.now() + ((refreshed.expires_in || 3600) * 1000);
      db.prepare("UPDATE provider_accounts SET credentials = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(JSON.stringify(creds), accRow.id);
      return { accessToken: creds.accessToken, projectId: creds.projectId || 'aicode-consumers' };
    } catch (e) {
      if (!forceRefresh && creds.accessToken && (!creds.expiresAt || Date.now() < creds.expiresAt)) {
        return { accessToken: creds.accessToken, projectId: creds.projectId || 'aicode-consumers' };
      }
      console.warn(`[Brakthroonam MITM] Token refresh failed for ${accRow.email}:`, e.message);
    }
  }

  if (creds.accessToken) {
    return { accessToken: creds.accessToken, projectId: creds.projectId || 'aicode-consumers' };
  }
  return null;
}

function broadcastMitmEvent(payload) {
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of Array.from(mitmSseClients)) {
    try {
      if (res.writableEnded || res.destroyed) {
        mitmSseClients.delete(res);
      } else {
        res.write(msg);
      }
    } catch (_) {
      mitmSseClients.delete(res);
    }
  }
}

function getRecentMitmLogs(limit = 50) {
  if (recentMitmLogs.length > 0) {
    return recentMitmLogs.slice(0, limit);
  }
  // Hydrate initial view from persisted usage_logs if memory buffer is fresh after restart
  try {
    const db = getDb();
    const rows = db.prepare(`
      SELECT id, timestamp, account_id as actualAccountId, account_name as actualEmail,
             original_account as ideEmail, account_tier as actualTier,
             model as actualModel, requested_model as requestedModel,
             flow_slug as flowSlug, flow_step as flowStep,
             swap_reason as swapReason, http_status as httpStatus,
             attempts_json as attemptsJson, is_downgraded as isDowngraded,
             prompt_tokens as promptTokens, completion_tokens as completionTokens,
             total_tokens as totalTokens, duration_ms as durationMs, status
      FROM usage_logs
      WHERE source = 'mitm'
      ORDER BY timestamp DESC, id DESC
      LIMIT ?
    `).all(limit);
    return rows.map(r => {
      let attempts = [];
      try { attempts = r.attemptsJson ? JSON.parse(r.attemptsJson) : []; } catch (_) {}
      return {
        ...r,
        isDowngraded: Boolean(r.isDowngraded),
        modelTier: classifyModelTier(r.actualModel),
        attempts
      };
    });
  } catch (_) {
    return [];
  }
}

function clearRecentMitmLogs() {
  recentMitmLogs.length = 0;
  latestMitmActivity = null;
  broadcastMitmEvent({ type: 'cleared', logs: [] });
}

function getLatestMitmActivity() {
  return latestMitmActivity || getRecentMitmLogs(1)[0] || null;
}

function subscribeMitmEvents(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  mitmSseClients.add(res);
  try {
    res.write(`data: ${JSON.stringify({
      type: 'snapshot',
      status: getMitmStatus(),
      logs: getRecentMitmLogs(30)
    })}\n\n`);
  } catch (_) {}

  const heartbeat = setInterval(() => {
    try {
      if (!res.writableEnded && !res.destroyed) {
        res.write(': ping\n\n');
      }
    } catch (_) {}
  }, 15000);

  res.on('close', () => {
    clearInterval(heartbeat);
    mitmSseClients.delete(res);
  });
}

async function getActiveStandbyAccount(excludeEmails = [], requiredModel = null, failoverPolicy = 'smart_downgrade', forceDowngrade = false, options = {}) {
  const db = getDb();
  const excludeSet = new Set((Array.isArray(excludeEmails) ? excludeEmails : [excludeEmails])
    .filter(Boolean)
    .map(e => e.toLowerCase().trim()));

  for (const [email, exp] of exhaustedAccounts.entries()) {
    if (Date.now() < exp) {
      excludeSet.add(email.toLowerCase().trim());
    } else {
      exhaustedAccounts.delete(email);
      restoreAccountPriorityIfDemoted(email);
    }
  }

  recoverStaleDemotedAccountsInDb(db);

  const accounts = db.prepare(`
    SELECT * FROM provider_accounts 
    WHERE provider IN ('gemini', 'antigravity') AND is_active = 1 AND priority < 90
    ORDER BY priority ASC, last_used_at ASC, created_at ASC
  `).all();

  const nowMs = Date.now();
  const rawEligibleAccounts = accounts.filter(acc => {
    const emailKey = (acc.email || '').toLowerCase().trim();
    if (emailKey && excludeSet.has(emailKey)) return false;
    if (getActiveQuotaResetUntilMs(acc, nowMs) > nowMs) return false;
    return true;
  });

  const { fallbackStrategy, stickyLimit } = getGeminiRoutingStrategy(db);
  let eligibleAccounts = rawEligibleAccounts;
  try {
    const { sortBucketByStrategy } = require('./accountService');
    if (typeof sortBucketByStrategy === 'function') {
      eligibleAccounts = sortBucketByStrategy(rawEligibleAccounts, fallbackStrategy, stickyLimit);
    }
  } catch (_) {}

  const forceRefresh = Boolean(options && options.forceRefresh);

  // Pass 1: Exact capability match in Priority order (skipped when forceDowngrade is true)
  if (!forceDowngrade) {
    for (const acc of eligibleAccounts) {
      if (requiredModel && !accountSupportsModel(acc, requiredModel)) {
        continue;
      }
      const tokenData = await ensureValidAccessToken(acc, forceRefresh);
      if (tokenData && tokenData.accessToken) {
        const { tier, tierLabel } = getAccountTierInfo(acc);
        return {
          account: acc,
          accessToken: tokenData.accessToken,
          projectId: tokenData.projectId,
          tier,
          tierLabel,
          effectiveModel: requiredModel,
          isDowngraded: false
        };
      }
    }
  }

  // Pass 2: Smart Downgrade (only if policy permits)
  if (failoverPolicy === 'smart_downgrade' && eligibleAccounts.length > 0) {
    for (const acc of eligibleAccounts) {
      const tokenData = await ensureValidAccessToken(acc, forceRefresh);
      if (tokenData && tokenData.accessToken) {
        const { tier, tierLabel } = getAccountTierInfo(acc);
        const dg = resolveSmartDowngradeModel(requiredModel, acc);
        return {
          account: acc,
          accessToken: tokenData.accessToken,
          projectId: tokenData.projectId,
          tier,
          tierLabel,
          effectiveModel: dg.model,
          isDowngraded: dg.isDowngraded
        };
      }
    }
  }

  return null;
}

// Dedicated connection pool agent for upstream Google requests
const upstreamAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 15000,
  maxSockets: 50,
  maxFreeSockets: 20,
  timeout: 0
});

function _destroyUpstreamAgent() {
  try { upstreamAgent.destroy(); } catch (_) {}
}

/**
 * 5. MITM HTTPS SERVER (Port 443)
 */
function startMitmServer() {
  if (isMitmRunning && mitmServer) {
    return { success: true, message: 'MITM Server is already running on port 443.' };
  }

  const certs = generateCertificates();
  process.env.NODE_EXTRA_CA_CERTS = CA_CRT_PATH;

  const tlsOptions = {
    key: certs.domainKey,
    cert: `${certs.domainCrt}\n${certs.caCrt}`,
    SNICallback: (servername, cb) => {
      const ctx = tls.createSecureContext({
        key: certs.domainKey,
        cert: `${certs.domainCrt}\n${certs.caCrt}`
      });
      cb(null, ctx);
    }
  };

  mitmServer = https.createServer(tlsOptions, (clientReq, clientRes) => {
    // Keep-alive and socket performance tuning
    if (clientReq.socket) {
      clientReq.socket.setKeepAlive(true, 15000);
      clientReq.socket.setNoDelay(true);
      clientReq.socket.setTimeout(0);
    }
    clientRes.setTimeout(0);

    // Robust socket error prevention
    clientReq.on('error', (err) => {
      console.warn('[Brakthroonam MITM] Client request socket warning:', err.message);
    });
    clientRes.on('error', (err) => {
      console.warn('[Brakthroonam MITM] Client response socket warning:', err.message);
    });

    const hostHeader = (clientReq.headers.host || 'cloudcode-pa.googleapis.com').split(':')[0];
    const isAntigravityStream = isAntigravityInferenceUrl(clientReq.url);

    // Buffer client request body
    const chunks = [];
    clientReq.on('data', chunk => chunks.push(chunk));
    clientReq.on('end', () => {
      const bodyBuffer = Buffer.concat(chunks);
      handleUpstreamProxy(clientReq, clientRes, hostHeader, bodyBuffer, isAntigravityStream).catch(err => {
        console.error('[Brakthroonam MITM] Unhandled proxy error:', err);
        if (!clientRes.headersSent) {
          clientRes.writeHead(502, { 'Content-Type': 'application/json' });
          clientRes.end(JSON.stringify({ error: { code: 502, message: 'Gateway proxy error: ' + err.message } }));
        }
      });
    });
  });

  // CRITICAL: Disable Node.js 5-minute requestTimeout so agent tasks can run indefinitely without disconnects!
  mitmServer.requestTimeout = 0;
  mitmServer.headersTimeout = 0;
  mitmServer.timeout = 0;
  mitmServer.keepAliveTimeout = 120000;

  mitmServer.on('error', (err) => {
    console.error('[Brakthroonam MITM] Server Error on port 443:', err.message);
    isMitmRunning = false;
    try { mitmServer.close(); } catch (_) {}
    emitMitmStatusChange();
  });

  return new Promise((resolve) => {
    mitmServer.once('error', (err) => {
      resolve({ success: false, error: err.message });
    });
    try {
      mitmServer.listen(443, '127.0.0.1', () => {
        isMitmRunning = true;
        console.log('🚀 [Brakthroonam MITM] Listening on 127.0.0.1:443 (Antigravity Intercept Active)');
        resolve({ success: true, message: 'Brakthroonam MITM Proxy đang chạy trên cổng 443.' });
      });
    } catch (err) {
      resolve({ success: false, error: err.message });
    }
  });
}

function isAntigravityInferenceUrl(url = '') {
  return (
    url.includes(':streamGenerateContent') ||
    url.includes(':generateContent') ||
    url.includes(':streamGenerateChat') ||
    url.includes(':generateChat')
  );
}

function getAntigravityMetadataKind(url = '') {
  if (url.includes(':fetchAvailableModels')) return 'fetchAvailableModels';
  if (url.includes(':retrieveUserQuotaSummary')) return 'retrieveUserQuotaSummary';
  if (url.includes(':loadCodeAssist')) return 'loadCodeAssist';
  if (url.includes(':countTokens')) return 'countTokens';
  if (
    url.includes(':getCodeAssistGlobalUserSetting') ||
    url.includes(':fetchUserInfo') ||
    url.includes(':getUserStatus')
  ) {
    return 'userMeta';
  }
  return null;
}

function inspectQuotaSummaryResponse(json, nowMs = Date.now()) {
  const groups = Array.isArray(json?.groups) ? json.groups : [];
  const geminiGroup = groups.find(g => /gemini/i.test(g?.displayName || ''));
  const buckets = Array.isArray(geminiGroup?.buckets) ? geminiGroup.buckets : [];
  if (buckets.length === 0) {
    return { exhausted: false, resetTime: null, resetMs: 0 };
  }

  let exhausted = false;
  let maxResetMs = 0;
  let maxResetIso = null;

  for (const bucket of buckets) {
    if (!bucket || typeof bucket !== 'object') continue;
    const rem = bucket.disabled
      ? 0
      : ((bucket.remainingFraction === undefined || bucket.remainingFraction === null)
        ? (bucket.resetTime ? 0 : 1)
        : Number(bucket.remainingFraction));
    if (Number.isFinite(rem) && rem <= 0.01) {
      exhausted = true;
      const ms = parseIsoTimestampMs(bucket.resetTime);
      if (ms > nowMs && ms > maxResetMs) {
        maxResetMs = ms;
        maxResetIso = new Date(ms).toISOString();
      }
    }
  }

  return { exhausted, resetTime: maxResetIso, resetMs: maxResetMs };
}

function inspectAvailableModelsResponse(json, nowMs = Date.now()) {
  const rawModels = json?.models;
  if (!rawModels) return { exhausted: false, resetTime: null, resetMs: 0 };

  const entries = Array.isArray(rawModels)
    ? rawModels.map(m => [m?.id || m?.model || m?.modelId || m?.name, m]).filter(([k]) => Boolean(k))
    : (typeof rawModels === 'object' ? Object.entries(rawModels) : []);

  let totalTracked = 0;
  let exhaustedCount = 0;
  let maxResetMs = 0;
  let maxResetIso = null;

  for (const [id, info] of entries) {
    const modelId = String(id || '');
    if (!/^gemini-(2\.5|3|4)/i.test(modelId)) continue;
    if (/(-disabled|-image|-sonar|-tiered)$/i.test(modelId) || /^(tab_|chat_)/i.test(modelId)) continue;
    const quotaInfo = info && typeof info === 'object' ? info.quotaInfo : null;
    if (!quotaInfo || typeof quotaInfo !== 'object') continue;

    totalTracked++;
    const rem = (quotaInfo.remainingFraction === undefined || quotaInfo.remainingFraction === null)
      ? (quotaInfo.resetTime ? 0 : 1)
      : Number(quotaInfo.remainingFraction);

    if (Number.isFinite(rem) && rem <= 0.01) {
      exhaustedCount++;
      const ms = parseIsoTimestampMs(quotaInfo.resetTime);
      if (ms > nowMs && ms > maxResetMs) {
        maxResetMs = ms;
        maxResetIso = new Date(ms).toISOString();
      }
    }
  }

  if (totalTracked > 0 && exhaustedCount === totalTracked) {
    return { exhausted: true, resetTime: maxResetIso, resetMs: maxResetMs };
  }
  return { exhausted: false, resetTime: null, resetMs: 0 };
}

async function selectPreferredPoolAccountForMetadata(db = getDb(), excludeEmails = [], options = {}) {
  const excludeSet = new Set((Array.isArray(excludeEmails) ? excludeEmails : [excludeEmails])
    .filter(Boolean)
    .map(e => e.toLowerCase().trim()));

  for (const [email, exp] of exhaustedAccounts.entries()) {
    if (Date.now() < exp) {
      excludeSet.add(email.toLowerCase().trim());
    } else {
      exhaustedAccounts.delete(email);
      restoreAccountPriorityIfDemoted(email);
    }
  }

  recoverStaleDemotedAccountsInDb(db);

  const nowMs = Date.now();
  const rows = db.prepare(`
    SELECT * FROM provider_accounts
    WHERE provider IN ('gemini', 'antigravity') AND is_active = 1 AND priority < 90
    ORDER BY priority ASC, created_at ASC
  `).all();

  let getAccountQuotaScore = null;
  try {
    ({ getAccountQuotaScore } = require('./accountService'));
  } catch (_) {}

  const tierRank = (tier) => {
    const t = String(tier || '').toLowerCase();
    if (t === 'ultra') return 0;
    if (t === 'pro') return 1;
    return 2;
  };

  const candidates = rows.filter((acc) => {
    const emailKey = (acc.email || '').toLowerCase().trim();
    if (emailKey && excludeSet.has(emailKey)) return false;
    if (emailKey && isAccountExhausted(emailKey)) return false;
    if (getActiveQuotaResetUntilMs(acc, nowMs) > nowMs) return false;
    return true;
  }).sort((a, b) => {
    const pDiff = (a.priority || 1) - (b.priority || 1);
    if (pDiff !== 0) return pDiff;
    const tDiff = tierRank(a.account_tier) - tierRank(b.account_tier);
    if (tDiff !== 0) return tDiff;
    if (typeof getAccountQuotaScore === 'function') {
      const qDiff = getAccountQuotaScore(b) - getAccountQuotaScore(a);
      if (qDiff !== 0) return qDiff;
    }
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });

  const forceRefresh = Boolean(options && options.forceRefresh);
  for (const acc of candidates) {
    const tokenData = await ensureValidAccessToken(acc, forceRefresh);
    if (tokenData && tokenData.accessToken) {
      return {
        account: acc,
        accessToken: tokenData.accessToken,
        projectId: tokenData.projectId || 'aicode-consumers'
      };
    }
  }
  return null;
}

function decodeBodyBuffer(bodyBuffer, contentEncoding) {
  if (!bodyBuffer || bodyBuffer.length === 0) return bodyBuffer;
  const enc = String(contentEncoding || '').toLowerCase().trim();
  if (!enc || enc === 'identity') return bodyBuffer;
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(bodyBuffer);
    if (enc === 'deflate') return zlib.inflateSync(bodyBuffer);
    if (enc === 'br') return zlib.brotliDecompressSync(bodyBuffer);
  } catch (_) {}
  return bodyBuffer;
}

function parseBodyJson(buf, contentEncoding = null) {
  if (!buf || !buf.length) return null;
  try {
    const decoded = contentEncoding ? decodeBodyBuffer(buf, contentEncoding) : buf;
    return JSON.parse(decoded.toString('utf8'));
  } catch (_) {
    return null;
  }
}

function rewriteRequestForSelection(bodyBuffer, headers, projectId = null, newModel = null) {
  if (!bodyBuffer || !bodyBuffer.length) return bodyBuffer;
  const enc = headers ? headers['content-encoding'] : null;
  const parsed = parseBodyJson(bodyBuffer, enc);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    let modified = Boolean(enc && String(enc).toLowerCase().trim() !== 'identity');
    if (Object.prototype.hasOwnProperty.call(parsed, 'project') && Boolean(parsed.project)) {
      const desiredProject = projectId || 'aicode-consumers';
      if (parsed.project !== desiredProject) {
        parsed.project = desiredProject;
        modified = true;
      }
    }
    if (
      Object.prototype.hasOwnProperty.call(parsed, 'cloudaicompanionProject') &&
      Boolean(parsed.cloudaicompanionProject) &&
      projectId &&
      parsed.cloudaicompanionProject !== projectId
    ) {
      parsed.cloudaicompanionProject = projectId;
      modified = true;
    }
    if (newModel && Object.prototype.hasOwnProperty.call(parsed, 'model') && parsed.model !== newModel) {
      parsed.model = newModel;
      modified = true;
    }
    if (modified) {
      const effectiveBuf = Buffer.from(JSON.stringify(parsed), 'utf8');
      if (headers) {
        delete headers['content-encoding'];
        delete headers['transfer-encoding'];
        headers['content-length'] = Buffer.byteLength(effectiveBuf);
      }
      return effectiveBuf;
    }
  }
  return bodyBuffer;
}

function rewriteProjectInBody(bodyBuffer, headers, targetProjectId) {
  if (!bodyBuffer || bodyBuffer.length === 0) {
    return { buffer: bodyBuffer, headers, changed: false };
  }
  const nextHeaders = { ...(headers || {}) };
  const parsed = parseBodyJson(bodyBuffer, nextHeaders['content-encoding']);
  if (parsed && typeof parsed === 'object' && parsed.project) {
    const oldProject = parsed.project;
    const desiredProject = targetProjectId || 'aicode-consumers';
    parsed.project = desiredProject;
    const newBuf = Buffer.from(JSON.stringify(parsed), 'utf8');
    delete nextHeaders['content-encoding'];
    delete nextHeaders['transfer-encoding'];
    nextHeaders['content-length'] = Buffer.byteLength(newBuf);
    return { buffer: newBuf, headers: nextHeaders, changed: true, oldProject, newProject: desiredProject };
  }
  return { buffer: bodyBuffer, headers, changed: false };
}

function extractUsageFromTail(tailStr = '') {
  const promptMatch = tailStr.match(/"promptTokenCount"\s*:\s*(\d+)/);
  const compMatch = tailStr.match(/"candidatesTokenCount"\s*:\s*(\d+)/);
  const promptTokens = promptMatch ? parseInt(promptMatch[1], 10) : 0;
  const completionTokens = compMatch ? parseInt(compMatch[1], 10) : 0;
  return { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens };
}

function finalizeMitmTrace(traceCtx, statusCode, usageStats = {}, isError = false) {
  if (!traceCtx || traceCtx.finalized) return;
  traceCtx.finalized = true;

  try {
    const usageService = require('./usageService');
    usageService.removeActiveRequest(traceCtx.id);

    const durationMs = Date.now() - traceCtx.startTime;
    const promptTokens = usageStats.promptTokens || 0;
    const completionTokens = usageStats.completionTokens || 0;
    const totalTokens = promptTokens + completionTokens;
    const status = (!isError && statusCode >= 200 && statusCode < 400) ? 'ok' : 'error';

    const shouldCheckDiskFlow = !traceCtx.isUtilityRequest && !traceCtx.flowCheckedFromPayload && !traceCtx.flowSlug;
    const activeFlow = shouldCheckDiskFlow ? (usageService.detectActiveFlowContext?.() || null) : null;
    const flowSlug = traceCtx.flowSlug || activeFlow?.flowSlug || null;
    const flowStep = traceCtx.flowStep || (activeFlow && activeFlow.flowSlug === flowSlug ? activeFlow.flowStep : null) || null;

    usageService.logUsage({
      provider: 'gemini',
      account_id: traceCtx.actualAccountId || 'google-antigravity',
      account_name: traceCtx.actualEmail || 'google-antigravity',
      model: traceCtx.actualModel || traceCtx.requestedModel || 'unknown',
      requested_model: traceCtx.requestedModel || traceCtx.actualModel || 'unknown',
      agent_role: 'antigravity-mitm',
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      duration_ms: durationMs,
      status,
      source: 'mitm',
      original_account: traceCtx.ideEmail || traceCtx.actualEmail,
      account_tier: traceCtx.actualTier || 'free',
      swap_reason: traceCtx.swapReason || 'direct',
      http_status: statusCode,
      attempts_json: JSON.stringify(traceCtx.attempts || []),
      is_downgraded: traceCtx.isDowngraded ? 1 : 0,
      flow_slug: flowSlug,
      flow_step: flowStep
    });

    const entry = {
      id: traceCtx.id,
      timestamp: new Date().toISOString(),
      ideEmail: traceCtx.ideEmail || traceCtx.actualEmail,
      actualAccountId: traceCtx.actualAccountId,
      actualEmail: traceCtx.actualEmail,
      actualTier: traceCtx.actualTier,
      actualTierLabel: traceCtx.actualTierLabel,
      requestedModel: traceCtx.requestedModel,
      actualModel: traceCtx.actualModel,
      modelTier: classifyModelTier(traceCtx.actualModel),
      flowSlug,
      flowStep,
      isDowngraded: Boolean(traceCtx.isDowngraded),
      swapReason: traceCtx.swapReason || 'direct',
      attempts: traceCtx.attempts || [],
      promptTokens,
      completionTokens,
      totalTokens,
      durationMs,
      httpStatus: statusCode,
      status
    };

    recentMitmLogs.unshift(entry);
    if (recentMitmLogs.length > 100) recentMitmLogs.length = 100;
    latestMitmActivity = entry;

    broadcastMitmEvent({
      type: status === 'ok' ? 'request_complete' : 'request_error',
      data: entry,
      status: getMitmStatus()
    });
  } catch (err) {
    console.warn('[Brakthroonam MITM] Telemetry finalize warning:', err.message);
  }
}

async function handleMetadataProxy(clientReq, clientRes, hostHeader, bodyBuffer, metadataKind, retryCount = 0, triedEmails = new Set(), overrideState = null) {
  const resolveIpFn = (testOverrides && testOverrides.resolveGoogleIp) || resolveGoogleIp;
  const targetPort = (testOverrides && testOverrides.upstreamPort) || 443;
  const realIp = await resolveIpFn(hostHeader);
  const { readAntigravityCurrentUsername } = require('./antigravitySyncService');
  const readUserFn = (testOverrides && testOverrides.readAntigravityCurrentUsername) || readAntigravityCurrentUsername;
  const db = getDb();

  let upstreamHeaders = overrideState && overrideState.headers
    ? { ...overrideState.headers }
    : { ...clientReq.headers };
  upstreamHeaders.host = hostHeader;
  delete upstreamHeaders['accept-encoding'];

  // Accurate account resolution: preserve override email on retry, else match Bearer token first, then active IDE user
  const accFromToken = getAccountFromAuthHeader(upstreamHeaders['authorization']);
  const activeIdeEmail = (readUserFn() || '').toLowerCase().trim();
  let currentReqEmail = (overrideState && overrideState.currentReqEmail)
    || (accFromToken ? accFromToken.email.toLowerCase().trim() : activeIdeEmail);
  let isTokenVerifiedForAccount = Boolean((overrideState && overrideState.isTokenVerified) || accFromToken);

  let effectiveBodyBuffer = bodyBuffer;

  if (retryCount === 0 && !overrideState) {
    recoverStaleDemotedAccountsInDb(db);
    const ideUnavailable = currentReqEmail ? isAccountUnavailable(currentReqEmail, db) : true;
    const { respectRouterPriority } = getMitmSettings();
    const preferred = await selectPreferredPoolAccountForMetadata(db, []);
    const preferredEmail = (preferred?.account?.email || '').toLowerCase().trim();

    const shouldSwap = Boolean(
      preferred && preferred.accessToken && (
        ideUnavailable ||
        (respectRouterPriority && (!isTokenVerifiedForAccount || (preferredEmail && preferredEmail !== currentReqEmail)))
      )
    );

    if (shouldSwap) {
      console.log(`[Brakthroonam MITM] 🛡️ Metadata Proxy (${metadataKind}): IDE=${currentReqEmail || 'none'} (verified=${isTokenVerifiedForAccount}) -> Pool=${preferred.account.email}`);
      if (ideUnavailable && isTokenVerifiedForAccount && currentReqEmail) {
        triedEmails.add(currentReqEmail);
      }
      upstreamHeaders['authorization'] = `Bearer ${preferred.accessToken}`;
      effectiveBodyBuffer = rewriteRequestForSelection(effectiveBodyBuffer, upstreamHeaders, preferred.projectId, null);
      if (preferredEmail) {
        currentReqEmail = preferredEmail;
        isTokenVerifiedForAccount = true;
        triedEmails.add(preferredEmail);
      }
    } else if (isTokenVerifiedForAccount && currentReqEmail) {
      triedEmails.add(currentReqEmail);
    }
  } else if (isTokenVerifiedForAccount && currentReqEmail) {
    triedEmails.add(currentReqEmail);
  }

  const reqOptions = {
    hostname: realIp,
    port: targetPort,
    path: clientReq.url,
    method: clientReq.method,
    headers: upstreamHeaders,
    servername: hostHeader,
    rejectUnauthorized: false,
    agent: upstreamAgent,
    timeout: 0
  };

  const upstreamReq = https.request(reqOptions, (upstreamRes) => {
    const statusCode = upstreamRes.statusCode;
    const activeCountRow = db.prepare("SELECT COUNT(*) as c FROM provider_accounts WHERE provider IN ('gemini', 'antigravity') AND is_active = 1").get();
    const maxRetries = Math.min(5, Math.max(2, activeCountRow ? activeCountRow.c : 2));

    const isHttpError = statusCode === 401 || statusCode === 403 || statusCode === 429 || statusCode >= 500;
    const shouldInspect200 = statusCode === 200 && (metadataKind === 'fetchAvailableModels' || metadataKind === 'retrieveUserQuotaSummary');

    if (isHttpError || shouldInspect200) {
      const chunks = [];
      upstreamRes.on('data', c => chunks.push(c));
      upstreamRes.on('end', async () => {
        const resBuf = Buffer.concat(chunks);

        if (isHttpError && retryCount < maxRetries) {
          const errBody = resBuf.toString('utf8');
          if (isTokenVerifiedForAccount && currentReqEmail) {
            if (statusCode === 429) {
              const resetInfo = extractResetTimeFrom429Body(errBody);
              markAccountExhausted(currentReqEmail, false, resetInfo?.ms || null);
              if (resetInfo?.iso) {
                persistAccountQuotaExhaustedInDb(db, currentReqEmail, resetInfo.iso);
              }
              try {
                const accToDemote = db.prepare("SELECT id FROM provider_accounts WHERE lower(email) = lower(?) AND provider IN ('gemini', 'antigravity')").get(currentReqEmail);
                if (accToDemote) {
                  const { handleQuotaExhausted } = require('./antigravitySyncService');
                  handleQuotaExhausted(accToDemote.id, `metadata:${metadataKind}`);
                }
              } catch (_) {}
            }
            triedEmails.add(currentReqEmail);
          } else if (statusCode === 429) {
            console.warn(`[Brakthroonam MITM] ⚠️ Unverified IDE token hit HTTP ${statusCode} on ${metadataKind} — skipping DB demotion to protect pool accounts`);
          }

          const standby = await selectPreferredPoolAccountForMetadata(db, Array.from(triedEmails), { forceRefresh: statusCode === 401 });
          if (standby && standby.accessToken) {
            const nextEmail = (standby.account.email || '').toLowerCase().trim();
            if (nextEmail) triedEmails.add(nextEmail);
            const nextHeaders = { ...upstreamHeaders, authorization: `Bearer ${standby.accessToken}` };
            const swappedBody = rewriteRequestForSelection(effectiveBodyBuffer, nextHeaders, standby.projectId, null);
            console.log(`[Brakthroonam MITM] 🔄 Metadata HTTP ${statusCode} Failover (${metadataKind}): ${isTokenVerifiedForAccount ? (currentReqEmail || 'unknown') : 'unverified-ide-token'} -> ${standby.account.email}`);
            return handleMetadataProxy(clientReq, clientRes, hostHeader, swappedBody, metadataKind, retryCount + 1, triedEmails, {
              headers: nextHeaders,
              currentReqEmail: nextEmail,
              isTokenVerified: true
            });
          }
        }

        if (shouldInspect200 && retryCount < maxRetries) {
          let inspection = { exhausted: false, resetTime: null, resetMs: 0 };
          try {
            const decoded = decodeBodyBuffer(resBuf, upstreamRes.headers['content-encoding']);
            const parsed = JSON.parse(decoded.toString('utf8'));
            inspection = metadataKind === 'fetchAvailableModels'
              ? inspectAvailableModelsResponse(parsed)
              : inspectQuotaSummaryResponse(parsed);
          } catch (_) {}

          if (inspection.exhausted) {
            if (isTokenVerifiedForAccount && currentReqEmail) {
              markAccountExhausted(currentReqEmail, false, inspection.resetMs || null);
              if (inspection.resetTime) {
                persistAccountQuotaExhaustedInDb(db, currentReqEmail, inspection.resetTime);
              }
              triedEmails.add(currentReqEmail);
              try {
                const accToDemote = db.prepare("SELECT id FROM provider_accounts WHERE lower(email) = lower(?) AND provider IN ('gemini', 'antigravity')").get(currentReqEmail);
                if (accToDemote) {
                  const { handleQuotaExhausted } = require('./antigravitySyncService');
                  handleQuotaExhausted(accToDemote.id, `metadata:${metadataKind}`);
                }
              } catch (_) {}
            } else {
              console.warn(`[Brakthroonam MITM] ⚠️ Unverified IDE token hit 0% quota on ${metadataKind} — skipping DB demotion to protect pool accounts`);
            }

            const standby = await selectPreferredPoolAccountForMetadata(db, Array.from(triedEmails));
            if (standby && standby.accessToken) {
              const nextEmail = (standby.account.email || '').toLowerCase().trim();
              if (nextEmail) triedEmails.add(nextEmail);
              const nextHeaders = { ...upstreamHeaders, authorization: `Bearer ${standby.accessToken}` };
              const swappedBody = rewriteRequestForSelection(effectiveBodyBuffer, nextHeaders, standby.projectId, null);
              console.log(`[Brakthroonam MITM] 🔄 Metadata Quota Failover (${metadataKind}): ${isTokenVerifiedForAccount ? (currentReqEmail || 'unknown') : 'unverified-ide-token'} (0% quota) -> ${standby.account.email}`);
              return handleMetadataProxy(clientReq, clientRes, hostHeader, swappedBody, metadataKind, retryCount + 1, triedEmails, {
                headers: nextHeaders,
                currentReqEmail: nextEmail,
                isTokenVerified: true
              });
            }
          }
        }

        const outHeaders = { ...upstreamRes.headers };
        delete outHeaders['alt-svc'];
        delete outHeaders['connection'];
        delete outHeaders['keep-alive'];
        delete outHeaders['transfer-encoding'];
        outHeaders['content-length'] = resBuf.length;
        clientRes.writeHead(statusCode, outHeaders);
        clientRes.end(resBuf);
      });
      return;
    }

    // Passthrough for non-inspected metadata endpoints (e.g. loadCodeAssist, countTokens)
    const forwardHeaders = { ...upstreamRes.headers };
    delete forwardHeaders['alt-svc'];
    delete forwardHeaders['connection'];
    delete forwardHeaders['keep-alive'];
    clientRes.writeHead(statusCode, forwardHeaders);
    upstreamRes.pipe(clientRes);

    upstreamRes.on('error', () => {
      if (!clientRes.writableEnded) clientRes.end();
    });
    clientRes.on('close', () => {
      if (!clientRes.writableEnded && !upstreamRes.complete) {
        upstreamReq.destroy();
      }
    });
  });

  upstreamReq.on('error', (err) => {
    if ((err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT' || err.code === 'EPIPE') && retryCount < 3 && !clientRes.headersSent) {
      invalidateDnsCache(hostHeader);
      return handleMetadataProxy(clientReq, clientRes, hostHeader, effectiveBodyBuffer, metadataKind, retryCount + 1, triedEmails, {
        headers: upstreamHeaders,
        currentReqEmail,
        isTokenVerified: isTokenVerifiedForAccount
      });
    }
    if (!clientRes.headersSent) {
      clientRes.writeHead(502, { 'Content-Type': 'application/json' });
      clientRes.end(JSON.stringify({ error: { code: 502, message: 'Brakthroonam MITM Gateway Error: ' + err.message } }));
    } else if (!clientRes.writableEnded) {
      clientRes.end();
    }
  });

  if (effectiveBodyBuffer && effectiveBodyBuffer.length > 0) {
    upstreamReq.write(effectiveBodyBuffer);
  }
  upstreamReq.end();
}

async function handleUpstreamProxy(clientReq, clientRes, hostHeader, bodyBuffer, isAntigravityStream, retryCount = 0, triedEmails = new Set(), traceCtx = null, overrideState = null) {
  if (!isAntigravityStream) {
    const metadataKind = getAntigravityMetadataKind(clientReq.url);
    if (metadataKind) {
      return handleMetadataProxy(clientReq, clientRes, hostHeader, bodyBuffer, metadataKind, retryCount, triedEmails, overrideState);
    }
    if (retryCount === 0) {
      console.log(`[Brakthroonam MITM] ↪️ Passthrough ${clientReq.method} ${hostHeader}${clientReq.url}`);
    }
  }
  const resolveIpFn = (testOverrides && testOverrides.resolveGoogleIp) || resolveGoogleIp;
  const targetPort = (testOverrides && testOverrides.upstreamPort) || 443;
  const realIp = await resolveIpFn(hostHeader);
  const { readAntigravityCurrentUsername } = require('./antigravitySyncService');
  const readUserFn = (testOverrides && testOverrides.readAntigravityCurrentUsername) || readAntigravityCurrentUsername;
  const db = getDb();

  let upstreamHeaders = overrideState && overrideState.headers
    ? { ...overrideState.headers }
    : { ...clientReq.headers };
  upstreamHeaders.host = hostHeader;
  delete upstreamHeaders['accept-encoding']; // plain text / stream

  // Accurate account resolution: preserve override email on retry, else match Bearer token first, then active IDE user
  const accFromToken = getAccountFromAuthHeader(upstreamHeaders['authorization']);
  const activeIdeEmail = (readUserFn() || '').toLowerCase().trim();
  let currentReqEmail = (overrideState && overrideState.currentReqEmail)
    || (accFromToken ? accFromToken.email.toLowerCase().trim() : activeIdeEmail);
  let isTokenVerifiedForAccount = Boolean((overrideState && overrideState.isTokenVerified) || accFromToken);

  let effectiveBodyBuffer = bodyBuffer;

  if (isAntigravityStream && retryCount === 0 && !overrideState) {
    const rawBodyBuffer = bodyBuffer;
    const rawContentEncoding = upstreamHeaders['content-encoding'] || null;
    const parsedBody = parseBodyJson(effectiveBodyBuffer, upstreamHeaders['content-encoding']);
    const requestedModel = (parsedBody?.model && typeof parsedBody.model === 'string') ? parsedBody.model : 'unknown';

    // Passive Model Sniffing (Non-blocking): capture any new model IDs used by Antigravity IDE
    if (requestedModel !== 'unknown') {
      setImmediate(() => {
        try {
          const { recordDiscoveredModel } = require('./modelDiscoveryService');
          recordDiscoveredModel(requestedModel, 'gemini', 'mitm_sniffer');
        } catch (_) {}
      });
    }

    recoverStaleDemotedAccountsInDb(db);

    const { failoverPolicy, respectRouterPriority, followWorkflowCombo } = getMitmSettings();
    const { fallbackStrategy, stickyLimit } = getGeminiRoutingStrategy(db);
    const ideAccRow = accFromToken || (currentReqEmail
      ? db.prepare("SELECT * FROM provider_accounts WHERE lower(email) = lower(?) AND provider IN ('gemini', 'antigravity')").get(currentReqEmail)
      : null);
    const ideEmail = (ideAccRow?.email || currentReqEmail || '').toLowerCase().trim();

    let isCurrentExhausted = ideEmail ? isAccountUnavailable(ideEmail, db) : false;
    if (!isCurrentExhausted && ideAccRow && ideAccRow.is_active === 0) {
      isCurrentExhausted = true;
    }

    const activePool = db.prepare(`
      SELECT * FROM provider_accounts
      WHERE provider IN ('gemini', 'antigravity') AND is_active = 1 AND priority < 90
      ORDER BY priority ASC, last_used_at ASC, created_at ASC
    `).all().filter((acc) => {
      const email = (acc.email || '').toLowerCase().trim();
      return !email || !isAccountUnavailable(email, db);
    });

    let sortedPool = activePool;
    try {
      const { sortBucketByStrategy } = require('./accountService');
      if (typeof sortBucketByStrategy === 'function') {
        sortedPool = sortBucketByStrategy(activePool, fallbackStrategy, stickyLimit);
      }
    } catch (_) {}

    const preferredAcc = sortedPool[0] || null;
    const preferredEmail = (preferredAcc?.email || '').toLowerCase().trim();
    const shouldOverride = Boolean(
      isCurrentExhausted ||
      (respectRouterPriority && preferredAcc && (!isTokenVerifiedForAccount || (preferredEmail && preferredEmail !== ideEmail))) ||
      (ideAccRow && requestedModel !== 'unknown' && !accountSupportsModel(ideAccRow, requestedModel)) ||
      !ideAccRow
    );

    const hasPayloadContents = Boolean(parsedBody && (Array.isArray(parsedBody.request?.contents) || Array.isArray(parsedBody.contents)));
    const isUtil = isUtilityModel(requestedModel);
    const flowCtx = (requestedModel !== 'unknown' && !isUtil)
      ? detectFlowFromMitmPayload(parsedBody)
      : null;
    const convKey = flowCtx ? extractConversationKeyFromPayload(parsedBody) : null;
    const flow400SkipState = getConversationFlow400SkipState(convKey);
    const isConvFlow400Skipped = Boolean(flow400SkipState && flow400SkipState.mode === 'full');
    const rawFlowPlan = (followWorkflowCombo && flowCtx && !isConvFlow400Skipped)
      ? resolveWorkflowComboPlan(flowCtx)
      : null;
    const flowPlan = (() => {
      if (!rawFlowPlan) return null;
      if (flow400SkipState?.mode === 'same_family_only' && flow400SkipState.allowedFamily) {
        const reqFamily = getAntigravityModelFamily(requestedModel);
        if (reqFamily && reqFamily !== flow400SkipState.allowedFamily) {
          return null;
        }
        const filteredModels = rawFlowPlan.models.filter(
          (m) => getAntigravityModelFamily(m) === flow400SkipState.allowedFamily
        );
        return filteredModels.length > 0 ? { ...rawFlowPlan, models: filteredModels } : null;
      }
      return rawFlowPlan;
    })();

    const initialTierInfo = getAccountTierInfo(ideAccRow);
    traceCtx = {
      id: 'mitm_' + Math.random().toString(36).substring(2, 10),
      startTime: Date.now(),
      attemptStart: Date.now(),
      ideEmail: ideEmail || 'antigravity-ide',
      actualAccountId: ideAccRow?.id || 'google-antigravity',
      actualEmail: ideEmail || 'google-antigravity',
      actualTier: initialTierInfo.tier,
      actualTierLabel: initialTierInfo.tierLabel,
      requestedModel,
      actualModel: requestedModel,
      isDowngraded: false,
      swapReason: 'direct',
      failoverPolicy,
      respectRouterPriority,
      routingStrategy: fallbackStrategy,
      flowSlug: flowCtx?.flowSlug || null,
      flowStep: flowPlan?.flowStep || flowCtx?.flowStep || null,
      flowComboName: flowPlan?.comboName || null,
      flowComboModels: (flowPlan?.models && !isConvFlow400Skipped) ? flowPlan.models : [],
      flowModelIdx: 0,
      flowConvKey: convKey || null,
      isFlowOverride: false,
      flowSameFamilySlideAttempted: Boolean(flow400SkipState?.mode === 'same_family_only'),
      flowRollbackAttempted: false,
      isUtilityRequest: isUtil,
      flowCheckedFromPayload: hasPayloadContents,
      originalBodyBuffer: rawBodyBuffer,
      originalContentEncoding: rawContentEncoding,
      attempts: [],
      finalized: false
    };

    let flowHandled = false;
    if (flowPlan && flowPlan.models.length > 0 && !isConvFlow400Skipped) {
      for (let idx = 0; idx < flowPlan.models.length; idx++) {
        const candModel = flowPlan.models[idx];
        let chosen = null;
        if (!respectRouterPriority && ideAccRow && !isCurrentExhausted && accountSupportsModel(ideAccRow, candModel)) {
          const ideToken = await ensureValidAccessToken(ideAccRow);
          if (ideToken && ideToken.accessToken) {
            const { tier, tierLabel } = getAccountTierInfo(ideAccRow);
            chosen = {
              account: ideAccRow,
              accessToken: ideToken.accessToken,
              projectId: ideToken.projectId,
              tier,
              tierLabel,
              effectiveModel: candModel,
              isDowngraded: false
            };
          }
        }
        if (!chosen) {
          chosen = await getActiveStandbyAccount([], candModel, 'strict');
        }
        if (chosen && chosen.accessToken) {
          const chosenEmail = (chosen.account.email || '').toLowerCase().trim();
          const isFlowModelChanged = candModel !== requestedModel;
          console.log(`[Brakthroonam MITM] 🔀 Flow Combo Route (/flow ${flowPlan.flowSlug}:${flowPlan.flowStep || 'step'} -> ${flowPlan.comboName}): ${requestedModel} -> ${candModel} (${chosen.account.email} [${chosen.tier}])`);
          upstreamHeaders['authorization'] = `Bearer ${chosen.accessToken}`;
          effectiveBodyBuffer = rewriteRequestForSelection(effectiveBodyBuffer, upstreamHeaders, chosen.projectId, candModel);

          if (chosenEmail) currentReqEmail = chosenEmail;
          isTokenVerifiedForAccount = true;
          traceCtx.actualAccountId = chosen.account.id;
          traceCtx.actualEmail = chosen.account.email || chosenEmail;
          traceCtx.actualTier = chosen.tier;
          traceCtx.actualTierLabel = chosen.tierLabel;
          traceCtx.actualModel = candModel;
          traceCtx.isDowngraded = false;
          traceCtx.flowModelIdx = idx;
          traceCtx.isFlowOverride = isFlowModelChanged;
          traceCtx.swapReason = isFlowModelChanged
            ? 'flow_combo_override'
            : (isCurrentExhausted
              ? 'proactive_cooldown'
              : (chosenEmail !== ideEmail
                ? (fallbackStrategy === 'priority' ? 'priority_override' : `strategy_${fallbackStrategy}`)
                : 'direct'));
          flowHandled = true;
          break;
        }
      }
    }

    if (!flowHandled && shouldOverride) {
      const chosen = await getActiveStandbyAccount([], requestedModel, failoverPolicy);
      if (chosen && chosen.accessToken) {
        const chosenEmail = (chosen.account.email || '').toLowerCase().trim();
        const swapModel = chosen.isDowngraded ? chosen.effectiveModel : null;
        console.log(`[Brakthroonam MITM] ⚡ Route Selection (${chosenEmail} [${chosen.tier}]): IDE=${ideEmail || 'none'} -> Actual=${chosen.account.email} | Model=${requestedModel}${swapModel ? ` -> ${swapModel} (DOWNGRADED)` : ''}`);
        upstreamHeaders['authorization'] = `Bearer ${chosen.accessToken}`;
        effectiveBodyBuffer = rewriteRequestForSelection(effectiveBodyBuffer, upstreamHeaders, chosen.projectId, swapModel);

        if (chosenEmail) currentReqEmail = chosenEmail;
        isTokenVerifiedForAccount = true;
        traceCtx.actualAccountId = chosen.account.id;
        traceCtx.actualEmail = chosen.account.email || chosenEmail;
        traceCtx.actualTier = chosen.tier;
        traceCtx.actualTierLabel = chosen.tierLabel;
        traceCtx.actualModel = swapModel || requestedModel;
        traceCtx.isDowngraded = chosen.isDowngraded;
        traceCtx.swapReason = chosen.isDowngraded
          ? 'smart_downgrade'
          : (isCurrentExhausted
            ? 'proactive_cooldown'
            : (chosenEmail !== ideEmail
              ? (fallbackStrategy === 'priority' ? 'priority_override' : `strategy_${fallbackStrategy}`)
              : 'direct'));
      }
    }

    if (isTokenVerifiedForAccount && traceCtx.actualEmail && traceCtx.actualEmail !== 'google-antigravity') {
      triedEmails.add(traceCtx.actualEmail.toLowerCase().trim());
    }

    try {
      const usageService = require('./usageService');
      const liveReqPayload = {
        provider: 'gemini',
        source: 'mitm',
        accountName: traceCtx.actualEmail,
        originalAccount: traceCtx.ideEmail,
        accountTier: traceCtx.actualTier,
        accountTierLabel: traceCtx.actualTierLabel,
        model: traceCtx.actualModel,
        requestedModel: traceCtx.requestedModel,
        modelTier: classifyModelTier(traceCtx.actualModel),
        isDowngraded: traceCtx.isDowngraded,
        swapReason: traceCtx.swapReason,
        agentRole: 'antigravity-mitm',
        status: 'streaming',
        task: `Antigravity MITM (${traceCtx.swapReason})`
      };
      usageService.addActiveRequest(traceCtx.id, liveReqPayload);
      latestMitmActivity = { ...liveReqPayload, id: traceCtx.id, timestamp: new Date().toISOString(), actualEmail: traceCtx.actualEmail, ideEmail: traceCtx.ideEmail, actualModel: traceCtx.actualModel, actualTier: traceCtx.actualTier };
      broadcastMitmEvent({ type: 'request_start', data: latestMitmActivity, status: getMitmStatus() });
    } catch (_) {}
  } else if (isAntigravityStream && traceCtx) {
    traceCtx.attemptStart = Date.now();
    if (isTokenVerifiedForAccount && traceCtx.actualEmail && traceCtx.actualEmail !== 'google-antigravity') {
      triedEmails.add(traceCtx.actualEmail.toLowerCase().trim());
    }
    try {
      const usageService = require('./usageService');
      const liveUpdate = {
        provider: 'gemini',
        source: 'mitm',
        accountName: traceCtx.actualEmail,
        originalAccount: traceCtx.ideEmail,
        accountTier: traceCtx.actualTier,
        accountTierLabel: traceCtx.actualTierLabel,
        model: traceCtx.actualModel,
        requestedModel: traceCtx.requestedModel,
        modelTier: classifyModelTier(traceCtx.actualModel),
        isDowngraded: traceCtx.isDowngraded,
        swapReason: traceCtx.swapReason,
        agentRole: 'antigravity-mitm',
        status: 'streaming'
      };
      usageService.addActiveRequest(traceCtx.id, liveUpdate);
      latestMitmActivity = { ...liveUpdate, id: traceCtx.id, timestamp: new Date().toISOString(), actualEmail: traceCtx.actualEmail, ideEmail: traceCtx.ideEmail, actualModel: traceCtx.actualModel, actualTier: traceCtx.actualTier };
      broadcastMitmEvent({ type: 'request_update', data: latestMitmActivity, status: getMitmStatus() });
    } catch (_) {}
  } else if (isTokenVerifiedForAccount && currentReqEmail) {
    triedEmails.add(currentReqEmail);
  }

  const reqOptions = {
    hostname: realIp,
    port: targetPort,
    path: clientReq.url,
    method: clientReq.method,
    headers: upstreamHeaders,
    servername: hostHeader,
    rejectUnauthorized: false,
    agent: upstreamAgent,
    timeout: 0
  };

  const upstreamReq = https.request(reqOptions, (upstreamRes) => {
    const statusCode = upstreamRes.statusCode;
    const isServerError = statusCode === 503 || statusCode === 500 || statusCode === 502 || statusCode === 504;
    const isRateOrAuthOrMissing = statusCode === 429 || statusCode === 403 || statusCode === 401 || statusCode === 404;
    const isFlow400RollbackCandidate = statusCode === 400 && Boolean(traceCtx?.isFlowOverride && !traceCtx?.flowRollbackAttempted);

    // Check upstream errors ONLY for INFERENCE streams
    if (isAntigravityStream && (isRateOrAuthOrMissing || isServerError || isFlow400RollbackCandidate)) {
      const errChunks = [];
      upstreamRes.on('data', c => errChunks.push(c));
      upstreamRes.on('end', async () => {
        const errBody = Buffer.concat(errChunks).toString('utf8');
        if (traceCtx) {
          traceCtx.attempts.push({
            email: traceCtx.actualEmail,
            tier: traceCtx.actualTier,
            model: traceCtx.actualModel,
            status: statusCode,
            latencyMs: Date.now() - traceCtx.attemptStart
          });
        }

        const isEntitlementError = statusCode === 404 || (statusCode === 403 && !/quota|RESOURCE_EXHAUSTED|rate/i.test(errBody));
        const isQuotaOrServer = !isEntitlementError && (
          statusCode === 429 || statusCode === 403 || isServerError ||
          errBody.includes('RESOURCE_EXHAUSTED') || errBody.includes('quota') ||
          errBody.includes('UNAVAILABLE') || errBody.includes('overloaded')
        );

        const activeCountRow = db.prepare("SELECT COUNT(*) as c FROM provider_accounts WHERE provider IN ('gemini', 'antigravity') AND is_active = 1").get();
        const maxRetries = Math.min(6, Math.max(3, (activeCountRow ? activeCountRow.c : 3) + 1));

        if (retryCount < maxRetries || isFlow400RollbackCandidate) {
          // Case 0: Flow Cross-Family 400 Safe Rollback -> first slide to same-family combo model before restoring requestedModel
          if (isFlow400RollbackCandidate && traceCtx) {
            const reqFamily = getAntigravityModelFamily(traceCtx.requestedModel);
            const actualFamily = getAntigravityModelFamily(traceCtx.actualModel);
            const canTrySameFamilySlide = Boolean(
              !traceCtx.flowSameFamilySlideAttempted &&
              reqFamily &&
              actualFamily &&
              reqFamily !== actualFamily
            );

            let sameFamilySlide = null;
            if (canTrySameFamilySlide) {
              sameFamilySlide = await findNextComboSlideCandidate(traceCtx, [], { requiredFamily: reqFamily });
              if (sameFamilySlide && sameFamilySlide.candidate?.accessToken && sameFamilySlide.model !== traceCtx.requestedModel) {
                traceCtx.flowSameFamilySlideAttempted = true;
                if (traceCtx.flowConvKey) {
                  markConversationFlow400Skip(traceCtx.flowConvKey, { mode: 'same_family_only', allowedFamily: reqFamily });
                }
                const prep = prepareBodyForModelAndAccount(
                  traceCtx,
                  upstreamHeaders,
                  effectiveBodyBuffer,
                  sameFamilySlide.candidate.projectId || null,
                  sameFamilySlide.model,
                  sameFamilySlide.candidate.accessToken
                );
                const prevModel = traceCtx.actualModel;
                const slideEmail = (sameFamilySlide.candidate.account.email || '').toLowerCase().trim();
                traceCtx.actualAccountId = sameFamilySlide.candidate.account.id;
                traceCtx.actualEmail = sameFamilySlide.candidate.account.email || slideEmail;
                traceCtx.actualTier = sameFamilySlide.candidate.tier;
                traceCtx.actualTierLabel = sameFamilySlide.candidate.tierLabel;
                traceCtx.actualModel = sameFamilySlide.model;
                traceCtx.flowModelIdx = sameFamilySlide.idx;
                traceCtx.isDowngraded = false;
                traceCtx.isFlowOverride = true;
                traceCtx.swapReason = 'flow_400_fallback';
                console.warn(`[Brakthroonam MITM] 🛡️ Flow 400 Cross-Family Slide (${traceCtx.flowSlug}:${traceCtx.flowStep || 'step'}): ${prevModel} -> ${traceCtx.actualModel} (same-family ${reqFamily})`);

                return handleUpstreamProxy(clientReq, clientRes, hostHeader, prep.bodyBuffer, isAntigravityStream, retryCount + 1, new Set(), traceCtx, {
                  headers: prep.headers,
                  currentReqEmail: slideEmail,
                  isTokenVerified: true
                });
              }
            }

            traceCtx.flowRollbackAttempted = true;
            traceCtx.isFlowOverride = false;
            if (traceCtx.flowConvKey) {
              if (canTrySameFamilySlide && sameFamilySlide && sameFamilySlide.model === traceCtx.requestedModel) {
                markConversationFlow400Skip(traceCtx.flowConvKey, { mode: 'same_family_only', allowedFamily: reqFamily });
              } else {
                markConversationFlow400Skip(traceCtx.flowConvKey, { mode: 'full' });
              }
            }

            const rollbackChosen = await getActiveStandbyAccount([], traceCtx.requestedModel, traceCtx.failoverPolicy);
            const targetRollbackModel = rollbackChosen
              ? (rollbackChosen.isDowngraded ? rollbackChosen.effectiveModel : traceCtx.requestedModel)
              : traceCtx.requestedModel;
            const rollbackToken = rollbackChosen?.accessToken || String(upstreamHeaders['authorization'] || '').replace(/^Bearer\s+/i, '').trim();
            const rollbackProjectId = rollbackChosen
              ? (rollbackChosen.projectId || null)
              : (parseBodyJson(traceCtx.originalBodyBuffer, traceCtx.originalContentEncoding)?.project || null);

            if (rollbackToken) {
              const prep = prepareBodyForModelAndAccount(
                traceCtx,
                upstreamHeaders,
                effectiveBodyBuffer,
                rollbackProjectId,
                targetRollbackModel !== 'unknown' ? targetRollbackModel : null,
                rollbackToken
              );
              const rollbackEmail = (rollbackChosen?.account?.email || currentReqEmail || '').toLowerCase().trim();
              if (rollbackChosen) {
                traceCtx.actualAccountId = rollbackChosen.account.id;
                traceCtx.actualEmail = rollbackChosen.account.email || rollbackEmail;
                traceCtx.actualTier = rollbackChosen.tier;
                traceCtx.actualTierLabel = rollbackChosen.tierLabel;
                traceCtx.isDowngraded = Boolean(rollbackChosen.isDowngraded);
              }
              traceCtx.actualModel = targetRollbackModel;
              traceCtx.swapReason = 'flow_400_fallback';
              console.warn(`[Brakthroonam MITM] 🛡️ Flow 400 Safe Rollback (${traceCtx.flowSlug}:${traceCtx.flowStep || 'step'}): rolling back to original model ${traceCtx.actualModel}`);

              return handleUpstreamProxy(clientReq, clientRes, hostHeader, prep.bodyBuffer, isAntigravityStream, retryCount + 1, new Set(), traceCtx, {
                headers: prep.headers,
                currentReqEmail: rollbackEmail,
                isTokenVerified: Boolean(rollbackChosen || isTokenVerifiedForAccount)
              });
            }
          }

          // Case A: Entitlement error (404 / non-quota 403) -> DO NOT cooldown healthy Pro/Free account!
          if (isEntitlementError && traceCtx) {
            if (isTokenVerifiedForAccount && traceCtx.actualEmail && traceCtx.actualModel) {
              markModelUnsupported(traceCtx.actualEmail, traceCtx.actualModel);
            }
            // Try another capable account for the active model first (strict capability)
            const activeTargetModel = traceCtx.actualModel || traceCtx.requestedModel;
            let nextCandidate = await getActiveStandbyAccount(Array.from(triedEmails), activeTargetModel, 'strict');
            let comboSlideIdx = null;
            let comboSlideModel = null;
            let isForceDowngradedFallback = false;

            if (!nextCandidate) {
              const slid = await findNextComboSlideCandidate(traceCtx, []);
              if (slid) {
                nextCandidate = slid.candidate;
                comboSlideIdx = slid.idx;
                comboSlideModel = slid.model;
              }
            }

            if (!nextCandidate && traceCtx.failoverPolicy === 'smart_downgrade' && !traceCtx.isDowngraded) {
              // Fall back cleanly via Smart Downgrade on any non-exhausted active account (forceDowngrade = true)
              nextCandidate = await getActiveStandbyAccount([], traceCtx.requestedModel, 'smart_downgrade', true);
              isForceDowngradedFallback = Boolean(nextCandidate);
            }

            if (nextCandidate && nextCandidate.accessToken) {
              const nextEmail = (nextCandidate.account.email || '').toLowerCase().trim();
              const nextTried = comboSlideModel ? (nextEmail ? new Set([nextEmail]) : new Set()) : triedEmails;
              if (nextEmail && !comboSlideModel) nextTried.add(nextEmail);

              let swapModel = null;
              let nextActualModel = activeTargetModel;
              if (comboSlideModel) {
                swapModel = comboSlideModel;
                nextActualModel = comboSlideModel;
              } else if (nextCandidate.isDowngraded) {
                swapModel = nextCandidate.effectiveModel;
                nextActualModel = nextCandidate.effectiveModel;
              } else if (isForceDowngradedFallback) {
                swapModel = traceCtx.requestedModel !== 'unknown' ? traceCtx.requestedModel : null;
                nextActualModel = traceCtx.requestedModel;
              } else if (traceCtx.isFlowOverride && activeTargetModel !== 'unknown') {
                swapModel = activeTargetModel;
                nextActualModel = activeTargetModel;
              } else {
                nextActualModel = traceCtx.requestedModel;
              }

              console.warn(`[Brakthroonam MITM] ⚠️ Model Entitlement (${statusCode}) on ${traceCtx.actualEmail} -> ${nextCandidate.account.email}${swapModel ? ` (${comboSlideModel ? 'Flow Combo Fallback' : (nextCandidate.isDowngraded ? 'Smart Downgrade' : 'Flow Model Kept')} -> ${swapModel})` : ''}`);
              const prep = prepareBodyForModelAndAccount(traceCtx, upstreamHeaders, effectiveBodyBuffer, nextCandidate.projectId, swapModel, nextCandidate.accessToken);

              traceCtx.actualAccountId = nextCandidate.account.id;
              traceCtx.actualEmail = nextCandidate.account.email || nextCandidate.account.name;
              traceCtx.actualTier = nextCandidate.tier;
              traceCtx.actualTierLabel = nextCandidate.tierLabel;
              traceCtx.actualModel = nextActualModel;
              traceCtx.isDowngraded = comboSlideModel ? false : nextCandidate.isDowngraded;
              if (comboSlideIdx !== null) {
                traceCtx.flowModelIdx = comboSlideIdx;
                traceCtx.isFlowOverride = comboSlideModel !== traceCtx.requestedModel;
                traceCtx.swapReason = traceCtx.isFlowOverride ? 'flow_combo_override' : 'capability_swap';
              } else if (nextCandidate.isDowngraded || isForceDowngradedFallback) {
                traceCtx.isFlowOverride = false;
                traceCtx.swapReason = nextCandidate.isDowngraded ? 'smart_downgrade' : 'capability_swap';
              } else {
                traceCtx.swapReason = traceCtx.isFlowOverride ? 'flow_combo_override' : 'capability_swap';
              }

              return handleUpstreamProxy(clientReq, clientRes, hostHeader, prep.bodyBuffer, isAntigravityStream, retryCount + 1, nextTried, traceCtx, {
                headers: prep.headers,
                currentReqEmail: nextEmail,
                isTokenVerified: true
              });
            }
          }

          // Case B: Auth 401 -> force-refresh current account on retryCount === 0 first, else swap standby
          if (statusCode === 401 && traceCtx) {
            if (isTokenVerifiedForAccount && retryCount === 0 && traceCtx.actualAccountId && traceCtx.actualAccountId !== 'google-antigravity') {
              const curAccRow = db.prepare("SELECT * FROM provider_accounts WHERE id = ?").get(traceCtx.actualAccountId);
              if (curAccRow) {
                const refreshed = await ensureValidAccessToken(curAccRow, true);
                if (refreshed && refreshed.accessToken) {
                  console.log(`[Brakthroonam MITM] 🔑 Force-refreshed OAuth token on 401 for ${traceCtx.actualEmail}`);
                  const target401Model = traceCtx.actualModel && traceCtx.actualModel !== 'unknown' ? traceCtx.actualModel : null;
                  const prep = prepareBodyForModelAndAccount(traceCtx, upstreamHeaders, effectiveBodyBuffer, refreshed.projectId, target401Model, refreshed.accessToken);
                  return handleUpstreamProxy(clientReq, clientRes, hostHeader, prep.bodyBuffer, isAntigravityStream, retryCount + 1, triedEmails, traceCtx, {
                    headers: prep.headers,
                    currentReqEmail: (curAccRow.email || currentReqEmail || '').toLowerCase().trim(),
                    isTokenVerified: true
                  });
                }
              }
            }

            const standby = await getActiveStandbyAccount(Array.from(triedEmails), traceCtx.actualModel || traceCtx.requestedModel, traceCtx.failoverPolicy, false, { forceRefresh: true });
            if (standby && standby.accessToken) {
              const standbyEmail = (standby.account.email || '').toLowerCase().trim();
              if (standbyEmail) triedEmails.add(standbyEmail);
              const swapModel = standby.isDowngraded ? standby.effectiveModel : (traceCtx.isFlowOverride ? traceCtx.actualModel : null);
              const prep = prepareBodyForModelAndAccount(traceCtx, upstreamHeaders, effectiveBodyBuffer, standby.projectId, swapModel, standby.accessToken);

              traceCtx.actualAccountId = standby.account.id;
              traceCtx.actualEmail = standby.account.email || standby.account.name;
              traceCtx.actualTier = standby.tier;
              traceCtx.actualTierLabel = standby.tierLabel;
              traceCtx.actualModel = swapModel || traceCtx.requestedModel;
              traceCtx.isDowngraded = standby.isDowngraded;
              if (standby.isDowngraded) traceCtx.isFlowOverride = false;
              traceCtx.swapReason = standby.isDowngraded ? 'smart_downgrade' : 'reactive_401';

              return handleUpstreamProxy(clientReq, clientRes, hostHeader, prep.bodyBuffer, isAntigravityStream, retryCount + 1, triedEmails, traceCtx, {
                headers: prep.headers,
                currentReqEmail: standbyEmail,
                isTokenVerified: true
              });
            }
          }

          // Case C: Real 429 Quota / 5xx Overload -> mark cooldown & swap standby (with Flow Combo slide & Smart Downgrade if enabled)
          if (isQuotaOrServer) {
            const failedEmail = (traceCtx?.actualEmail && traceCtx.actualEmail !== 'google-antigravity' ? traceCtx.actualEmail : currentReqEmail || '').toLowerCase().trim();
            console.warn(`[Brakthroonam MITM] ⚠️ Upstream hit Quota/Capacity (${statusCode}) on ${isTokenVerifiedForAccount ? failedEmail : 'unverified-ide-token'}. Initiating Auto-Swap...`);

            const isQuota429 = statusCode === 429 && (
              errBody.includes('Individual quota') ||
              errBody.includes('RESOURCE_EXHAUSTED') ||
              errBody.toLowerCase().includes('quota')
            );
            const isForbiddenQuota403 = statusCode === 403 && /quota|RESOURCE_EXHAUSTED|rate/i.test(errBody);
            const isTransient = isServerError || (statusCode === 429 && !isQuota429);
            const resetInfo = isQuota429 ? extractResetTimeFrom429Body(errBody) : null;

            if (isTokenVerifiedForAccount && failedEmail) {
              markAccountExhausted(failedEmail, isTransient, resetInfo?.ms || null);
              triedEmails.add(failedEmail);

              // Only demote priority in DB for real quota exhaustion / 403 quota error (NOT transient 5xx or short burst RPM 429)
              if (!isTransient) {
                if (resetInfo?.iso) {
                  persistAccountQuotaExhaustedInDb(db, failedEmail, resetInfo.iso);
                }
                try {
                  const accToDemote = db.prepare("SELECT id FROM provider_accounts WHERE lower(email) = lower(?) AND provider IN ('gemini', 'antigravity')").get(failedEmail);
                  if (accToDemote) {
                    const { handleQuotaExhausted } = require('./antigravitySyncService');
                    handleQuotaExhausted(accToDemote.id, traceCtx?.actualModel || 'gemini-stream');
                    if (isForbiddenQuota403) {
                      db.prepare("UPDATE provider_accounts SET last_error = '403 Permission/Subscription Error (Auto-failover active)' WHERE id = ?").run(accToDemote.id);
                    }
                  }
                } catch (_) {}
              }
            } else if (!isTokenVerifiedForAccount) {
              console.warn(`[Brakthroonam MITM] ⚠️ Unverified IDE token hit HTTP ${statusCode} on inference — skipping DB demotion to protect pool accounts`);
            }

            const policy = traceCtx?.failoverPolicy || 'smart_downgrade';
            const reqModel = traceCtx?.requestedModel || null;
            let standby = null;
            let comboSlideIdx = null;
            let comboSlideModel = null;

            if (!traceCtx?.flowRollbackAttempted && !isConversationFlow400Skipped(traceCtx?.flowConvKey) && Array.isArray(traceCtx?.flowComboModels) && traceCtx.flowComboModels.length > 0) {
              standby = await getActiveStandbyAccount(Array.from(triedEmails), traceCtx.actualModel, 'strict');
              if (standby && standby.accessToken) {
                comboSlideModel = traceCtx.actualModel;
              } else {
                const slid = await findNextComboSlideCandidate(traceCtx, Array.from(triedEmails));
                if (slid) {
                  standby = slid.candidate;
                  comboSlideIdx = slid.idx;
                  comboSlideModel = slid.model;
                }
              }
            }

            if (!standby) {
              standby = await getActiveStandbyAccount(Array.from(triedEmails), reqModel, policy);
            }

            if (standby && standby.accessToken) {
              const standbyEmail = (standby.account.email || '').toLowerCase().trim();
              if (standbyEmail) triedEmails.add(standbyEmail);
              const swapModel = comboSlideModel ? comboSlideModel : (standby.isDowngraded ? standby.effectiveModel : null);
              console.log(`[Brakthroonam MITM] 🔄 Swapping to Standby Account: ${standby.account.email} [${standby.tier}]${swapModel ? ` (${comboSlideModel ? 'Flow Combo' : 'Smart Downgrade'} -> ${swapModel})` : ''}`);

              // Promote standby only in priority mode when it wasn't forced to downgrade
              const { fallbackStrategy: activeStrategy } = getGeminiRoutingStrategy(db);
              if (!standby.isDowngraded && activeStrategy === 'priority') {
                try {
                  db.transaction(() => {
                    db.prepare("UPDATE provider_accounts SET priority = priority + 1 WHERE id != ? AND provider IN ('gemini', 'antigravity') AND priority < 90").run(standby.account.id);
                    db.prepare("UPDATE provider_accounts SET priority = 1, is_active = 1 WHERE id = ?").run(standby.account.id);
                  })();
                } catch (_) {}
              }

              const targetModel = swapModel || (reqModel && reqModel !== 'unknown' ? reqModel : null);
              const prep = prepareBodyForModelAndAccount(traceCtx, upstreamHeaders, effectiveBodyBuffer, standby.projectId, targetModel, standby.accessToken);

              if (traceCtx) {
                traceCtx.actualAccountId = standby.account.id;
                traceCtx.actualEmail = standby.account.email || standbyEmail;
                traceCtx.actualTier = standby.tier;
                traceCtx.actualTierLabel = standby.tierLabel;
                traceCtx.actualModel = targetModel || reqModel;
                traceCtx.isDowngraded = comboSlideModel ? false : standby.isDowngraded;
                if (comboSlideIdx !== null) {
                  traceCtx.flowModelIdx = comboSlideIdx;
                }
                if (comboSlideModel) {
                  traceCtx.isFlowOverride = comboSlideModel !== reqModel;
                  traceCtx.swapReason = traceCtx.isFlowOverride ? 'flow_combo_override' : `reactive_${statusCode}`;
                } else {
                  traceCtx.isFlowOverride = false;
                  traceCtx.swapReason = standby.isDowngraded ? 'smart_downgrade' : `reactive_${statusCode}`;
                }
              }

              return handleUpstreamProxy(clientReq, clientRes, hostHeader, prep.bodyBuffer, isAntigravityStream, retryCount + 1, triedEmails, traceCtx, {
                headers: prep.headers,
                currentReqEmail: standbyEmail,
                isTokenVerified: true
              });
            } else {
              console.warn('[Brakthroonam MITM] ❌ No available standby accounts remaining in pool!');
            }
          }
        }

        // Terminal error - finalize telemetry and return upstream response directly
        if (traceCtx) {
          finalizeMitmTrace(traceCtx, statusCode, { promptTokens: 0, completionTokens: 0 }, true);
        }

        const errBuf = Buffer.concat(errChunks);
        const errHeaders = { ...upstreamRes.headers };
        delete errHeaders['alt-svc'];
        delete errHeaders['connection'];
        delete errHeaders['keep-alive'];
        delete errHeaders['transfer-encoding'];
        errHeaders['content-length'] = errBuf.length;
        clientRes.writeHead(statusCode, errHeaders);
        clientRes.end(errBuf);
      });
      return;
    }

    // Success response - register end/data listeners BEFORE pipe so DB usage stats update before client EOF
    if (isAntigravityStream && traceCtx) {
      traceCtx.originalBodyBuffer = null;
      let tailBuf = '';
      upstreamRes.on('data', (chunk) => {
        try {
          tailBuf += chunk.toString('utf8');
          if (tailBuf.length > 8192) {
            tailBuf = tailBuf.slice(-8192);
          }
        } catch (_) {}
      });
      upstreamRes.on('end', () => {
        if (
          statusCode >= 200 &&
          statusCode < 300 &&
          traceCtx.actualAccountId &&
          traceCtx.actualAccountId !== 'google-antigravity'
        ) {
          try {
            const { recordAccountSuccess } = require('./accountService');
            recordAccountSuccess(traceCtx.actualAccountId);
          } catch (_) {}
        }
        traceCtx.attempts.push({
          email: traceCtx.actualEmail,
          tier: traceCtx.actualTier,
          model: traceCtx.actualModel,
          status: statusCode,
          latencyMs: Date.now() - traceCtx.attemptStart
        });
        const usageStats = extractUsageFromTail(tailBuf);
        finalizeMitmTrace(traceCtx, statusCode, usageStats, false);
      });
    }

    const forwardHeaders = { ...upstreamRes.headers };
    delete forwardHeaders['alt-svc'];
    delete forwardHeaders['connection'];
    delete forwardHeaders['keep-alive'];

    clientRes.writeHead(statusCode, forwardHeaders);
    upstreamRes.pipe(clientRes);

    upstreamRes.on('error', (err) => {
      console.warn('[Brakthroonam MITM] Upstream stream warning:', err.message);
      if (isAntigravityStream && traceCtx) {
        finalizeMitmTrace(traceCtx, 502, { promptTokens: 0, completionTokens: 0 }, true);
      }
      if (!clientRes.writableEnded) clientRes.end();
    });

    // CRITICAL FIX: Only abort upstream if the client disconnects before the response ends!
    clientRes.on('close', () => {
      if (!clientRes.writableEnded && !upstreamRes.complete) {
        console.log('[Brakthroonam MITM] Client aborted request. Cleaning up upstream connection.');
        if (isAntigravityStream && traceCtx) {
          finalizeMitmTrace(traceCtx, 499, { promptTokens: 0, completionTokens: 0 }, true);
        }
        upstreamReq.destroy();
      }
    });
  });

  upstreamReq.on('error', async (err) => {
    console.error('[Brakthroonam MITM] Upstream connection warning:', err.message, err.code);
    if ((err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT' || err.code === 'EPIPE') && retryCount < 3 && !clientRes.headersSent) {
      console.log(`[Brakthroonam MITM] 🔄 Retrying connection after glitch (${err.code})...`);
      invalidateDnsCache(hostHeader);
      return handleUpstreamProxy(clientReq, clientRes, hostHeader, effectiveBodyBuffer, isAntigravityStream, retryCount + 1, triedEmails, traceCtx, {
        headers: upstreamHeaders,
        currentReqEmail,
        isTokenVerified: isTokenVerifiedForAccount
      });
    }
    if (isAntigravityStream && traceCtx) {
      finalizeMitmTrace(traceCtx, 502, { promptTokens: 0, completionTokens: 0 }, true);
    }
    if (!clientRes.headersSent) {
      clientRes.writeHead(502, { 'Content-Type': 'application/json' });
      clientRes.end(JSON.stringify({ error: { code: 502, message: 'Brakthroonam MITM Gateway Error: ' + err.message } }));
    } else {
      if (!clientRes.writableEnded) clientRes.end();
    }
  });

  if (effectiveBodyBuffer && effectiveBodyBuffer.length > 0) {
    upstreamReq.write(effectiveBodyBuffer);
  }
  upstreamReq.end();
}

function stopMitmServer() {
  if (mitmServer && isMitmRunning) {
    mitmServer.close();
    mitmServer = null;
    isMitmRunning = false;
    console.log('[Brakthroonam MITM] 🛑 Stopped MITM Proxy on port 443.');
  }
  return { success: true, message: 'Đã dừng MITM Server.' };
}

function emitMitmStatusChange() {
  if (mitmSseClients.size === 0) return;
  try {
    broadcastMitmEvent({
      type: 'status_change',
      status: getMitmStatus()
    });
  } catch (_) {}
}

function isMitmAutoEnableConfigured() {
  try {
    const db = getDb();
    const row = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
    if (!row || !row.value) return false;
    const cfg = JSON.parse(row.value);
    return cfg.mitmAutoEnable === true;
  } catch (_) {
    return false;
  }
}

function setMitmAutoEnable(enabled) {
  try {
    const db = getDb();
    const row = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
    const cfg = row && row.value ? JSON.parse(row.value) : {};
    cfg.mitmAutoEnable = Boolean(enabled);
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('app_config', ?)").run(JSON.stringify(cfg));
    return cfg.mitmAutoEnable;
  } catch (_) {
    return false;
  }
}

/**
 * 6. UNIFIED 1-CLICK CONFIGURATION
 */
async function enableMitmAll() {
  generateCertificates();

  if (!isCaTrustedInWindows() || !isHostsConfigured()) {
    try {
      if (process.platform === 'win32') {
        execSync(`certutil -addstore -f "ROOT" "${CA_CRT_PATH}"`, { stdio: 'ignore', timeout: 1500 });
      }
      enableHosts();
      flushDnsCache();
    } catch (_) {}
  }

  process.env.NODE_EXTRA_CA_CERTS = CA_CRT_PATH;
  const startFn = (testOverrides && testOverrides.startMitmServer) || startMitmServer;
  const startRes = await startFn();
  const running = Boolean(startRes && startRes.success && (testOverrides && testOverrides.startMitmServer ? true : isMitmRunning));
  const hostsOk = isHostsConfigured();
  const caOk = isCaTrustedInWindows();

  if (!running) {
    emitMitmStatusChange();
    return {
      success: false,
      hostsConfigured: hostsOk,
      caInstalled: caOk,
      isRunning: false,
      error: startRes?.error || 'Không thể mở cổng 443 cho MITM Proxy.',
      message: `❌ Không thể khởi động MITM Proxy trên cổng 443 (${startRes?.error || 'Permission denied / Port in use'}). Hãy chạy Router bằng quyền Administrator.`
    };
  }

  if (!(testOverrides && testOverrides.startMitmServer)) {
    setMitmAutoEnable(true);
  }

  const configured = hostsOk && caOk && running;
  emitMitmStatusChange();
  return {
    success: true,
    hostsConfigured: hostsOk,
    caInstalled: caOk,
    isRunning: running,
    message: configured
      ? '✅ Đã kích hoạt Antigravity MITM Proxy thành công!'
      : '⚡ Cổng 443 đã mở, đang chờ cấp quyền UAC để ghi file hosts và cài Root CA.'
  };
}

function disableMitmAll() {
  stopMitmServer();
  try {
    disableHosts();
  } catch (_) {}
  setMitmAutoEnable(false);

  const hostsConfigured = isHostsConfigured();
  emitMitmStatusChange();
  return {
    success: true,
    hostsConfigured,
    isRunning: isMitmRunning,
    message: 'Đã tắt Antigravity MITM Proxy và khôi phục cấu hình mạng trực tiếp.'
  };
}

function getMitmStatus() {
  const db = getDb();
  const totalGemini = db.prepare("SELECT COUNT(*) as c FROM provider_accounts WHERE provider IN ('gemini', 'antigravity') AND is_active = 1").get().c;
  const currentP1 = db.prepare("SELECT email, name, account_tier, account_tier_label FROM provider_accounts WHERE provider IN ('gemini', 'antigravity') AND is_active = 1 ORDER BY priority ASC, created_at ASC LIMIT 1").get();
  const { failoverPolicy, respectRouterPriority, fallbackCombo, followWorkflowCombo } = getMitmSettings();
  const { fallbackStrategy, stickyLimit } = getGeminiRoutingStrategy(db);
  const hostsConfigured = isHostsConfigured();
  const caInstalled = isCaTrustedInWindows();

  return {
    isRunning: isMitmRunning,
    hostsConfigured,
    caInstalled,
    healthy: Boolean(isMitmRunning && hostsConfigured && caInstalled),
    misconfigured: Boolean(hostsConfigured && !isMitmRunning),
    totalActiveAccounts: totalGemini,
    currentAccount: currentP1 ? (currentP1.email || currentP1.name) : 'None',
    priorityAccount: currentP1 ? {
      email: currentP1.email || currentP1.name,
      tier: currentP1.account_tier || 'free',
      tierLabel: currentP1.account_tier_label || 'Free Tier'
    } : null,
    failoverPolicy,
    respectRouterPriority,
    fallbackCombo,
    followWorkflowCombo,
    routingStrategy: fallbackStrategy,
    stickyLimit,
    latestActivity: getLatestMitmActivity(),
    certPath: CA_CRT_PATH
  };
}

module.exports = {
  getMitmStatus,
  enableMitmAll,
  disableMitmAll,
  startMitmServer,
  stopMitmServer,
  enableHosts,
  disableHosts,
  isHostsConfigured,
  isMitmAutoEnableConfigured,
  setMitmAutoEnable,
  installCaToWindows,
  generateCertificates,
  isAccountExhausted,
  isAccountUnavailable,
  getActiveQuotaResetUntilMs,
  extractResetTimeFrom429Body,
  persistAccountQuotaExhaustedInDb,
  markAccountExhausted,
  clearAccountExhausted,
  markModelUnsupported,
  isModelRuntimeUnsupported,
  restoreAccountPriorityIfDemoted,
  recoverStaleDemotedAccountsInDb,
  getActiveStandbyAccount,
  getRecentMitmLogs,
  clearRecentMitmLogs,
  getLatestMitmActivity,
  subscribeMitmEvents,
  resolveSmartDowngradeModel,
  accountSupportsModel,
  detectFlowFromMitmPayload,
  resolveWorkflowComboPlan,
  handleUpstreamProxy,
  handleMetadataProxy,
  getAntigravityMetadataKind,
  inspectQuotaSummaryResponse,
  inspectAvailableModelsResponse,
  rewriteRequestForSelection,
  rewriteProjectInBody,
  isAntigravityInferenceUrl,
  _setTestOverrides,
  _resetExhaustedState,
  _destroyUpstreamAgent
};
