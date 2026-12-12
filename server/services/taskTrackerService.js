const fs = require('fs');
const path = require('path');
const os = require('os');
const { resolveFlowCommand } = require('./workflowService');
const { getComboByName, ROLE_COMBO_MAP } = require('./comboService');
const { loadRoles } = require('./skillSyncService');

const CACHE_MAX_ENTRIES = 200;
const subagentFlagCache = new Map();
const sessionParseCache = new Map();

/**
 * Resolve Antigravity home directory (supports AI_ROUTER_HOME_DIR for isolated tests).
 */
function getAntigravityBaseDir() {
  return path.join(process.env.AI_ROUTER_HOME_DIR || os.homedir(), '.gemini', 'antigravity');
}

/**
 * Clear in-memory transcript & subagent caches.
 */
function clearSessionCache() {
  subagentFlagCache.clear();
  sessionParseCache.clear();
}

/**
 * Resolve the primary model configured for a combo (SQLite combos -> agent roles -> fallback).
 * Never echoes the combo name itself as the model ID.
 */
function resolveModelForCombo(comboName, fallbackModel = '') {
  const cleanCombo = String(comboName || '').trim();
  const cleanFallback = String(fallbackModel || '').trim();
  if (!cleanCombo) return cleanFallback;

  try {
    const combo = getComboByName(cleanCombo);
    if (combo && Array.isArray(combo.models) && combo.models.length > 0) {
      const primary = String(combo.models[0] || '').trim();
      if (primary && primary.toLowerCase() !== cleanCombo.toLowerCase()) {
        return primary;
      }
    }
  } catch {}

  const mapping = ROLE_COMBO_MAP && ROLE_COMBO_MAP[cleanCombo];
  if (mapping) {
    try {
      const roles = loadRoles();
      if (roles && typeof roles === 'object') {
        for (const roleKey of mapping.roleKeys || []) {
          const roleModel = String(roles[roleKey]?.primaryModel || '').trim();
          if (roleModel && roleModel.toLowerCase() !== cleanCombo.toLowerCase()) {
            return roleModel;
          }
        }
        if (mapping.policyField) {
          const policyModel = String(roles.pipelinePolicy?.[mapping.policyField] || '').trim();
          if (policyModel && policyModel.toLowerCase() !== cleanCombo.toLowerCase()) {
            return policyModel;
          }
        }
      }
    } catch {}
  }

  if (cleanFallback && cleanFallback.toLowerCase() !== cleanCombo.toLowerCase()) {
    return cleanFallback;
  }
  return '';
}

/**
 * Mask sensitive tokens, passwords, JWTs, and API keys before exposing telemetry.
 */
function maskSecrets(str) {
  if (typeof str !== 'string') return str;
  return str
    .replace(/(AIza[0-9A-Za-z\-_]{35})/g, 'AIza****[PROTECTED]')
    .replace(/(sk-(?:proj-|ant-)?[a-zA-Z0-9_\-]{20,})/g, 'sk-****[PROTECTED]')
    .replace(/((?:ghp|gho|ghu|ghs|ghr)_[a-zA-Z0-9]{20,})/g, 'gh_****[PROTECTED]')
    .replace(/(AKIA[0-9A-Z]{16})/g, 'AKIA****[PROTECTED]')
    .replace(/(bearer\s+)[a-zA-Z0-9_\-\.]{20,}/gi, '$1****[TOKEN]')
    .replace(/\beyJ[a-zA-Z0-9_\-]{10,}\.eyJ[a-zA-Z0-9_\-]{10,}\.[a-zA-Z0-9_\-]{10,}\b/g, 'jwt****[PROTECTED]')
    .replace(/((?:api[_-]?key|token|secret|password)\s*[=:]\s*["']?)([^\s"'&;,]{8,})/gi, '$1****[PROTECTED]');
}

/**
 * Clean tool args from stringified JSON if needed.
 */
function cleanArgValue(val) {
  if (typeof val !== 'string') return val;
  try {
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith('{') && val.endsWith('}')) || (val.startsWith('[') && val.endsWith(']'))) {
      return JSON.parse(val);
    }
  } catch {}
  return val;
}

/**
 * Format timestamp (ISO string or ms epoch) into HH:mm:ss local time string.
 */
function formatTimeLabel(isoOrMs) {
  if (!isoOrMs) return '';
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/**
 * High-speed reverse tail reader for jsonl files (reads only last maxBytes).
 */
function readTailJsonlLines(filePath, maxLines = 150, maxBytes = 256 * 1024) {
  if (!fs.existsSync(filePath)) return [];

  let fd = null;
  try {
    const stat = fs.statSync(filePath);
    const fileSize = stat.size;
    if (fileSize === 0) return [];

    const bytesToRead = Math.min(fileSize, maxBytes);
    const buffer = Buffer.alloc(bytesToRead);
    const startPosition = fileSize - bytesToRead;

    fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buffer, 0, bytesToRead, startPosition);
    fs.closeSync(fd);
    fd = null;

    const content = buffer.toString('utf8');
    const rawLines = content.split('\n');
    const lines = startPosition > 0 ? rawLines.slice(1) : rawLines;
    return lines.map((l) => l.trim()).filter(Boolean).slice(-maxLines);
  } catch {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    return [];
  }
}

/**
 * Check whether a conversation is an internal subagent session (cached once transcript exists).
 */
function isSubagentConversation(baseDir, convId) {
  const cacheKey = `${baseDir}::${convId}`;
  if (subagentFlagCache.has(cacheKey)) {
    return subagentFlagCache.get(cacheKey);
  }

  try {
    const transFile = path.join(baseDir, 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');
    if (!fs.existsSync(transFile)) return false;

    const fd = fs.openSync(transFile, 'r');
    const buf = Buffer.alloc(512);
    const bytesRead = fs.readSync(fd, buf, 0, 512, 0);
    fs.closeSync(fd);

    const chunk = buf.toString('utf8', 0, bytesRead);
    const isSub = chunk.includes('"source":"SYSTEM"') && chunk.includes('sender=');
    if (subagentFlagCache.size >= CACHE_MAX_ENTRIES) {
      subagentFlagCache.clear();
    }
    subagentFlagCache.set(cacheKey, isSub);
    return isSub;
  } catch {
    return false;
  }
}

/**
 * Extract /flow command metadata (either registered flow or ad-hoc chain) if prompt invokes /flow.
 */
function detectFlowMeta(prompt = '') {
  if (!prompt) return null;
  const flowMatch = String(prompt).match(/(?:^|\s)([/#]flow(?=$|[\s:])[^\r\n]*)/i);
  if (!flowMatch) return null;
  const normalizedCmd = flowMatch[1].replace(/^#flow\b/i, '/flow').trim();
  const resolved = resolveFlowCommand(normalizedCmd);
  return resolved;
}

/**
 * Detect command type (/flow ..., /todo, /fix, /ask, /planning) from a user prompt.
 */
function detectCommandType(prompt = '') {
  if (!prompt) return '/todo';
  const flowMeta = detectFlowMeta(prompt);
  if (flowMeta && flowMeta.matched) {
    return flowMeta.commandType || '/flow';
  }
  if (/\/(fix)\b|#(fix)\b/i.test(prompt)) return '/fix';
  if (/\/(ask)\b|#(ask)\b/i.test(prompt)) return '/ask';
  if (/\/(planning|plan)\b|#(planning|plan)\b/i.test(prompt)) return '/planning';
  if (/\/(todo)\b|#(todo)\b/i.test(prompt)) return '/todo';
  return '/todo';
}

/**
 * Strip command markers for display title.
 */
function cleanPromptTitle(prompt = '', commandType = '/todo', flowMeta = null) {
  if (flowMeta && flowMeta.matched) {
    if (flowMeta.promptRemainder) return flowMeta.promptRemainder;
    if (flowMeta.flowName) return flowMeta.flowName;
  }

  const cleaned = String(prompt || '')
    .replace(/\/(todo|ask|fix|plan|planning|review|flow)\b/gi, '')
    .replace(/#(todo|ask|fix|plan|planning|review|flow)\b/gi, '')
    .trim();

  if (cleaned) return cleaned;
  if (commandType === '/fix') return 'Sửa lỗi theo nguyên nhân gốc';
  if (commandType === '/ask') return 'Tư vấn kỹ thuật & kiến trúc';
  if (commandType === '/planning') return 'Thiết kế kiến trúc & kế hoạch';
  return 'Thực thi chu trình /todo';
}

/**
 * Parse and cache transcript tail by (mtimeMs, size) to avoid redundant sync disk reads on poll.
 */
function parseTranscriptTailCached(transFile) {
  if (!fs.existsSync(transFile)) return null;

  try {
    const stat = fs.statSync(transFile);
    const cached = sessionParseCache.get(transFile);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached;
    }

    const lines = readTailJsonlLines(transFile, 150);
    if (!lines || lines.length === 0) return null;

    const parsedSteps = [];
    for (const line of lines) {
      try {
        parsedSteps.push(JSON.parse(line));
      } catch {}
    }
    if (parsedSteps.length === 0) return null;

    const lastStepObj = parsedSteps[parsedSteps.length - 1] || null;
    const isTerminalReply = Boolean(
      lastStepObj &&
      lastStepObj.type === 'PLANNER_RESPONSE' &&
      (!lastStepObj.tool_calls || lastStepObj.tool_calls.length === 0)
    );

    let lastUserPrompt = '';
    let lastUserPromptStepIndex = -1;
    let lastUserPromptTime = null;
    for (let i = parsedSteps.length - 1; i >= 0; i--) {
      const s = parsedSteps[i];
      if ((s.type === 'USER_INPUT' || s.source === 'USER_EXPLICIT') && s.source !== 'MODEL') {
        const raw = s.content || '';
        const match = raw.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
        lastUserPrompt = match ? match[1].trim() : raw.trim();
        lastUserPromptStepIndex = s.step_index != null ? s.step_index : i;
        lastUserPromptTime = s.created_at || null;
        break;
      }
    }

    const flowMeta = detectFlowMeta(lastUserPrompt);
    const commandType = flowMeta && flowMeta.matched
      ? (flowMeta.commandType || '/flow')
      : detectCommandType(lastUserPrompt);
    const cleanTitle = cleanPromptTitle(lastUserPrompt, commandType, flowMeta);

    const currentTurnToolCalls = [];
    const allRecentToolCalls = [];
    const rawStepsAfterPrompt = [];

    for (let i = 0; i < parsedSteps.length; i++) {
      const s = parsedSteps[i];
      const stepIdx = s.step_index != null ? s.step_index : i;
      if (lastUserPromptStepIndex === -1 || stepIdx >= lastUserPromptStepIndex) {
        rawStepsAfterPrompt.push(s);
      }

      if (Array.isArray(s.tool_calls) && s.tool_calls.length > 0) {
        for (const tc of s.tool_calls) {
          const formatted = {
            stepIndex: stepIdx,
            createdAt: s.created_at || null,
            name: tc.name || '',
            args: tc.args || tc.parameters || {}
          };
          allRecentToolCalls.push(formatted);
          if (lastUserPromptStepIndex === -1 || stepIdx >= lastUserPromptStepIndex) {
            currentTurnToolCalls.push(formatted);
          }
        }
      }
    }

    const result = {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      lines,
      lastStepObj,
      lastUserPrompt,
      lastUserPromptStepIndex,
      lastUserPromptTime,
      commandType,
      cleanTitle,
      isTerminalReply,
      currentTurnToolCalls,
      allRecentToolCalls,
      rawStepsAfterPrompt
    };

    if (sessionParseCache.size >= CACHE_MAX_ENTRIES) {
      sessionParseCache.clear();
    }
    sessionParseCache.set(transFile, result);
    return result;
  } catch {
    return null;
  }
}

/**
 * Fast discovery of the most recently active root Antigravity conversation.
 */
function getActiveAntigravityConversationId() {
  const baseDir = getAntigravityBaseDir();
  const convDir = path.join(baseDir, 'conversations');

  let activeId = null;
  let newestMtime = 0;

  if (fs.existsSync(convDir)) {
    try {
      const files = fs.readdirSync(convDir);
      for (const f of files) {
        if (f.endsWith('.db') || f.endsWith('.db-wal')) {
          try {
            const candId = f.replace(/\.db(-wal)?$/, '');
            if (isSubagentConversation(baseDir, candId)) continue;
            const stat = fs.statSync(path.join(convDir, f));
            if (stat.mtimeMs > newestMtime) {
              newestMtime = stat.mtimeMs;
              activeId = candId;
            }
          } catch {}
        }
      }
    } catch {}
  }

  if (!activeId) {
    const brainDir = path.join(baseDir, 'brain');
    if (fs.existsSync(brainDir)) {
      try {
        const dirs = fs.readdirSync(brainDir);
        for (const d of dirs) {
          if (isSubagentConversation(baseDir, d)) continue;
          const transPath = path.join(brainDir, d, '.system_generated', 'logs', 'transcript.jsonl');
          if (fs.existsSync(transPath)) {
            try {
              const stat = fs.statSync(transPath);
              if (stat.mtimeMs > newestMtime) {
                newestMtime = stat.mtimeMs;
                activeId = d;
              }
            } catch {}
          }
        }
      } catch {}
    }
  }

  return { conversationId: activeId, lastModified: newestMtime };
}

/**
 * Strict tool classifiers (no false positives from plan artifacts or exploratory reads).
 */
function isBuildOrTestCommand(cmdStr = '') {
  return /\b(build|compile|test|lint|oxlint|eslint|check|vitest|jest|tsc|pytest|cargo\s+test|go\s+test)\b|tests[\\\/]/i.test(String(cmdStr || ''));
}

function isPlanArtifactPath(filePath = '') {
  const p = String(filePath || '').trim();
  if (!p) return false;
  const inBrain = /[\\\/]\.gemini[\\\/]antigravity[\\\/]brain[\\\/]/i.test(p);
  const inPlansMd = /[\\\/]plans[\\\/].+\.md$/i.test(p);
  return inBrain || inPlansMd;
}

function isCodeEditTool(tc) {
  if (!tc) return false;
  if (tc.name === 'edit_file') return true;
  if (tc.name === 'write_file') {
    const rawPath = cleanArgValue(tc.args?.Path) || '';
    return !isPlanArtifactPath(rawPath);
  }
  return false;
}

function isReviewTool(tc) {
  if (!tc || !tc.name) return false;
  if (tc.name.includes('browser') || tc.name.includes('webview')) return true;
  if (tc.name === 'read_file') {
    const rawPath = cleanArgValue(tc.args?.Path) || '';
    return /browser_evidence|screenshot/i.test(rawPath);
  }
  if (tc.name === 'invoke_subagent') {
    const meta = `${cleanArgValue(tc.args?.TypeName) || ''} ${cleanArgValue(tc.args?.Role) || ''}`;
    return /browser|review|inspect|verify|qa/i.test(meta);
  }
  return false;
}

/**
 * Format a tool call into a masked, human-friendly telemetry action.
 */
function formatToolCallAction(toolCall) {
  if (!toolCall) {
    return { type: 'idle', badge: 'SẴN SÀNG', title: 'Sẵn sàng nhận tác vụ', detail: '', target: '' };
  }

  const name = toolCall.name || '';
  const args = toolCall.args || toolCall.parameters || {};

  if (name === 'read_file') {
    const rawPath = maskSecrets(String(cleanArgValue(args.Path) || ''));
    const fileName = path.basename(rawPath) || rawPath;
    const startL = cleanArgValue(args.StartLine);
    const endL = cleanArgValue(args.EndLine);
    const lines = (startL && endL) ? ` (dòng ${startL}-${endL})` : '';

    return {
      type: 'read_file',
      badge: 'ĐỌC TỆP',
      title: `Đọc ${fileName}${lines}`,
      detail: rawPath,
      target: rawPath,
      fileName
    };
  }

  if (name === 'edit_file') {
    const rawPath = maskSecrets(String(cleanArgValue(args.Path) || ''));
    const fileName = path.basename(rawPath) || rawPath;
    return {
      type: 'edit_file',
      badge: 'SỬA CODE',
      title: `Sửa ${fileName}`,
      detail: rawPath,
      target: rawPath,
      fileName
    };
  }

  if (name === 'write_file') {
    const rawPath = maskSecrets(String(cleanArgValue(args.Path) || ''));
    const fileName = path.basename(rawPath) || rawPath;
    return {
      type: 'write_file',
      badge: isPlanArtifactPath(rawPath) ? 'GHI PLAN' : 'GHI TỆP',
      title: `Ghi ${fileName}`,
      detail: rawPath,
      target: rawPath,
      fileName
    };
  }

  if (name === 'run_command') {
    const cmd = maskSecrets(String(cleanArgValue(args.CommandLine) || ''));
    const summary = maskSecrets(String(cleanArgValue(args.toolSummary) || 'Thực thi lệnh shell'));
    return {
      type: 'run_command',
      badge: isBuildOrTestCommand(cmd) ? 'KIỂM THỬ' : 'SHELL',
      title: summary,
      detail: cmd,
      target: cmd
    };
  }

  if (name === 'search_web') {
    const q = maskSecrets(String(cleanArgValue(args.query) || ''));
    return {
      type: 'search_web',
      badge: 'TRA CỨU WEB',
      title: `Tra cứu: ${q}`,
      detail: q,
      target: q
    };
  }

  if (name.includes('browser') || name.includes('webview')) {
    const url = maskSecrets(String(cleanArgValue(args.url) || cleanArgValue(args.Url) || 'trình duyệt web'));
    return {
      type: 'browser',
      badge: 'TRÌNH DUYỆT',
      title: `Kiểm tra webview: ${url}`,
      detail: `Action: ${name}`,
      target: url
    };
  }

  if (name === 'invoke_subagent') {
    const subRole = maskSecrets(String(cleanArgValue(args.Role) || 'Worker Subagent'));
    const typeName = maskSecrets(String(cleanArgValue(args.TypeName) || 'general'));
    const subModel = maskSecrets(String(cleanArgValue(args.Model) || 'inherit'));
    const prompt = maskSecrets(String(cleanArgValue(args.Prompt) || ''));
    return {
      type: 'invoke_subagent',
      badge: 'SUBAGENT',
      title: `Gọi Subagent: ${subRole}`,
      detail: `Type: ${typeName} • Model: ${subModel}`,
      target: prompt.slice(0, 180)
    };
  }

  if (name === 'ask_question') {
    const questions = cleanArgValue(args.questions);
    const firstQ = Array.isArray(questions) && questions[0]?.question
      ? maskSecrets(String(questions[0].question))
      : 'Yêu cầu xác nhận từ người dùng';
    const count = Array.isArray(questions) ? questions.length : 1;
    return {
      type: 'ask_question',
      badge: 'CHỜ DUYỆT',
      title: 'Hỏi xác nhận người dùng',
      detail: `${count} câu hỏi cần phản hồi`,
      target: firstQ
    };
  }

  if (name === 'exit_plan_mode') {
    const planText = maskSecrets(String(cleanArgValue(args.plan) || ''));
    return {
      type: 'exit_plan_mode',
      badge: 'XUẤT PLAN',
      title: 'Chốt bản kế hoạch thực thi',
      detail: planText.slice(0, 140),
      target: 'plan -> execute'
    };
  }

  const serialized = maskSecrets(JSON.stringify(args || {})).slice(0, 120);
  return {
    type: name,
    badge: name.toUpperCase(),
    title: `Công cụ: ${name}`,
    detail: serialized,
    target: serialized || name
  };
}

/**
 * Detect project context from tool call file paths / commands.
 */
function detectProjectContext(toolCalls = []) {
  for (const tc of toolCalls) {
    const raw = cleanArgValue(tc.args?.Path) || cleanArgValue(tc.args?.CommandLine) || '';
    if (typeof raw === 'string') {
      const match = raw.match(/([a-zA-Z]:[\\\/](?:[^\\\/]+[\\\/])*(?:startup|projects?|workspace)[\\\/]([^\\\/]+))/i);
      if (match) {
        return {
          name: match[2],
          path: match[1],
          root: match[1]
        };
      }
    }
  }
  return {
    name: path.basename(process.cwd()) || 'ai-router',
    path: process.cwd(),
    root: process.cwd()
  };
}

/**
 * Smart Risk Assessment for Adaptive Approval Gate (/todo).
 */
function assessTaskRisk(taskTitle = '') {
  const text = String(taskTitle || '').toLowerCase();

  const highRiskKeywords = [
    'database', 'db', 'sql', 'migration', 'auth', 'oauth', 'token', 'secret',
    'password', 'security', 'api_key', 'payment', 'delete', 'xóa', 'remove',
    'gateway', 'proxy', 'routing', 'upstream', 'schema'
  ];

  const lowRiskKeywords = [
    'css', 'ui', 'giao diện', 'style', 'styling', 'màu', 'color', 'icon',
    'pipeline', 'timeline', 'stepper', 'hiển thị', 'text', 'title', 'badge',
    'responsive', 'doc', 'readme', 'comment'
  ];

  if (highRiskKeywords.some((kw) => text.includes(kw))) {
    return {
      level: 'high',
      isAutoApproved: false,
      label: 'RỦI RO CAO • DUYỆT THỦ CÔNG',
      reason: 'Tác vụ có tác động tới Database, Auth, Bảo mật hoặc Routing Core. Cần xác nhận trước khi sửa.'
    };
  }

  if (lowRiskKeywords.some((kw) => text.includes(kw))) {
    return {
      level: 'low',
      isAutoApproved: true,
      label: 'RỦI RO THẤP • AUTO-APPROVE',
      reason: 'Tác vụ thuần giao diện (UI/CSS) hoặc tài liệu, có thể tự động thông qua.'
    };
  }

  return {
    level: 'medium',
    isAutoApproved: false,
    label: 'RỦI RO TRUNG BÌNH • DUYỆT AN TOÀN',
    reason: 'Tác vụ logic thông thường, đi qua bước kiểm soát kế hoạch.'
  };
}

function parseFlowProgressMarkers(rawStepsAfterPrompt = []) {
  const markers = [];
  const markerRe = /\[FLOW:([a-z0-9_-]+)\s*[·\-|]\s*B(?:ước|uoc)\s*(\d+)\s*\/\s*(\d+)\s*:\s*([a-z0-9_-]+)\]/gi;
  rawStepsAfterPrompt.forEach((stepObj, idx) => {
    const content = typeof stepObj?.content === 'string' ? stepObj.content : '';
    if (!content || !content.includes('[FLOW:')) return;
    let match;
    markerRe.lastIndex = 0;
    while ((match = markerRe.exec(content)) !== null) {
      markers.push({
        flowSlug: String(match[1] || '').toLowerCase(),
        stepNum: Number(match[2] || 1),
        totalSteps: Number(match[3] || 1),
        stepKey: String(match[4] || '').toLowerCase(),
        stepIndex: stepObj.step_index != null ? stepObj.step_index : idx,
        createdAt: stepObj.created_at || null
      });
    }
  });
  return markers;
}

function resolveDynamicFlowToolStageId(stageDefs = [], tc, state, markers = []) {
  if (!stageDefs.length) return 'plan';

  // Prefer explicit [FLOW:...] progress marker emitted at or before tc.stepIndex
  if (markers.length > 0 && tc.stepIndex != null) {
    let activeMarker = null;
    for (const m of markers) {
      if (m.stepIndex <= tc.stepIndex) {
        activeMarker = m;
      }
    }
    if (activeMarker) {
      const byNum = stageDefs[activeMarker.stepNum - 1];
      if (byNum && (!activeMarker.stepKey || byNum.stepKey === activeMarker.stepKey)) {
        return byNum.id;
      }
      const byKey = stageDefs.find((s) => s.stepKey === activeMarker.stepKey);
      if (byKey) return byKey.id;
    }
  }

  const findStage = (...keys) => stageDefs.find((s) => keys.includes(s.stepKey));
  if (tc.name === 'ask_question' || tc.name === 'exit_plan_mode') {
    return (stageDefs.find((s) => s.requireApproval) || findStage('plan', 'spec') || stageDefs[0]).id;
  }
  if (tc.name === 'write_file' && isPlanArtifactPath(cleanArgValue(tc.args?.Path) || '')) {
    return (findStage('plan', 'spec', 'debug') || stageDefs[0]).id;
  }
  if (isCodeEditTool(tc)) {
    state.seenCodeEdit = true;
    return (findStage('code', 'fix', 'deploy') || stageDefs[Math.min(1, stageDefs.length - 1)] || stageDefs[0]).id;
  }
  if (tc.name === 'run_command') {
    const cmd = cleanArgValue(tc.args?.CommandLine) || cleanArgValue(tc.args?.toolSummary) || '';
    if (isBuildOrTestCommand(cmd) || state.seenCodeEdit) {
      state.seenTestRun = true;
      return (findStage('test', 'security', 'review') || stageDefs[stageDefs.length - 1]).id;
    }
    return (findStage('debug', 'plan', 'code') || stageDefs[0]).id;
  }
  if (isReviewTool(tc) && (state.seenCodeEdit || state.seenTestRun)) {
    return (findStage('review', 'security') || stageDefs[stageDefs.length - 1]).id;
  }
  return (state.seenCodeEdit
    ? (findStage('code') || stageDefs[0])
    : stageDefs[0]).id;
}

/**
 * Map a single tool call to its corresponding stageId for the active workflow.
 */
function resolveToolStageId(commandType, tc, state) {
  if (commandType === '/ask') {
    return 'research';
  }

  if (commandType === '/planning') {
    if (
      (tc.name === 'write_file' && isPlanArtifactPath(cleanArgValue(tc.args?.Path) || '')) ||
      tc.name === 'exit_plan_mode' ||
      tc.name === 'ask_question'
    ) {
      return 'plan';
    }
    return 'analyze';
  }

  if (commandType === '/fix') {
    if (isCodeEditTool(tc)) {
      state.seenCodeEdit = true;
      return 'code';
    }
    if (tc.name === 'run_command') {
      const cmd = cleanArgValue(tc.args?.CommandLine) || cleanArgValue(tc.args?.toolSummary) || '';
      if (isBuildOrTestCommand(cmd) || state.seenCodeEdit) {
        state.seenTestRun = true;
        return 'test';
      }
      return 'code';
    }
    if (isReviewTool(tc) && (state.seenCodeEdit || state.seenTestRun)) {
      return 'review';
    }
    return 'code';
  }

  // /todo
  if (tc.name === 'ask_question' || tc.name === 'exit_plan_mode') {
    return 'approval';
  }
  if (tc.name === 'write_file' && isPlanArtifactPath(cleanArgValue(tc.args?.Path) || '')) {
    return 'plan';
  }
  if (isCodeEditTool(tc)) {
    state.seenCodeEdit = true;
    return 'code';
  }
  if (tc.name === 'run_command') {
    const cmd = cleanArgValue(tc.args?.CommandLine) || cleanArgValue(tc.args?.toolSummary) || '';
    if (isBuildOrTestCommand(cmd) || state.seenCodeEdit) {
      state.seenTestRun = true;
      return 'test';
    }
    return 'plan';
  }
  if (isReviewTool(tc) && (state.seenCodeEdit || state.seenTestRun)) {
    return 'review';
  }
  return state.seenCodeEdit ? 'code' : 'plan';
}

/**
 * Build honest, per-command pipeline stages + real chronological timeline from observed tool calls.
 */
function buildPipelineStages({
  commandType = '/todo',
  isAgentActuallyWorking = false,
  recentToolCalls = [],
  lastUserPrompt = '',
  rawStepsAfterPrompt = []
}) {
  const firstEditIdx = recentToolCalls.findIndex(isCodeEditTool);
  const hasCodeEdit = firstEditIdx !== -1;
  const hasBuildOrTestCmd = recentToolCalls.some(
    (tc) => tc.name === 'run_command' && isBuildOrTestCommand(cleanArgValue(tc.args?.CommandLine) || cleanArgValue(tc.args?.toolSummary) || '')
  );
  const hasShellAfterEdit = firstEditIdx !== -1 && recentToolCalls.slice(firstEditIdx + 1).some((tc) => tc.name === 'run_command');
  const hasTestRun = hasBuildOrTestCmd || hasShellAfterEdit;
  const hasReviewCheck = recentToolCalls.some(
    (tc, idx) => isReviewTool(tc) && (firstEditIdx !== -1 ? idx > firstEditIdx : hasBuildOrTestCmd)
  );
  const hasAskQuestion = recentToolCalls.some((tc) => tc.name === 'ask_question');
  const hasExitPlanMode = recentToolCalls.some((tc) => tc.name === 'exit_plan_mode');
  const hasPlanArtifact = recentToolCalls.some(
    (tc) => tc.name === 'write_file' && isPlanArtifactPath(cleanArgValue(tc.args?.Path) || '')
  );

  const activeTool = recentToolCalls[recentToolCalls.length - 1] || null;
  const activeCmdStr = cleanArgValue(activeTool?.args?.CommandLine) || cleanArgValue(activeTool?.args?.toolSummary) || '';
  const isEditingNow = isCodeEditTool(activeTool);
  const isTestingNow = Boolean(activeTool?.name === 'run_command' && (isBuildOrTestCommand(activeCmdStr) || hasCodeEdit));
  const isReviewingNow = Boolean(activeTool && isReviewTool(activeTool) && (hasCodeEdit || hasTestRun));
  const isAskingQuestionNow = activeTool?.name === 'ask_question';
  const isExitPlanModeNow = activeTool?.name === 'exit_plan_mode';

  let workflowMeta;
  let stageDefs;
  let dynamicMarkers = [];
  let isDynamicFlow = false;

  const flowResolved = /^\/flow\b/i.test(String(commandType || '').trim())
    ? (detectFlowMeta(lastUserPrompt) || resolveFlowCommand(commandType))
    : null;

  if (flowResolved && flowResolved.matched && Array.isArray(flowResolved.steps) && flowResolved.steps.length > 0) {
    isDynamicFlow = true;
    dynamicMarkers = parseFlowProgressMarkers(rawStepsAfterPrompt);
    const total = flowResolved.steps.length;
    const keyCounts = new Map();
    const assignedIds = flowResolved.steps.map((s) => {
      const k = String(s.key || 'step').toLowerCase();
      const seen = keyCounts.get(k) || 0;
      keyCounts.set(k, seen + 1);
      return seen === 0 ? k : `${k}_${seen + 1}`;
    });

    let activeStepIdx = 0;
    if (dynamicMarkers.length > 0) {
      let maxIdx = 0;
      for (const m of dynamicMarkers) {
        const candidateByNum = m.stepNum >= 1 && m.stepNum <= total ? m.stepNum - 1 : -1;
        const candidateByKey = flowResolved.steps.findIndex((s) => s.key === m.stepKey);
        const resolvedIdx = candidateByNum !== -1 && flowResolved.steps[candidateByNum]?.key === m.stepKey
          ? candidateByNum
          : (candidateByKey !== -1 ? candidateByKey : candidateByNum);
        if (resolvedIdx > maxIdx) maxIdx = resolvedIdx;
      }
      activeStepIdx = maxIdx;
    } else if (!isAgentActuallyWorking) {
      const approvalIdx = flowResolved.steps.findIndex((s) => s.requireApproval);
      if (approvalIdx !== -1 && approvalIdx < total - 1 && (hasAskQuestion || !hasCodeEdit)) {
        activeStepIdx = approvalIdx;
      } else {
        activeStepIdx = total - 1;
      }
    } else if (isReviewingNow) {
      const idx = flowResolved.steps.findIndex((s) => s.key === 'review' || s.key === 'security');
      activeStepIdx = idx !== -1 ? idx : total - 1;
    } else if (isTestingNow) {
      const idx = flowResolved.steps.findIndex((s) => s.key === 'test');
      activeStepIdx = idx !== -1 ? idx : Math.max(0, total - 1);
    } else if (isEditingNow || hasCodeEdit) {
      const idx = flowResolved.steps.findIndex((s) => s.key === 'code' || s.key === 'fix');
      activeStepIdx = idx !== -1 ? idx : Math.min(1, total - 1);
    } else if (isAskingQuestionNow || isExitPlanModeNow) {
      const idx = flowResolved.steps.findIndex((s) => s.requireApproval);
      activeStepIdx = idx !== -1 ? idx : 0;
    }

    workflowMeta = {
      command: flowResolved.commandType || commandType,
      label: flowResolved.flowName || flowResolved.commandType || '/flow',
      mode: flowResolved.flowMode === 'readonly' ? 'readonly' : 'standard',
      isCustomFlow: true,
      flowSlug: flowResolved.flowSlug || null,
      flowMode: flowResolved.mode || 'registered'
    };

    stageDefs = flowResolved.steps.map((s, idx) => {
      const approvalMode = s.approvalMode || (s.requireApproval ? 'always' : 'off');
      let status = 'pending';
      if (!isAgentActuallyWorking) {
        if (idx < activeStepIdx) {
          status = 'completed';
        } else if (idx === activeStepIdx) {
          if (approvalMode === 'adaptive' && hasCodeEdit) {
            status = 'auto_approved';
          } else {
            const stoppedAtGate =
              approvalMode !== 'off' &&
              idx < total - 1 &&
              (hasAskQuestion || dynamicMarkers.length > 0 || !hasCodeEdit);
            status = stoppedAtGate ? 'waiting_approval' : 'completed';
          }
        } else {
          status = 'pending';
        }
      } else {
        if (idx < activeStepIdx) status = 'completed';
        else if (idx === activeStepIdx) status = approvalMode !== 'off' && isAskingQuestionNow ? 'waiting_approval' : 'running';
        else status = 'pending';
      }

      const shortName = s.key
        ? s.key.charAt(0).toUpperCase() + s.key.slice(1)
        : `Bước ${idx + 1}`;

      const comboRef = s.comboRef || 'combo-code';

      return {
        id: assignedIds[idx],
        stepKey: s.key,
        shortName,
        name: s.title,
        role: s.runAsSubagent ? `Subagent (${s.subagentModel || 'inherit'})` : (s.skillRef ? `Skill: ${s.skillRef}` : 'Workflow Step'),
        combo: comboRef,
        model: resolveModelForCombo(comboRef, ''),
        status,
        description: s.instruction || s.outputContract || s.title,
        outputContract: s.outputContract || '',
        approvalMode,
        parallelGroup: s.parallelGroup || '',
        condition: s.condition || '',
        requireApproval: Boolean(s.requireApproval),
        runAsSubagent: Boolean(s.runAsSubagent)
      };
    });
  } else if (commandType === '/ask') {
    workflowMeta = { command: '/ask', label: 'Tư vấn kiến trúc /ask', mode: 'readonly' };
    let researchStatus = 'pending';
    let adviseStatus = 'pending';

    if (!isAgentActuallyWorking) {
      researchStatus = 'completed';
      adviseStatus = 'completed';
    } else if (activeTool) {
      researchStatus = 'running';
      adviseStatus = 'pending';
    } else {
      researchStatus = 'completed';
      adviseStatus = 'running';
    }

    stageDefs = [
      {
        id: 'research',
        shortName: 'Khảo sát',
        name: 'Khảo sát bối cảnh',
        role: 'Context & Evidence',
        combo: 'combo-ask',
        model: resolveModelForCombo('combo-ask', 'gemini-3.8-flash-high'),
        status: researchStatus,
        description: 'Đọc mã nguồn, cấu hình và bằng chứng thực tế ở chế độ chỉ đọc.'
      },
      {
        id: 'advise',
        shortName: 'Tư vấn',
        name: 'Phân tích & Tư vấn 4 góc nhìn',
        role: 'Principal Advisor',
        combo: 'combo-ask',
        model: resolveModelForCombo('combo-ask', 'gemini-3.8-flash-high'),
        status: adviseStatus,
        description: 'Tổng hợp kiến trúc, lựa chọn kỹ thuật, mở rộng và rủi ro.'
      }
    ];
  } else if (commandType === '/planning') {
    workflowMeta = { command: '/planning', label: 'Lập kế hoạch /planning', mode: 'readonly' };
    let analyzeStatus = 'pending';
    let planStatus = 'pending';

    if (isAskingQuestionNow || (!isAgentActuallyWorking && hasAskQuestion)) {
      analyzeStatus = 'completed';
      planStatus = 'waiting_approval';
    } else if (!isAgentActuallyWorking) {
      analyzeStatus = 'completed';
      planStatus = 'completed';
    } else if (hasPlanArtifact || isExitPlanModeNow || hasExitPlanMode) {
      analyzeStatus = 'completed';
      planStatus = 'running';
    } else {
      analyzeStatus = 'running';
      planStatus = 'pending';
    }

    stageDefs = [
      {
        id: 'analyze',
        shortName: 'Phân tích',
        name: 'Khảo sát & Bóc tách',
        role: 'Codebase Analysis',
        combo: 'combo-plan',
        model: resolveModelForCombo('combo-plan', 'gemini-3.8-flash-high'),
        status: analyzeStatus,
        description: 'Đọc các module liên quan và xác định phạm vi tác động.'
      },
      {
        id: 'plan',
        shortName: 'Kế hoạch',
        name: 'Thiết kế & Chờ duyệt',
        role: 'Architect Planner',
        combo: 'combo-plan',
        model: resolveModelForCombo('combo-plan', 'gemini-3.8-flash-high'),
        status: planStatus,
        description: 'Lập phương án kiến trúc, ma trận kiểm thử và dừng lại chờ duyệt.'
      }
    ];
  } else if (commandType === '/fix') {
    workflowMeta = { command: '/fix', label: 'Sửa lỗi /fix', mode: 'standard' };
    let codeStatus = 'pending';
    let testStatus = 'pending';
    let reviewStatus = 'pending';

    if (!isAgentActuallyWorking) {
      codeStatus = hasCodeEdit ? 'completed' : 'pending';
      testStatus = hasTestRun ? 'completed' : 'pending';
      reviewStatus = (hasReviewCheck && (hasCodeEdit || hasTestRun)) ? 'completed' : 'pending';
    } else if (isEditingNow) {
      codeStatus = 'running';
    } else if (isTestingNow) {
      codeStatus = hasCodeEdit ? 'completed' : 'pending';
      testStatus = 'running';
    } else if (isReviewingNow) {
      codeStatus = hasCodeEdit ? 'completed' : 'pending';
      testStatus = hasTestRun ? 'completed' : 'pending';
      reviewStatus = 'running';
    } else {
      codeStatus = 'running';
    }

    stageDefs = [
      {
        id: 'code',
        shortName: 'Code',
        name: 'Khoanh vùng & Sửa lỗi',
        role: 'Lead Coder',
        combo: 'combo-code',
        model: resolveModelForCombo('combo-code', 'gemini-3.8-flash-high'),
        status: codeStatus,
        description: 'Khoanh vùng nguyên nhân gốc và áp dụng bản vá tối giản.'
      },
      {
        id: 'test',
        shortName: 'Test',
        name: 'Kiểm thử bản vá',
        role: 'Automated Tester',
        combo: 'combo-test',
        model: resolveModelForCombo('combo-test', 'gemini-3.8-flash'),
        status: testStatus,
        description: 'Chạy build, lint và bộ test xác minh bản vá.'
      },
      {
        id: 'review',
        shortName: 'Review',
        name: 'Thẩm định tác động',
        role: 'Parallel Reviewer',
        combo: 'combo-review',
        model: resolveModelForCombo('combo-review', 'gemini-3.8-flash-high'),
        status: reviewStatus,
        description: 'Xác minh bản vá qua trình duyệt hoặc rà soát tác động phụ.'
      }
    ];
  } else {
    workflowMeta = { command: '/todo', label: 'Chu trình /todo', mode: 'standard' };
    const risk = assessTaskRisk(lastUserPrompt);
    const approvalPassStatus = risk.isAutoApproved ? 'auto_approved' : 'completed';

    let planStatus = 'pending';
    let approvalStatus = 'pending';
    let codeStatus = 'pending';
    let testStatus = 'pending';
    let reviewStatus = 'pending';

    if (!isAgentActuallyWorking) {
      planStatus = 'completed';
      if (hasCodeEdit) {
        approvalStatus = approvalPassStatus;
        codeStatus = 'completed';
        testStatus = hasTestRun ? 'completed' : 'pending';
        reviewStatus = hasReviewCheck ? 'completed' : 'pending';
      } else if (hasAskQuestion) {
        approvalStatus = 'waiting_approval';
      } else if (hasExitPlanMode) {
        approvalStatus = approvalPassStatus;
      }
    } else if (isEditingNow) {
      planStatus = 'completed';
      approvalStatus = approvalPassStatus;
      codeStatus = 'running';
    } else if (isTestingNow) {
      planStatus = 'completed';
      approvalStatus = approvalPassStatus;
      codeStatus = hasCodeEdit ? 'completed' : 'pending';
      testStatus = 'running';
    } else if (isReviewingNow) {
      planStatus = 'completed';
      approvalStatus = approvalPassStatus;
      codeStatus = hasCodeEdit ? 'completed' : 'pending';
      testStatus = hasTestRun ? 'completed' : 'pending';
      reviewStatus = 'running';
    } else if (isAskingQuestionNow) {
      planStatus = 'completed';
      approvalStatus = 'waiting_approval';
    } else if (hasCodeEdit) {
      planStatus = 'completed';
      approvalStatus = approvalPassStatus;
      codeStatus = 'running';
      testStatus = hasTestRun ? 'completed' : 'pending';
    } else {
      planStatus = 'running';
    }

    stageDefs = [
      {
        id: 'plan',
        shortName: 'Plan',
        name: 'Lập kế hoạch',
        role: 'Architect Planner',
        combo: 'combo-plan',
        model: resolveModelForCombo('combo-plan', 'gemini-3.8-flash-high'),
        status: planStatus,
        description: 'Khảo sát mã nguồn, xác định phạm vi và thiết kế phương án.'
      },
      {
        id: 'approval',
        shortName: 'Duyệt',
        name: 'Duyệt kế hoạch',
        role: 'Adaptive Gate',
        combo: 'combo-plan',
        model: resolveModelForCombo('combo-plan', 'gemini-3.8-flash-high'),
        status: approvalStatus,
        risk,
        description: 'Kiểm soát mức độ rủi ro trước khi chỉnh sửa mã nguồn.'
      },
      {
        id: 'code',
        shortName: 'Code',
        name: 'Triển khai mã',
        role: 'Lead Coder',
        combo: 'combo-code',
        model: resolveModelForCombo('combo-code', 'gemini-3.8-flash-high'),
        status: codeStatus,
        description: 'Thực hiện chỉnh sửa mã nguồn theo đúng phạm vi đã duyệt.'
      },
      {
        id: 'test',
        shortName: 'Test',
        name: 'Kiểm thử & Build',
        role: 'Automated Tester',
        combo: 'combo-test',
        model: resolveModelForCombo('combo-test', 'gemini-3.8-flash'),
        status: testStatus,
        description: 'Chạy build, linter và unit/API tests xác thực thay đổi.'
      },
      {
        id: 'review',
        shortName: 'Review',
        name: 'Thẩm định',
        role: 'Parallel Reviewer',
        combo: 'combo-review',
        model: resolveModelForCombo('combo-review', 'gemini-3.8-flash-high'),
        status: reviewStatus,
        description: 'Kiểm chứng trực quan trên trình duyệt và rà soát chất lượng.'
      }
    ];
  }

  // Build chronological timeline and per-stage real aggregates
  const stageMap = new Map();
  stageDefs.forEach((s) => {
    stageMap.set(s.id, {
      toolCount: 0,
      files: new Set(),
      commands: new Set(),
      logs: []
    });
  });

  const classifierState = { seenCodeEdit: false, seenTestRun: false };
  const fullTimeline = recentToolCalls.map((tc, idx) => {
    const stageId = isDynamicFlow
      ? resolveDynamicFlowToolStageId(stageDefs, tc, classifierState, dynamicMarkers)
      : resolveToolStageId(commandType, tc, classifierState);
    const formatted = formatToolCallAction(tc);
    const entry = {
      id: `tl-${tc.stepIndex ?? idx}-${idx}`,
      stepIndex: tc.stepIndex ?? idx,
      stageId,
      timestamp: tc.createdAt || null,
      timeLabel: formatTimeLabel(tc.createdAt),
      type: formatted.type,
      badge: formatted.badge,
      title: formatted.title,
      target: formatted.target,
      detail: formatted.detail,
      status: (isAgentActuallyWorking && tc === activeTool) ? 'running' : 'completed'
    };

    const bucket = stageMap.get(stageId) || stageMap.get(stageDefs[0]?.id);
    if (bucket) {
      bucket.toolCount += 1;
      if (formatted.fileName) {
        bucket.files.add(formatted.fileName);
      }
      if (tc.name === 'run_command' && formatted.target) {
        bucket.commands.add(formatted.target);
      }
      bucket.logs.push(entry);
    }

    return entry;
  });

  const stages = stageDefs.map((s, idx) => {
    const bucket = stageMap.get(s.id);
    return {
      ...s,
      stageIndex: idx + 1,
      toolCount: bucket ? bucket.toolCount : 0,
      files: bucket ? [...bucket.files] : [],
      commands: bucket ? [...bucket.commands] : [],
      logs: bucket ? bucket.logs.slice(-15) : []
    };
  });

  return {
    workflowMeta,
    stages,
    timeline: fullTimeline.slice(-30)
  };
}

/**
 * Extract invoked subagents strictly from actual invoke_subagent tool calls.
 */
function buildRealSubagents(activeToolCalls = [], rawStepsAfterPrompt = [], isAgentActuallyWorking = false) {
  const invokeCalls = activeToolCalls.filter((t) => t.name === 'invoke_subagent');
  if (invokeCalls.length === 0) return [];

  return invokeCalls.map((inv, idx) => {
    const subRole = cleanArgValue(inv.args?.Role) || 'Worker Subagent';
    const typeName = cleanArgValue(inv.args?.TypeName) || 'general';
    const subModel = cleanArgValue(inv.args?.Model) || 'inherit';
    const rawPrompt = cleanArgValue(inv.args?.Prompt) || '';
    const maskedPrompt = maskSecrets(String(rawPrompt));

    // Try to locate subagent's conversationId from the immediately following GENERIC tool result step
    let subConvId = null;
    for (const st of rawStepsAfterPrompt) {
      if (st.step_index != null && st.step_index > inv.stepIndex && st.step_index <= inv.stepIndex + 4 && st.source === 'MODEL' && st.type === 'GENERIC') {
        const m = String(st.content || '').match(/"conversationId"\s*:\s*"([a-f0-9-]+)"/i);
        if (m) {
          subConvId = m[1];
          break;
        }
      }
    }

    const hasSystemCompletion = Boolean(
      subConvId &&
      rawStepsAfterPrompt.some(
        (st) =>
          st.step_index != null &&
          st.step_index > inv.stepIndex &&
          st.source === 'SYSTEM' &&
          String(st.content || '').includes(`sender=${subConvId}`)
      )
    );

    const status = (!isAgentActuallyWorking || hasSystemCompletion) ? 'completed' : 'running';

    return {
      id: `sub-${inv.stepIndex}-${idx}`,
      conversationId: subConvId,
      name: `Subagent: ${maskSecrets(String(subRole))}`,
      role: typeName,
      model: subModel,
      status,
      startedAt: inv.createdAt || null,
      timeLabel: formatTimeLabel(inv.createdAt),
      prompt: maskedPrompt.slice(0, 800),
      currentAction: {
        type: typeName,
        badge: status === 'running' ? 'ĐANG CHẠY' : 'ĐÃ HOÀN TẤT',
        title: status === 'running'
          ? `Đang thực thi: ${maskSecrets(String(subRole))}`
          : `Hoàn tất: ${maskSecrets(String(subRole))}`,
        target: maskedPrompt.slice(0, 200),
        detail: `Type: ${typeName} • Model: ${subModel}`
      },
      steps: [
        { index: 1, name: 'Khởi tạo Subagent', status: 'completed' },
        {
          index: 2,
          name: maskedPrompt.slice(0, 140) || `Thực thi ${maskSecrets(String(subRole))}`,
          status: status === 'running' ? 'running' : 'completed'
        }
      ],
      logs: maskedPrompt ? [maskedPrompt.slice(0, 400)] : []
    };
  });
}

/**
 * Derive parentCombo metadata from commandType & active/completed stages.
 */
function deriveParentCombo({ commandType, workflowMeta, pipelineStages, isAgentActuallyWorking, cleanTitle, mtimeMs }) {
  let comboId = 'combo-todo';
  let comboName = 'Todo Full-Lifecycle Pipeline';
  let detectedRole = 'todo_orchestrator';
  let model = 'gemini-3.8-flash-high';

  if (workflowMeta?.isCustomFlow && Array.isArray(pipelineStages) && pipelineStages.length > 0) {
    const activeStage = pipelineStages.find((s) => s.status === 'running' || s.status === 'waiting_approval') ||
      [...pipelineStages].reverse().find((s) => s.status === 'completed') ||
      pipelineStages[0];
    comboId = activeStage?.combo || 'combo-code';
    comboName = `${activeStage?.name || workflowMeta.label} (${commandType})`;
    const stepKey = String(activeStage?.stepKey || activeStage?.id || '').toLowerCase();
    detectedRole =
      stepKey.includes('plan') || stepKey.includes('spec') ? 'planner'
        : stepKey.includes('test') || stepKey.includes('security') ? 'tester'
          : stepKey.includes('review') ? 'reviewer'
            : stepKey.includes('ask') || stepKey.includes('docs') ? 'advisor'
              : 'coder';
    model = activeStage?.model || resolveModelForCombo(comboId, '');
  } else if (commandType === '/ask') {
    comboId = 'combo-ask';
    comboName = 'Principal Advisor (/ask)';
    detectedRole = 'ask';
    model = 'gemini-3.8-flash-high';
  } else if (commandType === '/planning') {
    comboId = 'combo-plan';
    comboName = 'Architect Planner (/planning)';
    detectedRole = 'planner';
    model = 'gemini-3.8-flash-high';
  } else if (commandType === '/fix') {
    const activeStage = pipelineStages.find((s) => s.status === 'running') ||
      [...pipelineStages].reverse().find((s) => s.status === 'completed') ||
      pipelineStages[0];

    if (activeStage?.id === 'test') {
      comboId = 'combo-test';
      comboName = 'Automated Tester (/fix)';
      detectedRole = 'tester';
      model = 'gemini-3.8-flash';
    } else if (activeStage?.id === 'review') {
      comboId = 'combo-review';
      comboName = 'Parallel Reviewer (/fix)';
      detectedRole = 'reviewer';
      model = 'gemini-3.8-flash-high';
    } else {
      comboId = 'combo-code';
      comboName = 'Lead Coder (/fix)';
      detectedRole = 'coder';
      model = 'gemini-3.8-flash-high';
    }
  } else {
    const activeStage = pipelineStages.find((s) => s.status === 'running' || s.status === 'waiting_approval') ||
      [...pipelineStages].reverse().find((s) => s.status === 'completed' || s.status === 'auto_approved') ||
      pipelineStages[0];

    if (activeStage?.id === 'test') {
      comboId = 'combo-test';
      comboName = 'Automated Tester (/todo)';
      detectedRole = 'tester';
      model = 'gemini-3.8-flash';
    } else if (activeStage?.id === 'review') {
      comboId = 'combo-review';
      comboName = 'Parallel Reviewer (/todo)';
      detectedRole = 'reviewer';
      model = 'gemini-3.8-flash-high';
    } else if (activeStage?.id === 'code') {
      comboId = 'combo-code';
      comboName = 'Lead Coder (/todo)';
      detectedRole = 'coder';
      model = 'gemini-3.8-flash-high';
    } else if (activeStage?.id === 'plan' || activeStage?.id === 'approval') {
      comboId = 'combo-plan';
      comboName = 'Architect Planner (/todo)';
      detectedRole = 'planner';
      model = 'gemini-3.8-flash-high';
    }
  }

  const resolvedModel = resolveModelForCombo(comboId, model);
  const safeModel = resolvedModel && resolvedModel.toLowerCase() !== String(comboId || '').toLowerCase()
    ? resolvedModel
    : '';

  return {
    id: comboId,
    name: comboName,
    role: detectedRole,
    model: safeModel,
    status: isAgentActuallyWorking ? 'running' : 'completed',
    taskSummary: cleanTitle,
    updatedAt: mtimeMs
  };
}

/**
 * Build full live hierarchy for a specific Antigravity conversation ID.
 */
function getAntigravityActiveSessionHierarchy(targetConversationId = null) {
  const baseDir = getAntigravityBaseDir();
  let conversationId = targetConversationId;

  if (!conversationId) {
    const active = getActiveAntigravityConversationId();
    conversationId = active.conversationId;
  }

  if (!conversationId) return null;

  const transFile = path.join(baseDir, 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl');
  const parsed = parseTranscriptTailCached(transFile);
  if (!parsed) return null;

  const now = Date.now();
  const isRecent = (now - parsed.mtimeMs) < 45000;
  const isAgentActuallyWorking = isRecent && !parsed.isTerminalReply;

  const activeToolCalls = parsed.lastUserPromptStepIndex !== -1
    ? parsed.currentTurnToolCalls
    : parsed.allRecentToolCalls.slice(-20);

  const project = detectProjectContext(activeToolCalls);
  const { workflowMeta, stages: pipelineStages, timeline } = buildPipelineStages({
    commandType: parsed.commandType,
    isAgentActuallyWorking,
    recentToolCalls: activeToolCalls,
    lastUserPrompt: parsed.lastUserPrompt,
    rawStepsAfterPrompt: parsed.rawStepsAfterPrompt,
    project
  });

  const subagents = buildRealSubagents(activeToolCalls, parsed.rawStepsAfterPrompt, isAgentActuallyWorking);

  const editedFiles = [...new Set(
    activeToolCalls
      .filter(isCodeEditTool)
      .map((tc) => maskSecrets(path.basename(String(cleanArgValue(tc.args?.Path) || 'file'))))
      .filter(Boolean)
  )];

  const shellCommands = [...new Set(
    activeToolCalls
      .filter((tc) => tc.name === 'run_command')
      .map((tc) => maskSecrets(String(cleanArgValue(tc.args?.toolSummary) || cleanArgValue(tc.args?.CommandLine) || 'Shell command')))
      .filter(Boolean)
  )];

  const hasWaitingApproval = pipelineStages.some((s) => s.status === 'waiting_approval');
  const taskStatus = hasWaitingApproval ? 'waiting_approval' : (isAgentActuallyWorking ? 'running' : 'completed');

  const task = {
    id: `task-${conversationId.slice(0, 8)}`,
    command: parsed.commandType,
    title: parsed.cleanTitle,
    status: taskStatus,
    updatedAt: parsed.mtimeMs
  };

  const parentCombo = deriveParentCombo({
    commandType: parsed.commandType,
    workflowMeta,
    pipelineStages,
    isAgentActuallyWorking,
    cleanTitle: parsed.cleanTitle,
    mtimeMs: parsed.mtimeMs
  });

  let turnStartedAtMs = null;
  const startSource = parsed.lastUserPromptTime || activeToolCalls[0]?.createdAt || null;
  if (startSource) {
    const parsedTime = Date.parse(startSource);
    if (!Number.isNaN(parsedTime)) {
      turnStartedAtMs = parsedTime;
    }
  }

  const metrics = {
    totalToolCalls: activeToolCalls.length,
    editedFilesCount: editedFiles.length,
    editedFiles,
    commandsCount: shellCommands.length,
    subagentsCount: subagents.length,
    startedAt: turnStartedAtMs,
    updatedAt: parsed.mtimeMs,
    durationMs: turnStartedAtMs ? Math.max(0, parsed.mtimeMs - turnStartedAtMs) : null
  };

  return {
    source: 'antigravity_live',
    conversationId,
    project,
    task,
    workflowMeta,
    pipelineStages,
    timeline,
    metrics,
    parentCombo,
    subagents,
    totalSubagents: subagents.length,
    activeSubagentsCount: subagents.filter((s) => s.status === 'running').length,
    completedSubagentsCount: subagents.filter((s) => s.status === 'completed').length
  };
}

/**
 * Fallback idle hierarchy when no transcript exists.
 */
function getIdleHierarchy() {
  const defaultProj = {
    name: path.basename(process.cwd()) || 'ai-router',
    path: process.cwd(),
    root: process.cwd()
  };

  const { workflowMeta, stages: pipelineStages, timeline } = buildPipelineStages({
    commandType: '/todo',
    isAgentActuallyWorking: false,
    recentToolCalls: [],
    lastUserPrompt: '',
    rawStepsAfterPrompt: [],
    project: defaultProj
  });

  const idleStages = pipelineStages.map((s) => ({ ...s, status: 'pending' }));
  const now = Date.now();

  return {
    source: 'antigravity_live',
    conversationId: null,
    project: defaultProj,
    task: {
      id: 'task-standby',
      command: '/todo',
      title: 'Sẵn sàng tiếp nhận tác vụ mới (/flow <tên>, /todo, /fix, /ask, /planning)',
      status: 'idle',
      updatedAt: now
    },
    workflowMeta,
    pipelineStages: idleStages,
    timeline,
    metrics: {
      totalToolCalls: 0,
      editedFilesCount: 0,
      editedFiles: [],
      commandsCount: 0,
      subagentsCount: 0,
      startedAt: null,
      updatedAt: now,
      durationMs: null
    },
    parentCombo: {
      id: 'combo-todo',
      name: 'Todo Full-Lifecycle Pipeline',
      role: 'todo_orchestrator',
      model: 'gemini-3.8-flash-high',
      status: 'idle',
      taskSummary: 'Chưa có phiên thực thi nào đang hoạt động.',
      updatedAt: now
    },
    subagents: [],
    totalSubagents: 0,
    activeSubagentsCount: 0,
    completedSubagentsCount: 0
  };
}

/**
 * Format relative time in Vietnamese.
 */
function formatTimeAgo(now, mtimeMs) {
  const diffSec = Math.max(0, Math.floor((now - mtimeMs) / 1000));
  if (diffSec >= 3600 * 24) {
    return `${Math.floor(diffSec / (3600 * 24))} ngày trước`;
  }
  if (diffSec >= 3600) {
    return `${Math.floor(diffSec / 3600)} giờ trước`;
  }
  if (diffSec >= 60) {
    return `${Math.floor(diffSec / 60)} phút trước`;
  }
  return 'Vừa xong';
}

/**
 * Scan and return recent root Antigravity sessions (uses mtime cache to avoid repeated tail I/O).
 */
function getAllAntigravitySessions(maxCount = 8) {
  const baseDir = getAntigravityBaseDir();
  const convDir = path.join(baseDir, 'conversations');
  const brainDir = path.join(baseDir, 'brain');
  const sessionMap = new Map();

  if (fs.existsSync(convDir)) {
    try {
      const files = fs.readdirSync(convDir);
      for (const f of files) {
        if (f.endsWith('.db') || f.endsWith('.db-wal')) {
          try {
            const candId = f.replace(/\.db(-wal)?$/, '');
            if (isSubagentConversation(baseDir, candId)) continue;
            const stat = fs.statSync(path.join(convDir, f));
            const existing = sessionMap.get(candId) || 0;
            if (stat.mtimeMs > existing) {
              sessionMap.set(candId, stat.mtimeMs);
            }
          } catch {}
        }
      }
    } catch {}
  }

  if (fs.existsSync(brainDir)) {
    try {
      const dirs = fs.readdirSync(brainDir);
      for (const d of dirs) {
        if (isSubagentConversation(baseDir, d)) continue;
        const transFile = path.join(brainDir, d, '.system_generated', 'logs', 'transcript.jsonl');
        if (fs.existsSync(transFile)) {
          try {
            const stat = fs.statSync(transFile);
            const existing = sessionMap.get(d) || 0;
            if (stat.mtimeMs > existing) {
              sessionMap.set(d, stat.mtimeMs);
            }
          } catch {}
        }
      }
    } catch {}
  }

  const sortedIds = [...sessionMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxCount);

  const sessions = [];
  const now = Date.now();

  for (const [convId] of sortedIds) {
    const transFile = path.join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
    const parsed = parseTranscriptTailCached(transFile);
    if (!parsed) continue;

    const isRecent = (now - parsed.mtimeMs) < 60000;
    const isRunning = isRecent && !parsed.isTerminalReply;

    sessions.push({
      conversationId: convId,
      id: `task-${convId.slice(0, 8)}`,
      title: parsed.cleanTitle,
      shortTitle: parsed.cleanTitle.length > 55 ? `${parsed.cleanTitle.slice(0, 52)}...` : parsed.cleanTitle,
      command: parsed.commandType,
      status: isRunning ? 'running' : 'completed',
      updatedAt: parsed.mtimeMs,
      timeAgo: formatTimeAgo(now, parsed.mtimeMs)
    });
  }

  return sessions;
}

/**
 * Main entry point returning live Antigravity execution telemetry.
 */
function getLiveTaskExecution(requestedConversationId = null) {
  const allSessions = getAllAntigravitySessions(8);
  const targetId = requestedConversationId || allSessions[0]?.conversationId || null;
  const live = getAntigravityActiveSessionHierarchy(targetId);

  if (live) {
    live.activeSessions = allSessions;
    live.totalActiveSessions = allSessions.filter((s) => s.status === 'running').length;
    return live;
  }

  const idle = getIdleHierarchy();
  idle.activeSessions = allSessions;
  idle.totalActiveSessions = allSessions.filter((s) => s.status === 'running').length;
  return idle;
}

module.exports = {
  getLiveTaskExecution,
  readTailJsonlLines,
  getActiveAntigravityConversationId,
  getAllAntigravitySessions,
  buildPipelineStages,
  resolveModelForCombo,
  maskSecrets,
  clearSessionCache
};
