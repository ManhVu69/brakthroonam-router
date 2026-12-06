const https = require('https');
const http = require('http');
const dns = require('dns').promises;
const googleAuthService = require('./googleAuthService');
const { getDb } = require('../db');

const CLAUDE_OAUTH_CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';
const CLAUDE_TOKEN_URL = 'https://api.anthropic.com/v1/oauth/token';

const GOOGLE_ALIASES = {
  'gemini-3.8-flash': 'gemini-3-flash',
  'gemini-3.8-flash-medium': 'gemini-4-hydrogen-medium',
  'gemini-3.8-flash-high': 'gemini-4-hydrogen-high',
  'gemini-3.8-flash-low': 'gemini-4-hydrogen-low',
  'gemini-4-argon': 'gemini-4-neon-high',
  'claude-sonnet-4.6': 'claude-sonnet-5-5-high',
  'claude-sonnet-4-6': 'claude-sonnet-5-5-high',
  'claude-opus-4.6': 'claude-opus-5-5-high',
  'claude-opus-4-6-thinking': 'claude-opus-5-5-high',
  'gpt-oss-120b': 'gpt-oss-120b-medium'
};

/**
 * Detect short upstream stub responses masquerading as HTTP 200 OK when a model is retired/deprecated.
 */
function detectDeprecatedModelStub(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed || trimmed.length > 260) return null;
  const isDeprecated =
    /\bis no longer available\.?\s*(please\s+(switch|upgrade|use|migrate)|use\b)/i.test(trimmed) ||
    /\bhas been (deprecated|retired|removed|discontinued)\.?\s*(please\s+(switch|upgrade|use|migrate))?/i.test(trimmed);
  return isDeprecated ? trimmed : null;
}

let testOverrides = null;
function _setTestOverrides(overrides) {
  testOverrides = overrides || null;
}

// DNS Resolver with fallback to public DNS to bypass localhost hosts entries
const dnsResolver = new dns.Resolver();
dnsResolver.setServers(['8.8.8.8', '1.1.1.1']);
const resolvedGoogleIps = {};

async function resolveDirectHost(hostname) {
  if (hostname === 'cloudcode-pa.googleapis.com' || hostname === 'daily-cloudcode-pa.googleapis.com') {
    if (resolvedGoogleIps[hostname] && (Date.now() - resolvedGoogleIps[hostname].ts < 300000)) {
      return resolvedGoogleIps[hostname].ip;
    }
    try {
      const ips = await dnsResolver.resolve4(hostname);
      if (ips && ips.length > 0) {
        resolvedGoogleIps[hostname] = { ip: ips[0], ts: Date.now() };
        return ips[0];
      }
    } catch (_) {}
  }
  return hostname;
}

/**
 * Perform an HTTP/HTTPS request with connect/headers timeout and streaming support
 */
async function makeRequest(urlStr, options = {}, bodyData) {
  const effectiveUrl = testOverrides?.urlRewriter ? testOverrides.urlRewriter(urlStr) : urlStr;
  const url = new URL(effectiveUrl);
  const isHttps = url.protocol === 'https:';
  const client = isHttps ? https : http;
  const targetIp = testOverrides?.urlRewriter ? url.hostname : await resolveDirectHost(url.hostname);
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 30000;

  return new Promise((resolve, reject) => {
    const reqHeaders = { ...(options.headers || {}) };
    if (targetIp !== url.hostname) {
      reqHeaders['Host'] = url.hostname;
    }

    const reqOptions = {
      method: options.method || 'POST',
      hostname: targetIp,
      servername: url.hostname,
      port: url.port || (isHttps ? 443 : 80),
      path: url.pathname + url.search,
      headers: reqHeaders,
      rejectUnauthorized: false
    };

    let settled = false;
    const req = client.request(reqOptions, (res) => {
      // Clear timeout once upstream response headers arrive so long SSE streams never abort mid-stream
      req.setTimeout(0);
      if (!settled) {
        settled = true;
        resolve(res);
      }
    });

    req.setTimeout(timeoutMs, () => {
      if (!settled) {
        settled = true;
        const err = new Error(`Upstream request timed out after ${timeoutMs}ms`);
        err.code = 'ETIMEDOUT';
        err.status = 504;
        req.destroy(err);
        reject(err);
      }
    });

    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    if (bodyData) {
      req.write(typeof bodyData === 'string' ? bodyData : JSON.stringify(bodyData));
    }
    req.end();
  });
}

function normalizeCallOptions(options) {
  if (typeof options === 'boolean') {
    return { outputFormat: options ? 'responses' : 'openai', timeoutMs: undefined, captureOnly: false };
  }
  const opts = options && typeof options === 'object' ? options : {};
  return {
    outputFormat: opts.outputFormat || 'openai',
    timeoutMs: opts.timeoutMs,
    captureOnly: Boolean(opts.captureOnly)
  };
}

function extractTextFromContent(rawContent) {
  if (typeof rawContent === 'string') return rawContent;
  if (Array.isArray(rawContent)) {
    return rawContent
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part.text === 'string') return part.text;
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return rawContent === undefined || rawContent === null ? '' : JSON.stringify(rawContent);
}

/**
 * Convert OpenAI / normalized messages to Gemini contents format
 */
function openAiToGemini(body) {
  const contents = [];
  const systemParts = [];

  if (body.system) {
    const sysText = extractTextFromContent(body.system);
    if (sysText) systemParts.push(sysText);
  }

  const messages = body.messages || (Array.isArray(body.input) ? body.input : (body.input ? [{ role: 'user', content: body.input }] : []));

  for (const msg of messages) {
    const rawContent = msg.content !== undefined ? msg.content : (msg.text || '');
    const textContent = extractTextFromContent(rawContent);
    if (msg.role === 'system' || msg.role === 'developer') {
      if (textContent) systemParts.push(textContent);
    } else {
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: textContent }]
      });
    }
  }

  if (contents.length === 0) {
    const fallbackText = body.prompt || (typeof body.input === 'string' ? body.input : 'hello');
    contents.push({ role: 'user', parts: [{ text: fallbackText }] });
  }

  const geminiPayload = {
    contents,
    generationConfig: {
      temperature: body.temperature !== undefined ? body.temperature : 0.7,
      maxOutputTokens: body.max_tokens || body.max_completion_tokens || 8192
    }
  };

  if (systemParts.length > 0) {
    geminiPayload.systemInstruction = { parts: [{ text: systemParts.join('\n\n') }] };
  }

  return geminiPayload;
}

/**
 * Refresh OpenAI / Codex OAuth Access Token
 */
async function refreshOpenAIAccessToken(refreshToken) {
  if (!refreshToken) return null;
  try {
    const res = await fetch('https://auth.openai.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: 'app_EMoamEEZ73f0CkXaXp7hrann',
        refresh_token: refreshToken,
        grant_type: 'refresh_token'
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      accessToken: data.access_token,
      expiresAt: Date.now() + (data.expires_in * 1000)
    };
  } catch (err) {
    console.error('[TokenRefresh] Failed to refresh OpenAI token:', err.message);
    return null;
  }
}

/**
 * Refresh Anthropic Claude OAuth Access Token
 */
async function refreshClaudeAccessToken(refreshToken) {
  if (!refreshToken) return null;
  try {
    const res = await makeRequest(CLAUDE_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': 'claude-code/0.2.29'
      },
      timeoutMs: 15000
    }, {
      grant_type: 'refresh_token',
      client_id: CLAUDE_OAUTH_CLIENT_ID,
      refresh_token: refreshToken
    });

    if (res.statusCode < 200 || res.statusCode >= 300) return null;
    let raw = '';
    for await (const chunk of res) raw += chunk.toString();
    const data = JSON.parse(raw);
    if (!data.access_token) return null;
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || refreshToken,
      expiresAt: Date.now() + ((data.expires_in || 86400) * 1000)
    };
  } catch (err) {
    console.error('[TokenRefresh] Failed to refresh Claude token:', err.message);
    return null;
  }
}

/**
 * Ensure account OAuth token is valid, refreshing if needed
 */
async function resolveAccountToken(account) {
  if (account.auth_type === 'oauth') {
    let creds = {};
    try {
      creds = typeof account.credentials === 'string' ? JSON.parse(account.credentials) : (account.credentials || {});
    } catch (_) {}

    const isExpired = creds.expiresAt && Date.now() > (creds.expiresAt - 60000);
    if (isExpired && creds.refreshToken) {
      try {
        if (account.provider === 'codex') {
          const renewed = await refreshOpenAIAccessToken(creds.refreshToken);
          if (renewed) {
            creds.accessToken = renewed.accessToken;
            creds.expiresAt = renewed.expiresAt;
            const db = getDb();
            db.prepare("UPDATE provider_accounts SET credentials = ? WHERE id = ?").run(JSON.stringify(creds), account.id);
          }
        } else if (account.provider === 'claude') {
          const renewed = await refreshClaudeAccessToken(creds.refreshToken);
          if (renewed) {
            creds.accessToken = renewed.accessToken;
            creds.refreshToken = renewed.refreshToken;
            creds.expiresAt = renewed.expiresAt;
            const db = getDb();
            db.prepare("UPDATE provider_accounts SET credentials = ? WHERE id = ?").run(JSON.stringify(creds), account.id);
          }
        } else {
          const renewed = await googleAuthService.refreshAccessToken(creds.refreshToken);
          creds.accessToken = renewed.access_token;
          creds.expiresAt = Date.now() + (renewed.expires_in || 3600) * 1000;
          const db = getDb();
          db.prepare("UPDATE provider_accounts SET credentials = ? WHERE id = ?").run(JSON.stringify(creds), account.id);
        }
      } catch (rfErr) {
        console.error('[TokenRefresh] Error refreshing OAuth token:', rfErr.message);
      }
    }
    return { token: creds.accessToken, isOAuth: true, projectId: creds.projectId };
  }
  return { token: account.api_key, isOAuth: false };
}

function resolveGeminiUpstreamModel(cleanModel, isOAuth) {
  const { mapModelToProviderModel } = require('./providerService');
  let thinkingBudget = 0;
  let stripped = cleanModel;
  if (cleanModel.endsWith('-high')) {
    stripped = cleanModel.replace(/-high$/, '');
    thinkingBudget = 64000;
  } else if (cleanModel.endsWith('-medium')) {
    stripped = cleanModel.replace(/-medium$/, '');
    thinkingBudget = 32000;
  } else if (cleanModel.endsWith('-low')) {
    stripped = cleanModel.replace(/-low$/, '');
    thinkingBudget = 8000;
  }

  if (isOAuth) {
    // Preserve -high/-medium/-low variants for Antigravity OAuth endpoint instead of collapsing them
    const mapped = mapModelToProviderModel(cleanModel, 'gemini');
    const upstreamModel = GOOGLE_ALIASES[cleanModel] || GOOGLE_ALIASES[mapped] || mapped;
    return { upstreamModel, thinkingBudget };
  }

  const studioMapped = mapModelToProviderModel(stripped, 'gemini');
  return { upstreamModel: studioMapped, thinkingBudget };
}

function writeAnthropicSseStart(clientRes, msgId, model, promptTokens) {
  clientRes.write(`event: message_start\ndata: ${JSON.stringify({
    type: 'message_start',
    message: {
      id: msgId,
      type: 'message',
      role: 'assistant',
      model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: promptTokens, output_tokens: 0 }
    }
  })}\n\n`);
  clientRes.write(`event: content_block_start\ndata: ${JSON.stringify({
    type: 'content_block_start',
    index: 0,
    content_block: { type: 'text', text: '' }
  })}\n\n`);
}

function writeAnthropicSseDelta(clientRes, text) {
  if (!text) return;
  clientRes.write(`event: content_block_delta\ndata: ${JSON.stringify({
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'text_delta', text }
  })}\n\n`);
}

function writeAnthropicSseEnd(clientRes, completionTokens) {
  clientRes.write(`event: content_block_stop\ndata: ${JSON.stringify({
    type: 'content_block_stop',
    index: 0
  })}\n\n`);
  clientRes.write(`event: message_delta\ndata: ${JSON.stringify({
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: completionTokens }
  })}\n\n`);
  clientRes.write(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
}

function writeResponsesSseStart(clientRes, respId, msgItemId) {
  clientRes.write(`data: ${JSON.stringify({
    type: 'response.created',
    response: { id: respId, object: 'response', status: 'in_progress', output: [] }
  })}\n\n`);
  clientRes.write(`data: ${JSON.stringify({
    type: 'response.output_item.added',
    response_id: respId,
    output_index: 0,
    item: { id: msgItemId, type: 'message', status: 'in_progress', role: 'assistant', content: [] }
  })}\n\n`);
  clientRes.write(`data: ${JSON.stringify({
    type: 'response.content_part.added',
    response_id: respId,
    item_id: msgItemId,
    output_index: 0,
    content_index: 0,
    part: { type: 'output_text', text: '' }
  })}\n\n`);
}

function writeResponsesSseEnd(clientRes, respId, msgItemId, accumulatedText, promptTokens, completionTokens) {
  clientRes.write(`data: ${JSON.stringify({
    type: 'response.output_text.done',
    response_id: respId,
    item_id: msgItemId,
    output_index: 0,
    content_index: 0,
    text: accumulatedText
  })}\n\n`);
  clientRes.write(`data: ${JSON.stringify({
    type: 'response.content_part.done',
    response_id: respId,
    item_id: msgItemId,
    output_index: 0,
    content_index: 0,
    part: { type: 'output_text', text: accumulatedText }
  })}\n\n`);
  clientRes.write(`data: ${JSON.stringify({
    type: 'response.output_item.done',
    response_id: respId,
    output_index: 0,
    item: {
      id: msgItemId,
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text: accumulatedText }]
    }
  })}\n\n`);

  const doneResponse = {
    id: respId,
    object: 'response',
    status: 'completed',
    output: [{
      id: msgItemId,
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text: accumulatedText }]
    }],
    usage: {
      input_tokens: promptTokens,
      output_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens
    }
  };
  clientRes.write(`data: ${JSON.stringify({ type: 'response.completed', response: doneResponse })}\n\n`);
  clientRes.write(`data: ${JSON.stringify({ type: 'response.done', response: doneResponse })}\n\n`);
}

function sendNormalizedJsonResponse(clientRes, outputFormat, model, replyText, promptTokens, completionTokens) {
  if (outputFormat === 'anthropic') {
    clientRes.status(200).json({
      id: 'msg_' + Math.random().toString(36).substring(2, 12),
      type: 'message',
      role: 'assistant',
      model,
      content: [{ type: 'text', text: replyText }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: promptTokens, output_tokens: completionTokens }
    });
    return;
  }

  if (outputFormat === 'responses') {
    const respId = 'resp_' + Math.random().toString(36).substring(2, 12);
    const msgItemId = 'msg_' + Math.random().toString(36).substring(2, 12);
    clientRes.status(200).json({
      id: respId,
      object: 'response',
      status: 'completed',
      output: [{
        id: msgItemId,
        type: 'message',
        status: 'completed',
        role: 'assistant',
        content: [{ type: 'output_text', text: replyText }]
      }],
      usage: {
        input_tokens: promptTokens,
        output_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens
      }
    });
    return;
  }

  clientRes.status(200).json({
    id: 'chatcmpl-' + Date.now(),
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content: replyText },
      finish_reason: 'stop'
    }],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens
    }
  });
}

/**
 * Forward request to Google Gemini API (supports both API Key & Google OAuth)
 */
async function callGemini(account, model, body, clientRes, options = {}) {
  const { outputFormat, timeoutMs, captureOnly } = normalizeCallOptions(options);
  const isStream = !!body.stream && !captureOnly;
  const cleanModel = model.replace(/^ag\//, '').replace(/^gemini\//, '');

  const { token, isOAuth, projectId } = await resolveAccountToken(account);
  if (!token) {
    const err = new Error('Missing Gemini API key or OAuth access token');
    err.status = 401;
    throw err;
  }

  const { upstreamModel, thinkingBudget } = resolveGeminiUpstreamModel(cleanModel, isOAuth);

  let url;
  const headers = { 'Content-Type': 'application/json' };
  const geminiBody = openAiToGemini(body);
  if (thinkingBudget > 0) {
    geminiBody.generationConfig = geminiBody.generationConfig || {};
    geminiBody.generationConfig.thinkingConfig = { thinkingBudget };
  }

  let requestPayload;
  if (isOAuth) {
    const method = isStream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    url = `https://daily-cloudcode-pa.googleapis.com/v1internal:${method}`;
    headers['Authorization'] = `Bearer ${token}`;
    headers['User-Agent'] = 'antigravity/hub/2.24.0 win32/x64';
    headers['X-Client-Name'] = 'antigravity';
    headers['X-Client-Version'] = '2.24.0';

    requestPayload = {
      project: projectId || 'aicode-consumers',
      model: upstreamModel,
      request: geminiBody
    };
  } else {
    const method = isStream ? 'streamGenerateContent?alt=sse&key=' : 'generateContent?key=';
    url = `https://generativelanguage.googleapis.com/v1beta/models/${upstreamModel}:${method}${token}`;
    requestPayload = geminiBody;
  }

  const upstreamRes = await makeRequest(url, { method: 'POST', headers, timeoutMs }, requestPayload);

  let promptTokens = Math.ceil(JSON.stringify(body.messages || []).length / 4);
  let completionTokens = 0;

  if (upstreamRes.statusCode >= 400) {
    let errText = '';
    for await (const chunk of upstreamRes) errText += chunk.toString();
    const err = new Error(`Gemini upstream error ${upstreamRes.statusCode}: ${errText}`);
    err.status = upstreamRes.statusCode;
    throw err;
  }

  if (isStream) {
    let streamStarted = false;
    const respId = 'resp_' + Math.random().toString(36).substring(2, 12);
    const msgItemId = 'msg_' + Math.random().toString(36).substring(2, 12);
    let accumulatedText = '';

    const ensureStreamStarted = () => {
      if (streamStarted) return;
      streamStarted = true;
      clientRes.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive'
      });
      if (outputFormat === 'responses') {
        writeResponsesSseStart(clientRes, respId, msgItemId);
      } else if (outputFormat === 'anthropic') {
        writeAnthropicSseStart(clientRes, msgItemId, model, promptTokens);
      }
    };

    let sseBuffer = '';
    for await (const chunk of upstreamRes) {
      sseBuffer += chunk.toString();
      const lines = sseBuffer.split('\n');
      sseBuffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data: ')) continue;
        try {
          const rawData = JSON.parse(trimmed.substring(6));
          const data = rawData.response || rawData;
          if (data.usageMetadata) {
            promptTokens = data.usageMetadata.promptTokenCount || promptTokens;
            completionTokens = data.usageMetadata.candidatesTokenCount || completionTokens;
          }
          const parts = data.candidates?.[0]?.content?.parts || [];
          for (const part of parts) {
            const chunkText = part.text || '';
            if (!chunkText) continue;
            const isThought = !!part.thought;
            if (!isThought && !streamStarted) {
              const deprecatedNotice = detectDeprecatedModelStub(chunkText);
              if (deprecatedNotice) {
                const err = new Error(`Upstream model '${model}' deprecated: ${deprecatedNotice}`);
                err.status = 410;
                err.code = 'MODEL_DEPRECATED';
                throw err;
              }
            }
            if (!isThought || outputFormat === 'openai') {
              accumulatedText += chunkText;
            }
            if (outputFormat === 'responses') {
              if (!isThought) {
                ensureStreamStarted();
                clientRes.write(`data: ${JSON.stringify({
                  type: 'response.output_text.delta',
                  response_id: respId,
                  item_id: msgItemId,
                  output_index: 0,
                  content_index: 0,
                  delta: chunkText
                })}\n\n`);
              }
            } else if (outputFormat === 'anthropic') {
              if (!isThought) {
                ensureStreamStarted();
                writeAnthropicSseDelta(clientRes, chunkText);
              }
            } else {
              ensureStreamStarted();
              const openAiChunk = {
                id: 'chatcmpl-' + Date.now(),
                object: 'chat.completion.chunk',
                created: Math.floor(Date.now() / 1000),
                model,
                account: account.email || account.name,
                choices: [{
                  index: 0,
                  delta: isThought ? { reasoning_content: chunkText } : { content: chunkText },
                  finish_reason: null
                }]
              };
              clientRes.write(`data: ${JSON.stringify(openAiChunk)}\n\n`);
            }
          }
        } catch (err) {
          if (err?.code === 'MODEL_DEPRECATED') throw err;
        }
      }
    }

    ensureStreamStarted();
    if (outputFormat === 'responses') {
      writeResponsesSseEnd(clientRes, respId, msgItemId, accumulatedText, promptTokens, completionTokens);
      clientRes.write('data: [DONE]\n\n');
    } else if (outputFormat === 'anthropic') {
      writeAnthropicSseEnd(clientRes, completionTokens);
    } else {
      clientRes.write(`data: ${JSON.stringify({
        id: 'chatcmpl-' + Date.now(),
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens
        }
      })}\n\n`);
      clientRes.write('data: [DONE]\n\n');
    }
    clientRes.end();
    return { promptTokens, completionTokens, replyText: accumulatedText };
  }

  let fullResponse = '';
  for await (const chunk of upstreamRes) fullResponse += chunk.toString();
  const rawData = JSON.parse(fullResponse);
  const data = rawData.response || rawData;

  if (data.usageMetadata) {
    promptTokens = data.usageMetadata.promptTokenCount || promptTokens;
    completionTokens = data.usageMetadata.candidatesTokenCount || 0;
  }

  const replyText = data.candidates?.[0]?.content?.parts?.find((p) => !p.thought)?.text
    || data.candidates?.[0]?.content?.parts?.[0]?.text
    || '';

  const deprecatedNotice = detectDeprecatedModelStub(replyText);
  if (deprecatedNotice) {
    const err = new Error(`Upstream model '${model}' deprecated: ${deprecatedNotice}`);
    err.status = 410;
    err.code = 'MODEL_DEPRECATED';
    throw err;
  }

  if (captureOnly) {
    return { promptTokens, completionTokens, replyText };
  }

  sendNormalizedJsonResponse(clientRes, outputFormat, model, replyText, promptTokens, completionTokens);
  return { promptTokens, completionTokens, replyText };
}

/**
 * Forward request to OpenAI / Codex
 */
async function callOpenAiCompatible(account, model, body, clientRes, options = {}) {
  const { outputFormat, timeoutMs, captureOnly } = normalizeCallOptions(options);
  const baseUrl = account.base_url || 'https://api.openai.com/v1';
  const endpoint = outputFormat === 'responses' ? '/responses' : '/chat/completions';
  const url = `${baseUrl.replace(/\/+$/, '')}${endpoint}`;

  let apiKey = account.api_key;
  if (account.auth_type === 'oauth') {
    const resolved = await resolveAccountToken(account);
    apiKey = resolved.token;
  }
  if (!apiKey) {
    const err = new Error('Missing OpenAI/Codex API key or OAuth access token');
    err.status = 401;
    throw err;
  }

  const isStream = !!body.stream && !captureOnly;
  const cleanModel = model.replace(/^cx\//, '').replace(/^oc\//, '');
  const forwardBody = {
    ...body,
    model: cleanModel,
    stream: isStream
  };
  if (outputFormat === 'anthropic') {
    delete forwardBody.system;
    const msgs = [];
    if (body.system) {
      const sysText = extractTextFromContent(body.system);
      if (sysText) msgs.push({ role: 'system', content: sysText });
    }
    for (const m of (body.messages || [])) {
      msgs.push({ role: m.role, content: extractTextFromContent(m.content) });
    }
    forwardBody.messages = msgs;
  }

  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${apiKey}`
  };
  if (account.provider === 'codex') {
    headers['originator'] = 'codex_cli_rs';
    headers['User-Agent'] = 'codex_cli_rs/0.1.0';
  }

  const upstreamRes = await makeRequest(url, { method: 'POST', headers, timeoutMs }, forwardBody);

  let promptTokens = Math.ceil(JSON.stringify(body.messages || body.input || []).length / 4);
  let completionTokens = 0;

  if (upstreamRes.statusCode >= 400) {
    let errText = '';
    for await (const chunk of upstreamRes) errText += chunk.toString();
    const err = new Error(`OpenAI upstream error ${upstreamRes.statusCode}: ${errText}`);
    err.status = upstreamRes.statusCode;
    throw err;
  }

  if (isStream) {
    clientRes.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });

    const msgId = 'msg_' + Math.random().toString(36).substring(2, 12);
    if (outputFormat === 'anthropic') {
      writeAnthropicSseStart(clientRes, msgId, model, promptTokens);
    }

    let sseBuffer = '';
    let accumulatedText = '';
    for await (const chunk of upstreamRes) {
      const text = chunk.toString();
      if (outputFormat !== 'anthropic') {
        clientRes.write(text);
      }

      sseBuffer += text;
      const lines = sseBuffer.split('\n');
      sseBuffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data: ') || trimmed === 'data: [DONE]') continue;
        try {
          const parsed = JSON.parse(trimmed.substring(6));
          if (parsed.usage) {
            promptTokens = parsed.usage.prompt_tokens || parsed.usage.input_tokens || promptTokens;
            completionTokens = parsed.usage.completion_tokens || parsed.usage.output_tokens || completionTokens;
          }
          const deltaText = parsed.choices?.[0]?.delta?.content || (parsed.type === 'response.output_text.delta' ? parsed.delta : '');
          if (deltaText) {
            accumulatedText += deltaText;
            if (outputFormat === 'anthropic') {
              writeAnthropicSseDelta(clientRes, deltaText);
            }
          }
        } catch (_) {}
      }
    }

    if (outputFormat === 'anthropic') {
      writeAnthropicSseEnd(clientRes, completionTokens);
    }
    clientRes.end();
    return { promptTokens, completionTokens, replyText: accumulatedText };
  }

  let fullResponse = '';
  for await (const chunk of upstreamRes) fullResponse += chunk.toString();
  const data = JSON.parse(fullResponse);

  if (data.usage) {
    promptTokens = data.usage.prompt_tokens || data.usage.input_tokens || promptTokens;
    completionTokens = data.usage.completion_tokens || data.usage.output_tokens || 0;
  }

  const replyText = data.choices?.[0]?.message?.content
    || data.output_text
    || data.output?.[0]?.content?.[0]?.text
    || '';

  if (captureOnly) {
    return { promptTokens, completionTokens, replyText };
  }

  if (outputFormat === 'anthropic') {
    sendNormalizedJsonResponse(clientRes, 'anthropic', model, replyText, promptTokens, completionTokens);
  } else {
    clientRes.status(200).json(data);
  }
  return { promptTokens, completionTokens, replyText };
}

/**
 * Forward request to Anthropic Claude Messages API (supports both API Key & OAuth)
 */
async function callClaude(account, model, body, clientRes, options = {}) {
  const { outputFormat, timeoutMs, captureOnly } = normalizeCallOptions(options);
  const { token, isOAuth } = await resolveAccountToken(account);
  if (!token) {
    const err = new Error('Missing Claude API key or OAuth access token');
    err.status = 401;
    throw err;
  }

  const isStream = !!body.stream && !captureOnly;
  const cleanModel = model.replace(/^claude\//, '');

  const systemParts = [];
  if (body.system) {
    const sysText = extractTextFromContent(body.system);
    if (sysText) systemParts.push(sysText);
  }

  const messages = [];
  const rawMessages = body.messages || (Array.isArray(body.input) ? body.input : (body.input ? [{ role: 'user', content: body.input }] : []));
  for (const m of rawMessages) {
    const textContent = extractTextFromContent(m.content !== undefined ? m.content : m.text);
    if (m.role === 'system' || m.role === 'developer') {
      if (textContent) systemParts.push(textContent);
    } else {
      messages.push({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: textContent
      });
    }
  }

  const claudePayload = {
    model: cleanModel,
    messages,
    max_tokens: body.max_tokens || body.max_completion_tokens || 4096,
    temperature: body.temperature !== undefined ? body.temperature : 0.7,
    stream: isStream
  };
  if (systemParts.length > 0) {
    claudePayload.system = systemParts.join('\n\n');
  }

  const url = 'https://api.anthropic.com/v1/messages';
  const headers = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01'
  };
  if (isOAuth) {
    headers['Authorization'] = `Bearer ${token}`;
    headers['anthropic-beta'] = 'oauth-2025-04-20';
  } else {
    headers['x-api-key'] = token;
  }

  const upstreamRes = await makeRequest(url, { method: 'POST', headers, timeoutMs }, claudePayload);

  let promptTokens = Math.ceil(JSON.stringify(messages).length / 4);
  let completionTokens = 0;

  if (upstreamRes.statusCode >= 400) {
    let errText = '';
    for await (const chunk of upstreamRes) errText += chunk.toString();
    const err = new Error(`Claude upstream error ${upstreamRes.statusCode}: ${errText}`);
    err.status = upstreamRes.statusCode;
    throw err;
  }

  if (isStream) {
    clientRes.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });

    const respId = 'resp_' + Math.random().toString(36).substring(2, 12);
    const msgItemId = 'msg_' + Math.random().toString(36).substring(2, 12);
    let accumulatedText = '';

    if (outputFormat === 'responses') {
      writeResponsesSseStart(clientRes, respId, msgItemId);
    }

    let sseBuffer = '';
    for await (const chunk of upstreamRes) {
      const text = chunk.toString();
      if (outputFormat === 'anthropic') {
        clientRes.write(text);
      }

      sseBuffer += text;
      const lines = sseBuffer.split('\n');
      sseBuffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data: ')) continue;
        try {
          const data = JSON.parse(trimmed.substring(6));
          if (data.type === 'content_block_delta' && data.delta?.text) {
            accumulatedText += data.delta.text;
            if (outputFormat === 'responses') {
              clientRes.write(`data: ${JSON.stringify({
                type: 'response.output_text.delta',
                response_id: respId,
                item_id: msgItemId,
                output_index: 0,
                content_index: 0,
                delta: data.delta.text
              })}\n\n`);
            } else if (outputFormat === 'openai') {
              clientRes.write(`data: ${JSON.stringify({
                id: 'chatcmpl-' + Date.now(),
                object: 'chat.completion.chunk',
                created: Math.floor(Date.now() / 1000),
                model,
                choices: [{ index: 0, delta: { content: data.delta.text }, finish_reason: null }]
              })}\n\n`);
            }
          }
          if (data.type === 'message_delta' && data.usage) {
            completionTokens = data.usage.output_tokens || completionTokens;
          }
          if (data.type === 'message_start' && data.message?.usage) {
            promptTokens = data.message.usage.input_tokens || promptTokens;
          }
        } catch (_) {}
      }
    }

    if (outputFormat === 'responses') {
      writeResponsesSseEnd(clientRes, respId, msgItemId, accumulatedText, promptTokens, completionTokens);
      clientRes.write('data: [DONE]\n\n');
    } else if (outputFormat === 'openai') {
      clientRes.write(`data: ${JSON.stringify({
        id: 'chatcmpl-' + Date.now(),
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens
        }
      })}\n\n`);
      clientRes.write('data: [DONE]\n\n');
    }
    clientRes.end();
    return { promptTokens, completionTokens, replyText: accumulatedText };
  }

  let fullResponse = '';
  for await (const chunk of upstreamRes) fullResponse += chunk.toString();
  const data = JSON.parse(fullResponse);

  if (data.usage) {
    promptTokens = data.usage.input_tokens || promptTokens;
    completionTokens = data.usage.output_tokens || 0;
  }

  const replyText = Array.isArray(data.content)
    ? data.content.map((c) => c.text || '').join('')
    : (data.content?.[0]?.text || '');

  if (captureOnly) {
    return { promptTokens, completionTokens, replyText };
  }

  if (outputFormat === 'anthropic') {
    clientRes.status(200).json(data);
  } else {
    sendNormalizedJsonResponse(clientRes, outputFormat, model, replyText, promptTokens, completionTokens);
  }
  return { promptTokens, completionTokens, replyText };
}

module.exports = {
  makeRequest,
  resolveAccountToken,
  resolveGeminiUpstreamModel,
  detectDeprecatedModelStub,
  callGemini,
  callOpenAiCompatible,
  callClaude,
  _setTestOverrides
};
