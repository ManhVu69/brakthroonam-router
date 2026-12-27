const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');
const Database = require('better-sqlite3');
const { getDb } = require('../db');
const { resolveFlowCommand } = require('./workflowService');

// In-memory active request tracking for real-time Topology Graph
const activeRequests = new Map();

// Running agent process detection cache
let cachedRunningAgents = null;
let lastAgentCheckTimestamp = 0;
let lastAgSyncTime = 0;

function parseUtcTimestampMs(ts) {
  if (ts === null || ts === undefined || ts === '') return NaN;
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : NaN;
  const raw = String(ts).trim();
  if (!raw) return NaN;
  // SQLite CURRENT_TIMESTAMP produces "YYYY-MM-DD HH:MM:SS" in UTC without T or Z
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(raw)
    ? `${raw.replace(' ', 'T')}Z`
    : raw;
  return Date.parse(normalized);
}

function normalizeIsoTimestamp(ts) {
  const ms = parseUtcTimestampMs(ts);
  if (Number.isFinite(ms)) {
    return new Date(ms).toISOString();
  }
  return new Date().toISOString();
}

function markLogsCleared() {
  const db = getDb();
  const clearedAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO settings (key, value) VALUES ('usage_cleared_at', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(clearedAt);
  lastAgSyncTime = 0;
  return clearedAt;
}

function getLogsClearedAtMs(db) {
  try {
    const database = db || getDb();
    const row = database.prepare("SELECT value FROM settings WHERE key = 'usage_cleared_at'").get();
    const ms = parseUtcTimestampMs(row?.value);
    return Number.isFinite(ms) ? ms : 0;
  } catch {
    return 0;
  }
}

function getAntigravityActiveAccount(db) {
  let activeEmail = null;
  try {
    const appStoragePath = process.platform === 'win32'
      ? path.join(process.env.APPDATA || os.homedir(), 'Antigravity', 'app_storage.json')
      : path.join(os.homedir(), '.config', 'Antigravity', 'app_storage.json');
    if (fs.existsSync(appStoragePath)) {
      const data = JSON.parse(fs.readFileSync(appStoragePath, 'utf8'));
      if (data['agy.onboarding.lastLoginUsername'] && typeof data['agy.onboarding.lastLoginUsername'] === 'string') {
        activeEmail = data['agy.onboarding.lastLoginUsername'].trim();
      }
    }
  } catch (err) {}

  if (!activeEmail) {
    try {
      const googleAccPath = path.join(os.homedir(), '.gemini', 'google_accounts.json');
      if (fs.existsSync(googleAccPath)) {
        const data = JSON.parse(fs.readFileSync(googleAccPath, 'utf8'));
        if (data.active) activeEmail = data.active.trim();
      }
    } catch (err) {}
  }

  let accountName = activeEmail || 'google-antigravity';
  let accountId = 'google-antigravity';

  const database = db || (typeof getDb === 'function' ? getDb() : null);
  if (database && activeEmail) {
    try {
      const acc = database.prepare("SELECT id, name, email FROM provider_accounts WHERE email = ? AND is_active = 1 LIMIT 1").get(activeEmail);
      if (acc) {
        accountName = acc.email || acc.name;
        accountId = acc.id;
      } else {
        const anyAcc = database.prepare("SELECT id, name, email FROM provider_accounts WHERE email = ? LIMIT 1").get(activeEmail);
        if (anyAcc) {
          accountName = anyAcc.email || anyAcc.name;
          accountId = anyAcc.id;
        }
      }
    } catch (err) {}
  }

  return { email: activeEmail, accountName, accountId };
}

function roleToCombo(role = '') {
  const r = (role || '').toLowerCase();
  if (r.includes('review')) return 'combo-review';
  if (r.includes('test')) return 'combo-test';
  if (r.includes('plan')) return 'combo-plan';
  if (r.includes('ask') || r.includes('advisor')) return 'combo-ask';
  return 'combo-code';
}

function mapStepKeyToAgentRole(stepKey = '') {
  const key = String(stepKey || '').toLowerCase();
  if (key.includes('plan') || key.includes('spec') || key.includes('debug')) return 'planner';
  if (key.includes('test') || key.includes('security')) return 'tester';
  if (key.includes('review')) return 'reviewer';
  if (key.includes('ask') || key.includes('docs')) return 'advisor';
  if (key.includes('code') || key.includes('deploy')) return 'coder';
  return null;
}

function cleanToolArgValue(val) {
  if (typeof val !== 'string') return val;
  try {
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith('{') && val.endsWith('}')) ||
      (val.startsWith('[') && val.endsWith(']'))
    ) {
      return JSON.parse(val);
    }
  } catch {}
  return val;
}

function isPlanArtifactPath(filePath = '') {
  const p = String(filePath || '').trim();
  if (!p) return false;
  const inBrain = /[\\\/]\.gemini[\\\/]antigravity[\\\/]brain[\\\/]/i.test(p);
  const inPlansMd = /[\\\/]plans[\\\/].+\.md$/i.test(p);
  return inBrain || inPlansMd;
}

function isBuildOrTestCommand(cmdStr = '') {
  return /\b(build|compile|test|lint|oxlint|eslint|check|vitest|jest|tsc|pytest|cargo\s+test|go\s+test)\b|tests[\\\/]/i.test(String(cmdStr || ''));
}

function isCodeEditToolCall(tc) {
  if (!tc) return false;
  if (tc.name === 'edit_file') return true;
  if (tc.name === 'write_file') {
    const args = tc.args || tc.parameters || {};
    return !isPlanArtifactPath(cleanToolArgValue(args.Path) || '');
  }
  return false;
}

function isBuildOrTestToolCall(tc) {
  if (!tc || tc.name !== 'run_command') return false;
  const args = tc.args || tc.parameters || {};
  const cmd = cleanToolArgValue(args.CommandLine) || cleanToolArgValue(args.toolSummary) || '';
  return isBuildOrTestCommand(cmd);
}

function isReviewToolCall(tc) {
  if (!tc || !tc.name) return false;
  const name = String(tc.name);
  if (name.includes('browser') || name.includes('webview')) return true;
  const args = tc.args || tc.parameters || {};
  if (name === 'read_file') {
    const rawPath = String(cleanToolArgValue(args.Path) || '');
    return /browser_evidence|screenshot/i.test(rawPath);
  }
  if (name === 'invoke_subagent') {
    const meta = `${cleanToolArgValue(args.TypeName) || ''} ${cleanToolArgValue(args.Role) || ''}`;
    return /browser|review|inspect|verify|qa/i.test(meta);
  }
  return false;
}

function isSubagentTranscriptFile(transFile) {
  let fd = null;
  try {
    if (!fs.existsSync(transFile)) return false;
    fd = fs.openSync(transFile, 'r');
    const buf = Buffer.alloc(512);
    const bytesRead = fs.readSync(fd, buf, 0, 512, 0);
    fs.closeSync(fd);
    fd = null;
    const chunk = buf.toString('utf8', 0, bytesRead);
    return chunk.includes('"source":"SYSTEM"') && chunk.includes('sender=');
  } catch {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    return false;
  }
}

function classifyStepToolCallsRole(toolCalls = [], {
  hasCodeEditInTurn = false,
  hasTestRunInTurn = false,
  isReadOnlyFlow = false
} = {}) {
  if (!Array.isArray(toolCalls) || toolCalls.length === 0 || isReadOnlyFlow) {
    return null;
  }
  if (toolCalls.some(isCodeEditToolCall)) {
    return 'coder';
  }
  if (toolCalls.some(isBuildOrTestToolCall)) {
    return 'tester';
  }
  if (toolCalls.some(isReviewToolCall) && (hasCodeEditInTurn || hasTestRunInTurn)) {
    return 'reviewer';
  }
  return null;
}

function detectRoleFromTranscript(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return null;
  let detectedRole = null;
  let detectedSummary = '';
  let detectedFlowSlug = null;

  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const line = lines[i];
      if (!line.includes('USER_INPUT') && !line.includes('USER_EXPLICIT')) continue;
      const s = JSON.parse(line);
      // Strictly verify this is a real user prompt, NOT a tool output echoing user request text
      if (s.source !== 'USER_EXPLICIT' && s.type !== 'USER_INPUT') continue;

      const rawContent = String(s.content || '');
      const content = rawContent.toLowerCase();

      const flowMatch = rawContent.match(/(?:^|\s)([/#]flow(?=$|[\s:])[^\r\n]*)/i);
      if (flowMatch) {
        const normalized = flowMatch[1].replace(/^#flow\b/i, '/flow').trim();
        const resolved = resolveFlowCommand(normalized);
        if (resolved && resolved.matched) {
          detectedFlowSlug = resolved.flowSlug || 'custom';
          const firstKey = resolved.steps?.[0]?.key || '';
          detectedRole = mapStepKeyToAgentRole(firstKey) || (detectedFlowSlug === 'todo' ? 'todo' : 'coder');
          detectedSummary = resolved.flowName
            ? `Điều phối /flow ${detectedFlowSlug} (${resolved.flowName})`
            : 'Điều phối Multi-Flow (/flow)';
          break;
        }
        detectedFlowSlug = 'custom';
        detectedRole = 'coder';
        detectedSummary = 'Điều phối Multi-Flow (/flow)';
        break;
      }

      if (content.includes('/todo') || content.includes('#todo')) {
        detectedRole = 'todo';
        detectedFlowSlug = 'todo';
        detectedSummary = 'Chu trình phát triển toàn diện (/todo)';
        break;
      }
      if (content.includes('/ask') || content.includes('#ask') || content.includes('ck:ask')) {
        detectedRole = 'ask';
        detectedFlowSlug = 'ask';
        detectedSummary = 'Tư vấn kỹ thuật chuyên sâu qua 4 chuyên gia kiến trúc (/ask)';
        break;
      }
      if (content.includes('/planning') || content.includes('#planning') || content.includes('ck:plan')) {
        detectedRole = 'planner';
        detectedFlowSlug = 'planning';
        detectedSummary = 'Thiết kế kiến trúc & lập kế hoạch (/planning)';
        break;
      }
      if (content.includes('/test') || content.includes('#test') || content.includes('ck:test')) {
        detectedRole = 'tester';
        detectedSummary = 'Chạy kiểm thử tự động & xác minh (/test)';
        break;
      }
      if (content.includes('/review') || content.includes('#review') || content.includes('ck:code-review')) {
        detectedRole = 'reviewer';
        detectedSummary = 'Thẩm định mã nguồn, kiến trúc & bảo mật (/review)';
        break;
      }
      if (content.includes('/fix') || content.includes('#fix')) {
        detectedRole = 'coder';
        detectedFlowSlug = 'fix';
        detectedSummary = 'Sửa lỗi & khắc phục bug theo vết (/fix)';
        break;
      }
    } catch {}
  }

  return detectedRole ? { role: detectedRole, summary: detectedSummary, flowSlug: detectedFlowSlug } : null;
}

function detectAntigravityLiveSession() {
  const baseDir = path.join(process.env.AI_ROUTER_HOME_DIR || os.homedir(), '.gemini', 'antigravity');
  const brainDir = path.join(baseDir, 'brain');
  if (!fs.existsSync(brainDir)) return null;

  try {
    const dirs = fs.readdirSync(brainDir);
    let newestMtime = 0;
    let newestConvDir = null;
    let newestTransFile = null;

    const now = Date.now();

    for (const d of dirs) {
      const transFile = path.join(brainDir, d, '.system_generated', 'logs', 'transcript.jsonl');
      if (fs.existsSync(transFile)) {
        if (isSubagentTranscriptFile(transFile)) continue;
        try {
          const stat = fs.statSync(transFile);
          if (stat.mtimeMs > newestMtime) {
            newestMtime = stat.mtimeMs;
            newestConvDir = d;
            newestTransFile = transFile;
          }
        } catch {}
      }
    }

    if (!newestTransFile) return null;

    const ageMs = now - newestMtime;
    // Considered active streaming if written in last 30s; recent if in last 2 mins
    const isStreaming = ageMs < 30000;
    const isRecent = ageMs < 120000;

    if (!isRecent) return null;

    let model = 'gemini-3.8-flash-high';
    let role = 'coder';
    let lastStep = null;
    let promptPreview = '';

    const lines = fs.readFileSync(newestTransFile, 'utf8').trim().split('\n');

    for (let i = 0; i < Math.min(lines.length, 10); i++) {
      const l = lines[i];
      if (l.includes('Model Selection')) {
        const mMatch = l.match(/Model Selection` from \S+ to (.+?)\.\s*(?:No need|<)/i) || l.match(/Model Selection` from \S+ to ([^<\n\.]+)/i);
        if (mMatch && mMatch[1]) {
          model = mMatch[1].trim().toLowerCase().replace(/[\(\)]/g, '').replace(/\s+/g, '-').replace(/\.+$/, '');
        }
      }
    }

    // 1. Check active pipeline event (Real-time Phase has highest priority)
    let phaseDetected = false;
    const eventsFile = path.join(baseDir, '.pipeline', 'events.jsonl');
    if (fs.existsSync(eventsFile)) {
      try {
        const evStat = fs.statSync(eventsFile);
        if (now - evStat.mtimeMs < 120000) {
          const evLines = fs.readFileSync(eventsFile, 'utf8').trim().split('\n');
          for (let i = evLines.length - 1; i >= Math.max(0, evLines.length - 10); i--) {
            const ev = JSON.parse(evLines[i]);
            if (ev.agent?.model) model = ev.agent.model;
            if (ev.phase) {
              if (ev.phase.includes('ask')) {
                role = 'ask';
                promptPreview = ev.summary || 'Ban Cố Vấn Kỹ Thuật Trưởng (/ask)';
                phaseDetected = true;
              } else if (ev.phase.includes('review')) {
                role = 'reviewer';
                promptPreview = ev.summary || 'Thẩm định mã nguồn, kiến trúc & bảo mật (/review)';
                phaseDetected = true;
              } else if (ev.phase.includes('test')) {
                role = 'tester';
                promptPreview = ev.summary || 'Chạy kiểm thử tự động & sửa lỗi biên dịch (/test)';
                phaseDetected = true;
              } else if (ev.phase.includes('plan')) {
                role = 'planner';
                promptPreview = ev.summary || 'Thiết kế kiến trúc & lập kế hoạch (/planning)';
                phaseDetected = true;
              } else if (ev.phase.includes('code') || ev.phase.includes('coding')) {
                role = 'coder';
                promptPreview = ev.summary || 'Lập trình & triển khai mã nguồn (/fix, /todo)';
                phaseDetected = true;
              }
              break;
            }
          }
        }
      } catch {}
    }

    // 2. If no active pipeline event, extract role and intent from latest user prompt in transcript
    let lastUserStepIdx = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const l = lines[i];
        if (!l.includes('USER_INPUT') && !l.includes('USER_EXPLICIT')) continue;
        const s = JSON.parse(l);
        if ((s.source === 'USER_EXPLICIT' || s.type === 'USER_INPUT') && s.source !== 'MODEL') {
          lastUserStepIdx = i;
          break;
        }
      } catch {}
    }

    const transRole = detectRoleFromTranscript(lines);
    if (!phaseDetected && transRole) {
      role = transRole.role;
      promptPreview = transRole.summary;
    }

    // 3. Scan current turn for explicit [FLOW:...] markers and structured tool_calls
    const turnStart = lastUserStepIdx >= 0 ? lastUserStepIdx : Math.max(0, lines.length - 25);
    const markerRe = /\[FLOW:([a-z0-9_-]+)\s*[·\-|]\s*B(?:ước|uoc)\s*\d+\s*\/\s*\d+\s*:\s*([a-z0-9_-]+)\]/i;
    let markerDetected = false;
    let markerSlug = null;
    let markerStepKey = null;

    for (let i = lines.length - 1; i >= turnStart; i--) {
      const l = lines[i];
      if (!l.includes('[FLOW:')) continue;
      try {
        const s = JSON.parse(l);
        const content = typeof s.content === 'string' ? s.content : '';
        const match = content.match(markerRe);
        if (match) {
          markerSlug = String(match[1] || '').toLowerCase() || null;
          markerStepKey = String(match[2] || '').toLowerCase();
          break;
        }
      } catch {}
    }

    if (!phaseDetected && markerStepKey) {
      const markerRole = mapStepKeyToAgentRole(markerStepKey);
      if (markerRole) {
        role = markerRole;
        promptPreview = `Đang thực thi bước ${markerStepKey} (/flow)`;
        markerDetected = true;
      }
    }

    const isReadOnlyFlow = Boolean(
      transRole?.flowSlug === 'ask' ||
      transRole?.flowSlug === 'planning' ||
      role === 'ask' ||
      role === 'advisor'
    );

    const turnToolSteps = [];
    let hasCodeEditInTurn = false;
    let hasTestRunInTurn = false;

    for (let i = turnStart; i < lines.length; i++) {
      try {
        const s = JSON.parse(lines[i]);
        if ((s.source === 'MODEL' || s.type === 'PLANNER_RESPONSE') && Array.isArray(s.tool_calls) && s.tool_calls.length > 0) {
          turnToolSteps.push(s.tool_calls);
          if (s.tool_calls.some(isCodeEditToolCall)) {
            hasCodeEditInTurn = true;
          }
          if (s.tool_calls.some((tc) => isBuildOrTestToolCall(tc) || (hasCodeEditInTurn && tc?.name === 'run_command'))) {
            hasTestRunInTurn = true;
          }
        }
      } catch {}
    }

    if (!phaseDetected && !markerDetected) {
      for (let i = turnToolSteps.length - 1; i >= 0; i--) {
        const inferredRole = classifyStepToolCallsRole(turnToolSteps[i], {
          hasCodeEditInTurn,
          hasTestRunInTurn,
          isReadOnlyFlow
        });
        if (inferredRole) {
          role = inferredRole;
          if (inferredRole === 'coder') {
            promptPreview = 'Lập trình & chỉnh sửa mã nguồn (/code)';
          } else if (inferredRole === 'tester') {
            promptPreview = 'Chạy kiểm thử tự động, build verification & linter (/test)';
          } else if (inferredRole === 'reviewer') {
            promptPreview = 'Thẩm định mã nguồn & kiểm chứng kết quả (/review)';
          }
          phaseDetected = true;
          break;
        }
      }
    }

    if (role === 'todo') {
      role = 'planner';
      promptPreview = 'Chu trình phát triển toàn diện (/todo)';
    }

    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const s = JSON.parse(lines[i]);
        if (s.type === 'PLANNER_RESPONSE' || s.input_tokens || s.tool_calls) {
          lastStep = s;
          break;
        }
      } catch {}
    }

    const promptTokens = lastStep?.input_tokens || 2400;
    const completionTokens = lastStep?.output_tokens || 350;
    const totalTokens = promptTokens + completionTokens;

    const activeAcc = getAntigravityActiveAccount(getDb());

    return {
      id: `antigravity-live-${newestConvDir}`,
      conversationId: newestConvDir,
      agentRole: role,
      flowSlug: markerSlug || transRole?.flowSlug || null,
      flowStep: markerStepKey || null,
      model: model,
      requestedModel: roleToCombo(role),
      provider: 'antigravity',
      accountName: activeAcc.accountName,
      status: isStreaming ? 'streaming' : 'recent',
      isStreaming,
      isRecent,
      ageMs,
      promptTokens,
      completionTokens,
      totalTokens,
      task: promptPreview || 'Đang thực thi tác vụ trong Google Antigravity',
      startTime: newestMtime
    };
  } catch (err) {
    return null;
  }
}

const activeFlowContextCache = new Map();

function _clearFlowContextCache() {
  activeFlowContextCache.clear();
}

function detectActiveFlowContext() {
  const homeKey = process.env.AI_ROUTER_HOME_DIR || os.homedir();
  const cached = activeFlowContextCache.get(homeKey);
  const now = Date.now();
  if (cached && (now - cached.ts) < 1500) {
    return cached.value;
  }

  let value = null;
  try {
    const live = detectAntigravityLiveSession();
    if (live && (live.flowSlug || live.flowStep)) {
      value = {
        flowSlug: live.flowSlug || null,
        flowStep: live.flowStep || null
      };
    }
  } catch {
    value = null;
  }

  activeFlowContextCache.set(homeKey, { ts: now, value });
  return value;
}

function getFlowTelemetryMap(days = 7) {
  const db = getDb();
  const windowDays = Math.min(90, Math.max(1, parseInt(days, 10) || 7));
  const modifier = `-${windowDays} days`;

  const aggRows = db.prepare(`
    SELECT
      LOWER(TRIM(flow_slug)) as flow_slug,
      COUNT(*) as runs,
      SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) as ok_runs,
      COALESCE(SUM(total_tokens), 0) as total_tokens,
      COALESCE(AVG(total_tokens), 0) as avg_tokens,
      COALESCE(AVG(CASE WHEN duration_ms > 0 THEN duration_ms ELSE NULL END), 0) as avg_duration_ms,
      MAX(timestamp) as last_used
    FROM usage_logs
    WHERE flow_slug IS NOT NULL AND TRIM(flow_slug) != ''
      AND datetime(timestamp) >= datetime('now', ?)
    GROUP BY LOWER(TRIM(flow_slug))
  `).all(modifier);

  const stepRows = db.prepare(`
    SELECT
      LOWER(TRIM(flow_slug)) as flow_slug,
      LOWER(TRIM(flow_step)) as flow_step,
      COALESCE(SUM(total_tokens), 0) as step_tokens
    FROM usage_logs
    WHERE flow_slug IS NOT NULL AND TRIM(flow_slug) != ''
      AND flow_step IS NOT NULL AND TRIM(flow_step) != ''
      AND datetime(timestamp) >= datetime('now', ?)
    GROUP BY LOWER(TRIM(flow_slug)), LOWER(TRIM(flow_step))
    ORDER BY step_tokens DESC
  `).all(modifier);

  const topStepBySlug = new Map();
  for (const row of stepRows) {
    if (!topStepBySlug.has(row.flow_slug)) {
      topStepBySlug.set(row.flow_slug, {
        topStep: row.flow_step,
        topStepTokens: Number(row.step_tokens || 0)
      });
    }
  }

  const telemetry = {};
  for (const r of aggRows) {
    const runs = Number(r.runs || 0);
    const okRuns = Number(r.ok_runs || 0);
    const top = topStepBySlug.get(r.flow_slug);
    telemetry[r.flow_slug] = {
      runs,
      okRuns,
      okRate: runs > 0 ? Math.round((okRuns / runs) * 100) : 100,
      totalTokens: Number(r.total_tokens || 0),
      avgTokens: Math.round(Number(r.avg_tokens || 0)),
      avgDurationMs: Math.round(Number(r.avg_duration_ms || 0)),
      topStep: top ? top.topStep : null,
      topStepTokens: top ? top.topStepTokens : 0,
      lastUsed: r.last_used || null
    };
  }
  return telemetry;
}

function syncAntigravityUsage(options = {}) {
  const { force = false, brainDir: overrideBrainDir = null } = options || {};
  const now = Date.now();
  if (!force && (now - lastAgSyncTime < 3000)) return;
  lastAgSyncTime = now;

  const baseDir = path.join(process.env.AI_ROUTER_HOME_DIR || os.homedir(), '.gemini', 'antigravity');
  const brainDir = overrideBrainDir || path.join(baseDir, 'brain');
  if (!fs.existsSync(brainDir)) return;

  const db = getDb();
  const { accountName, accountId } = getAntigravityActiveAccount(db);
  const clearedAtMs = getLogsClearedAtMs(db);

  // Collect MITM timestamps (DB, live memory logs, active requests) to prevent double-counting
  const mitmTimestamps = [];
  let isMitmActive = false;
  try {
    const mitmDbRows = db.prepare(`
      SELECT timestamp FROM usage_logs
      WHERE source = 'mitm' AND datetime(timestamp) >= datetime('now', '-26 hours')
    `).all();
    for (const r of mitmDbRows) {
      const ms = parseUtcTimestampMs(r.timestamp);
      if (Number.isFinite(ms)) mitmTimestamps.push(ms);
    }
  } catch {}

  for (const req of activeRequests.values()) {
    if (req.source === 'mitm' && Number.isFinite(req.startTime)) {
      mitmTimestamps.push(req.startTime);
    }
  }

  try {
    const mitmSvc = require('./antigravityMitmService');
    const mitmStatus = mitmSvc.getMitmStatus?.();
    isMitmActive = Boolean(mitmStatus?.isRunning);
    const recentMitm = mitmSvc.getRecentMitmLogs?.(50) || [];
    for (const m of recentMitm) {
      const ms = parseUtcTimestampMs(m.timestamp);
      if (Number.isFinite(ms)) mitmTimestamps.push(ms);
    }
  } catch {}

  const MITM_DEDUP_WINDOW_MS = 120 * 1000;
  const isCoveredByMitm = (stepMs) => {
    if (!Number.isFinite(stepMs)) return false;
    if (mitmTimestamps.some((mMs) => Math.abs(mMs - stepMs) <= MITM_DEDUP_WINDOW_MS)) {
      return true;
    }
    if (
      isMitmActive &&
      activeRequests.size > 0 &&
      Array.from(activeRequests.values()).some((r) => r.source === 'mitm') &&
      Math.abs(now - stepMs) <= 30000
    ) {
      return true;
    }
    return false;
  };

  let pipelineModel = 'gemini-3.8-flash-high';
  let pipelineRole = 'coder';
  const eventsFile = path.join(baseDir, '.pipeline', 'events.jsonl');
  if (fs.existsSync(eventsFile)) {
    try {
      const evLines = fs.readFileSync(eventsFile, 'utf8').trim().split('\n');
      for (let i = evLines.length - 1; i >= Math.max(0, evLines.length - 10); i--) {
        const ev = JSON.parse(evLines[i]);
        if (ev.agent?.model) pipelineModel = ev.agent.model;
        if (ev.phase) {
          if (ev.phase.includes('plan')) pipelineRole = 'planner';
          else if (ev.phase.includes('review')) pipelineRole = 'reviewer';
          else if (ev.phase.includes('test')) pipelineRole = 'tester';
          else pipelineRole = 'coder';
        }
        break;
      }
    } catch {}
  }

  const checkStmt = db.prepare("SELECT id FROM usage_logs WHERE external_id = ?");
  const insertStmt = db.prepare(`
    INSERT INTO usage_logs (
      timestamp, provider, account_id, account_name, model, requested_model, agent_role,
      prompt_tokens, completion_tokens, total_tokens, duration_ms, status, source, external_id,
      flow_slug, flow_step
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  try {
    const dirs = fs.readdirSync(brainDir);
    const toInsert = [];

    for (const d of dirs) {
      const transFile = path.join(brainDir, d, '.system_generated', 'logs', 'transcript.jsonl');
      if (!fs.existsSync(transFile)) continue;

      const stat = fs.statSync(transFile);
      if (now - stat.mtimeMs > 24 * 3600 * 1000) continue;

      const lines = fs.readFileSync(transFile, 'utf8').trim().split('\n');
      let convModel = pipelineModel;

      for (let i = 0; i < Math.min(lines.length, 10); i++) {
        const l = lines[i];
        if (l.includes('Model Selection')) {
          const mMatch = l.match(/Model Selection` from \S+ to (.+?)\.\s*(?:No need|<)/i) || l.match(/Model Selection` from \S+ to ([^<\n\.]+)/i);
          if (mMatch && mMatch[1]) {
            convModel = mMatch[1].trim().toLowerCase().replace(/[\(\)]/g, '').replace(/\s+/g, '-').replace(/\.+$/, '');
          }
        }
      }

      const transRole = detectRoleFromTranscript(lines);
      let convRole = transRole?.role || pipelineRole;
      if (convRole === 'todo') convRole = 'planner';
      const convFlowSlug = transRole?.flowSlug || null;
      let turnRole = convRole;
      let turnFlowSlug = convFlowSlug;
      let activeMarkerStep = null;
      let activeMarkerSlug = convFlowSlug;
      let hasCodeEditInTurn = false;
      let hasTestRunInTurn = false;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.includes('USER_INPUT') || line.includes('USER_EXPLICIT')) {
          try {
            const userStep = JSON.parse(line);
            if ((userStep.source === 'USER_EXPLICIT' || userStep.type === 'USER_INPUT') && userStep.source !== 'MODEL') {
              hasCodeEditInTurn = false;
              hasTestRunInTurn = false;
              activeMarkerStep = null;
              const lineRole = detectRoleFromTranscript([line]);
              if (lineRole) {
                turnRole = lineRole.role === 'todo' ? 'planner' : lineRole.role;
                turnFlowSlug = lineRole.flowSlug || convFlowSlug;
                activeMarkerSlug = lineRole.flowSlug || convFlowSlug;
              }
            }
          } catch {}
        }
        if (line.includes('[FLOW:')) {
          const markerMatch = line.match(/\[FLOW:([a-z0-9_-]+)\s*[·\-|]\s*B(?:ước|uoc)\s*\d+\s*\/\s*\d+\s*:\s*([a-z0-9_-]+)\]/i);
          if (markerMatch) {
            activeMarkerSlug = String(markerMatch[1] || '').toLowerCase() || activeMarkerSlug;
            activeMarkerStep = String(markerMatch[2] || '').toLowerCase() || null;
          }
        }
        if (!line.includes('"PLANNER_RESPONSE"') && !line.includes('"input_tokens"')) continue;

        try {
          const step = JSON.parse(line);
          if (step.source === 'MODEL' && Array.isArray(step.tool_calls) && step.tool_calls.length > 0) {
            if (step.tool_calls.some(isCodeEditToolCall)) {
              hasCodeEditInTurn = true;
            }
            if (step.tool_calls.some((tc) => isBuildOrTestToolCall(tc) || (hasCodeEditInTurn && tc?.name === 'run_command'))) {
              hasTestRunInTurn = true;
            }
          }
          if (step.source === 'MODEL' && (step.input_tokens || step.output_tokens)) {
            const extId = `ag-${d}-${step.step_index}`;
            const exists = checkStmt.get(extId);
            if (!exists) {
              const pTokens = step.input_tokens || 1000;
              const cTokens = step.output_tokens || 100;
              const tTokens = pTokens + cTokens;
              const ts = normalizeIsoTimestamp(step.created_at || new Date(stat.mtimeMs).toISOString());
              const stepMs = parseUtcTimestampMs(ts);

              if (clearedAtMs > 0 && Number.isFinite(stepMs) && stepMs <= clearedAtMs) {
                continue;
              }
              if (Number.isFinite(stepMs) && isCoveredByMitm(stepMs)) {
                continue;
              }

              const isReadOnlyTurn = Boolean(
                activeMarkerSlug === 'ask' ||
                activeMarkerSlug === 'planning' ||
                turnFlowSlug === 'ask' ||
                turnFlowSlug === 'planning' ||
                turnRole === 'ask' ||
                turnRole === 'advisor'
              );
              const inferredRole = classifyStepToolCallsRole(step.tool_calls, {
                hasCodeEditInTurn,
                hasTestRunInTurn,
                isReadOnlyFlow: isReadOnlyTurn
              });
              const stepRole = mapStepKeyToAgentRole(activeMarkerStep) || inferredRole || turnRole;

              toInsert.push({
                ts,
                model: convModel,
                role: stepRole,
                pTokens,
                cTokens,
                tTokens,
                extId,
                flowSlug: activeMarkerSlug,
                flowStep: activeMarkerStep
              });
            }
          }
        } catch {}
      }
    }

    if (toInsert.length > 0) {
      const insertMany = db.transaction((items) => {
        for (const item of items) {
          insertStmt.run(
            item.ts,
            'antigravity',
            accountId,
            accountName,
            item.model,
            item.model,
            item.role,
            item.pTokens,
            item.cTokens,
            item.tTokens,
            0,
            'ok',
            'transcript',
            item.extId,
            item.flowSlug || null,
            item.flowStep || null
          );
        }
      });
      insertMany(toInsert);
    }
  } catch (err) {}
}

function detectRunningAgents() {
  const now = Date.now();
  if (cachedRunningAgents && (now - lastAgentCheckTimestamp < 15000)) {
    return cachedRunningAgents;
  }
  lastAgentCheckTimestamp = now;

  const detected = [];
  const liveAg = detectAntigravityLiveSession();

  try {
    const stdout = execSync('tasklist /FO CSV /NH', { encoding: 'utf-8', timeout: 2000 });
    const lower = stdout.toLowerCase();
    
    if (lower.includes('antigravity.exe')) {
      detected.push({
        id: 'antigravity',
        name: 'Google Antigravity',
        type: 'AI Agent IDE',
        status: liveAg?.isStreaming ? 'streaming' : 'running',
        processName: 'Antigravity.exe',
        isPrimary: true,
        activeModel: liveAg?.model || 'gemini-3.8-flash-high',
        activeRole: liveAg?.agentRole || 'coder',
        activeTask: liveAg?.task || ''
      });
    }
    if (lower.includes('code.exe')) {
      detected.push({
        id: 'code',
        name: 'VS Code / Claude Code',
        type: 'IDE / Agent',
        status: 'running',
        processName: 'Code.exe',
        isPrimary: detected.length === 0
      });
    }
    if (lower.includes('cursor.exe')) {
      detected.push({
        id: 'cursor',
        name: 'Cursor',
        type: 'AI Editor',
        status: 'running',
        processName: 'Cursor.exe',
        isPrimary: detected.length === 0
      });
    }
  } catch (err) {
    // Fallback if tasklist command is restricted
    detected.push({
      id: 'antigravity',
      name: 'Google Antigravity',
      type: 'AI Agent IDE',
      status: liveAg?.isStreaming ? 'streaming' : 'running',
      processName: 'Antigravity.exe',
      isPrimary: true,
      activeModel: liveAg?.model || 'gemini-3.8-flash-high',
      activeRole: liveAg?.agentRole || 'coder',
      activeTask: liveAg?.task || ''
    });
  }

  cachedRunningAgents = detected;
  return detected;
}

function addActiveRequest(id, info) {
  activeRequests.set(id, {
    id,
    ...info,
    startTime: Date.now()
  });
}

function removeActiveRequest(id) {
  activeRequests.delete(id);
}

function getActiveRequests() {
  // Prune any requests older than 45s
  const now = Date.now();
  for (const [id, req] of activeRequests.entries()) {
    if (now - req.startTime > 45000) {
      activeRequests.delete(id);
    }
  }
  const list = Array.from(activeRequests.values());

  // Also include real-time Antigravity conversation ONLY if no live MITM trace is active
  if (!list.some(r => r.source === 'mitm')) {
    const liveAg = detectAntigravityLiveSession();
    if (liveAg && liveAg.isStreaming) {
      if (!list.some(r => r.id === liveAg.id)) {
        list.unshift(liveAg);
      }
    }
  }

  return list;
}

function logUsage({
  provider,
  account_id,
  account_name,
  model,
  requested_model = null,
  agent_role = null,
  prompt_tokens = 0,
  completion_tokens = 0,
  duration_ms = 0,
  status = 'ok',
  source = 'proxy',
  original_account = null,
  account_tier = null,
  swap_reason = null,
  http_status = 200,
  attempts_json = null,
  is_downgraded = 0,
  flow_slug = null,
  flow_step = null,
  timestamp = null
}) {
  const db = getDb();
  const total_tokens = prompt_tokens + completion_tokens;
  const tsIso = normalizeIsoTimestamp(timestamp);

  let resolvedFlowSlug = flow_slug ? String(flow_slug).trim().toLowerCase() : null;
  let resolvedFlowStep = flow_step ? String(flow_step).trim().toLowerCase() : null;
  if (!resolvedFlowSlug && typeof requested_model === 'string' && /^flow:/i.test(requested_model.trim())) {
    const parts = requested_model.trim().slice(5).split(':');
    resolvedFlowSlug = parts[0] ? parts[0].trim().toLowerCase() : null;
    if (!resolvedFlowStep && parts[1]) {
      resolvedFlowStep = parts[1].trim().toLowerCase();
    }
  }

  db.prepare(`
    INSERT INTO usage_logs (
      timestamp, provider, account_id, account_name, model, requested_model, agent_role,
      prompt_tokens, completion_tokens, total_tokens,
      duration_ms, status, source, original_account, account_tier,
      swap_reason, http_status, attempts_json, is_downgraded, flow_slug, flow_step
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    tsIso,
    provider,
    account_id,
    account_name,
    model,
    requested_model || model,
    agent_role || 'custom',
    prompt_tokens,
    completion_tokens,
    total_tokens,
    duration_ms,
    status,
    source,
    original_account,
    account_tier,
    swap_reason,
    http_status,
    attempts_json,
    is_downgraded ? 1 : 0,
    resolvedFlowSlug,
    resolvedFlowStep
  );
}

function syncNineRouterUsage() {
  syncAntigravityUsage();
}

function getUsageSummary() {
  syncNineRouterUsage();
  const db = getDb();

  // Overall totals
  const totals = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END), 0) as total_requests,
      COALESCE(SUM(CASE WHEN status != 'ok' THEN 1 ELSE 0 END), 0) as error_requests,
      COALESCE(SUM(CASE WHEN status = 'ok' THEN prompt_tokens ELSE 0 END), 0) as total_prompt_tokens,
      COALESCE(SUM(CASE WHEN status = 'ok' THEN completion_tokens ELSE 0 END), 0) as total_completion_tokens,
      COALESCE(SUM(CASE WHEN status = 'ok' THEN total_tokens ELSE 0 END), 0) as total_tokens,
      COALESCE(ROUND(AVG(CASE WHEN status = 'ok' AND duration_ms > 0 THEN duration_ms ELSE NULL END)), 0) as avg_latency_ms
    FROM usage_logs
  `).get();

  // Breakdown by Model
  const byModel = db.prepare(`
    SELECT
      model,
      provider,
      COUNT(*) as requests,
      COALESCE(SUM(prompt_tokens), 0) as prompt_tokens,
      COALESCE(SUM(completion_tokens), 0) as completion_tokens,
      COALESCE(SUM(total_tokens), 0) as total_tokens,
      MAX(timestamp) as last_used
    FROM usage_logs
    GROUP BY model, provider
    ORDER BY total_tokens DESC
  `).all();

  // Breakdown by Account
  const byAccount = db.prepare(`
    SELECT
      account_id,
      account_name,
      provider,
      COUNT(*) as requests,
      COALESCE(SUM(prompt_tokens), 0) as prompt_tokens,
      COALESCE(SUM(completion_tokens), 0) as completion_tokens,
      COALESCE(SUM(total_tokens), 0) as total_tokens,
      MAX(timestamp) as last_used
    FROM usage_logs
    GROUP BY account_id, account_name, provider
    ORDER BY total_tokens DESC
  `).all();

  // Breakdown by Provider
  const byProvider = db.prepare(`
    SELECT
      provider,
      COUNT(*) as requests,
      COALESCE(SUM(prompt_tokens), 0) as prompt_tokens,
      COALESCE(SUM(completion_tokens), 0) as completion_tokens,
      COALESCE(SUM(total_tokens), 0) as total_tokens,
      MAX(timestamp) as last_used
    FROM usage_logs
    GROUP BY provider
    ORDER BY total_tokens DESC
  `).all();

  // Breakdown by Source (mitm, proxy, transcript)
  const bySource = db.prepare(`
    SELECT
      COALESCE(source, 'proxy') as source,
      COUNT(*) as requests,
      COALESCE(SUM(total_tokens), 0) as total_tokens
    FROM usage_logs
    GROUP BY COALESCE(source, 'proxy')
    ORDER BY total_tokens DESC
  `).all();

  // Breakdown by /flow slug
  const byFlow = db.prepare(`
    SELECT
      COALESCE(NULLIF(flow_slug, ''), 'untagged') as flow_slug,
      COUNT(*) as requests,
      SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) as ok_requests,
      COALESCE(SUM(prompt_tokens), 0) as prompt_tokens,
      COALESCE(SUM(completion_tokens), 0) as completion_tokens,
      COALESCE(SUM(total_tokens), 0) as total_tokens,
      MAX(timestamp) as last_used
    FROM usage_logs
    GROUP BY COALESCE(NULLIF(flow_slug, ''), 'untagged')
    ORDER BY total_tokens DESC
  `).all();

  return {
    totals,
    byModel,
    byAccount,
    byProvider,
    bySource,
    byFlow,
    activeRequests: getActiveRequests()
  };
}

function getRecentLogs(limit = 50, filters = {}) {
  syncNineRouterUsage();
  const db = getDb();
  const clampedLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const where = [];
  const params = [];

  if (filters && filters.source && filters.source !== 'all') {
    where.push("COALESCE(source, 'proxy') = ?");
    params.push(String(filters.source));
  }
  if (filters && filters.provider && filters.provider !== 'all') {
    where.push('provider = ?');
    params.push(String(filters.provider));
  }
  if (filters && filters.flow_slug && filters.flow_slug !== 'all') {
    where.push("COALESCE(NULLIF(flow_slug, ''), 'untagged') = ?");
    params.push(String(filters.flow_slug));
  }
  if (filters && (filters.status === 'ok' || filters.status === 'error')) {
    where.push('status = ?');
    params.push(filters.status);
  }
  const q = filters && typeof filters.q === 'string' ? filters.q.trim().toLowerCase() : '';
  if (q) {
    const like = `%${q}%`;
    where.push("(LOWER(model) LIKE ? OR LOWER(COALESCE(requested_model, '')) LIKE ? OR LOWER(account_name) LIKE ? OR LOWER(provider) LIKE ? OR LOWER(COALESCE(flow_slug, '')) LIKE ? OR LOWER(COALESCE(flow_step, '')) LIKE ?)");
    params.push(like, like, like, like, like, like);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  return db.prepare(`
    SELECT id, timestamp, provider, account_id, account_name, model,
           requested_model, agent_role, flow_slug, flow_step,
           prompt_tokens, completion_tokens, total_tokens, duration_ms, status, external_id,
           source, original_account, account_tier, swap_reason, http_status, attempts_json, is_downgraded
    FROM usage_logs
    ${whereSql}
    ORDER BY datetime(timestamp) DESC, id DESC
    LIMIT ?
  `).all(...params, clampedLimit);
}

function getHourlyChartData(hours = 24) {
  const windowHours = hours === 48 ? 48 : 24;
  syncNineRouterUsage();
  const db = getDb();
  return db.prepare(`
    SELECT
      strftime('%Y-%m-%dT%H:00:00Z', timestamp) as time_slot,
      COUNT(*) as requests,
      COALESCE(SUM(prompt_tokens), 0) as prompt_tokens,
      COALESCE(SUM(completion_tokens), 0) as completion_tokens,
      COALESCE(SUM(total_tokens), 0) as total_tokens,
      SUM(CASE WHEN source = 'mitm' THEN 1 ELSE 0 END) as mitm_requests,
      SUM(CASE WHEN COALESCE(source, 'proxy') = 'proxy' THEN 1 ELSE 0 END) as proxy_requests,
      SUM(CASE WHEN source = 'transcript' THEN 1 ELSE 0 END) as transcript_requests
    FROM usage_logs
    WHERE datetime(timestamp) >= datetime('now', ?)
    GROUP BY time_slot
    ORDER BY time_slot ASC
  `).all(`-${windowHours} hours`);
}

module.exports = {
  addActiveRequest,
  removeActiveRequest,
  getActiveRequests,
  detectRunningAgents,
  detectRoleFromTranscript,
  detectAntigravityLiveSession,
  detectActiveFlowContext,
  _clearFlowContextCache,
  getFlowTelemetryMap,
  roleToCombo,
  logUsage,
  getUsageSummary,
  getRecentLogs,
  getHourlyChartData,
  syncNineRouterUsage,
  syncAntigravityUsage,
  markLogsCleared,
  parseUtcTimestampMs,
  normalizeIsoTimestamp
};
