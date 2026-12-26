/**
 * Native Anthropic passthrough. Claude Code depends on tools, images, thinking, prompt
 * caching and beta headers, so the request and response are relayed as-is instead of
 * being rebuilt from extracted text.
 */
const { StringDecoder } = require('string_decoder');
const { once } = require('events');
const { makeRequest, resolveAccountToken } = require('./upstreamAdapter');
const { CLAUDE_API_BASE, ANTHROPIC_VERSION } = require('./claudeAuthService');

// Long non-streaming thinking requests send no response headers until generation ends
const HEADER_TIMEOUT_MS = 600000;
const RELAY_HEADERS = ['content-type', 'request-id', 'retry-after', 'x-should-retry'];
const CLIENT_ABORTED_CODE = 'CLIENT_ABORTED';

function createClientAbortedError() {
  const err = new Error('Client closed the connection');
  err.code = CLIENT_ABORTED_CODE;
  return err;
}

// Client credentials are never copied; oauth-* betas only apply to OAuth tokens, which are not used
function buildUpstreamHeaders(clientHeaders, apiKey) {
  const headers = {
    'content-type': 'application/json',
    'anthropic-version': clientHeaders['anthropic-version'] || ANTHROPIC_VERSION,
    'x-api-key': apiKey
  };
  const beta = String(clientHeaders['anthropic-beta'] || '');
  if (beta) {
    const all = beta.split(',');
    const kept = all.filter((value) => !/^\s*oauth-/i.test(value));
    if (kept.length === all.length) headers['anthropic-beta'] = beta;
    else if (kept.length) headers['anthropic-beta'] = kept.map((v) => v.trim()).join(',');
  }
  return headers;
}

function pickRelayHeaders(upstreamHeaders) {
  const picked = {};
  for (const [name, value] of Object.entries(upstreamHeaders)) {
    if (RELAY_HEADERS.includes(name) || name.startsWith('anthropic-ratelimit-')) picked[name] = value;
  }
  return picked;
}

/** Reads token usage from a copy of the stream; the relayed bytes are never touched. */
function createUsageCollector(isSse) {
  const decoder = new StringDecoder('utf8'); // a chunk can end inside a multi-byte character
  const usage = {};
  let pending = '';

  const merge = (next) => {
    for (const [key, value] of Object.entries(next || {})) {
      if (typeof value === 'number') usage[key] = value;
    }
  };
  const readLine = (line) => {
    if (!line.startsWith('data:') || !line.includes('"usage"')) return;
    try {
      const event = JSON.parse(line.slice(5));
      merge(event.message?.usage);
      merge(event.usage);
    } catch (_) {} // usage is statistics only; a malformed event must not break the relay
  };

  return {
    push(chunk) {
      pending += decoder.write(chunk);
      if (!isSse) return;
      const lines = pending.split('\n');
      pending = lines.pop();
      lines.forEach(readLine);
    },
    totals() {
      pending += decoder.end();
      if (isSse) readLine(pending);
      else {
        try { merge(JSON.parse(pending).usage); } catch (_) {}
      }
      return {
        promptTokens: (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0),
        completionTokens: usage.output_tokens || 0
      };
    }
  };
}

async function readUpstreamError(upstreamRes) {
  const chunks = [];
  for await (const chunk of upstreamRes) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const status = upstreamRes.statusCode;
  const err = new Error(`Claude upstream error ${status}: ${body.toString('utf8')}`);
  err.status = status;
  err.upstream = { status, headers: pickRelayHeaders(upstreamRes.headers), body };
  return err;
}

/**
 * Send the client's body to Anthropic with only the model replaced.
 * Upstream errors are thrown before anything is written so the caller can rotate accounts.
 */
async function callClaudeNative(account, model, rawBody, clientRes, options = {}) {
  const { clientHeaders = {}, path = '/v1/messages', timeoutMs = HEADER_TIMEOUT_MS } = options;
  const { token } = await resolveAccountToken(account);
  if (!token) {
    const err = new Error('Missing Anthropic API key for Claude account');
    err.status = 401;
    throw err;
  }
  if (clientRes.destroyed) throw createClientAbortedError();

  const payload = JSON.stringify({ ...rawBody, model: model.replace(/^claude\//, '') });
  const headers = buildUpstreamHeaders(clientHeaders, token);
  headers['content-length'] = Buffer.byteLength(payload);

  const controller = new AbortController();
  let upstreamBroke = false;
  const onClientClose = () => {
    if (!upstreamBroke && !clientRes.writableFinished) controller.abort();
  };
  clientRes.on('close', onClientClose);

  try {
    const upstreamRes = await makeRequest(
      `${CLAUDE_API_BASE}${path}`,
      { method: 'POST', headers, timeoutMs, rejectUnauthorized: true, signal: controller.signal },
      payload
    );
    if (upstreamRes.statusCode >= 400) throw await readUpstreamError(upstreamRes);

    const collector = createUsageCollector(/event-stream/i.test(upstreamRes.headers['content-type'] || ''));
    clientRes.writeHead(upstreamRes.statusCode, pickRelayHeaders(upstreamRes.headers));
    clientRes.flushHeaders();
    try {
      for await (const chunk of upstreamRes) {
        collector.push(chunk);
        if (!clientRes.write(chunk)) await once(clientRes, 'drain', { signal: controller.signal });
      }
      if (!upstreamRes.complete) throw new Error('Upstream closed the response early');
    } catch (err) {
      // A clean end would make a truncated answer look complete
      if (!controller.signal.aborted) {
        upstreamBroke = true;
        clientRes.destroy();
      }
      throw err;
    }
    clientRes.end();
    return collector.totals();
  } catch (err) {
    if (controller.signal.aborted) throw createClientAbortedError();
    throw err;
  } finally {
    clientRes.removeListener('close', onClientClose);
  }
}

module.exports = { callClaudeNative, CLIENT_ABORTED_CODE };
