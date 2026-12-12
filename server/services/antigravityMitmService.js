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

let testOverrides = null;
function _setTestOverrides(overrides) {
  testOverrides = overrides || null;
}

function _resetExhaustedState() {
  exhaustedAccounts.clear();
  runtimeUnsupportedModels.clear();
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

function markAccountExhausted(email, isBurst = false) {
  if (!email) return;
  const key = email.toLowerCase().trim();
  // Burst rate limit (RPM) resets in 60s; 5h quota pauses in-memory for 15 minutes
  const ttlMs = isBurst ? 60 * 1000 : DB_COOLDOWN_RECOVERY_MS;
  exhaustedAccounts.set(key, Date.now() + ttlMs);
  console.warn(`[Brakthroonam MITM] 🚫 Marked ${key} on temporary cooldown for ${Math.round(ttlMs / 1000)}s (${isBurst ? 'Burst RPM' : 'Quota'}).`);
}

function isDbAccountStaleDemoted(accRow, nowMs = Date.now()) {
  if (!accRow || accRow.priority < 90) return false;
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
    const demoted = db.prepare("SELECT email, priority, last_error_at FROM provider_accounts WHERE provider IN ('gemini', 'antigravity') AND priority >= 90").all();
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
      fallbackCombo: typeof cfg.mitmFallbackCombo === 'string' ? cfg.mitmFallbackCombo.trim() : ''
    };
  } catch (_) {
    return { failoverPolicy: 'smart_downgrade', respectRouterPriority: true, fallbackCombo: '' };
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

  const rawEligibleAccounts = accounts.filter(acc => {
    const emailKey = (acc.email || '').toLowerCase().trim();
    if (emailKey && excludeSet.has(emailKey)) return false;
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
  if (parsed && typeof parsed === 'object') {
    let modified = Boolean(enc && String(enc).toLowerCase().trim() !== 'identity');
    const desiredProject = projectId || (parsed.project ? 'aicode-consumers' : null);
    if (desiredProject && parsed.project !== desiredProject) {
      parsed.project = desiredProject;
      modified = true;
    }
    if (newModel && parsed.model !== newModel) {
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

    const activeFlow = usageService.detectActiveFlowContext?.() || null;
    const flowSlug = traceCtx.flowSlug || activeFlow?.flowSlug || null;
    const flowStep = traceCtx.flowStep || activeFlow?.flowStep || null;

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

async function handleUpstreamProxy(clientReq, clientRes, hostHeader, bodyBuffer, isAntigravityStream, retryCount = 0, triedEmails = new Set(), traceCtx = null, overrideState = null) {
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

  let effectiveBodyBuffer = bodyBuffer;

  if (isAntigravityStream && retryCount === 0 && !overrideState) {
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

    const { failoverPolicy, respectRouterPriority } = getMitmSettings();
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
      (respectRouterPriority && preferredAcc && preferredEmail && preferredEmail !== ideEmail) ||
      (ideAccRow && requestedModel !== 'unknown' && !accountSupportsModel(ideAccRow, requestedModel)) ||
      !ideAccRow
    );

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
      attempts: [],
      finalized: false
    };

    if (shouldOverride) {
      const chosen = await getActiveStandbyAccount([], requestedModel, failoverPolicy);
      if (chosen && chosen.accessToken) {
        const chosenEmail = (chosen.account.email || '').toLowerCase().trim();
        const swapModel = chosen.isDowngraded ? chosen.effectiveModel : null;
        console.log(`[Brakthroonam MITM] ⚡ Route Selection (${chosenEmail} [${chosen.tier}]): IDE=${ideEmail || 'none'} -> Actual=${chosen.account.email} | Model=${requestedModel}${swapModel ? ` -> ${swapModel} (DOWNGRADED)` : ''}`);
        upstreamHeaders['authorization'] = `Bearer ${chosen.accessToken}`;
        effectiveBodyBuffer = rewriteRequestForSelection(effectiveBodyBuffer, upstreamHeaders, chosen.projectId, swapModel);

        if (chosenEmail) currentReqEmail = chosenEmail;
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

    if (traceCtx.actualEmail && traceCtx.actualEmail !== 'google-antigravity') {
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
    if (traceCtx.actualEmail && traceCtx.actualEmail !== 'google-antigravity') {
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
  } else if (currentReqEmail) {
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

    // Check upstream errors ONLY for INFERENCE streams
    if (isAntigravityStream && (isRateOrAuthOrMissing || isServerError)) {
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

        if (retryCount < maxRetries) {
          // Case A: Entitlement error (404 / non-quota 403) -> DO NOT cooldown healthy Pro/Free account!
          if (isEntitlementError && traceCtx) {
            if (traceCtx.actualEmail && traceCtx.actualModel) {
              markModelUnsupported(traceCtx.actualEmail, traceCtx.actualModel);
            }
            // Try another capable account first (strict capability)
            let nextCandidate = await getActiveStandbyAccount(Array.from(triedEmails), traceCtx.requestedModel, 'strict');
            if (!nextCandidate && traceCtx.failoverPolicy === 'smart_downgrade' && !traceCtx.isDowngraded) {
              // Fall back cleanly via Smart Downgrade on any non-exhausted active account (forceDowngrade = true)
              nextCandidate = await getActiveStandbyAccount([], traceCtx.requestedModel, 'smart_downgrade', true);
            }

            if (nextCandidate && nextCandidate.accessToken) {
              const nextEmail = (nextCandidate.account.email || '').toLowerCase().trim();
              if (nextEmail) triedEmails.add(nextEmail);
              const swapModel = nextCandidate.isDowngraded ? nextCandidate.effectiveModel : null;
              console.warn(`[Brakthroonam MITM] ⚠️ Model Entitlement (${statusCode}) on ${traceCtx.actualEmail} -> ${nextCandidate.account.email}${swapModel ? ` + Smart Downgrade ${traceCtx.requestedModel} -> ${swapModel}` : ''}`);
              const nextHeaders = { ...upstreamHeaders, authorization: `Bearer ${nextCandidate.accessToken}` };
              const swappedBody = rewriteRequestForSelection(effectiveBodyBuffer, nextHeaders, nextCandidate.projectId, swapModel);

              traceCtx.actualAccountId = nextCandidate.account.id;
              traceCtx.actualEmail = nextCandidate.account.email || nextCandidate.account.name;
              traceCtx.actualTier = nextCandidate.tier;
              traceCtx.actualTierLabel = nextCandidate.tierLabel;
              traceCtx.actualModel = swapModel || traceCtx.requestedModel;
              traceCtx.isDowngraded = nextCandidate.isDowngraded;
              traceCtx.swapReason = nextCandidate.isDowngraded ? 'smart_downgrade' : 'capability_swap';

              return handleUpstreamProxy(clientReq, clientRes, hostHeader, swappedBody, isAntigravityStream, retryCount + 1, triedEmails, traceCtx, {
                headers: nextHeaders,
                currentReqEmail: nextEmail
              });
            }
          }

          // Case B: Auth 401 -> force-refresh current account on retryCount === 0 first, else swap standby
          if (statusCode === 401 && traceCtx) {
            if (retryCount === 0 && traceCtx.actualAccountId && traceCtx.actualAccountId !== 'google-antigravity') {
              const curAccRow = db.prepare("SELECT * FROM provider_accounts WHERE id = ?").get(traceCtx.actualAccountId);
              if (curAccRow) {
                const refreshed = await ensureValidAccessToken(curAccRow, true);
                if (refreshed && refreshed.accessToken) {
                  console.log(`[Brakthroonam MITM] 🔑 Force-refreshed OAuth token on 401 for ${traceCtx.actualEmail}`);
                  const nextHeaders = { ...upstreamHeaders, authorization: `Bearer ${refreshed.accessToken}` };
                  const refreshedBody = rewriteRequestForSelection(effectiveBodyBuffer, nextHeaders, refreshed.projectId, null);
                  return handleUpstreamProxy(clientReq, clientRes, hostHeader, refreshedBody, isAntigravityStream, retryCount + 1, triedEmails, traceCtx, {
                    headers: nextHeaders,
                    currentReqEmail: (curAccRow.email || currentReqEmail || '').toLowerCase().trim()
                  });
                }
              }
            }

            const standby = await getActiveStandbyAccount(Array.from(triedEmails), traceCtx.requestedModel, traceCtx.failoverPolicy, false, { forceRefresh: true });
            if (standby && standby.accessToken) {
              const standbyEmail = (standby.account.email || '').toLowerCase().trim();
              if (standbyEmail) triedEmails.add(standbyEmail);
              const swapModel = standby.isDowngraded ? standby.effectiveModel : null;
              const nextHeaders = { ...upstreamHeaders, authorization: `Bearer ${standby.accessToken}` };
              const swappedBody = rewriteRequestForSelection(effectiveBodyBuffer, nextHeaders, standby.projectId, swapModel);

              traceCtx.actualAccountId = standby.account.id;
              traceCtx.actualEmail = standby.account.email || standby.account.name;
              traceCtx.actualTier = standby.tier;
              traceCtx.actualTierLabel = standby.tierLabel;
              traceCtx.actualModel = swapModel || traceCtx.requestedModel;
              traceCtx.isDowngraded = standby.isDowngraded;
              traceCtx.swapReason = standby.isDowngraded ? 'smart_downgrade' : 'reactive_401';

              return handleUpstreamProxy(clientReq, clientRes, hostHeader, swappedBody, isAntigravityStream, retryCount + 1, triedEmails, traceCtx, {
                headers: nextHeaders,
                currentReqEmail: standbyEmail
              });
            }
          }

          // Case C: Real 429 Quota / 5xx Overload -> mark cooldown & swap standby (with Smart Downgrade if enabled)
          if (isQuotaOrServer) {
            const failedEmail = (traceCtx?.actualEmail && traceCtx.actualEmail !== 'google-antigravity' ? traceCtx.actualEmail : currentReqEmail || '').toLowerCase().trim();
            console.warn(`[Brakthroonam MITM] ⚠️ Upstream hit Quota/Capacity (${statusCode}) on ${failedEmail}. Initiating Auto-Swap...`);

            const isQuota429 = statusCode === 429 && (
              errBody.includes('Individual quota') ||
              errBody.includes('RESOURCE_EXHAUSTED') ||
              errBody.toLowerCase().includes('quota')
            );
            const isForbiddenQuota403 = statusCode === 403 && /quota|RESOURCE_EXHAUSTED|rate/i.test(errBody);
            const isTransient = isServerError || (statusCode === 429 && !isQuota429);

            if (failedEmail) {
              markAccountExhausted(failedEmail, isTransient);
              triedEmails.add(failedEmail);
            }

            // Only demote priority in DB for real quota exhaustion / 403 quota error (NOT transient 5xx or short burst RPM 429)
            if (!isTransient && failedEmail) {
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

            const policy = traceCtx?.failoverPolicy || 'smart_downgrade';
            const reqModel = traceCtx?.requestedModel || null;
            const standby = await getActiveStandbyAccount(Array.from(triedEmails), reqModel, policy);

            if (standby && standby.accessToken) {
              const standbyEmail = (standby.account.email || '').toLowerCase().trim();
              if (standbyEmail) triedEmails.add(standbyEmail);
              const swapModel = standby.isDowngraded ? standby.effectiveModel : null;
              console.log(`[Brakthroonam MITM] 🔄 Swapping to Standby Account: ${standby.account.email} [${standby.tier}]${swapModel ? ` + Smart Downgrade -> ${swapModel}` : ''}`);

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

              const nextHeaders = { ...upstreamHeaders, authorization: `Bearer ${standby.accessToken}` };
              const targetModel = swapModel || (reqModel && reqModel !== 'unknown' ? reqModel : null);
              const swappedBody = rewriteRequestForSelection(effectiveBodyBuffer, nextHeaders, standby.projectId, targetModel);

              if (traceCtx) {
                traceCtx.actualAccountId = standby.account.id;
                traceCtx.actualEmail = standby.account.email || standbyEmail;
                traceCtx.actualTier = standby.tier;
                traceCtx.actualTierLabel = standby.tierLabel;
                traceCtx.actualModel = targetModel || reqModel;
                traceCtx.isDowngraded = standby.isDowngraded;
                traceCtx.swapReason = standby.isDowngraded ? 'smart_downgrade' : `reactive_${statusCode}`;
              }

              return handleUpstreamProxy(clientReq, clientRes, hostHeader, swappedBody, isAntigravityStream, retryCount + 1, triedEmails, traceCtx, {
                headers: nextHeaders,
                currentReqEmail: standbyEmail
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
        currentReqEmail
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
    return {
      success: false,
      hostsConfigured: hostsOk,
      caInstalled: caOk,
      isRunning: false,
      error: startRes?.error || 'Không thể mở cổng 443 cho MITM Proxy.',
      message: `❌ Không thể khởi động MITM Proxy trên cổng 443 (${startRes?.error || 'Permission denied / Port in use'}). Hãy chạy Router bằng quyền Administrator.`
    };
  }

  const configured = hostsOk && caOk && running;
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

  return {
    success: true,
    hostsConfigured: isHostsConfigured(),
    isRunning: isMitmRunning,
    message: 'Đã tắt Antigravity MITM Proxy và khôi phục cấu hình mạng trực tiếp.'
  };
}

function getMitmStatus() {
  const db = getDb();
  const totalGemini = db.prepare("SELECT COUNT(*) as c FROM provider_accounts WHERE provider IN ('gemini', 'antigravity') AND is_active = 1").get().c;
  const currentP1 = db.prepare("SELECT email, name, account_tier, account_tier_label FROM provider_accounts WHERE provider IN ('gemini', 'antigravity') AND is_active = 1 ORDER BY priority ASC, created_at ASC LIMIT 1").get();
  const { failoverPolicy, respectRouterPriority, fallbackCombo } = getMitmSettings();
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
  installCaToWindows,
  generateCertificates,
  isAccountExhausted,
  isAccountUnavailable,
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
  handleUpstreamProxy,
  rewriteRequestForSelection,
  rewriteProjectInBody,
  isAntigravityInferenceUrl,
  _setTestOverrides,
  _resetExhaustedState,
  _destroyUpstreamAgent
};
