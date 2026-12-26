/**
 * Routing rules that only apply to Anthropic-format requests.
 */
const { detectProviderForModel } = require('./providerService');
const { claudeAcceptsTemperature } = require('./upstreamAdapter');
const { listClaudeKeyAccounts, readProbedModels, isProbedUsable } = require('./claudeModelCatalogService');

/**
 * A model a Claude key has proven it can call goes to Claude, whatever its name suggests
 * (dated ids such as claude-sonnet-5-5-2026xxxx otherwise match the Gemini heuristics).
 */
function resolveAnthropicProvider(model) {
  const id = String(model || '');
  if (id.startsWith('claude/')) return 'claude';
  const verified = listClaudeKeyAccounts().some((account) =>
    readProbedModels(account).some((m) => m.modelId === id && isProbedUsable(m)));
  return verified ? 'claude' : detectProviderForModel(id);
}

// The non-Claude adapters forward text only and would silently drop these
function needsNativeClaude(body) {
  if (Array.isArray(body?.tools) && body.tools.length > 0) return true;
  return (Array.isArray(body?.messages) ? body.messages : []).some((msg) =>
    Array.isArray(msg?.content) &&
    msg.content.some((block) => ['tool_use', 'tool_result', 'image', 'document'].includes(block?.type)));
}

/**
 * Plain Anthropic clients of /v1/messages relied on the router supplying max_tokens and
 * dropping a temperature that newer models reject. The /anthropic gateway stays verbatim.
 */
function withLegacyMessageDefaults(body, model) {
  const next = { ...body };
  if (!next.max_tokens) next.max_tokens = 4096;
  if (next.temperature !== undefined && next.temperature !== 1 &&
      !claudeAcceptsTemperature(model.replace(/^claude\//, ''))) {
    delete next.temperature;
  }
  return next;
}

function relayUpstreamError(res, upstream) {
  res.writeHead(upstream.status, upstream.headers);
  res.end(upstream.body);
}

module.exports = {
  resolveAnthropicProvider,
  needsNativeClaude,
  withLegacyMessageDefaults,
  relayUpstreamError
};
