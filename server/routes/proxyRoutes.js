const express = require('express');
const router = express.Router();
const { getDb } = require('../db');
const { getComboByName, listCombos, orderComboModels } = require('../services/comboService');
const { listWorkflows, getWorkflowBySlug } = require('../services/workflowService');
const { detectProviderForModel, getAllCatalogModels, buildCandidateRouteChain } = require('../services/providerService');
const { getActiveAccountsForProvider, recordAccountSuccess, recordAccountError } = require('../services/accountService');
const { handleQuotaExhausted } = require('../services/antigravitySyncService');
const { callGemini, callOpenAiCompatible, callClaude } = require('../services/upstreamAdapter');
const { isBillingError, CLAUDE_NO_CREDIT_MESSAGE } = require('../services/claudeAuthService');
const { callClaudeNative, CLIENT_ABORTED_CODE } = require('../services/anthropicPassthroughService');
const { listCallableClaudeModels } = require('../services/claudeModelCatalogService');
const {
  resolveAnthropicProvider,
  needsNativeClaude,
  withLegacyMessageDefaults,
  relayUpstreamError
} = require('../services/anthropicRoutingService');
const { logUsage, addActiveRequest, removeActiveRequest } = require('../services/usageService');
const { isLocalMachineAddress } = require('./admin-api-same-origin-guard');

function sendProxyError(res, statusCode, message, type = 'invalid_request_error', outputFormat = 'openai') {
  if (outputFormat === 'anthropic') {
    return res.status(statusCode).json({
      type: 'error',
      error: { type, message }
    });
  }
  return res.status(statusCode).json({
    error: { message, type }
  });
}

// Auth middleware for /v1 routes (supports Bearer and Anthropic x-api-key)
function checkApiKey(req, res, next) {
  const db = getDb();
  const settingsRow = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
  const config = settingsRow ? JSON.parse(settingsRow.value) : { requireApiKey: false };
  const isAnthropic = req.baseUrl.startsWith('/anthropic') || req.path.startsWith('/messages');
  const outputFormat = isAnthropic ? 'anthropic' : 'openai';

  // "Require API Key" off only waives the key for IDEs on this machine (e.g. Cursor with
  // dummy-key). Other machines on the network always need a router key, otherwise anyone
  // on the same Wi-Fi could spend the user's provider quota.
  if (!config.requireApiKey && isLocalMachineAddress(req.socket?.remoteAddress)) {
    return next();
  }

  return requireRouterKey(req, res, next, outputFormat);
}

function requireRouterKey(req, res, next, outputFormat) {
  const db = getDb();
  const authHeader = req.headers.authorization || '';
  const bearerKey = authHeader.replace(/^Bearer\s+/i, '').trim();
  const xApiKey = String(req.headers['x-api-key'] || '').trim();
  const apiKey = bearerKey || xApiKey;

  if (!apiKey) {
    return sendProxyError(
      res,
      401,
      'Missing API Key in Authorization or x-api-key header',
      'authentication_error',
      outputFormat
    );
  }

  const validKey = db.prepare("SELECT * FROM api_keys WHERE key = ? AND is_active = 1").get(apiKey);
  if (!validKey) {
    return sendProxyError(res, 401, 'Invalid API Key', 'authentication_error', outputFormat);
  }

  next();
}

function classifyUpstreamError(err) {
  const msg = String(err?.message || '');
  const status = Number(err?.status || err?.statusCode || 0);
  const isTimeout = err?.code === 'ETIMEDOUT' || status === 504 || /timed?\s*out/i.test(msg);
  // Out of credit is an account problem, not a bad request: other accounts can still serve it
  const isBilling = isBillingError(status, msg);
  // A relayed Anthropic error has an exact status; its body text (request ids, field names) must not be guessed from
  const isNative = Boolean(err?.upstream);
  const isQuota = !isBilling && (status === 429 || (!isNative && /429|RESOURCE_EXHAUSTED|rate[_ ]?limit|quota/i.test(msg)));
  const isContextLength = status === 400 && /context.*length|maximum context|too many tokens|token limit/i.test(msg);
  const isDeprecatedModel = status === 410 || err?.code === 'MODEL_DEPRECATED';
  const unsupportedPattern = isNative
    ? /model.*not.*found|unknown model|invalid model|model.*does not exist/i
    : /model.*not.*found|not supported|unknown model|invalid model|does not exist|entitlement|thinking/i;
  const isModelUnsupported = status === 404 || isDeprecatedModel || (status === 400 && unsupportedPattern.test(msg));
  const isNonRetriableClientError = (status === 400 || status === 422 || (isNative && status === 413)) && !isBilling && !isModelUnsupported && !isContextLength;

  return {
    status,
    isTimeout,
    isBilling,
    isQuota,
    isContextLength,
    isDeprecatedModel,
    isModelUnsupported,
    isNonRetriableClientError
  };
}

function inferAgentRole(requestedModel = '') {
  const lower = String(requestedModel || '').toLowerCase();
  if (lower.includes('plan') || lower.includes('spec')) return 'planner';
  if (lower.includes('code') || lower.includes('debug')) return 'coder';
  if (lower.includes('test') || lower.includes('security')) return 'tester';
  if (lower.includes('review')) return 'reviewer';
  if (lower.includes('ask') || lower.includes('docs')) return 'advisor';
  return 'general';
}

function resolveFlowRouting(requestedModel = '', headers = {}) {
  const rawModel = String(requestedModel || '').trim();
  const headerFlow = String(headers['x-ai-router-flow'] || '').trim().toLowerCase();
  const headerStep = String(headers['x-ai-router-step'] || '').trim().toLowerCase();

  let slug = '';
  let stepKey = '';
  let fromFlowSyntax = false;

  if (/^flow:/i.test(rawModel)) {
    fromFlowSyntax = true;
    const parts = rawModel.slice(5).split(':');
    slug = String(parts[0] || '').trim().toLowerCase();
    stepKey = String(parts[1] || headerStep || '').trim().toLowerCase();
  } else if (rawModel.toLowerCase() === 'flow' && headerFlow) {
    fromFlowSyntax = true;
    slug = headerFlow;
    stepKey = headerStep;
  }

  if (fromFlowSyntax) {
    if (!slug) {
      return {
        isFlowModel: true,
        error: 'Virtual model "flow:<slug>" thiếu tên flow.'
      };
    }
    const wf = getWorkflowBySlug(slug);
    if (!wf) {
      return {
        isFlowModel: true,
        error: `Flow '${slug}' không tồn tại.`
      };
    }
    if (!wf.isActive) {
      return {
        isFlowModel: true,
        error: `Flow '${slug}' hiện đang tắt.`
      };
    }
    const steps = Array.isArray(wf.steps) ? wf.steps : [];
    const matchedStep = stepKey
      ? steps.find((s) => String(s.key || '').toLowerCase() === stepKey)
      : steps[0];
    const resolvedStepKey = matchedStep?.key || stepKey || steps[0]?.key || null;
    const resolvedComboName =
      matchedStep?.comboRef ||
      steps.find((s) => s.comboRef)?.comboRef ||
      'combo-code';

    return {
      isFlowModel: true,
      flowSlug: wf.slug,
      flowStep: resolvedStepKey,
      effectiveModelTarget: resolvedComboName,
      workflow: wf,
      step: matchedStep || null
    };
  }

  return {
    isFlowModel: false,
    flowSlug: headerFlow || null,
    flowStep: headerStep || null,
    effectiveModelTarget: rawModel
  };
}

function normalizeRequestBody(rawBody, outputFormat) {
  const body = { ...(rawBody || {}) };

  if (outputFormat === 'responses' && body.input && !body.messages) {
    if (Array.isArray(body.input)) {
      body.messages = body.input.map((item) => ({
        role: item.role || 'user',
        content: typeof item.content === 'string' ? item.content : JSON.stringify(item.content)
      }));
    } else if (typeof body.input === 'string') {
      body.messages = [{ role: 'user', content: body.input }];
    }
  }

  if (outputFormat === 'anthropic') {
    const normalizedMessages = [];
    if (body.system) {
      const sysText = Array.isArray(body.system)
        ? body.system.map((p) => (typeof p === 'string' ? p : (p?.text || ''))).filter(Boolean).join('\n')
        : String(body.system);
      if (sysText) {
        normalizedMessages.push({ role: 'system', content: sysText });
      }
      delete body.system;
    }
    for (const msg of (Array.isArray(body.messages) ? body.messages : [])) {
      const text = Array.isArray(msg.content)
        ? msg.content.map((p) => (typeof p === 'string' ? p : (p?.text || ''))).filter(Boolean).join('\n')
        : (typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content || ''));
      normalizedMessages.push({
        role: msg.role || 'user',
        content: text
      });
    }
    body.messages = normalizedMessages;
  }

  return body;
}

async function dispatchToProvider(providerId, account, model, body, clientRes, options) {
  if (providerId === 'gemini') {
    return callGemini(account, model, body, clientRes, options);
  }
  if (providerId === 'claude') {
    return callClaude(account, model, body, clientRes, options);
  }
  return callOpenAiCompatible(account, model, body, clientRes, options);
}

/**
 * GET /v1/models: List available models including all active combos and catalog models
 */
router.get('/models', checkApiKey, (req, res) => {
  const models = [];
  const catalogModels = getAllCatalogModels();

  for (const m of catalogModels) {
    models.push({
      id: m.id,
      object: 'model',
      created: 1700000000,
      owned_by: m.provider,
      name: m.name,
      tier: m.tier,
      context_window: m.ctx
    });
  }

  const combos = listCombos().filter((c) => c.is_active !== 0);
  for (const c of combos) {
    models.push({
      id: c.name,
      object: 'model',
      created: 1700000000,
      owned_by: 'ai-router-combo',
      strategy: c.strategy,
      description: `Virtual Combo (${c.strategy}) with ${c.models.length} models: ${c.models.join(' → ')}`,
      models: c.models
    });
  }

  const activeFlows = listWorkflows().filter((wf) => wf.isActive);
  for (const wf of activeFlows) {
    models.push({
      id: `flow:${wf.slug}`,
      object: 'model',
      created: 1700000000,
      owned_by: 'ai-router-flow',
      name: `Flow /flow ${wf.slug} — ${wf.name}`,
      description: `Virtual Flow route (${wf.mode}): ${(wf.steps || []).map((s) => `${s.key}[${s.comboRef || 'combo-code'}]`).join(' → ')}`
    });
  }

  res.json({ object: 'list', data: models });
});

/**
 * Unified Inference Handler for OpenAI (/v1/chat/completions, /v1/responses) and Anthropic (/v1/messages)
 * claudeOnly: the /anthropic gateway, which never substitutes another provider or model.
 * countTokens: same routing, but it is a free lookup, so it is not logged and never demotes accounts.
 */
async function handleInferenceRequest(req, res, outputFormat = 'openai', { claudeOnly = false, countTokens = false } = {}) {
  const startTime = Date.now();
  const requestId = 'req_' + Math.random().toString(36).substring(2, 10);
  const body = normalizeRequestBody(req.body, outputFormat);
  const isAnthropic = outputFormat === 'anthropic';
  const providerOf = isAnthropic ? resolveAnthropicProvider : detectProviderForModel;
  const defaultModel = outputFormat === 'responses'
    ? 'gpt-5.6-sol'
    : (outputFormat === 'anthropic' ? 'claude-sonnet-5-5' : 'gemini-4-hydrogen-high');
  const requestedModel = body.model || defaultModel;

  // 1. Resolve Flow virtual route (flow:<slug> or flow:<slug>:<step>) & Combo/direct chain
  const flowRoute = resolveFlowRouting(requestedModel, req.headers);
  if (flowRoute.error) {
    return sendProxyError(
      res,
      400,
      flowRoute.error,
      'invalid_request_error',
      outputFormat
    );
  }

  const effectiveTarget = flowRoute.effectiveModelTarget || requestedModel;
  const combo = getComboByName(effectiveTarget);
  if (combo && combo.is_active === 0) {
    return sendProxyError(
      res,
      400,
      `Combo '${effectiveTarget}' is currently disabled.`,
      'invalid_request_error',
      outputFormat
    );
  }

  let candidateChain = [];
  let comboStrategy = 'direct';
  if (combo && combo.models.length > 0) {
    comboStrategy = combo.strategy || 'fallback';
    const orderedModels = orderComboModels(combo);
    candidateChain = orderedModels.map((m) => ({
      providerId: providerOf(m),
      model: m
    }));
  } else if (claudeOnly) {
    candidateChain = [{ providerId: 'claude', model: effectiveTarget }];
  } else if (countTokens) {
    // No fallback tiers: a count taken with a substituted model would be wrong
    const providerId = /^claude[-/]/i.test(effectiveTarget) ? 'claude' : providerOf(effectiveTarget);
    candidateChain = [{ providerId, model: effectiveTarget }];
  } else {
    candidateChain = buildCandidateRouteChain(effectiveTarget, providerOf(effectiveTarget));
  }

  if (isAnthropic && (claudeOnly || countTokens || needsNativeClaude(req.body))) {
    candidateChain = candidateChain.filter((c) => c.providerId === 'claude');
    if (candidateChain.length === 0) {
      return sendProxyError(
        res,
        400,
        `'${requestedModel}' không có model Claude khả dụng. Yêu cầu này (gateway /anthropic, đếm token, tool hoặc ảnh) chỉ chạy được trên tài khoản Anthropic Claude.`,
        'invalid_request_error',
        outputFormat
      );
    }
  }

  let lastError = null;
  let sawBillingError = false;
  let requestHandled = false;
  const agentRole = inferAgentRole(
    flowRoute.flowStep ? `${flowRoute.flowStep} ${effectiveTarget}` : effectiveTarget
  );

  // Outer Loop: Cross-Provider Candidate Chain
  for (let cIdx = 0; cIdx < candidateChain.length; cIdx++) {
    const candidate = candidateChain[cIdx];
    const currentModel = candidate.model;
    const providerId = candidate.providerId;
    const activeAccounts = getActiveAccountsForProvider(providerId, currentModel);

    if (!activeAccounts || activeAccounts.length === 0) {
      // Don't let an unconfigured fallback hide the real error from an earlier candidate
      lastError = lastError || new Error(`No healthy active accounts configured for provider '${providerId}' (model: ${currentModel})`);
      continue;
    }

    // Inner Loop: Account Rotation for the current model
    for (let aIdx = 0; aIdx < activeAccounts.length; aIdx++) {
      const account = activeAccounts[aIdx];
      const accountIdentifier = account.email || account.name;
      if (res.destroyed) return;

      if (!countTokens) addActiveRequest(requestId, {
        provider: providerId,
        accountName: accountIdentifier,
        model: currentModel,
        requestedModel,
        agentRole
      });

      try {
        res.setHeader('X-AI-Router-Account', accountIdentifier);
        res.setHeader('X-AI-Router-Model', currentModel);
        res.setHeader('X-AI-Router-Provider', providerId);
        res.setHeader('X-AI-Router-Role', agentRole);
        res.setHeader('X-AI-Router-Strategy', comboStrategy);
        if (flowRoute.flowSlug) {
          res.setHeader('X-AI-Router-Flow', flowRoute.flowSlug);
        }
        if (flowRoute.flowStep) {
          res.setHeader('X-AI-Router-Step', flowRoute.flowStep);
        }
        res.setHeader(
          'Access-Control-Expose-Headers',
          'X-AI-Router-Account, X-AI-Router-Model, X-AI-Router-Provider, X-AI-Router-Role, X-AI-Router-Strategy, X-AI-Router-Flow, X-AI-Router-Step'
        );
      } catch (_) {}

      try {
        let tokenStats;
        if (isAnthropic && providerId === 'claude') {
          const rawBody = claudeOnly || countTokens
            ? req.body
            : withLegacyMessageDefaults(req.body, currentModel);
          const queryStart = req.originalUrl.indexOf('?');
          const query = queryStart === -1 ? '' : req.originalUrl.slice(queryStart);
          tokenStats = await callClaudeNative(account, currentModel, rawBody, res, {
            clientHeaders: req.headers,
            path: `${countTokens ? '/v1/messages/count_tokens' : '/v1/messages'}${query}`
          });
        } else {
          tokenStats = await dispatchToProvider(providerId, account, currentModel, body, res, { outputFormat });
        }

        removeActiveRequest(requestId);
        if (countTokens) return;
        recordAccountSuccess(account.id);

        const durationMs = Date.now() - startTime;
        setImmediate(() => {
          try {
            const { recordDiscoveredModel } = require('../services/modelDiscoveryService');
            recordDiscoveredModel(currentModel, providerId, 'proxy_sniffer', {
              isVerified: true,
              latencyMs: durationMs
            });
          } catch (_) {}
        });

        logUsage({
          provider: providerId,
          account_id: account.id,
          account_name: accountIdentifier,
          model: currentModel,
          requested_model: requestedModel,
          agent_role: agentRole,
          prompt_tokens: tokenStats.promptTokens,
          completion_tokens: tokenStats.completionTokens,
          duration_ms: durationMs,
          status: 'ok',
          flow_slug: flowRoute.flowSlug,
          flow_step: flowRoute.flowStep
        });

        requestHandled = true;
        return;
      } catch (err) {
        removeActiveRequest(requestId);
        // The user pressing Esc says nothing about the account
        if (err.code === CLIENT_ABORTED_CODE) return;
        console.warn(`[Universal Router] Candidate '${providerId}/${currentModel}' failed on account '${accountIdentifier}': ${err.message}`);

        const classified = classifyUpstreamError(err);
        // A request the client got wrong says nothing about the health of the account
        if (!classified.isNonRetriableClientError) recordAccountError(account.id, err.message);

        // Claude 429s are short burst limits: demoting the last account would block it for far longer than retry-after
        const keepLastClaude = providerId === 'claude' && aIdx === activeAccounts.length - 1;
        if (classified.isQuota && !countTokens && !keepLastClaude) {
          console.warn(`[Universal Router] Quota limit triggered on ${accountIdentifier}. Executing automated failover...`);
          handleQuotaExhausted(account.id, currentModel);
          if (providerId === 'gemini' && account.email) {
            try {
              const { markAccountExhausted } = require('../services/antigravityMitmService');
              markAccountExhausted(account.email, 15 * 60 * 1000, 'proxy_429');
            } catch (_) {}
          }
        }

        if (classified.isBilling) sawBillingError = true;
        // Demote only while a sibling remains, so the last account keeps reporting the billing reason
        if (classified.isBilling && !countTokens && aIdx < activeAccounts.length - 1) {
          handleQuotaExhausted(account.id, currentModel, CLAUDE_NO_CREDIT_MESSAGE);
        }

        lastError = err;
        lastError.accountName = account.name;

        if (res.headersSent) {
          return;
        }

        if (classified.isNonRetriableClientError) {
          if (err.upstream) return relayUpstreamError(res, err.upstream);
          return sendProxyError(
            res,
            classified.status || 400,
            err.message,
            'invalid_request_error',
            outputFormat
          );
        }

        if (classified.isContextLength || classified.isDeprecatedModel) {
          // Break inner account loop to cascade immediately to next model in chain
          break;
        }

        continue;
      }
    }

    console.warn(`[Universal Router] All accounts failed for '${providerId}' (${currentModel}), cascading to next candidate in chain...`);
  }

  if (!res.headersSent && !requestHandled) {
    if (lastError && classifyUpstreamError(lastError).isBilling) {
      return sendProxyError(res, 402, `${CLAUDE_NO_CREDIT_MESSAGE} (${lastError.message})`, 'billing_error', outputFormat);
    }
    // Claude Code reads a 401 as its own token being wrong, but here the account's key was refused
    if (lastError?.upstream?.status === 401) {
      return sendProxyError(
        res,
        502,
        `Tài khoản Claude "${lastError.accountName}" bị Anthropic từ chối (401): API key không hợp lệ hoặc đã bị thu hồi. Cập nhật key trong Router.`,
        'api_error',
        outputFormat
      );
    }
    // Claude Code acts on the real status, retry-after and error body
    if (lastError?.upstream) {
      return relayUpstreamError(res, lastError.upstream);
    }
    return sendProxyError(
      res,
      502,
      `${sawBillingError ? `${CLAUDE_NO_CREDIT_MESSAGE} ` : ''}All models and accounts in combo failed. Last error: ${lastError ? lastError.message : 'No accounts available'}`,
      'router_exhaustion_error',
      outputFormat
    );
  }
}

/**
 * Dry-run or live diagnostic test for a Combo without impacting production round-robin cursor
 */
async function runComboDiagnostics(combo, { mode = 'live', prompt, timeoutMs = 15000 } = {}) {
  const orderedModels = orderComboModels(combo, { advanceCursor: false });
  const chainAudit = orderedModels.map((modelId) => {
    const provider = detectProviderForModel(modelId);
    const accounts = getActiveAccountsForProvider(provider, modelId);
    return {
      model: modelId,
      provider,
      readyAccounts: accounts.length,
      sampleAccount: accounts[0] ? (accounts[0].email || accounts[0].name) : null,
      status: accounts.length > 0 ? 'ready' : 'unavailable'
    };
  });

  const firstReady = chainAudit.find((a) => a.readyAccounts > 0) || null;
  if (mode === 'dry-run' || !firstReady) {
    return {
      ok: Boolean(firstReady),
      mode: 'dry-run',
      comboName: combo.name,
      strategy: combo.strategy || 'fallback',
      selectedModel: firstReady ? firstReady.model : null,
      selectedProvider: firstReady ? firstReady.provider : null,
      selectedAccount: firstReady ? firstReady.sampleAccount : null,
      latencyMs: 0,
      replyPreview: '',
      attempts: [],
      chainAudit,
      error: firstReady ? null : 'Không có tài khoản khả dụng nào cho chuỗi model trong combo'
    };
  }

  const testBody = {
    messages: [{ role: 'user', content: prompt || 'Reply with OK only.' }],
    max_tokens: 16,
    temperature: 0,
    stream: false
  };

  const attempts = [];
  let lastError = null;

  for (const currentModel of orderedModels) {
    const providerId = detectProviderForModel(currentModel);
    const accounts = getActiveAccountsForProvider(providerId, currentModel);

    if (!accounts || accounts.length === 0) {
      attempts.push({
        model: currentModel,
        provider: providerId,
        account: null,
        ok: false,
        status: 0,
        latencyMs: 0,
        error: `Không có tài khoản sẵn sàng cho ${providerId}`
      });
      continue;
    }

    for (const account of accounts) {
      const accountIdentifier = account.email || account.name;
      const t0 = Date.now();
      try {
        const result = await dispatchToProvider(
          providerId,
          account,
          currentModel,
          testBody,
          null,
          { outputFormat: 'openai', timeoutMs, captureOnly: true }
        );
        const latencyMs = Date.now() - t0;
        attempts.push({
          model: currentModel,
          provider: providerId,
          account: accountIdentifier,
          ok: true,
          status: 200,
          latencyMs
        });
        return {
          ok: true,
          mode: 'live',
          comboName: combo.name,
          strategy: combo.strategy || 'fallback',
          selectedModel: currentModel,
          selectedProvider: providerId,
          selectedAccount: accountIdentifier,
          latencyMs,
          replyPreview: String(result?.replyText || 'OK').slice(0, 200),
          attempts,
          chainAudit
        };
      } catch (err) {
        const latencyMs = Date.now() - t0;
        const classified = classifyUpstreamError(err);
        lastError = err;
        attempts.push({
          model: currentModel,
          provider: providerId,
          account: accountIdentifier,
          ok: false,
          status: classified.status || 500,
          latencyMs,
          error: err.message
        });
        if (classified.isNonRetriableClientError || classified.isContextLength || classified.isDeprecatedModel) {
          break;
        }
      }
    }
  }

  return {
    ok: false,
    mode: 'live',
    comboName: combo.name,
    strategy: combo.strategy || 'fallback',
    selectedModel: null,
    selectedProvider: null,
    selectedAccount: null,
    latencyMs: 0,
    replyPreview: '',
    attempts,
    chainAudit,
    error: lastError ? lastError.message : 'Tất cả model và tài khoản trong combo đều thất bại'
  };
}

/**
 * POST /v1/chat/completions: OpenAI compatible chat completion
 */
router.post('/chat/completions', checkApiKey, (req, res) => {
  return handleInferenceRequest(req, res, 'openai');
});

/**
 * POST /v1/responses: OpenAI Responses API (native protocol for OpenAI Codex CLI/Desktop)
 */
router.post('/responses', checkApiKey, (req, res) => {
  return handleInferenceRequest(req, res, 'responses');
});

/**
 * POST /v1/messages: Anthropic Messages API (native protocol for Claude Code / Anthropic SDK)
 */
router.post('/messages', checkApiKey, (req, res) => {
  return handleInferenceRequest(req, res, 'anthropic');
});

router.post('/messages/count_tokens', checkApiKey, (req, res) => {
  return handleInferenceRequest(req, res, 'anthropic', { countTokens: true });
});

/**
 * Anthropic gateway for Claude Code (ANTHROPIC_BASE_URL=<router>/anthropic)
 */
const anthropicRouter = express.Router();

// Always authenticated, whatever requireApiKey says: these routes spend the user's Anthropic credit
anthropicRouter.use((req, res, next) => requireRouterKey(req, res, next, 'anthropic'));

anthropicRouter.post('/v1/messages', (req, res) => {
  return handleInferenceRequest(req, res, 'anthropic', { claudeOnly: true });
});

anthropicRouter.post('/v1/messages/count_tokens', (req, res) => {
  return handleInferenceRequest(req, res, 'anthropic', { claudeOnly: true, countTokens: true });
});

anthropicRouter.get('/v1/models', async (req, res) => {
  try {
    const data = await listCallableClaudeModels();
    res.json({ data, has_more: false, first_id: data[0]?.id || null, last_id: data.at(-1)?.id || null });
  } catch (err) {
    console.error('[Gateway] Failed to list Claude models:', err.message);
    sendProxyError(res, 500, 'Không lấy được danh sách model Claude.', 'api_error', 'anthropic');
  }
});

anthropicRouter.use((req, res) => {
  sendProxyError(res, 404, 'Endpoint not found', 'not_found_error', 'anthropic');
});

router.runComboDiagnostics = runComboDiagnostics;
router.resolveFlowRouting = resolveFlowRouting;
router.anthropicRouter = anthropicRouter;
router.checkApiKey = checkApiKey;

module.exports = router;
