const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { getDb } = require('../db');

const OPENAI_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
const OPENAI_AUTH_URL = 'https://auth.openai.com/oauth/authorize';
const OPENAI_TOKEN_URL = 'https://auth.openai.com/oauth/token';
const REDIRECT_URI = 'http://localhost:1455/auth/callback';
const CODEX_CLIENT_VERSION = process.env.CODEX_CLIENT_VERSION || '1.0.0';
const CODEX_API_BASE = 'https://chatgpt.com/backend-api';

let callbackServer = null;
let currentPkce = {
  verifier: '',
  state: ''
};

function base64UrlEncode(buffer) {
  return buffer.toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function generatePkce() {
  const verifier = base64UrlEncode(crypto.randomBytes(32));
  const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function parseJwt(token) {
  try {
    if (!token || typeof token !== 'string') return {};
    const parts = token.split('.');
    if (parts.length !== 3) return {};
    const payload = Buffer.from(parts[1], 'base64url').toString('utf8');
    return JSON.parse(payload);
  } catch {
    return {};
  }
}

function normalizeCodexPlan(rawPlan) {
  if (!rawPlan || typeof rawPlan !== 'string') {
    return { tier: null, tierLabel: null };
  }
  const lower = rawPlan.trim().toLowerCase();
  if (!lower) return { tier: null, tierLabel: null };

  if (lower === 'free' || lower === 'free_workspace') {
    return { tier: 'free', tierLabel: 'ChatGPT Free' };
  }
  if (lower === 'go') {
    return { tier: 'go', tierLabel: 'ChatGPT Go' };
  }
  if (lower === 'plus') {
    return { tier: 'plus', tierLabel: 'ChatGPT Plus' };
  }
  if (lower === 'pro' || lower === 'prolite' || lower === 'promax') {
    const label = lower === 'promax'
      ? 'ChatGPT Pro Max'
      : (lower === 'prolite' ? 'ChatGPT Pro Lite' : 'ChatGPT Pro');
    return { tier: 'pro', tierLabel: label };
  }
  if (lower === 'team') {
    return { tier: 'team', tierLabel: 'ChatGPT Team' };
  }
  if (lower === 'business' || lower === 'self_serve_business_prolite' || lower === 'self_serve_business_usage_based') {
    return { tier: 'business', tierLabel: 'ChatGPT Business' };
  }
  if (lower === 'enterprise' || lower === 'ent26' || lower.startsWith('enterprise_cbp')) {
    return { tier: 'enterprise', tierLabel: 'ChatGPT Enterprise' };
  }
  if (lower === 'edu' || lower === 'edu_plus' || lower === 'edu_pro' || lower === 'education') {
    return { tier: 'edu', tierLabel: 'ChatGPT Edu' };
  }

  return {
    tier: lower,
    tierLabel: `ChatGPT ${lower.charAt(0).toUpperCase()}${lower.slice(1)}`
  };
}

function extractCodexAccountMeta(rawCreds) {
  let creds = {};
  try {
    creds = typeof rawCreds === 'string' ? JSON.parse(rawCreds || '{}') : (rawCreds || {});
  } catch {
    creds = {};
  }

  const accessClaims = parseJwt(creds.accessToken);
  const idClaims = parseJwt(creds.idToken);
  const accessAuth = accessClaims['https://api.openai.com/auth'] || {};
  const idAuth = idClaims['https://api.openai.com/auth'] || {};

  const chatgptAccountId = accessAuth.chatgpt_account_id || idAuth.chatgpt_account_id || null;
  const chatgptUserId = accessAuth.chatgpt_user_id || idAuth.chatgpt_user_id || accessAuth.user_id || idAuth.user_id || null;
  const rawPlanType = accessAuth.chatgpt_plan_type || idAuth.chatgpt_plan_type || null;
  const { tier, tierLabel } = normalizeCodexPlan(rawPlanType);
  const subscriptionActiveUntil = idAuth.chatgpt_subscription_active_until || accessAuth.chatgpt_subscription_active_until || null;
  const email = idClaims.email || null;

  return {
    chatgptAccountId,
    chatgptUserId,
    rawPlanType,
    tier,
    tierLabel,
    subscriptionActiveUntil,
    email
  };
}

function buildCodexHeaders(accessToken, chatgptAccountId = null) {
  const headers = {
    'Authorization': `Bearer ${accessToken}`,
    'Accept': 'application/json',
    'originator': 'codex_cli_rs',
    'User-Agent': `codex_cli_rs/${CODEX_CLIENT_VERSION}`
  };
  if (chatgptAccountId) {
    headers['ChatGPT-Account-Id'] = chatgptAccountId;
  }
  return headers;
}

function defaultFormatRelativeTime(target) {
  if (!target) return 'Sẵn sàng';
  let targetMs = 0;
  if (typeof target === 'number') {
    targetMs = target < 1e12 ? target * 1000 : target;
  } else {
    targetMs = new Date(target).getTime();
  }
  if (!Number.isFinite(targetMs)) return 'Sẵn sàng';
  const remainingMs = targetMs - Date.now();
  if (remainingMs <= 0) return 'Sẵn sàng';

  const mins = Math.floor(remainingMs / 60000);
  const hours = Math.floor(remainingMs / 3600000);
  const days = Math.floor(remainingMs / 86400000);

  if (days > 0) {
    const remHours = Math.floor((remainingMs % 86400000) / 3600000);
    return `in ${days}d ${remHours}h`;
  }
  if (hours > 0) {
    const remMins = Math.floor((remainingMs % 3600000) / 60000);
    return `in ${hours}h ${remMins}m`;
  }
  return `in ${mins}m`;
}

async function refreshOpenAIAccessToken(refreshToken, fetchImpl = fetch) {
  if (!refreshToken) return null;
  try {
    const res = await fetchImpl(OPENAI_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: OPENAI_CLIENT_ID,
        refresh_token: refreshToken,
        grant_type: 'refresh_token'
      })
    });
    if (!res || !res.ok) {
      console.warn(`[OpenAI Auth] Token refresh returned HTTP ${res ? res.status : 'ERR'}`);
      return null;
    }
    const data = await res.json();
    if (!data || !data.access_token) return null;
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || refreshToken,
      idToken: data.id_token || null,
      expiresAt: Date.now() + ((Number(data.expires_in) || 3600) * 1000)
    };
  } catch (err) {
    console.warn('[OpenAI Auth] Failed to refresh OpenAI token:', err.message);
    return null;
  }
}

async function ensureFreshOpenAiCredentials(account, db, { forceRefresh = false, fetchImpl = fetch } = {}) {
  let creds = {};
  try {
    creds = typeof account?.credentials === 'string'
      ? JSON.parse(account.credentials || '{}')
      : (account?.credentials ? { ...account.credentials } : {});
  } catch {
    creds = {};
  }

  let accessToken = creds.accessToken || null;
  const isExpired = !accessToken || (creds.expiresAt && Number(creds.expiresAt) < Date.now() + 60000);
  let refreshed = false;
  let refreshFailed = false;

  if (creds.refreshToken && (forceRefresh || isExpired)) {
    const renewed = await refreshOpenAIAccessToken(creds.refreshToken, fetchImpl);
    if (renewed && renewed.accessToken) {
      accessToken = renewed.accessToken;
      creds.accessToken = renewed.accessToken;
      creds.refreshToken = renewed.refreshToken || creds.refreshToken;
      if (renewed.idToken) {
        creds.idToken = renewed.idToken;
      }
      creds.expiresAt = renewed.expiresAt;
      refreshed = true;

      const metaAfterRefresh = extractCodexAccountMeta(creds);
      if (db && account?.id) {
        try {
          if (metaAfterRefresh.tier) {
            db.prepare(`
              UPDATE provider_accounts
              SET credentials = ?, account_tier = ?, account_tier_label = ?, updated_at = CURRENT_TIMESTAMP
              WHERE id = ?
            `).run(JSON.stringify(creds), metaAfterRefresh.tier, metaAfterRefresh.tierLabel, account.id);
          } else {
            db.prepare("UPDATE provider_accounts SET credentials = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
              .run(JSON.stringify(creds), account.id);
          }
        } catch (_) {}
      }
    } else {
      refreshFailed = true;
    }
  }

  const meta = extractCodexAccountMeta(creds);
  return {
    creds,
    accessToken,
    refreshed,
    refreshFailed,
    meta
  };
}

function parseCodexUsagePayload(json, formatRelativeTimeFn = defaultFormatRelativeTime) {
  const rawPlanType = json?.plan_type ? String(json.plan_type).trim().toLowerCase() : null;
  const { tier, tierLabel } = normalizeCodexPlan(rawPlanType);
  const quotas = [];

  const buildWindowQuota = (win, fallbackWindow) => {
    if (!win || typeof win !== 'object') return null;
    const secs = Number(win.limit_window_seconds || 0);
    let window = fallbackWindow;
    let name = `Codex (${fallbackWindow})`;

    if (secs >= 500000) {
      window = 'Weekly';
      name = 'Codex (Weekly)';
    } else if (secs > 0 && secs <= 21600) {
      window = '5h';
      name = 'Codex (5h)';
    } else if (secs > 21600 && secs < 500000) {
      if (secs >= 86400) {
        const days = Math.round(secs / 86400);
        window = `${days}d`;
        name = `Codex (${days}d)`;
      } else {
        const hours = Math.round(secs / 3600);
        window = `${hours}h`;
        name = `Codex (${hours}h)`;
      }
    }

    const used = Math.max(0, Math.min(100, Number(win.used_percent ?? 0)));
    const total = 100;
    const remainingPercentage = Math.max(0, 100 - used);

    let resetTime = 'Sẵn sàng';
    if (win.reset_at !== undefined && win.reset_at !== null) {
      resetTime = formatRelativeTimeFn(win.reset_at);
    } else if (win.reset_after_seconds !== undefined && win.reset_after_seconds !== null) {
      resetTime = formatRelativeTimeFn(Date.now() + Number(win.reset_after_seconds) * 1000);
    }

    return {
      name,
      window,
      used,
      total,
      remainingPercentage,
      resetTime
    };
  };

  const primaryQuota = buildWindowQuota(json?.rate_limit?.primary_window, '5h');
  if (primaryQuota) quotas.push(primaryQuota);

  const secondaryQuota = buildWindowQuota(json?.rate_limit?.secondary_window, 'Weekly');
  if (secondaryQuota) quotas.push(secondaryQuota);

  return {
    planType: rawPlanType,
    tier,
    tierLabel,
    allowed: json?.rate_limit?.allowed !== false,
    limitReached: Boolean(json?.rate_limit?.limit_reached),
    modelUsage: (json?.model_usage && typeof json.model_usage === 'object') ? json.model_usage : {},
    credits: json?.credits || null,
    quotas
  };
}

async function fetchCodexUsage(accessToken, chatgptAccountId = null, fetchImpl = fetch) {
  if (!accessToken) {
    return { ok: false, status: 401, data: null, error: 'Missing OpenAI access token' };
  }
  try {
    const res = await fetchImpl(`${CODEX_API_BASE}/wham/usage`, {
      headers: buildCodexHeaders(accessToken, chatgptAccountId),
      signal: AbortSignal.timeout(12000)
    });
    if (!res || !res.ok) {
      return {
        ok: false,
        status: res ? res.status : 0,
        data: null,
        error: `Usage API HTTP ${res ? res.status : 'ERR'}`
      };
    }
    let json = null;
    try {
      json = await res.json();
    } catch {
      return { ok: false, status: res.status, data: null, error: 'Invalid JSON from Usage API' };
    }
    return { ok: true, status: res.status, data: json, error: null };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err.message };
  }
}

async function fetchCodexModelsDetailed(accessToken, chatgptAccountId = null, fetchImpl = fetch) {
  const t0 = Date.now();
  if (!accessToken) {
    return { ok: false, status: 401, latencyMs: 0, models: [], error: 'Missing OpenAI access token' };
  }
  try {
    const url = `${CODEX_API_BASE}/codex/models?client_version=${encodeURIComponent(CODEX_CLIENT_VERSION)}`;
    const res = await fetchImpl(url, {
      headers: buildCodexHeaders(accessToken, chatgptAccountId),
      signal: AbortSignal.timeout(12000)
    });
    const latencyMs = Date.now() - t0;
    if (!res || !res.ok) {
      return {
        ok: false,
        status: res ? res.status : 0,
        latencyMs,
        models: [],
        error: `Codex models API HTTP ${res ? res.status : 'ERR'}`
      };
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      return { ok: false, status: res.status, latencyMs, models: [], error: 'Invalid JSON from Codex models API' };
    }
    const rawModels = Array.isArray(data?.models) ? data.models : [];
    const models = rawModels
      .filter(m => m && m.slug)
      .map(m => ({
        id: m.slug,
        name: m.display_name || m.title || m.slug,
        description: m.description || '',
        contextWindow: Number(m.context_window || m.max_tokens) || 272000,
        visibility: m.visibility || 'list',
        isInternal: m.visibility === 'hide' || m.supported_in_api === false,
        supportedInApi: m.supported_in_api !== false,
        availableInPlans: Array.isArray(m.available_in_plans)
          ? m.available_in_plans.map(p => String(p).toLowerCase())
          : null,
        priority: Number(m.priority) || 99,
        defaultReasoningLevel: m.default_reasoning_level || null,
        supportedReasoningLevels: Array.isArray(m.supported_reasoning_levels)
          ? m.supported_reasoning_levels.map(x => (typeof x === 'string' ? x : x?.effort)).filter(Boolean)
          : [],
        upgrade: m.upgrade || null
      }));

    return { ok: true, status: res.status, latencyMs, models, error: null };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - t0,
      models: [],
      error: err.message
    };
  }
}

function makeHttpsPost(urlStr, formBody) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const postData = typeof formBody === 'string' ? formBody : new URLSearchParams(formBody).toString();

    const req = https.request({
      method: 'POST',
      hostname: url.hostname,
      port: 443,
      path: url.pathname + url.search,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json',
        'User-Agent': 'codex-cli/1.0.0'
      },
      timeout: 15000
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, data });
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('OpenAI token exchange timed out'));
    });

    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

function ensureCallbackServer() {
  if (callbackServer) return;

  callbackServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost:1455');
    if (url.pathname === '/auth/callback') {
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');

      if (!code) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h3>Error: Missing authorization code from OpenAI</h3>');
        return;
      }

      try {
        // Exchange code for tokens using PKCE verifier
        const tokenRes = await makeHttpsPost(OPENAI_TOKEN_URL, {
          grant_type: 'authorization_code',
          client_id: OPENAI_CLIENT_ID,
          code,
          redirect_uri: REDIRECT_URI,
          code_verifier: currentPkce.verifier
        });

        if (tokenRes.status !== 200 || !tokenRes.data.access_token) {
          throw new Error(tokenRes.data?.error_description || tokenRes.data?.error || `HTTP ${tokenRes.status}`);
        }

        const tokens = tokenRes.data;
        let email = 'openai_user@chatgpt.com';
        let name = 'OpenAI Codex User';

        if (tokens.id_token) {
          const jwtPayload = parseJwt(tokens.id_token);
          if (jwtPayload.email) email = jwtPayload.email;
          if (jwtPayload.name) name = jwtPayload.name;
        }

        // Store account in DB
        const db = getDb();
        const existing = db.prepare("SELECT id FROM provider_accounts WHERE provider = 'codex' AND email = ?").get(email);
        const credsObj = {
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token,
          idToken: tokens.id_token,
          expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000
        };
        const creds = JSON.stringify(credsObj);
        const meta = extractCodexAccountMeta(credsObj);

        let quotas = [];
        let accountTier = meta.tier || null;
        let accountTierLabel = meta.tierLabel || null;
        try {
          const usageRes = await fetchCodexUsage(tokens.access_token, meta.chatgptAccountId);
          if (usageRes.ok && usageRes.data) {
            const parsedUsage = parseCodexUsagePayload(usageRes.data);
            if (Array.isArray(parsedUsage.quotas) && parsedUsage.quotas.length > 0) {
              quotas = parsedUsage.quotas;
            }
            if (parsedUsage.tier) {
              accountTier = parsedUsage.tier;
              accountTierLabel = parsedUsage.tierLabel;
            }
          }
        } catch (_) {}

        let savedAccountId;
        if (existing) {
          savedAccountId = existing.id;
          db.prepare(`
            UPDATE provider_accounts
            SET auth_type = 'oauth', credentials = ?, name = ?, test_status = 'verified',
                test_message = 'Connected via OpenAI Codex OAuth', models_count = 0,
                quotas = ?, account_tier = ?, account_tier_label = ?, last_error = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `).run(creds, name, JSON.stringify(quotas), accountTier, accountTierLabel, existing.id);
          try {
            require('./liveQuotaService').invalidateAccountQuotaCache(existing.id, email);
          } catch (_) {}
        } else {
          savedAccountId = 'acc_' + Math.random().toString(36).substring(2, 10);
          db.prepare(`
            INSERT INTO provider_accounts (id, provider, name, email, auth_type, credentials, priority, is_active, test_status, test_message, models_count, quotas, account_tier, account_tier_label)
            VALUES (?, 'codex', ?, ?, 'oauth', ?, 1, 1, 'verified', 'Connected via OpenAI Codex OAuth', 0, ?, ?, ?)
          `).run(savedAccountId, name, email, creds, JSON.stringify(quotas), accountTier, accountTierLabel);
        }

        // Trigger authoritative live probe in background immediately after OAuth callback
        setImmediate(() => {
          try {
            require('./connectionVerifier').probeAccountModels(savedAccountId).catch(() => {});
          } catch (_) {}
        });

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <!DOCTYPE html>
          <html>
          <head>
            <meta charset="utf-8">
            <title>OpenAI Codex Connected</title>
            <style>
              body { background: #0d0d10; color: #fff; font-family: sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; text-align: center; }
              .card { background: #18181e; border: 1px solid #272732; border-radius: 12px; padding: 32px; max-width: 420px; box-shadow: 0 10px 30px rgba(0,0,0,0.5); }
              .icon { font-size: 48px; margin-bottom: 16px; }
              .email { color: #10b981; font-weight: bold; }
              .btn { background: #10b981; color: white; padding: 10px 20px; border-radius: 6px; border: none; font-weight: bold; margin-top: 16px; cursor: pointer; }
            </style>
          </head>
          <body>
            <div class="card">
              <div class="icon">✅</div>
              <h2>Đăng nhập OpenAI Codex Thành Công!</h2>
              <p>Tài khoản <span class="email">${email}</span> đã được liên kết với Brakthroonam Router.</p>
              <button class="btn" onclick="if (window.opener) { window.opener.postMessage({ type: 'OPENAI_AUTH_SUCCESS', email: '${email}' }, '*'); window.close(); } else { window.close(); }">Đóng cửa sổ</button>
            </div>
            <script>
              if (window.opener) {
                window.opener.postMessage({ type: 'OPENAI_AUTH_SUCCESS', email: '${email}' }, '*');
                setTimeout(() => window.close(), 1200);
              }
            </script>
          </body>
          </html>
        `);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<h3>Lỗi kết nối OpenAI: ${err.message}</h3>`);
      }
    } else {
      res.writeHead(404);
      res.end('Not Found');
    }
  });

  callbackServer.listen(1455, '127.0.0.1', () => {
    console.log('[OpenAI Auth] Callback listener active on http://localhost:1455/auth/callback');
  });

  callbackServer.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.warn('[OpenAI Auth] Port 1455 already in use, reusing existing listener');
    } else {
      console.error('[OpenAI Auth] Server error:', err.message);
    }
  });
}

function getOpenAiAuthUrl() {
  ensureCallbackServer();
  const { verifier, challenge } = generatePkce();
  const state = crypto.randomBytes(16).toString('hex');

  currentPkce.verifier = verifier;
  currentPkce.state = state;

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: OPENAI_CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    scope: 'openid profile email offline_access',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    id_token_add_organizations: 'true',
    codex_cli_simplified_flow: 'true',
    originator: 'codex_cli_rs',
    state: state
  });

  return `${OPENAI_AUTH_URL}?${params.toString()}`;
}

module.exports = {
  OPENAI_CLIENT_ID,
  CODEX_CLIENT_VERSION,
  CODEX_API_BASE,
  parseJwt,
  normalizeCodexPlan,
  extractCodexAccountMeta,
  buildCodexHeaders,
  refreshOpenAIAccessToken,
  ensureFreshOpenAiCredentials,
  parseCodexUsagePayload,
  fetchCodexUsage,
  fetchCodexModelsDetailed,
  getOpenAiAuthUrl,
  ensureCallbackServer
};
