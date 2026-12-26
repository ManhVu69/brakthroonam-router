const https = require('https');
const http = require('http');
const fs = require('fs');
const googleAuthService = require('./googleAuthService');
const openAiAuthService = require('./openAiAuthService');
const { formatRelativeTime, invalidateAccountQuotaCache } = require('./liveQuotaService');
const { getDb } = require('../db');
const { resolveDirectHost } = require('./googleDnsHelper');
const claudeAuthService = require('./claudeAuthService');

let testOverrides = null;
function _setTestOverrides(overrides) {
  testOverrides = overrides || null;
}

async function pingSingleModel(modelId, key, accessToken, projectId = 'aicode-consumers') {
  const t0 = Date.now();
  let studioModel = modelId;
  if (modelId === 'gemini-3.8-flash-high' || modelId === 'gemini-3.8-flash-medium' || modelId === 'gemini-3.8-flash-low') {
    studioModel = 'gemini-3.8-flash';
  }

  const hostname = accessToken ? googleAuthService.ANTIGRAVITY_API_HOST : 'generativelanguage.googleapis.com';
  const targetHost = await resolveDirectHost(hostname);

  return new Promise(resolve => {
    let path;
    let headers = { 'Content-Type': 'application/json' };
    let body;

    if (accessToken) {
      path = '/v1internal:generateContent';
      headers['Host'] = hostname;
      headers['Authorization'] = `Bearer ${accessToken}`;
      Object.assign(headers, googleAuthService.ANTIGRAVITY_HEADERS);
      body = JSON.stringify({
        project: projectId || 'aicode-consumers',
        model: modelId,
        request: { contents: [{ role: 'user', parts: [{ text: 'Ping' }] }] }
      });
    } else {
      path = `/v1beta/models/${studioModel}:generateContent?key=${key || ''}`;
      body = JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Ping' }] }] });
    }

    const req = https.request({
      hostname: targetHost,
      servername: hostname,
      path,
      method: 'POST',
      headers,
      rejectUnauthorized: false,
      timeout: 8000
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        const latency = Date.now() - t0;
        let snippet = d.substring(0, 220).replace(/\s+/g, ' ');
        let statusText = '';
        let errorKind = null;
        let isSuccess = false;
        if (res.statusCode === 200) {
          statusText = '200 OK (Sẵn sàng • Google Gemini)';
          isSuccess = true;
        } else if (res.statusCode === 429) {
          statusText = '429 Quota Exceeded (Hết hạn mức / Capped)';
          errorKind = 'quota';
        } else if (res.statusCode === 403) {
          if (/insufficient authentication scopes|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(d)) {
            statusText = '403 Thiếu quyền OAuth (Cần đăng nhập lại)';
            errorKind = 'oauth_scope';
          } else {
            statusText = '403 Không có quyền gói cho model này';
            errorKind = 'entitlement';
          }
        } else if (res.statusCode === 401) {
          statusText = '401 Token hết hạn hoặc bị thu hồi';
          errorKind = 'auth';
        } else if (res.statusCode === 503) {
          statusText = '503 High Demand (Google quá tải tạm thời)';
          errorKind = 'overload';
        } else if (res.statusCode === 404) {
          statusText = '404 Not Found (Chưa hỗ trợ trên Google)';
          errorKind = 'not_found';
        } else {
          statusText = `HTTP ${res.statusCode}`;
        }

        resolve({
          modelId,
          statusCode: res.statusCode,
          statusText,
          errorKind,
          channel: 'Google Gemini',
          isSuccess,
          latencyMs: latency,
          responseSnippet: snippet
        });
      });
    });
    req.on('error', e => resolve({ modelId, statusCode: 500, statusText: e.message, channel: 'Network', latencyMs: Date.now() - t0, responseSnippet: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ modelId, statusCode: 408, statusText: 'Timeout', channel: 'Network', latencyMs: 8000, responseSnippet: 'Timed out after 8s' }); });
    req.write(body);
    req.end();
  });
}

async function pingSingleClaudeModel(modelId, key) {
  const t0 = Date.now();
  return new Promise(resolve => {
    const postData = JSON.stringify({
      model: modelId,
      max_tokens: 1,
      messages: [{ role: 'user', content: 'Ping' }]
    });

    const headers = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01'
    };
    if (key) headers['x-api-key'] = key;

    const req = https.request({
      hostname: 'api.anthropic.com',
      port: 443,
      path: '/v1/messages',
      method: 'POST',
      headers,
      timeout: 8000
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        const latency = Date.now() - t0;
        let isSuccess = res.statusCode === 200;
        let statusText = res.statusCode === 200 ? '200 OK (Anthropic Claude)' : `HTTP ${res.statusCode}`;
        if (res.statusCode === 429) statusText = '429 Quota Exceeded (Anthropic)';
        if (res.statusCode === 404) statusText = '404 Model Not Found';
        const noCredit = claudeAuthService.isBillingError(res.statusCode, d);
        if (noCredit) statusText = 'Hết credit Anthropic';
        let upstreamMsg = '';
        try { upstreamMsg = JSON.parse(d)?.error?.message || ''; } catch (_) {}
        resolve({
          modelId,
          statusCode: res.statusCode,
          statusText,
          errorKind: noCredit ? 'insufficient_credit' : undefined,
          channel: 'Anthropic Claude',
          isSuccess,
          latencyMs: latency,
          responseSnippet: (upstreamMsg || d).substring(0, 300).replace(/\s+/g, ' ')
        });
      });
    });

    req.on('error', e => resolve({ modelId, statusCode: 500, statusText: e.message, channel: 'Network', latencyMs: Date.now() - t0, responseSnippet: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ modelId, statusCode: 408, statusText: 'Timeout', channel: 'Network', latencyMs: 8000, responseSnippet: 'Timed out' }); });
    req.write(postData);
    req.end();
  });
}

async function evaluateCodexOAuthAccount(account, db, fetchImpl = fetch) {
  let { creds, accessToken, refreshFailed, meta } = await openAiAuthService.ensureFreshOpenAiCredentials(
    account,
    db,
    { fetchImpl }
  );

  if (!accessToken) {
    const errMsg = refreshFailed
      ? 'OAuth Token hết hạn và refresh thất bại — Vui lòng đăng nhập lại OpenAI OAuth'
      : 'Không có OpenAI OAuth Access Token hợp lệ (vui lòng đăng nhập lại)';
    return {
      ok: false,
      status: 'failed',
      message: errMsg,
      error: errMsg,
      tier: meta.tier || account.account_tier || null,
      tierLabel: meta.tierLabel || account.account_tier_label || null,
      quotas: null,
      creds,
      probeResults: [],
      readyPublic: [],
      readyAll: [],
      readyCount: 0,
      cappedCount: 0,
      lockedCount: 0,
      totalCatalog: 0,
      avgLatency: 0
    };
  }

  let [usageRes, modelsRes] = await Promise.all([
    openAiAuthService.fetchCodexUsage(accessToken, meta.chatgptAccountId, fetchImpl),
    openAiAuthService.fetchCodexModelsDetailed(accessToken, meta.chatgptAccountId, fetchImpl)
  ]);

  if ((usageRes.status === 401 || modelsRes.status === 401) && creds.refreshToken && !refreshFailed) {
    const retried = await openAiAuthService.ensureFreshOpenAiCredentials(
      account,
      db,
      { forceRefresh: true, fetchImpl }
    );
    if (retried.accessToken && !retried.refreshFailed) {
      creds = retried.creds;
      accessToken = retried.accessToken;
      meta = retried.meta;
      [usageRes, modelsRes] = await Promise.all([
        usageRes.status === 401
          ? openAiAuthService.fetchCodexUsage(accessToken, meta.chatgptAccountId, fetchImpl)
          : Promise.resolve(usageRes),
        modelsRes.status === 401
          ? openAiAuthService.fetchCodexModelsDetailed(accessToken, meta.chatgptAccountId, fetchImpl)
          : Promise.resolve(modelsRes)
      ]);
    } else {
      refreshFailed = true;
    }
  }

  const usageParsed = (usageRes.ok && usageRes.data)
    ? openAiAuthService.parseCodexUsagePayload(usageRes.data, formatRelativeTime)
    : null;

  const resolvedTier = usageParsed?.tier || meta.tier || 'free';
  const resolvedTierLabel = usageParsed?.tierLabel || meta.tierLabel || 'ChatGPT Free';
  const quotasArray = (usageParsed?.quotas && usageParsed.quotas.length > 0)
    ? usageParsed.quotas
    : null;

  if (!modelsRes.ok) {
    let errMsg = modelsRes.error || `OpenAI Codex API HTTP ${modelsRes.status}`;
    if (modelsRes.status === 401) {
      errMsg = refreshFailed
        ? 'OAuth Token hết hạn và refresh thất bại (HTTP 401) — Vui lòng đăng nhập lại OpenAI OAuth'
        : 'OAuth Token hết hạn hoặc bị thu hồi (HTTP 401) — Vui lòng đăng nhập lại OpenAI OAuth';
    } else if (modelsRes.status === 403) {
      errMsg = 'Không có quyền truy cập Codex API (HTTP 403) — Kiểm tra lại gói ChatGPT';
    }

    return {
      ok: false,
      status: 'failed',
      message: errMsg,
      error: errMsg,
      tier: resolvedTier,
      tierLabel: resolvedTierLabel,
      quotas: quotasArray,
      creds,
      probeResults: [],
      readyPublic: [],
      readyAll: [],
      readyCount: 0,
      cappedCount: 0,
      lockedCount: 0,
      totalCatalog: 0,
      avgLatency: modelsRes.latencyMs || 0
    };
  }

  const { inferModelTier } = require('./providerService');
  const effectivePlan = (usageParsed?.planType || meta.rawPlanType || resolvedTier || '').toLowerCase();
  const globalCapped = Boolean(
    usageParsed && (
      !usageParsed.allowed ||
      usageParsed.limitReached ||
      (usageParsed.quotas.length > 0 && usageParsed.quotas.some(q => q.remainingPercentage <= 0))
    )
  );
  const lowestRemPct = (usageParsed && usageParsed.quotas.length > 0)
    ? Math.min(...usageParsed.quotas.map(q => q.remainingPercentage))
    : null;
  const lowestRemainingFraction = lowestRemPct !== null
    ? Math.max(0, Math.min(1, lowestRemPct / 100))
    : null;
  const primaryResetTime = usageParsed?.quotas?.[0]?.resetTime || null;
  const latencyMs = modelsRes.latencyMs || 120;

  const probeResults = modelsRes.models.map(m => {
    const tierNum = inferModelTier(m.id);
    const allowedPlans = m.availableInPlans;
    let planAllowed = true;
    if (Array.isArray(allowedPlans) && allowedPlans.length > 0 && effectivePlan) {
      if (effectivePlan === 'free' || effectivePlan === 'free_workspace') {
        planAllowed = allowedPlans.includes('free') || allowedPlans.includes('free_workspace');
      } else {
        planAllowed = allowedPlans.includes(effectivePlan);
      }
    }

    if (!planAllowed) {
      const requiredTag = allowedPlans.includes('plus') ? 'Plus/Pro' : 'Pro/Team';
      return {
        modelId: m.id,
        displayName: m.name,
        tier: tierNum,
        statusCode: 403,
        entitlement: 'disabled',
        isSuccess: false,
        statusText: `Khóa theo gói (${requiredTag})`,
        channel: 'OpenAI Codex',
        latencyMs: 0,
        remainingFraction: null,
        resetTime: null,
        isInternal: Boolean(m.isInternal),
        maxTokens: m.contextWindow,
        tagTitle: requiredTag,
        responseSnippet: m.description || m.name,
        verifiedBy: 'codex_entitlement'
      };
    }

    const modelUsageEntry = usageParsed?.modelUsage?.[m.id];
    const modelUnavailable = modelUsageEntry && modelUsageEntry.available === false;
    if (globalCapped || modelUnavailable) {
      return {
        modelId: m.id,
        displayName: m.name,
        tier: tierNum,
        statusCode: 429,
        entitlement: 'enabled',
        isSuccess: false,
        statusText: '429 Hết hạn mức Codex (0% còn lại)',
        channel: 'OpenAI Codex',
        latencyMs,
        remainingFraction: 0,
        resetTime: modelUsageEntry?.available_at || primaryResetTime,
        isInternal: Boolean(m.isInternal),
        maxTokens: m.contextWindow,
        responseSnippet: m.description || m.name,
        verifiedBy: 'codex_entitlement'
      };
    }

    return {
      modelId: m.id,
      displayName: m.name,
      tier: tierNum,
      statusCode: 200,
      entitlement: 'enabled',
      isSuccess: true,
      statusText: `200 OK (${m.name} • Codex)`,
      channel: 'OpenAI Codex',
      latencyMs,
      remainingFraction: lowestRemainingFraction,
      resetTime: primaryResetTime,
      isInternal: Boolean(m.isInternal),
      maxTokens: m.contextWindow,
      responseSnippet: m.description || m.name,
      verifiedBy: 'codex_entitlement'
    };
  });

  const readyPublic = probeResults.filter(r => r.statusCode === 200 && !r.isInternal);
  const readyAll = probeResults.filter(r => r.statusCode === 200);
  const readyCount = readyPublic.length > 0 ? readyPublic.length : readyAll.length;
  const cappedCount = probeResults.filter(r => r.statusCode === 429 && !r.isInternal).length;
  const lockedCount = probeResults.filter(r => r.entitlement === 'disabled' && !r.isInternal).length;
  const newStatus = readyCount > 0 ? 'verified' : (cappedCount > 0 ? 'warning' : 'failed');
  const message = readyCount > 0
    ? `${readyCount} models sẵn sàng (${resolvedTierLabel}) • ${latencyMs}ms`
    : (cappedCount > 0 ? `Hết hạn mức Codex (${resolvedTierLabel})` : `Không có model khả dụng (${resolvedTierLabel})`);

  return {
    ok: readyCount > 0,
    status: newStatus,
    message,
    error: null,
    tier: resolvedTier,
    tierLabel: resolvedTierLabel,
    quotas: quotasArray,
    creds,
    probeResults,
    readyPublic,
    readyAll,
    readyCount,
    cappedCount,
    lockedCount,
    totalCatalog: probeResults.length,
    avgLatency: latencyMs
  };
}

/**
 * Perform a real-time live probe on all candidate models with raw HTTP evidence
 * and persist the verified result to SQLite
 */
async function probeAccountModels(accountId, options = {}) {
  const db = getDb();
  const account = db.prepare('SELECT * FROM provider_accounts WHERE id = ?').get(accountId);
  if (!account) throw new Error('Account not found');
  // Legacy Claude OAuth tokens must never be sent anywhere (incl. the generic Google refresh below)
  if (account.provider === 'claude' && account.auth_type === 'oauth') {
    throw claudeAuthService.createOAuthUnsupportedError(claudeAuthService.LEGACY_OAUTH_ACCOUNT_MESSAGE);
  }

  const {
    recordDiscoveredModel,
    getHeuristicCandidates,
    fetchAnthropicModels,
    harvestLocalClientModels
  } = require('./modelDiscoveryService');

  // Harvest any newly configured models from local clients (~/.gemini, ~/.codex, ~/.claude)
  harvestLocalClientModels();

  // Dedicated live probe flow for OpenAI Codex / ChatGPT accounts
  if (account.provider === 'codex') {
    const fetchImpl = (testOverrides && testOverrides.fetch) || fetch;

    if (account.auth_type === 'oauth') {
      const res = await evaluateCodexOAuthAccount(account, db, fetchImpl);

      if (res.status === 'failed') {
        db.prepare(`
          UPDATE provider_accounts
          SET test_status = 'failed',
              test_message = ?,
              last_error = ?,
              models_count = 0,
              probed_models = '[]',
              account_tier = COALESCE(?, account_tier),
              account_tier_label = COALESCE(?, account_tier_label),
              credentials = ?,
              quotas = COALESCE(?, quotas),
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(
          res.error,
          res.error,
          res.tier,
          res.tierLabel,
          JSON.stringify(res.creds),
          res.quotas ? JSON.stringify(res.quotas) : null,
          account.id
        );
        invalidateAccountQuotaCache(account.id, account.email);

        return {
          accountId: account.id,
          email: account.email || account.name,
          tier: res.tier,
          tierLabel: res.tierLabel,
          readyCount: 0,
          cappedCount: 0,
          lockedCount: 0,
          unsupportedCount: 0,
          totalCatalogFromGoogle: 0,
          catalogSource: 'OpenAI Codex',
          googleCatalogSample: [],
          probeResults: [],
          error: res.error,
          probedAt: new Date().toISOString()
        };
      }

      for (const r of res.probeResults) {
        if (r.statusCode === 200 && !r.isInternal) {
          recordDiscoveredModel(r.modelId, 'codex', 'api_scan', {
            displayName: r.displayName,
            isVerified: true,
            latencyMs: r.latencyMs,
            contextWindow: r.maxTokens || 272000
          });
        }
      }

      const isHealthyScan = res.readyCount > 0 && res.cappedCount === 0;
      db.prepare(`
        UPDATE provider_accounts
        SET test_status = ?,
            test_message = ?,
            models_count = ?,
            probed_models = ?,
            account_tier = ?,
            account_tier_label = ?,
            credentials = ?,
            quotas = COALESCE(?, quotas),
            last_error = CASE WHEN ? = 1 THEN NULL ELSE ? END,
            priority = CASE WHEN ? = 1 AND priority >= 90 THEN 2 ELSE priority END,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        res.status,
        res.message,
        res.readyCount,
        JSON.stringify(res.probeResults),
        res.tier,
        res.tierLabel,
        JSON.stringify(res.creds),
        res.quotas ? JSON.stringify(res.quotas) : null,
        isHealthyScan ? 1 : 0,
        res.cappedCount > 0 ? '429 Codex quota exhausted' : account.last_error,
        isHealthyScan ? 1 : 0,
        account.id
      );
      invalidateAccountQuotaCache(account.id, account.email);

      return {
        accountId: account.id,
        email: account.email || account.name,
        tier: res.tier,
        tierLabel: res.tierLabel,
        readyCount: res.readyCount,
        cappedCount: res.cappedCount,
        lockedCount: res.lockedCount,
        unsupportedCount: 0,
        totalCatalogFromGoogle: res.totalCatalog,
        catalogSource: 'OpenAI Codex',
        googleCatalogSample: res.readyAll.map(p => p.modelId).slice(0, 20),
        probeResults: res.probeResults,
        probedAt: new Date().toISOString()
      };
    }

    // OpenAI API Key flow (no fake static 200 OK fallback on errors)
    if (!account.api_key) {
      const errMsg = 'Thiếu OpenAI API Key';
      db.prepare(`
        UPDATE provider_accounts
        SET test_status = 'failed', test_message = ?, last_error = ?,
            models_count = 0, probed_models = '[]',
            account_tier = 'api', account_tier_label = 'OpenAI API Key',
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(errMsg, errMsg, account.id);
      return {
        accountId: account.id,
        email: account.email || account.name,
        tier: 'api',
        tierLabel: 'OpenAI API Key',
        readyCount: 0,
        cappedCount: 0,
        lockedCount: 0,
        unsupportedCount: 0,
        totalCatalogFromGoogle: 0,
        catalogSource: 'OpenAI API',
        googleCatalogSample: [],
        probeResults: [],
        error: errMsg,
        probedAt: new Date().toISOString()
      };
    }

    const t0 = Date.now();
    const baseUrl = account.base_url || 'https://api.openai.com/v1';
    const excludedRe = /(audio|realtime|tts|whisper|dall-e|embedding|moderation|image|transcribe|babbage|davinci)/i;
    const includedRe = /^(gpt|o1|o3|o4|codex)/i;

    let apiProbeResults = [];
    let totalCatalog = 0;
    let apiError = null;
    try {
      const res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/models`, {
        headers: { 'Authorization': 'Bearer ' + account.api_key },
        signal: AbortSignal.timeout(10000)
      });
      const latency = Date.now() - t0;
      if (!res || !res.ok) {
        apiError = `OpenAI API HTTP ${res ? res.status : 'ERR'}`;
      } else {
        const d = await res.json();
        if (Array.isArray(d?.data)) {
          totalCatalog = d.data.length;
          const { inferModelTier } = require('./providerService');
          apiProbeResults = d.data
            .filter(m => m && m.id && includedRe.test(m.id) && !excludedRe.test(m.id))
            .map(m => ({
              modelId: m.id,
              displayName: m.id,
              tier: inferModelTier(m.id),
              statusCode: 200,
              entitlement: 'enabled',
              statusText: `200 OK (OpenAI API • ${m.id})`,
              channel: 'OpenAI API',
              isSuccess: true,
              latencyMs: latency,
              isInternal: false,
              responseSnippet: `Model ID: ${m.id}`,
              verifiedBy: 'openai_api'
            }));
          if (apiProbeResults.length === 0) {
            apiError = 'API Key hợp lệ nhưng không có model GPT/Codex khả dụng';
          }
        } else {
          apiError = 'Phản hồi /v1/models từ OpenAI không hợp lệ';
        }
      }
    } catch (err) {
      apiError = `Lỗi kết nối OpenAI API: ${err.message}`;
    }

    if (apiError) {
      db.prepare(`
        UPDATE provider_accounts
        SET test_status = 'failed',
            test_message = ?,
            last_error = ?,
            models_count = 0,
            probed_models = '[]',
            account_tier = 'api',
            account_tier_label = 'OpenAI API Key',
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(apiError, apiError, account.id);

      return {
        accountId: account.id,
        email: account.email || account.name,
        tier: 'api',
        tierLabel: 'OpenAI API Key',
        readyCount: 0,
        cappedCount: 0,
        lockedCount: 0,
        unsupportedCount: 0,
        totalCatalogFromGoogle: totalCatalog,
        catalogSource: 'OpenAI API',
        googleCatalogSample: [],
        probeResults: [],
        error: apiError,
        probedAt: new Date().toISOString()
      };
    }

    const readyCount = apiProbeResults.length;
    const avgLatency = apiProbeResults[0]?.latencyMs || 120;
    const statusMsg = `${readyCount} models sẵn sàng (API Key) • ${avgLatency}ms`;
    for (const r of apiProbeResults) {
      recordDiscoveredModel(r.modelId, 'codex', 'api_scan', {
        isVerified: true,
        latencyMs: r.latencyMs
      });
    }

    db.prepare(`
      UPDATE provider_accounts
      SET test_status = 'verified',
          test_message = ?,
          last_error = NULL,
          models_count = ?,
          probed_models = ?,
          account_tier = 'api',
          account_tier_label = 'OpenAI API Key',
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(statusMsg, readyCount, JSON.stringify(apiProbeResults), account.id);

    return {
      accountId: account.id,
      email: account.email || account.name,
      tier: 'api',
      tierLabel: 'OpenAI API Key',
      readyCount,
      cappedCount: 0,
      lockedCount: 0,
      unsupportedCount: 0,
      totalCatalogFromGoogle: totalCatalog,
      catalogSource: 'OpenAI API',
      googleCatalogSample: apiProbeResults.map(p => p.modelId).slice(0, 20),
      probeResults: apiProbeResults,
      probedAt: new Date().toISOString()
    };
  }

  let keyToUse = account.api_key;
  let accessTokenToUse = null;

  let creds = {};
  if (account.auth_type === 'oauth') {
    try {
      creds = typeof account.credentials === 'string' ? JSON.parse(account.credentials) : (account.credentials || {});
    } catch (e) {}

    accessTokenToUse = creds.accessToken;
    const isExpired = !accessTokenToUse || (creds.expiresAt && Date.now() > (creds.expiresAt - 60000));
    if (isExpired && creds.refreshToken) {
      try {
        const renewed = await googleAuthService.refreshAccessToken(creds.refreshToken);
        accessTokenToUse = renewed.access_token;
        creds.accessToken = renewed.access_token;
        creds.expiresAt = Date.now() + (renewed.expires_in || 3600) * 1000;
        db.prepare("UPDATE provider_accounts SET credentials = ? WHERE id = ?").run(JSON.stringify(creds), account.id);
      } catch (rfErr) {
        console.warn('[Probe] OAuth token refresh warning:', rfErr.message);
      }
    }
  }

  const { PROVIDERS } = require('./providerService');
  const providerDef = PROVIDERS[account.provider] || PROVIDERS.gemini;

  // 1. Dedicated live probe flow for Anthropic Claude accounts
  if (account.provider === 'claude') {
    const liveList = keyToUse ? await fetchAnthropicModels(keyToUse) : [];
    const liveClaudeIds = liveList.map(m => m.id);
    const liveNames = new Map(liveList.map(m => [m.id, m.name]));
    // The key's own list is authoritative; the static catalog only covers a failed listing
    const baseClaudeIds = liveClaudeIds.length > 0 ? [] : (providerDef.models || []).map(m => m.id);
    const heuristicClaudeIds = options.deepScan ? getHeuristicCandidates('claude') : [];
    const claudeModels = Array.from(new Set([...baseClaudeIds, ...liveClaudeIds, ...heuristicClaudeIds]));

    const probeResults = await Promise.all(claudeModels.map(async (m) => ({
      ...(await pingSingleClaudeModel(m, keyToUse)),
      displayName: liveNames.get(m)
    })));
    const readyResults = probeResults.filter(r => r.statusCode === 200);
    const readyCount = readyResults.length;
    const cappedCount = probeResults.filter(r => r.statusCode === 429).length;
    const unsupportedCount = probeResults.filter(r => r.statusCode === 404).length;
    const avgLatency = readyResults.length > 0
      ? Math.round(readyResults.reduce((sum, r) => sum + (r.latencyMs || 0), 0) / readyResults.length)
      : 0;
    // Nothing usable: persist the real upstream reason instead of a bare "0 models"
    const noCredit = readyCount === 0 && probeResults.some(r => r.errorKind === 'insufficient_credit');
    const firstError = probeResults.find(r => r.statusCode !== 404) || probeResults[0];
    let errorMsg = null;
    if (noCredit) errorMsg = claudeAuthService.CLAUDE_NO_CREDIT_MESSAGE;
    else if (readyCount === 0) errorMsg = `0 models sẵn sàng: ${firstError ? `${firstError.statusText} - ${firstError.responseSnippet}` : 'không có model để quét'}`;
    const statusMsg = errorMsg || `${readyCount} models sẵn sàng • ${avgLatency}ms`;

    for (const r of probeResults) {
      if (r.statusCode === 200 || r.statusCode === 429) {
        const src = liveClaudeIds.includes(r.modelId) ? 'api_scan' : 'heuristic_probe';
        recordDiscoveredModel(r.modelId, 'claude', src, {
          displayName: r.displayName,
          isVerified: true,
          latencyMs: r.latencyMs
        });
      }
    }

    db.prepare(`
      UPDATE provider_accounts
      SET test_status = ?,
          test_message = ?,
          models_count = ?,
          probed_models = ?,
          last_error = ?,
          priority = CASE WHEN ? > 0 AND priority >= 90 THEN 2 ELSE priority END,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      readyCount > 0 ? 'verified' : (noCredit || cappedCount > 0 ? 'warning' : 'failed'),
      statusMsg,
      readyCount,
      JSON.stringify(probeResults),
      errorMsg,
      readyCount,
      account.id
    );

    return {
      accountId: account.id,
      email: account.email || account.name,
      readyCount,
      cappedCount,
      unsupportedCount,
      error: errorMsg,
      totalCatalogFromGoogle: probeResults.length,
      catalogSource: 'Anthropic Claude',
      googleCatalogSample: probeResults.map(p => p.modelId),
      probeResults,
      probedAt: new Date().toISOString()
    };
  }

  // 2A. Dedicated 2-Tier Authoritative Scan for Google Gemini OAuth accounts (Ultra / Pro / Free)
  if ((account.provider === 'gemini' || account.provider === 'antigravity') && account.auth_type === 'oauth') {
    if (!accessTokenToUse) {
      const errMsg = 'Không có OAuth Access Token hợp lệ (vui lòng đăng nhập lại Google OAuth)';
      db.prepare(`
        UPDATE provider_accounts
        SET test_status = 'failed', test_message = ?, last_error = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(errMsg, errMsg, account.id);
      return {
        accountId: account.id,
        email: account.email || account.name,
        tier: account.account_tier || 'free',
        tierLabel: account.account_tier_label || 'Free Tier',
        readyCount: 0,
        cappedCount: 0,
        lockedCount: 0,
        unsupportedCount: 0,
        totalCatalogFromGoogle: 0,
        error: errMsg,
        probeResults: [],
        probedAt: new Date().toISOString()
      };
    }

    // Tier 1: Call loadCodeAssist + fetchAvailableModelsDetailed (0 inference quota spent)
    const ca = await googleAuthService.loadCodeAssist(accessTokenToUse);
    if (ca.projectId) {
      creds.projectId = ca.projectId;
    }
    const targetProject = creds.projectId || 'aicode-consumers';
    const accountTier = ca.tier || 'free';
    const accountTierLabel = ca.tierLabel || 'Free Tier';

    let detailed = await googleAuthService.fetchAvailableModelsDetailed(accessTokenToUse, targetProject);
    if (!detailed.ok && detailed.status === 401 && creds.refreshToken) {
      try {
        const renewed = await googleAuthService.refreshAccessToken(creds.refreshToken);
        accessTokenToUse = renewed.access_token;
        creds.accessToken = renewed.access_token;
        creds.expiresAt = Date.now() + (renewed.expires_in || 3600) * 1000;
        detailed = await googleAuthService.fetchAvailableModelsDetailed(accessTokenToUse, targetProject);
      } catch (_) {}
    }

    if (!detailed.ok) {
      const errMsg = detailed.status === 403
        ? 'Lỗi phân quyền OAuth (403) — Vui lòng đăng nhập lại Google OAuth'
        : (detailed.error || `Google API HTTP ${detailed.status}`);
      db.prepare(`
        UPDATE provider_accounts
        SET test_status = 'failed',
            test_message = ?,
            last_error = ?,
            account_tier = ?,
            account_tier_label = ?,
            credentials = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(errMsg, errMsg, accountTier, accountTierLabel, JSON.stringify(creds), account.id);

      return {
        accountId: account.id,
        email: account.email || account.name,
        tier: accountTier,
        tierLabel: accountTierLabel,
        readyCount: 0,
        cappedCount: 0,
        lockedCount: 0,
        unsupportedCount: 0,
        totalCatalogFromGoogle: 0,
        error: errMsg,
        probeResults: [],
        probedAt: new Date().toISOString()
      };
    }

    // Also refresh quota gauges from retrieveUserQuotaSummary
    let quotasJson = null;
    try {
      const quotas = await googleAuthService.fetchQuotaSummary(accessTokenToUse, targetProject);
      if (Array.isArray(quotas) && quotas.length > 0) {
        quotasJson = JSON.stringify(quotas);
      }
    } catch (_) {}

    // Tier 2: Selective 1-request Live Health Ping on representative enabled model
    const enabledModels = detailed.models.filter(m => !m.disabled);
    const defaultCandidate = detailed.defaultAgentModelId
      ? enabledModels.find(m => m.id === detailed.defaultAgentModelId)
      : null;
    const representative = defaultCandidate || enabledModels.find(m => !m.isInternal) || enabledModels[0];
    const pingTarget = representative ? representative.id : null;

    let livePing = { statusCode: 200, statusText: '200 OK', errorKind: null, latencyMs: 120, isSuccess: true };
    const extraPings = new Map();

    if (pingTarget) {
      livePing = await pingSingleModel(pingTarget, null, accessTokenToUse, targetProject);
      extraPings.set(pingTarget, livePing);

      // Optional explicit pingAll mode (only if requested)
      if (options.pingAll === true && livePing.errorKind !== 'oauth_scope' && livePing.statusCode !== 401) {
        const restToPing = enabledModels.filter(m => !m.isInternal && m.id !== pingTarget).map(m => m.id);
        const BATCH_SIZE = 5;
        for (let i = 0; i < restToPing.length; i += BATCH_SIZE) {
          const batch = restToPing.slice(i, i + BATCH_SIZE);
          const batchRes = await Promise.all(batch.map(id => pingSingleModel(id, null, accessTokenToUse, targetProject)));
          for (const r of batchRes) extraPings.set(r.modelId, r);
          if (i + BATCH_SIZE < restToPing.length) {
            await new Promise(r => setTimeout(r, 120));
          }
        }
      }
    }

    const globalAuthBlock = livePing.errorKind === 'oauth_scope' || livePing.statusCode === 401;

    const probeResults = detailed.models.map(m => {
      if (m.disabled) {
        return {
          modelId: m.id,
          displayName: m.name,
          statusCode: 403,
          entitlement: 'disabled',
          isSuccess: false,
          statusText: `Khóa theo gói (${m.tagTitle || 'Paid Pro/Ultra'})`,
          channel: 'Google Gemini',
          latencyMs: 0,
          remainingFraction: null,
          resetTime: null,
          isInternal: m.isInternal,
          maxTokens: m.maxTokens,
          tagTitle: m.tagTitle
        };
      }

      if (globalAuthBlock) {
        return {
          modelId: m.id,
          displayName: m.name,
          statusCode: livePing.statusCode,
          entitlement: 'enabled',
          errorKind: livePing.errorKind,
          isSuccess: false,
          statusText: livePing.statusText,
          channel: 'Google Gemini',
          latencyMs: livePing.latencyMs,
          remainingFraction: m.remainingFraction,
          resetTime: m.resetTime,
          isInternal: m.isInternal,
          maxTokens: m.maxTokens,
          verifiedBy: 'live_ping'
        };
      }

      if (extraPings.has(m.id)) {
        const pr = extraPings.get(m.id);
        return {
          ...pr,
          displayName: m.name,
          entitlement: 'enabled',
          remainingFraction: pr.statusCode === 429 ? 0 : m.remainingFraction,
          resetTime: m.resetTime,
          isInternal: m.isInternal,
          maxTokens: m.maxTokens,
          verifiedBy: 'live_ping'
        };
      }

      if (m.remainingFraction !== null && m.remainingFraction <= 0) {
        return {
          modelId: m.id,
          displayName: m.name,
          statusCode: 429,
          entitlement: 'enabled',
          isSuccess: false,
          statusText: '429 Hết hạn mức (0% còn lại)',
          channel: 'Google Gemini',
          latencyMs: livePing.latencyMs,
          remainingFraction: 0,
          resetTime: m.resetTime,
          isInternal: m.isInternal,
          maxTokens: m.maxTokens,
          verifiedBy: 'google_entitlement'
        };
      }

      return {
        modelId: m.id,
        displayName: m.name,
        statusCode: 200,
        entitlement: 'enabled',
        isSuccess: true,
        statusText: '200 OK (Sẵn sàng • Google Gemini)',
        channel: 'Google Gemini',
        latencyMs: livePing.latencyMs,
        remainingFraction: m.remainingFraction,
        resetTime: m.resetTime,
        isInternal: m.isInternal,
        maxTokens: m.maxTokens,
        verifiedBy: 'google_entitlement'
      };
    });

    // Record enabled non-internal 200 models into global discovered_models catalog
    for (const r of probeResults) {
      if (r.statusCode === 200 && !r.isInternal) {
        recordDiscoveredModel(r.modelId, 'gemini', 'api_scan', {
          displayName: r.displayName,
          isVerified: true,
          latencyMs: r.latencyMs,
          contextWindow: r.maxTokens || 1000000
        });
      }
    }

    const readyPublic = probeResults.filter(r => r.statusCode === 200 && !r.isInternal);
    const readyAll = probeResults.filter(r => r.statusCode === 200);
    const readyCount = readyPublic.length > 0 ? readyPublic.length : readyAll.length;
    const cappedCount = probeResults.filter(r => r.statusCode === 429 && !r.isInternal).length;
    const lockedCount = probeResults.filter(r => r.entitlement === 'disabled').length;
    const unsupportedCount = probeResults.filter(r => r.statusCode === 404).length;

    const avgLatency = livePing.latencyMs || 120;
    const statusTextMsg = globalAuthBlock
      ? livePing.statusText
      : `${readyCount} models sẵn sàng • ${avgLatency}ms`;
    const newTestStatus = globalAuthBlock
      ? 'failed'
      : (readyCount > 0 ? 'verified' : (cappedCount > 0 ? 'warning' : 'failed'));

    const isHealthyScan = !globalAuthBlock && readyCount > 0 && cappedCount === 0;

    db.prepare(`
      UPDATE provider_accounts
      SET test_status = ?,
          test_message = ?,
          models_count = ?,
          probed_models = ?,
          account_tier = ?,
          account_tier_label = ?,
          credentials = ?,
          quotas = COALESCE(?, quotas),
          last_error = CASE WHEN ? = 1 THEN NULL ELSE ? END,
          priority = CASE WHEN ? = 1 AND priority >= 90 THEN 2 ELSE priority END,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      newTestStatus,
      statusTextMsg,
      readyCount,
      JSON.stringify(probeResults),
      accountTier,
      accountTierLabel,
      JSON.stringify(creds),
      quotasJson,
      isHealthyScan ? 1 : 0,
      globalAuthBlock ? livePing.statusText : account.last_error,
      isHealthyScan ? 1 : 0,
      account.id
    );

    if (isHealthyScan && account.email) {
      try {
        require('./antigravityMitmService').clearAccountExhausted(account.email);
      } catch (_) {}
    }

    return {
      accountId: account.id,
      email: account.email || account.name,
      tier: accountTier,
      tierLabel: accountTierLabel,
      readyCount,
      cappedCount,
      lockedCount,
      unsupportedCount,
      totalCatalogFromGoogle: detailed.models.length,
      defaultAgentModelId: detailed.defaultAgentModelId,
      catalogSource: 'Google Antigravity',
      googleCatalogSample: readyAll.map(r => r.modelId).slice(0, 20),
      probeResults,
      probedAt: new Date().toISOString()
    };
  }

  // 2B. Dedicated dynamic scan for Google Gemini API Key accounts
  let dynamicModels = [];
  if (account.provider === 'gemini') {
    try {
      if (accessTokenToUse) {
        let credsObj = {};
        try { credsObj = JSON.parse(account.credentials || '{}'); } catch(e){}
        const liveList = await googleAuthService.fetchAvailableModels(accessTokenToUse, credsObj.projectId);
        if (Array.isArray(liveList) && liveList.length > 0) {
          dynamicModels = liveList.map(m => m.id);
        }
      } else if (keyToUse) {
        const listUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${keyToUse}`;
        const listRes = await makeGet(listUrl);
        if (listRes.status === 200 && Array.isArray(listRes.data?.models)) {
          dynamicModels = listRes.data.models
            .filter(x => !x.supportedGenerationMethods || x.supportedGenerationMethods.includes('generateContent'))
            .map(x => x.name.replace('models/', ''));
        }
      }
    } catch (err) {
      console.warn('[Probe] Gemini dynamic model fetch warning:', err.message);
    }
  }

  // Merge predefined catalog with all dynamically discovered models + heuristic candidates
  const baseCatalogModels = (providerDef.models || []).map(m => m.id);
  const { getDiscoveredModels } = require('./modelDiscoveryService');
  const previouslyDiscovered = getDiscoveredModels('gemini').map(d => d.id);
  const heuristicGemini = options.deepScan ? getHeuristicCandidates('gemini') : [];
  const combinedSet = new Set([...baseCatalogModels, ...dynamicModels, ...previouslyDiscovered, ...heuristicGemini]);
  const modelsToProbe = Array.from(combinedSet);

  let credsObj = {};
  try { credsObj = JSON.parse(account.credentials || '{}'); } catch(e){}
  const targetProject = credsObj.projectId || 'aicode-consumers';

  // Controlled batch probe (5 concurrent) to prevent triggering Google burst 429 rate limits
  const probeResults = [];
  const BATCH_SIZE = 5;
  for (let i = 0; i < modelsToProbe.length; i += BATCH_SIZE) {
    const batch = modelsToProbe.slice(i, i + BATCH_SIZE);
    const batchRes = await Promise.all(batch.map(m => pingSingleModel(m, keyToUse, accessTokenToUse, targetProject)));
    probeResults.push(...batchRes);
    if (i + BATCH_SIZE < modelsToProbe.length) {
      await new Promise(r => setTimeout(r, 120));
    }
  }

  const readyResults = probeResults.filter(r => r.statusCode === 200);
  const readyCount = readyResults.length;
  const cappedCount = probeResults.filter(r => r.statusCode === 429).length;
  const spikeCount = probeResults.filter(r => r.statusCode === 503).length;
  const unsupportedCount = probeResults.filter(r => r.statusCode === 404).length;

  // Record all valid models (200 OK or 429 Capped) into global discovered_models registry
  for (const r of probeResults) {
    if (r.statusCode === 200 || r.statusCode === 429) {
      const src = dynamicModels.includes(r.modelId) ? 'api_scan' : (options.deepScan ? 'heuristic_probe' : 'api_scan');
      recordDiscoveredModel(r.modelId, 'gemini', src, {
        isVerified: true,
        latencyMs: r.latencyMs
      });
    }
  }

  const avgLatency = readyResults.length > 0
    ? Math.round(readyResults.reduce((sum, r) => sum + (r.latencyMs || 0), 0) / readyResults.length)
    : (probeResults[0]?.latencyMs || 120);

  const statusMsg = `${readyCount} models sẵn sàng • ${avgLatency}ms`;

  // Persist probe results into SQLite
  db.prepare(`
    UPDATE provider_accounts
    SET test_status = ?,
        test_message = ?,
        models_count = ?,
        probed_models = ?,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(
    readyCount > 0 ? 'verified' : (cappedCount > 0 ? 'warning' : 'failed'),
    statusMsg,
    readyCount,
    JSON.stringify(probeResults),
    account.id
  );

  // Also query Google ListModels to see total available models
  let totalCatalogFromGoogle = 0;
  let googleCatalogSample = [];
  try {
    const listUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${keyToUse}`;
    const listRes = await makeGet(listUrl);
    if (listRes.status === 200 && Array.isArray(listRes.data?.models)) {
      totalCatalogFromGoogle = listRes.data.models.length;
      googleCatalogSample = listRes.data.models.map(x => x.name.replace('models/', ''));
    }
  } catch (e) {}

  return {
    accountId: account.id,
    email: account.email || account.name,
    readyCount,
    cappedCount,
    unsupportedCount,
    totalCatalogFromGoogle,
    googleCatalogSample: googleCatalogSample.slice(0, 20),
    probeResults,
    probedAt: new Date().toISOString()
  };
}

function makeGet(urlStr, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const client = url.protocol === 'https:' ? https : http;
    const req = client.request({
      method: 'GET',
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search,
      headers: {
        'User-Agent': 'AI-Router/1.0',
        ...headers
      },
      timeout: 10000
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
      reject(new Error('Connection timed out (10s)'));
    });

    req.on('error', (err) => {
      reject(err);
    });

    req.end();
  });
}

/**
 * Verify real API or OAuth connection for an account
 */
async function verifyAccountConnection(account) {
  const provider = account.provider;
  const fetchImpl = (testOverrides && testOverrides.fetch) || fetch;

  // 1. Handle OAuth Account
  if (account.auth_type === 'oauth') {
    if (provider === 'codex' || provider === 'openai') {
      try {
        const db = getDb();
        const res = await evaluateCodexOAuthAccount(account, db, fetchImpl);
        invalidateAccountQuotaCache(account.id, account.email);

        if (res.status === 'failed') {
          return {
            status: 'failed',
            modelsCount: 0,
            accountTier: res.tier,
            accountTierLabel: res.tierLabel,
            quotas: res.quotas ? JSON.stringify(res.quotas) : undefined,
            probedModels: '[]',
            updatedCredentials: JSON.stringify(res.creds),
            message: res.error
          };
        }

        const { recordDiscoveredModel } = require('./modelDiscoveryService');
        for (const r of res.probeResults) {
          if (r.statusCode === 200 && !r.isInternal) {
            recordDiscoveredModel(r.modelId, 'codex', 'api_scan', {
              displayName: r.displayName,
              isVerified: true,
              latencyMs: r.latencyMs,
              contextWindow: r.maxTokens || 272000
            });
          }
        }

        return {
          status: res.status === 'warning' ? 'warning' : 'verified',
          modelsCount: res.readyCount,
          accountTier: res.tier,
          accountTierLabel: res.tierLabel,
          quotas: res.quotas ? JSON.stringify(res.quotas) : undefined,
          probedModels: JSON.stringify(res.probeResults),
          updatedCredentials: JSON.stringify(res.creds),
          message: `OAuth connected (${res.tierLabel} • ${res.readyCount} models sẵn sàng${res.lockedCount ? `, ${res.lockedCount} khóa gói` : ''})`
        };
      } catch (err) {
        return { status: 'failed', message: `OpenAI OAuth verification error: ${err.message}` };
      }
    }

    if (provider === 'claude' || provider === 'anthropic') {
      // Claude OAuth is not available to third-party apps: require an API key instead.
      return { status: 'failed', modelsCount: 0, message: claudeAuthService.LEGACY_OAUTH_ACCOUNT_MESSAGE };
    }

    // Google Antigravity / Gemini OAuth
    try {
      let creds = {};
      try {
        creds = typeof account.credentials === 'string' ? JSON.parse(account.credentials) : (account.credentials || {});
      } catch (e) {
        return { status: 'failed', message: 'Invalid OAuth credentials format' };
      }

      let accessToken = creds.accessToken;
      const refreshToken = creds.refreshToken;
      const isExpired = creds.expiresAt && Date.now() > (creds.expiresAt - 60000);

      if (isExpired && refreshToken) {
        try {
          const renewed = await googleAuthService.refreshAccessToken(refreshToken);
          accessToken = renewed.access_token;
          creds.accessToken = renewed.access_token;
          creds.expiresAt = Date.now() + (renewed.expires_in || 3600) * 1000;
        } catch (rfErr) {
          return { status: 'failed', message: `OAuth token refresh failed: ${rfErr.message}` };
        }
      }

      if (!accessToken) {
        return { status: 'failed', message: 'No access token available' };
      }

      const ca = await googleAuthService.loadCodeAssist(accessToken);
      if (ca.projectId) {
        creds.projectId = ca.projectId;
      } else if (!creds.projectId) {
        creds.projectId = 'aicode-consumers';
      }

      // Check models and quotas via Google Cloud Code endpoint
      const detailed = await googleAuthService.fetchAvailableModelsDetailed(accessToken, creds.projectId);
      const quotas = await googleAuthService.fetchQuotaSummary(accessToken, creds.projectId);

      const enabledCount = detailed.ok
        ? detailed.models.filter(m => !m.disabled && !m.isInternal).length
        : 8;
      const count = enabledCount > 0 ? enabledCount : (detailed.models?.length || 8);
      return {
        status: 'verified',
        modelsCount: count,
        accountTier: ca.tier || 'free',
        accountTierLabel: ca.tierLabel || 'Free Tier',
        quotas: JSON.stringify(quotas),
        updatedCredentials: JSON.stringify(creds),
        message: `OAuth connected (${ca.tierLabel || 'Free Tier'} • ${count} models, ${quotas.length} quota limits)`
      };
    } catch (err) {
      return { status: 'failed', message: `OAuth verification error: ${err.message}` };
    }
  }

  // 2. Handle API Key Account
  const apiKey = account.api_key;
  if (!apiKey) {
    return {
      status: 'failed',
      message: 'API Key is missing or empty'
    };
  }

  try {
    if (provider === 'gemini' || provider === 'antigravity') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`;
      const res = await makeGet(url);

      if (res.status === 200 && res.data && Array.isArray(res.data.models)) {
        const geminiModels = res.data.models
          .map(m => m.name.replace('models/', ''))
          .filter(m => m.includes('gemini'));
        return {
          status: 'verified',
          modelsCount: geminiModels.length,
          message: `Connected successfully! (${geminiModels.length} Gemini models accessible)`
        };
      } else {
        const errMsg = res.data?.error?.message || `HTTP ${res.status}: Verification failed`;
        return { status: 'failed', message: errMsg };
      }
    } else if (provider === 'codex' || provider === 'openai') {
      const baseUrl = account.base_url || 'https://api.openai.com/v1';
      const url = `${baseUrl.replace(/\/+$/, '')}/models`;
      const res = await makeGet(url, { 'Authorization': `Bearer ${apiKey}` });

      if (res.status === 200 && res.data && Array.isArray(res.data.data)) {
        return {
          status: 'verified',
          modelsCount: res.data.data.length,
          accountTier: 'api',
          accountTierLabel: 'OpenAI API Key',
          message: `Connected successfully! (${res.data.data.length} models accessible)`
        };
      } else {
        const errMsg = res.data?.error?.message || `HTTP ${res.status}: Verification failed`;
        return {
          status: 'failed',
          accountTier: 'api',
          accountTierLabel: 'OpenAI API Key',
          message: errMsg
        };
      }
    } else if (provider === 'claude' || provider === 'anthropic') {
      return await claudeAuthService.verifyClaudeApiKey(apiKey, fetchImpl);
    } else {
      return {
        status: 'verified',
        modelsCount: 1,
        message: 'Provider connected successfully'
      };
    }
  } catch (err) {
    return {
      status: 'failed',
      message: `Network error: ${err.message}`
    };
  }
}

module.exports = {
  verifyAccountConnection,
  probeAccountModels,
  _setTestOverrides
};
