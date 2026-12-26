#!/usr/bin/env node
/**
 * Local stdio MCP server that exposes the router's models to the Claude app as tools.
 * stdout carries JSON-RPC only; diagnostics go to stderr.
 */
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod';

// Any stray console.log from a dependency would corrupt the protocol stream
console.log = console.info = console.debug = console.error;

const BASE_URL = (process.env.AI_ROUTER_URL || 'http://127.0.0.1:20129').replace(/\/+$/, '');
const API_KEY = process.env.AI_ROUTER_KEY || '';
const TIMEOUT_MS = Number(process.env.AI_ROUTER_TIMEOUT_MS) > 0 ? Number(process.env.AI_ROUTER_TIMEOUT_MS) : 180000;
const DEFAULT_MAX_TOKENS = 4096;
const MAX_REPLY_CHARS = 100000;

const redact = (value) => (API_KEY ? String(value).split(API_KEY).join('***') : String(value));
const textResult = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError && { isError: true }) });

/** Error whose message is already written for the end user. */
class RouterError extends Error {}

function describeFailure(err) {
  if (err instanceof RouterError) return err.message;
  if (err?.name === 'AbortError') return 'Yêu cầu đã bị hủy.';
  if (err?.name === 'TimeoutError') {
    return `Router không trả lời sau ${Math.round(TIMEOUT_MS / 1000)} giây. Hãy thử lại, chọn model khác hoặc rút ngắn prompt.`;
  }
  const code = err?.cause?.code || err?.cause?.errors?.[0]?.code || err?.code;
  if (code === 'ECONNREFUSED') {
    return `Router chưa chạy tại ${BASE_URL}. Hãy khởi động Brakthroonam Router (npm start) rồi thử lại.`;
  }
  return `Không kết nối được Router tại ${BASE_URL}${code ? ` (${code})` : ''}. Hãy kiểm tra Router đang chạy.`;
}

async function callRouter(pathname, init = {}) {
  const response = await fetch(`${BASE_URL}${pathname}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(API_KEY && { Authorization: `Bearer ${API_KEY}` })
    },
    // Stop the upstream call too when the Claude app cancels the tool call
    signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS)
  });
  const raw = await response.text();
  let data = null;
  try { data = JSON.parse(raw); } catch (_) {}
  if (!response.ok) {
    const detail = data?.error?.message || (typeof data?.error === 'string' ? data.error : '') || raw.slice(0, 500);
    throw new RouterError(redact(`Router trả lỗi HTTP ${response.status}: ${detail || 'không có nội dung'}`));
  }
  if (!data) throw new RouterError('Router trả về dữ liệu không phải JSON.');
  return { data, headers: response.headers };
}

function formatModelList(models) {
  const groups = new Map();
  for (const model of models) {
    if (!model || typeof model.id !== 'string') continue;
    const owner = model.owned_by || 'khác';
    if (!groups.has(owner)) groups.set(owner, []);
    groups.get(owner).push(model);
  }
  const rank = (owner) => (owner === 'ai-router-combo' ? 0 : 1);
  return [...groups.keys()]
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((owner) => {
      const lines = groups.get(owner).map((m) => {
        const note = String(m.description || (m.name !== m.id && m.name) || '').slice(0, 160);
        return note ? `- ${m.id}: ${note}` : `- ${m.id}`;
      });
      return `[${owner === 'ai-router-combo' ? 'combos' : owner}]\n${lines.join('\n')}`;
    })
    .join('\n\n');
}

async function listModels() {
  try {
    const { data } = await callRouter('/v1/models');
    if (!Array.isArray(data.data)) throw new RouterError('Router trả về danh sách model không hợp lệ.');
    return textResult(formatModelList(data.data) || 'Router chưa có model nào.');
  } catch (err) {
    return textResult(describeFailure(err), true);
  }
}

async function askModel({ model, prompt, system, max_tokens: maxTokens = DEFAULT_MAX_TOKENS }, extra) {
  try {
    const messages = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }];
    const { data, headers } = await callRouter('/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ model, messages, max_tokens: maxTokens, stream: false }),
      signal: extra?.signal
    });
    const reply = data.choices?.[0]?.message?.content;
    if (typeof reply !== 'string' || !reply) {
      throw new RouterError(`Model '${model}' trả về nội dung rỗng. Hãy thử tăng max_tokens hoặc chọn model khác.`);
    }
    const used = headers.get('x-ai-router-model') || data.model || model;
    // Account email is not appended: tool output goes into the Claude conversation
    const text = reply.length > MAX_REPLY_CHARS
      ? `${reply.slice(0, MAX_REPLY_CHARS)}\n\n[đã cắt bớt, câu trả lời dài ${reply.length} ký tự]`
      : reply;
    return textResult(`${text}\n\n[model: ${used}]`);
  } catch (err) {
    return textResult(describeFailure(err), true);
  }
}

function createServer() {
  const server = new McpServer({ name: 'brakthroonam-router', version: '1.0.0' });

  server.registerTool('list_models', {
    title: 'List router models',
    description: 'List the models and combos (Gemini via Antigravity, Codex, combos) available on the user\'s local AI router. ' +
      'Call this before ask_model when you do not know the exact model id, or when the user asks which router models exist.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true }
  }, listModels);

  server.registerTool('ask_model', {
    title: 'Ask a router model',
    description: 'Send a prompt to another AI model (Gemini, Codex or a combo) through the user\'s local router and return its reply. ' +
      'Use it to get a second opinion, to delegate large-context work, or whenever the user asks for a specific router model. ' +
      'The model sees only what you put in prompt and system, so include all needed context. ' +
      'Slow models can take over a minute; prefer fast models or combos for quick questions.',
    inputSchema: z.object({
      model: z.string().min(1).describe('Model id or combo name, e.g. "combo-code" or "gemini-4-hydrogen-high"'),
      prompt: z.string().min(1).describe('Full self-contained request for the model'),
      system: z.string().optional().describe('Optional system instruction'),
      max_tokens: z.number().int().positive().max(65536).optional().describe(`Maximum reply tokens (default ${DEFAULT_MAX_TOKENS})`)
    })
  }, askModel);

  return server;
}

serveStdio(createServer, { onerror: (err) => console.error(`[mcp] ${redact(err.message)}`) });
