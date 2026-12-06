import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Sparkles, Activity, Zap, Brain, Code2,
  TestTube, ShieldCheck, Send, X, ChevronDown, ChevronUp,
  Terminal, Copy, Check, RefreshCw, Layers
} from 'lucide-react';
import CustomSelect from './CustomSelect';

const COMBO_SHADOW_CLASSES = [
  'usage-svg-shadow-mint',
  'usage-svg-shadow-sky',
  'usage-svg-shadow-peach'
];

const COMBO_BADGE_CLASSES = [
  'is-mint',
  'is-sky',
  'is-peach'
];

function parseUtcTimestamp(ts) {
  if (!ts) return null;
  if (typeof ts === 'number') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const raw = String(ts).trim();
  if (!raw) return null;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(raw)
    ? `${raw.replace(' ', 'T')}Z`
    : raw;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

function nowTimestampMs() {
  return Date.now();
}

function formatShortTime(ts) {
  const d = parseUtcTimestamp(ts);
  if (!d) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function inferProviderFromModel(model = '') {
  const m = String(model || '').toLowerCase();
  if (!m) return 'gemini';
  if (m.includes('4.6') || m.includes('hydrogen') || m.includes('argon') || m.includes('carbon') || m.includes('neon') || m.includes('gpt-oss')) {
    return 'gemini';
  }
  if (m.includes('claude')) return 'claude';
  if (m.includes('gpt-') || m.includes('o1') || m.includes('o3') || m.includes('codex') || m.includes('sol') || m.includes('astra') || m.includes('6.2') || m.includes('5.6')) {
    return 'codex';
  }
  return 'gemini';
}

function truncateMiddleOrEnd(str = '', maxLen = 24) {
  const text = String(str || '');
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(4, maxLen - 1))}…`;
}

function buildProviderSubline(providerObj, fallbackText) {
  if (!providerObj) return fallbackText;
  const models = Array.isArray(providerObj.models) ? providerObj.models : [];
  const activeCount = Number(providerObj.activeCount ?? providerObj.connectedCount ?? 0);
  const topNames = models.slice(0, 2).map((m) => m.id).join(' · ');
  if (topNames) {
    const compact = truncateMiddleOrEnd(topNames, 24);
    return activeCount > 0 ? `${compact} · ${activeCount} acc` : compact;
  }
  return activeCount > 0 ? `${fallbackText} · ${activeCount} acc` : fallbackText;
}

export default function TopologyGraph({ activeRequests = [], recentLogs = [], detectedAgents = [], onRefresh }) {
  const [combosList, setCombosList] = useState([]);
  const [providersMap, setProvidersMap] = useState({});
  const [testingRole, setTestingRole] = useState(null);
  const [customPrompt, setCustomPrompt] = useState('');
  const [selectedRole, setSelectedRole] = useState('combo-code');
  const [liveStream, setLiveStream] = useState(null);
  const [showReasoning, setShowReasoning] = useState(true);
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => nowTimestampMs());
  const terminalBoxRef = useRef(null);
  const selectedRoleRef = useRef(selectedRole);

  useEffect(() => {
    selectedRoleRef.current = selectedRole;
  }, [selectedRole]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(nowTimestampMs()), 5000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let mounted = true;
    const fetchMeta = async () => {
      try {
        const [combosRes, provRes] = await Promise.all([
          fetch('/api/combos'),
          fetch('/api/providers')
        ]);
        if (!mounted) return;
        if (combosRes.ok) {
          const data = await combosRes.json();
          if (Array.isArray(data) && data.length > 0) {
            setCombosList(data);
            const activeOnly = data.filter((c) => c.is_active !== 0);
            if (activeOnly.length > 0 && !activeOnly.some((c) => c.name === selectedRoleRef.current)) {
              setSelectedRole(activeOnly[0].name);
            }
          }
        }
        if (provRes.ok) {
          const provData = await provRes.json();
          if (Array.isArray(provData)) {
            const map = {};
            for (const p of provData) {
              if (p?.id) map[p.id] = p;
            }
            setProvidersMap(map);
          }
        }
      } catch (e) {
        console.error('Failed to fetch topology metadata:', e);
      }
    };

    const timer = setTimeout(fetchMeta, 0);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, []);

  const activeCombos = combosList.filter((c) => c.is_active !== 0);
  const displayCombos = activeCombos.length > 0
    ? activeCombos
    : [
        { name: 'combo-plan', models: ['gemini-4-hydrogen-high'] },
        { name: 'combo-code', models: ['gemini-4-hydrogen-high'] },
        { name: 'combo-test', models: ['gemini-3-flash'] },
        { name: 'combo-review', models: ['gemini-4-hydrogen-high'] },
        { name: 'combo-ask', models: ['gemini-4-hydrogen-high'] }
      ];

  const getComboMeta = (name = '', idx = 0) => {
    const n = (name || '').toLowerCase();
    if (n.includes('plan')) return { name: 'Planner Agent', role: 'planner', shadowCls: 'usage-svg-shadow-sky', badgeCls: 'is-sky', icon: Brain };
    if (n.includes('code')) return { name: 'Lead Coder', role: 'coder', shadowCls: 'usage-svg-shadow-mint', badgeCls: 'is-mint', icon: Code2 };
    if (n.includes('test')) return { name: 'Automated Tester', role: 'tester', shadowCls: 'usage-svg-shadow-peach', badgeCls: 'is-peach', icon: TestTube };
    if (n.includes('review')) return { name: 'Parallel Reviewer', role: 'reviewer', shadowCls: 'usage-svg-shadow-peach', badgeCls: 'is-peach', icon: ShieldCheck };
    if (n.includes('ask')) return { name: 'Principal Advisor', role: 'ask', shadowCls: 'usage-svg-shadow-mint', badgeCls: 'is-nav', icon: Sparkles };
    return {
      name: name,
      role: name,
      shadowCls: COMBO_SHADOW_CLASSES[idx % COMBO_SHADOW_CLASSES.length],
      badgeCls: COMBO_BADGE_CLASSES[idx % COMBO_BADGE_CLASSES.length],
      icon: Layers
    };
  };

  useEffect(() => {
    if (liveStream?.status === 'streaming' && terminalBoxRef.current) {
      terminalBoxRef.current.scrollTop = terminalBoxRef.current.scrollHeight;
    }
  }, [liveStream?.content, liveStream?.reasoning, liveStream?.status]);

  const primaryAgent = (detectedAgents && detectedAgents.length > 0)
    ? (detectedAgents.find((a) => a.id === 'antigravity') || detectedAgents[0])
    : null;
  const hasRunningAgent = Boolean(primaryAgent);

  const latestLog = recentLogs.length > 0 ? recentLogs[0] : null;
  const latestLogAge = useMemo(() => {
    const d = latestLog ? parseUtcTimestamp(latestLog.timestamp) : null;
    return d ? (nowMs - d.getTime()) : Infinity;
  }, [latestLog, nowMs]);

  const activeReq = activeRequests.length > 0 ? activeRequests[0] : null;
  const isStreaming = liveStream?.status === 'streaming' || Boolean(activeReq);
  const isRecent = !isStreaming && (latestLogAge < 15000 || liveStream?.status === 'completed');

  const isComboActive = (comboName = '') => {
    const cName = comboName.toLowerCase();
    const cleanCombo = cName.replace('combo-', '');

    if (liveStream?.model?.toLowerCase() === cName || (liveStream?.role && cleanCombo.includes(liveStream.role.toLowerCase()))) {
      return true;
    }

    const checkMatch = (role = '', reqModel = '') => {
      const r = (role || '').toLowerCase();
      const m = (reqModel || '').toLowerCase();
      if (m === cName || r === cName) return true;
      if (m && (m.includes(cleanCombo) || cleanCombo.includes(m))) return true;
      if (r && (r.includes(cleanCombo) || cleanCombo.includes(r))) return true;
      if (cleanCombo === 'review' && r.includes('review')) return true;
      if (cleanCombo === 'code' && r.includes('code')) return true;
      if (cleanCombo === 'test' && r.includes('test')) return true;
      if (cleanCombo === 'plan' && r.includes('plan')) return true;
      if (cleanCombo === 'ask' && r.includes('ask')) return true;
      return false;
    };

    if (activeReq) {
      if (checkMatch(activeReq.agentRole, activeReq.requestedModel || activeReq.requested_model)) {
        return true;
      }
    }
    if (isRecent && latestLog) {
      if (checkMatch(latestLog.agent_role, latestLog.requested_model)) {
        return true;
      }
    }
    return false;
  };

  const liveProvider = liveStream?.provider || null;
  const isGeminiActive = (liveProvider === 'gemini') ||
    (activeReq && (activeReq.provider === 'antigravity' || activeReq.provider === 'gemini')) ||
    (isRecent && latestLog && (latestLog.provider === 'antigravity' || latestLog.provider === 'gemini'));

  const isClaudeActive = (liveProvider === 'claude') ||
    (activeReq && activeReq.provider === 'claude') ||
    (isRecent && latestLog && latestLog.provider === 'claude');

  const isCodexActive = (liveProvider === 'codex') ||
    (activeReq && activeReq.provider === 'codex') ||
    (isRecent && latestLog && latestLog.provider === 'codex');

  const handleTestAgentStream = async (roleName, comboTarget) => {
    const promptToSend = customPrompt.trim() || 'Chào bạn! Hãy trả lời ngắn gọn: Bạn là ai và sẵn sàng hỗ trợ gì?';
    setTestingRole(roleName);

    const startTime = nowTimestampMs();
    const initialProvider = inferProviderFromModel(comboTarget);
    setLiveStream({
      role: roleName,
      model: comboTarget,
      provider: initialProvider,
      resolvedModel: 'Đang giải quyết...',
      account: 'Đang xoay tua...',
      prompt: promptToSend,
      status: 'streaming',
      reasoning: '',
      content: '',
      tokens: 0,
      latencyMs: 0
    });

    try {
      const response = await fetch('/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: comboTarget,
          messages: [{ role: 'user', content: promptToSend }],
          stream: true
        })
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`HTTP ${response.status}: ${errorText}`);
      }

      const headerProvider = response.headers.get('X-AI-Router-Provider');
      const headerModel = response.headers.get('X-AI-Router-Model');
      const headerAccount = response.headers.get('X-AI-Router-Account');
      const normalizedHeaderProvider = headerProvider === 'antigravity'
        ? 'gemini'
        : (headerProvider || inferProviderFromModel(headerModel || comboTarget));

      setLiveStream((prev) => ({
        ...prev,
        provider: normalizedHeaderProvider,
        resolvedModel: headerModel || prev.resolvedModel,
        account: headerAccount || prev.account
      }));

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      const streamAcc = {
        buffer: '',
        text: '',
        reasoning: '',
        model: headerModel || comboTarget,
        account: headerAccount || 'Active Account',
        provider: normalizedHeaderProvider,
        tokens: 0
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        streamAcc.buffer += decoder.decode(value, { stream: true });
        const lines = streamAcc.buffer.split('\n');
        streamAcc.buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data: ')) continue;
          const dataStr = trimmed.slice(6);
          if (dataStr === '[DONE]') break;

          try {
            const parsed = JSON.parse(dataStr);
            const choice = parsed.choices?.[0];
            const delta = choice?.delta;

            if (delta?.reasoning_content) {
              streamAcc.reasoning += delta.reasoning_content;
            } else if (delta?.content) {
              streamAcc.text += delta.content;
            }

            if (parsed.model) {
              streamAcc.model = parsed.model;
              if (!headerProvider) {
                streamAcc.provider = inferProviderFromModel(streamAcc.model);
              }
            }
            if (parsed.provider) {
              streamAcc.provider = parsed.provider === 'antigravity' ? 'gemini' : parsed.provider;
            }
            if (parsed.account) streamAcc.account = parsed.account;
            if (parsed.usage?.total_tokens) {
              streamAcc.tokens = parsed.usage.total_tokens;
            } else {
              streamAcc.tokens = Math.max(1, Math.round((streamAcc.text.length + streamAcc.reasoning.length) / 3.8));
            }

            const snapProvider = streamAcc.provider;
            const snapText = streamAcc.text;
            const snapReasoning = streamAcc.reasoning;
            const snapModel = streamAcc.model;
            const snapAccount = streamAcc.account;
            const snapTokens = streamAcc.tokens;
            const snapLatency = nowTimestampMs() - startTime;

            setLiveStream((prev) => ({
              ...prev,
              provider: snapProvider,
              content: snapText,
              reasoning: snapReasoning,
              resolvedModel: snapModel,
              account: snapAccount,
              tokens: snapTokens,
              latencyMs: snapLatency
            }));
          } catch {}
        }
      }

      setLiveStream((prev) => ({
        ...prev,
        status: 'completed',
        latencyMs: nowTimestampMs() - startTime
      }));

      if (onRefresh) onRefresh();
    } catch (err) {
      setLiveStream((prev) => ({
        ...prev,
        status: 'error',
        error: err.message,
        latencyMs: nowTimestampMs() - startTime
      }));
    } finally {
      setTestingRole(null);
    }
  };

  const copyToClipboard = () => {
    if (!liveStream?.content) return;
    navigator.clipboard.writeText(liveStream.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Safe SVG Geometry (Zero overlap, dynamic spacing)
  const totalCombos = displayCombos.length;
  const topOffset = hasRunningAgent ? 78 : 48;
  const nodeStep = 68;
  const svgHeight = Math.max(410, topOffset + Math.max(0, totalCombos - 1) * nodeStep + 52);
  const centerY = Math.round(topOffset + ((Math.max(0, totalCombos - 1) * nodeStep) / 2));

  const geminiY = Math.round(svgHeight * 0.22);
  const claudeY = centerY;
  const codexY = Math.round(svgHeight * 0.78);

  const resolveActiveInfo = () => {
    if (liveStream?.status === 'streaming' || liveStream?.status === 'completed') {
      const meta = getComboMeta(liveStream.role || liveStream.model);
      const comboName = liveStream.model?.startsWith('combo-') ? liveStream.model : `combo-${meta.role}`;
      const resolvedModel = liveStream.resolvedModel || liveStream.model;
      return {
        agentName: meta.name,
        comboName,
        actualModel: resolvedModel,
        accountName: liveStream.account,
        badgeCls: meta.badgeCls,
        provider: liveStream.provider || inferProviderFromModel(resolvedModel),
        status: liveStream.status
      };
    }
    if (activeReq) {
      const roleKey = activeReq.agentRole || activeReq.requestedModel || activeReq.requested_model || '';
      const matchedCombo = displayCombos.find((c) => isComboActive(c.name));
      const meta = matchedCombo ? getComboMeta(matchedCombo.name) : getComboMeta(roleKey || activeReq.model);
      const comboName = matchedCombo ? matchedCombo.name : (meta.role?.startsWith('combo-') ? meta.role : `combo-${meta.role}`);
      const actualModel = activeReq.model || activeReq.requestedModel || 'gemini-4-hydrogen-high';
      const provider = activeReq.provider === 'antigravity' ? 'gemini' : (activeReq.provider || 'gemini');

      return {
        agentName: meta.name,
        comboName,
        actualModel,
        accountName: activeReq.accountName || 'Active Account',
        badgeCls: meta.badgeCls,
        provider,
        task: activeReq.task,
        status: 'streaming'
      };
    }
    if (isRecent && latestLog) {
      const roleKey = latestLog.agent_role || latestLog.requested_model || '';
      const matchedCombo = displayCombos.find((c) => isComboActive(c.name));
      const meta = matchedCombo ? getComboMeta(matchedCombo.name) : getComboMeta(roleKey || latestLog.model);
      const comboName = matchedCombo
        ? matchedCombo.name
        : (latestLog.source === 'mitm' ? 'MITM' : (latestLog.source === 'transcript' ? 'IDE' : (latestLog.requested_model || 'API')));
      const actualModel = latestLog.model;
      const provider = latestLog.provider === 'antigravity' ? 'gemini' : (latestLog.provider || 'gemini');

      return {
        agentName: meta.name,
        comboName,
        actualModel,
        accountName: latestLog.account_name || 'Active Account',
        badgeCls: meta.badgeCls,
        provider,
        tokens: latestLog.total_tokens,
        status: 'recent'
      };
    }
    return null;
  };

  const activeInfo = resolveActiveInfo();

  const geminiSubtitle = buildProviderSubline(providersMap.gemini, 'Gemini 4 · Claude 4.6');
  const claudeSubtitle = buildProviderSubline(providersMap.claude, 'Claude 3.7 / 3.5 Sonnet');
  const codexSubtitle = buildProviderSubline(providersMap.codex, 'GPT-6.2 Sol · Astra');

  const renderUpstreamBadge = (providerActive, targetY, label) => {
    if (!providerActive || (!isStreaming && !isRecent) || !activeInfo?.actualModel) return null;
    const midY = Math.round((centerY + targetY) / 2);
    const textLabel = truncateMiddleOrEnd(`${label} ➔ ${activeInfo.actualModel}`, 30);
    return (
      <g transform={`translate(517, ${midY})`}>
        <rect x="-108" y="-12" width="216" height="24" rx="12" className="usage-svg-shadow-mint" />
        <rect x="-110" y="-14" width="216" height="24" rx="12" className="usage-svg-card" />
        <text x="-2" y="2" textAnchor="middle" fontSize="10" fontWeight="700" className="usage-svg-sub">
          {textLabel}
        </text>
      </g>
    );
  };

  return (
    <div className="usage-topo-panel">
      {/* 1. TOP STATUS & QUICK TEST TOOLBAR */}
      <div className={`usage-topo-topbar ${isStreaming ? 'is-streaming' : isRecent ? 'is-recent' : ''}`}>
        <div className="usage-topo-status-left">
          <div className="usage-topo-status-icon">
            <Zap size={14} />
          </div>

          <div>
            <div className="usage-topo-status-line">
              <span className={`usage-badge ${isStreaming ? 'is-mint' : isRecent ? 'is-sky' : 'is-muted'}`}>
                <span className={`usage-status-dot ${isStreaming ? 'is-live usage-spin' : isRecent ? 'is-sky' : 'is-idle'}`} />
                {isStreaming ? 'ĐANG TRUYỀN DỮ LIỆU' : isRecent ? 'VỪA HOÀN THÀNH' : 'SẴN SÀNG'}
              </span>

              {activeInfo ? (
                <span>
                  <span className={`usage-badge is-mono ${activeInfo.badgeCls}`} style={{ marginRight: '6px' }}>
                    {activeInfo.comboName}
                  </span>
                  <span className="usage-mono">➔ {activeInfo.actualModel}</span>
                </span>
              ) : (
                <span style={{ color: 'var(--ink-secondary)', fontWeight: 500 }}>
                  Brakthroonam Router sẵn sàng điều phối Antigravity MITM, Cursor, Cline &amp; Claude Code
                </span>
              )}
            </div>

            {activeInfo?.accountName && (
              <div className="usage-topo-status-sub">
                Tài khoản xử lý: {activeInfo.accountName}
                {activeInfo.tokens ? ` • ${Number(activeInfo.tokens).toLocaleString()} tokens` : ''}
              </div>
            )}
          </div>
        </div>

        {/* Right: Quick Test Buttons */}
        <div className="usage-topo-quick-actions">
          <span className="usage-topo-quick-label">Bắn test luồng:</span>
          {displayCombos.slice(0, 5).map((combo, idx) => {
            const meta = getComboMeta(combo.name, idx);
            const Icon = meta.icon;
            const isThisTesting = testingRole === meta.role;
            const shortName = combo.name.replace(/^combo-/, '').toUpperCase();

            return (
              <button
                key={combo.name}
                type="button"
                className="usage-btn-pill is-sm"
                disabled={Boolean(testingRole)}
                onClick={() => handleTestAgentStream(meta.role, combo.name)}
                title={`Bắn test model combo: ${combo.name}`}
              >
                <Icon size={12} />
                <span>{isThisTesting ? 'Đang gọi...' : shortName}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. DYNAMIC SVG TOPOLOGY CANVAS + LIVE ACTIVITY FEED */}
      <div className="usage-topo-body">
        <div className="usage-svg-canvas">
          <svg
            width="100%"
            height={svgHeight}
            viewBox={`0 0 800 ${svgHeight}`}
            style={{ overflow: 'visible', maxWidth: '800px' }}
          >
            <defs>
              <pattern id="usage-canvas-grid-dots" x="0" y="0" width="24" height="24" patternUnits="userSpaceOnUse">
                <circle cx="2" cy="2" r="1.2" className="usage-svg-dot" />
              </pattern>
            </defs>

            <rect x="0" y="0" width="800" height={svgHeight} rx="8" fill="url(#usage-canvas-grid-dots)" />

            {/* INCOMING LINES: COMBOS (LEFT) -> ROUTER (CENTER) */}
            {displayCombos.map((combo, idx) => {
              const nodeY = Math.round(topOffset + idx * nodeStep);
              const active = isComboActive(combo.name);
              const beamCls = active
                ? (isStreaming ? 'usage-svg-beam-streaming' : 'usage-svg-beam-active')
                : 'usage-svg-beam-idle';
              return (
                <path
                  key={`incoming-beam-${combo.name}`}
                  d={`M 220 ${nodeY} C 280 ${nodeY}, 302 ${centerY}, 348 ${centerY}`}
                  className={beamCls}
                />
              );
            })}

            {/* OUTGOING LINES: ROUTER (CENTER) -> PROVIDERS */}
            <path
              d={`M 452 ${centerY} C 504 ${centerY}, 530 ${geminiY}, 582 ${geminiY}`}
              className={isGeminiActive ? (isStreaming ? 'usage-svg-beam-streaming' : 'usage-svg-beam-active') : 'usage-svg-beam-idle'}
            />
            <path
              d={`M 452 ${centerY} C 504 ${centerY}, 530 ${claudeY}, 582 ${claudeY}`}
              className={isClaudeActive ? (isStreaming ? 'usage-svg-beam-streaming' : 'usage-svg-beam-active') : 'usage-svg-beam-idle'}
            />
            <path
              d={`M 452 ${centerY} C 504 ${centerY}, 530 ${codexY}, 582 ${codexY}`}
              className={isCodexActive ? (isStreaming ? 'usage-svg-beam-streaming' : 'usage-svg-beam-active') : 'usage-svg-beam-idle'}
            />

            {/* ONLINE IDE PILL (Positioned well above topOffset=78 so zero collision) */}
            {hasRunningAgent && (
              <g transform="translate(115, 24)">
                <rect x="-88" y="-12" width="176" height="24" rx="12" fill="var(--bg-nav-active)" stroke="var(--border-ink)" strokeWidth="1.5" />
                <circle cx="-72" cy="0" r="4" fill="var(--accent-mint)" stroke="var(--border-ink)" strokeWidth="1" />
                <text x="6" y="4" textAnchor="middle" fontSize="10.5" fontWeight="700" className="usage-svg-title">
                  {truncateMiddleOrEnd(`${primaryAgent.name} (Online)`, 24)}
                </text>
              </g>
            )}

            {/* LEFT COLUMN: DYNAMIC COMBO NODES */}
            {displayCombos.map((combo, idx) => {
              const meta = getComboMeta(combo.name, idx);
              const nodeY = Math.round(topOffset + idx * nodeStep);
              const active = isComboActive(combo.name);
              const rawModel = (active && (isStreaming || isRecent) && activeInfo?.actualModel)
                ? activeInfo.actualModel
                : null;
              const subtitleText = rawModel
                ? `● ${truncateMiddleOrEnd(rawModel, 22)}`
                : `● ${truncateMiddleOrEnd(combo.name, 22)}`;

              const shortTag = combo.name.replace(/^combo-/, '').slice(0, 8);
              const pillW = Math.max(38, Math.min(72, Math.round(shortTag.length * 6.8 + 14)));
              const pillX = 97 - pillW;
              const titleMaxChars = pillW > 52 ? 12 : 16;

              return (
                <g key={`node-combo-${combo.name}`} transform={`translate(115, ${nodeY})`}>
                  <rect
                    x="-102"
                    y="-23"
                    width="210"
                    height="52"
                    rx="10"
                    className={active ? meta.shadowCls : 'usage-svg-shadow-gray'}
                  />
                  <rect
                    x="-105"
                    y="-26"
                    width="210"
                    height="52"
                    rx="10"
                    className={`usage-svg-card ${active ? 'is-active' : ''}`}
                  />
                  <circle
                    cx="-88"
                    cy="-6"
                    r="4"
                    fill={active ? 'var(--accent-mint)' : 'var(--border-subtle)'}
                    stroke="var(--border-ink)"
                    strokeWidth="1"
                  />
                  <text x="-76" y="-2" fontSize="13" className="usage-svg-title">
                    {truncateMiddleOrEnd(meta.name, titleMaxChars)}
                  </text>
                  <rect
                    x={pillX}
                    y="-15"
                    width={pillW}
                    height="18"
                    rx="4"
                    fill={active ? 'var(--bg-nav-active)' : 'var(--bg-surface-muted)'}
                    stroke="var(--border-ink)"
                    strokeWidth="1"
                  />
                  <text
                    x={pillX + pillW / 2}
                    y="-2.5"
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight="700"
                    className="usage-svg-sub"
                  >
                    {shortTag}
                  </text>
                  <text x="-76" y="15" fontSize="10.5" className="usage-svg-sub">
                    {subtitleText}
                  </text>
                </g>
              );
            })}

            {/* CENTER HUB: BRAKTHROONAM ROUTER */}
            <g transform={`translate(400, ${centerY})`}>
              <circle
                cx="3"
                cy="3"
                r="52"
                fill={(isStreaming || isRecent) ? 'var(--accent-mint)' : 'var(--accent-gray)'}
                stroke="var(--border-ink)"
                strokeWidth="1.5"
              />
              <circle cx="0" cy="0" r="52" className="usage-svg-hub" />
              <circle cx="0" cy="0" r="45" className="usage-svg-hub-ring" />
              <text x="0" y="-14" textAnchor="middle" fontSize="11" className="usage-svg-title">
                Brakthroonam
              </text>
              <text x="0" y="0" textAnchor="middle" fontSize="11" className="usage-svg-title">
                Router
              </text>
              <text x="0" y="15" textAnchor="middle" fontSize="10" fontWeight="700" className="usage-svg-sub">
                Port :20129
              </text>
              <text x="0" y="27" textAnchor="middle" fontSize="8.5" className="usage-svg-sub">
                Gateway · MITM
              </text>
            </g>

            {/* RIGHT COLUMN: UPSTREAM PROVIDERS */}
            {/* Provider 1: Google Gemini */}
            <g transform={`translate(685, ${geminiY})`}>
              <rect
                x="-100"
                y="-25"
                width="206"
                height="56"
                rx="10"
                className={isGeminiActive ? 'usage-svg-shadow-mint' : 'usage-svg-shadow-gray'}
              />
              <rect
                x="-103"
                y="-28"
                width="206"
                height="56"
                rx="10"
                className={`usage-svg-card ${isGeminiActive ? 'is-active' : ''}`}
              />
              <circle
                cx="-85"
                cy="-6"
                r="4.5"
                fill={isGeminiActive ? 'var(--accent-mint)' : 'var(--border-subtle)'}
                stroke="var(--border-ink)"
                strokeWidth="1"
              />
              <text x="-72" y="-2" fontSize="13.5" className="usage-svg-title">Google Gemini</text>
              <text x="-72" y="16" fontSize="10.5" className="usage-svg-sub">
                {isGeminiActive && (isStreaming || isRecent) && activeInfo?.actualModel
                  ? `● ${truncateMiddleOrEnd(activeInfo.actualModel, 24)}`
                  : `● ${geminiSubtitle}`}
              </text>
            </g>

            {/* Provider 2: Anthropic Claude */}
            <g transform={`translate(685, ${claudeY})`}>
              <rect
                x="-100"
                y="-25"
                width="206"
                height="56"
                rx="10"
                className={isClaudeActive ? 'usage-svg-shadow-peach' : 'usage-svg-shadow-gray'}
              />
              <rect
                x="-103"
                y="-28"
                width="206"
                height="56"
                rx="10"
                className={`usage-svg-card ${isClaudeActive ? 'is-active' : ''}`}
              />
              <circle
                cx="-85"
                cy="-6"
                r="4.5"
                fill={isClaudeActive ? 'var(--accent-peach)' : 'var(--border-subtle)'}
                stroke="var(--border-ink)"
                strokeWidth="1"
              />
              <text x="-72" y="-2" fontSize="13.5" className="usage-svg-title">Anthropic Claude</text>
              <text x="-72" y="16" fontSize="10.5" className="usage-svg-sub">
                {isClaudeActive && (isStreaming || isRecent) && activeInfo?.actualModel
                  ? `● ${truncateMiddleOrEnd(activeInfo.actualModel, 24)}`
                  : `● ${claudeSubtitle}`}
              </text>
            </g>

            {/* Provider 3: OpenAI Codex */}
            <g transform={`translate(685, ${codexY})`}>
              <rect
                x="-100"
                y="-25"
                width="206"
                height="56"
                rx="10"
                className={isCodexActive ? 'usage-svg-shadow-sky' : 'usage-svg-shadow-gray'}
              />
              <rect
                x="-103"
                y="-28"
                width="206"
                height="56"
                rx="10"
                className={`usage-svg-card ${isCodexActive ? 'is-active' : ''}`}
              />
              <circle
                cx="-85"
                cy="-6"
                r="4.5"
                fill={isCodexActive ? 'var(--accent-sky)' : 'var(--border-subtle)'}
                stroke="var(--border-ink)"
                strokeWidth="1"
              />
              <text x="-72" y="-2" fontSize="13.5" className="usage-svg-title">OpenAI Codex</text>
              <text x="-72" y="16" fontSize="10.5" className="usage-svg-sub">
                {isCodexActive && (isStreaming || isRecent) && activeInfo?.actualModel
                  ? `● ${truncateMiddleOrEnd(activeInfo.actualModel, 24)}`
                  : `● ${codexSubtitle}`}
              </text>
            </g>

            {/* ACTIVE UPSTREAM BADGE OVERLAY (rendered on top of lines) */}
            {renderUpstreamBadge(isGeminiActive, geminiY, activeInfo?.comboName || '')}
            {renderUpstreamBadge(isClaudeActive, claudeY, activeInfo?.comboName || '')}
            {renderUpstreamBadge(isCodexActive, codexY, activeInfo?.comboName || '')}
          </svg>
        </div>

        {/* 3. RIGHT COLUMN: LIVE ACTIVITY FEED */}
        <div className="usage-stream-panel">
          <div className="usage-stream-head">
            <div className="usage-stream-title">
              <Activity size={15} />
              <span>Live Activity Stream</span>
            </div>
            <span className="usage-badge is-muted is-mono usage-tnum">
              {recentLogs.length} sự kiện
            </span>
          </div>

          <div className="usage-stream-list" style={{ maxHeight: `${svgHeight - 52}px` }}>
            {recentLogs.length === 0 ? (
              <div className="usage-empty">
                Chưa có request nào phát sinh.
              </div>
            ) : (
              recentLogs.map((log) => {
                const isMitm = log.source === 'mitm';
                const isTranscript = log.source === 'transcript' || log.provider === 'antigravity';
                const isComboReq = Boolean(log.requested_model && log.requested_model.startsWith('combo-'));

                const routeLabel = isMitm
                  ? 'MITM'
                  : isComboReq
                  ? log.requested_model
                  : isTranscript
                  ? 'IDE'
                  : 'API';

                const routeCls = isMitm
                  ? 'is-mint'
                  : isComboReq
                  ? 'is-sky'
                  : isTranscript
                  ? 'is-peach'
                  : 'is-muted';

                const latencyLabel = (log.duration_ms > 0 && log.source !== 'transcript')
                  ? `${log.duration_ms}ms`
                  : '—';

                const timeStr = formatShortTime(log.timestamp);

                return (
                  <div key={log.id} className="usage-stream-item">
                    <div className="usage-stream-row">
                      <div className="usage-stream-route">
                        <span className={`usage-badge is-mono ${routeCls}`}>
                          {routeLabel}
                        </span>
                        <span className="usage-stream-model" title={log.model}>
                          ➔ {log.model}
                        </span>
                      </div>
                      <span className="usage-stream-tokens usage-tnum">
                        {Number(log.total_tokens || 0).toLocaleString()} tok
                      </span>
                    </div>

                    <div className="usage-stream-meta">
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {log.account_name}
                      </span>
                      <span className="usage-tnum" style={{ flexShrink: 0 }}>
                        {timeStr ? `${timeStr} · ` : ''}{latencyLabel}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* 4. REAL-TIME STREAM INSPECTOR TERMINAL */}
      {liveStream && (
        <div className="usage-inspector">
          <div className="usage-inspector-head">
            <div className="usage-inspector-pills">
              <span className={`usage-badge ${liveStream.status === 'streaming' ? 'is-mint' : liveStream.status === 'completed' ? 'is-sky' : 'is-danger'}`}>
                <span className={`usage-status-dot ${liveStream.status === 'streaming' ? 'is-live usage-spin' : liveStream.status === 'completed' ? 'is-sky' : 'is-danger'}`} />
                {getComboMeta(liveStream.model).name} ({liveStream.model})
              </span>

              <span className="usage-badge is-mono is-muted">
                {liveStream.account}
              </span>

              <span className="usage-badge is-mono is-nav">
                {liveStream.resolvedModel}
              </span>
            </div>

            <div className="usage-inspector-pills">
              <span className="usage-badge is-mono is-muted usage-tnum">
                {liveStream.tokens} tokens • {liveStream.latencyMs}ms
              </span>

              {liveStream.content && (
                <button
                  type="button"
                  className="usage-btn-pill is-sm"
                  onClick={copyToClipboard}
                >
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copied ? 'Đã chép' : 'Sao chép'}</span>
                </button>
              )}

              <button
                type="button"
                className="usage-btn-pill is-sm"
                onClick={() => setLiveStream(null)}
              >
                <X size={12} />
                <span>Đóng</span>
              </button>
            </div>
          </div>

          <div className="usage-inspector-prompt">
            <strong>User Prompt:</strong> <span>&ldquo;{liveStream.prompt}&rdquo;</span>
          </div>

          {liveStream.reasoning && (
            <div className="usage-inspector-reasoning">
              <div
                className="usage-inspector-reasoning-head"
                onClick={() => setShowReasoning(!showReasoning)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <Brain size={14} />
                  Suy nghĩ nội tâm của Model (Reasoning &amp; Chain-of-Thought)
                </span>
                {showReasoning ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </div>

              {showReasoning && (
                <div className="usage-inspector-reasoning-body">
                  {liveStream.reasoning}
                  {liveStream.status === 'streaming' && !liveStream.content && (
                    <span className="cursor-blink" style={{ marginLeft: '2px' }}>█</span>
                  )}
                </div>
              )}
            </div>
          )}

          <div ref={terminalBoxRef} className="usage-inspector-output">
            {liveStream.status === 'error' ? (
              <div style={{ color: 'var(--status-danger)' }}>
                <strong style={{ display: 'block', marginBottom: '4px' }}>Lỗi thực thi:</strong>
                {liveStream.error}
              </div>
            ) : liveStream.content ? (
              <>
                {liveStream.content}
                {liveStream.status === 'streaming' && (
                  <span className="cursor-blink" style={{ marginLeft: '3px', fontWeight: 900 }}>█</span>
                )}
              </>
            ) : (
              <div style={{ color: 'var(--ink-secondary)', fontStyle: 'italic' }}>
                Đang kết nối tới Provider ({liveStream.account}) và chờ token đầu tiên...
              </div>
            )}
          </div>
        </div>
      )}

      {/* 5. INTERACTIVE LIVE STREAMING CONSOLE (STYLE-LOCK LIGHT) */}
      <div className="usage-console">
        <div className="usage-console-head">
          <div className="usage-console-title-group">
            <Terminal size={14} />
            <span className="usage-console-title">
              Trạm Bắn Thử Nghiệm Luồng (Live Streaming Console)
            </span>
            <span className="usage-badge is-mono is-sky">
              OpenAI Gateway :20129
            </span>
          </div>

          <div className="usage-console-hint">
            Nhấn <kbd className="usage-kbd">Enter ↵</kbd> để kích hoạt
          </div>
        </div>

        <div className="usage-console-bar">
          <div className="usage-console-select">
            <CustomSelect
              size="sm"
              ariaLabel="Chọn Combo để test"
              value={selectedRole}
              disabled={Boolean(testingRole)}
              onChange={(val) => setSelectedRole(val)}
              options={displayCombos.map((combo, idx) => {
                const meta = getComboMeta(combo.name, idx);
                return {
                  value: combo.name,
                  label: `${meta.name} (${combo.name})`
                };
              })}
            />
          </div>

          <input
            type="text"
            className="usage-console-input"
            value={customPrompt}
            onChange={(e) => setCustomPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !testingRole) {
                const meta = getComboMeta(selectedRole);
                handleTestAgentStream(meta.role, selectedRole);
              }
            }}
            placeholder="Nhập prompt bất kỳ để test streaming trực tiếp (Ví dụ: Chào tôi bằng 5 từ)..."
            disabled={Boolean(testingRole)}
          />

          <button
            type="button"
            className="usage-btn-pill is-mint"
            disabled={Boolean(testingRole)}
            onClick={() => {
              const meta = getComboMeta(selectedRole);
              handleTestAgentStream(meta.role, selectedRole);
            }}
          >
            {testingRole ? (
              <>
                <RefreshCw size={13} className="usage-spin" />
                <span>Đang truyền...</span>
              </>
            ) : (
              <>
                <Send size={13} />
                <span>Bắn Request Test</span>
              </>
            )}
          </button>
        </div>

        <div className="usage-console-chips">
          <span className="usage-chip-label">Gợi ý nhanh:</span>
          {[
            { label: '⚡ Test 5 từ', prompt: 'Hãy chào tôi và tóm tắt vai trò của bạn đúng 5 từ.' },
            { label: '🐍 Python Giai thừa', prompt: 'Viết hàm đệ quy tính giai thừa n! bằng Python kèm docstring ngắn.' },
            { label: '💡 Plan Bảo mật', prompt: 'Lập dàn ý 3 bước phòng thủ chống SQL Injection và XSS trong Node.js.' },
            { label: '🛡️ Review SQL Injection', prompt: 'Review đoạn code sau xem có an toàn không: db.query("SELECT * FROM users WHERE id = " + req.query.id)' },
            { label: '✨ Tư Vấn Ask (4-Persona)', prompt: 'Đánh giá ưu nhược điểm giữa SQLite và PostgreSQL cho ứng dụng AI local gateway.' }
          ].map((s, idx) => (
            <button
              key={idx}
              type="button"
              className="usage-chip-btn"
              disabled={Boolean(testingRole)}
              onClick={() => {
                setCustomPrompt(s.prompt);
                const meta = getComboMeta(selectedRole);
                handleTestAgentStream(meta.role, selectedRole);
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
