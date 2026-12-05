import React, { useState, useEffect } from 'react';
import {
  BarChart3, Activity, Layers, UserCheck, RefreshCw, Zap, Clock,
  ShieldCheck, Flame, PieChart, CheckCircle2, AlertCircle, Radio, AlertTriangle
} from 'lucide-react';
import TopologyGraph from './TopologyGraph';

export default function UsageView() {
  const [summary, setSummary] = useState(null);
  const [logs, setLogs] = useState([]);
  const [mitmLogs, setMitmLogs] = useState([]);
  const [activeRequests, setActiveRequests] = useState([]);
  const [detectedAgents, setDetectedAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [breakdownTab, setBreakdownTab] = useState('account'); // 'account' | 'model'

  useEffect(() => {
    fetchData();
    let interval = null;
    if (autoRefresh) {
      interval = setInterval(fetchData, 2500);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [autoRefresh]);

  useEffect(() => {
    let es = null;
    fetch('/api/antigravity/mitm/logs?limit=40', { cache: 'no-store' })
      .then(r => r.ok ? r.json() : [])
      .then(d => { if (Array.isArray(d)) setMitmLogs(d); })
      .catch(() => {});

    try {
      es = new EventSource('/api/antigravity/mitm/events');
      es.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'snapshot' && Array.isArray(msg.logs)) {
            setMitmLogs(msg.logs);
          } else if (msg.type === 'cleared') {
            setMitmLogs([]);
          } else if (msg.data && ['request_start', 'request_update', 'request_complete', 'request_error'].includes(msg.type)) {
            setMitmLogs(prev => {
              const filtered = prev.filter(x => x.id !== msg.data.id);
              return [msg.data, ...filtered].slice(0, 50);
            });
          }
        } catch (_) {}
      };
    } catch (_) {}

    return () => {
      if (es) es.close();
    };
  }, []);

  const fetchData = async () => {
    try {
      const now = Date.now();
      const [sumRes, logsRes, activeRes] = await Promise.all([
        fetch(`/api/usage/summary?_t=${now}`, { cache: 'no-store' }),
        fetch(`/api/usage/logs?limit=40&_t=${now}`, { cache: 'no-store' }),
        fetch(`/api/usage/active?_t=${now}`, { cache: 'no-store' })
      ]);
      const sumData = await sumRes.json();
      const logsData = await logsRes.json();
      const activeData = await activeRes.json();

      setSummary(sumData);
      setLogs(logsData);
      const activeList = Array.isArray(activeData) ? activeData : (activeData.activeRequests || []);
      const agentsList = Array.isArray(activeData.detectedAgents) ? activeData.detectedAgents : [];
      setActiveRequests(activeList);
      setDetectedAgents(agentsList);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const formatNumber = (num) => {
    return new Intl.NumberFormat().format(num || 0);
  };

  const formatTime = (isoStr) => {
    if (!isoStr) return 'Vừa xong';
    const d = new Date(isoStr);
    return d.toLocaleTimeString() + ' ' + d.toLocaleDateString();
  };

  return (
    <>
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', flexDirection: 'row', alignItems: 'center' }}>
        <div>
          <h1 className="page-title">
            <BarChart3 size={26} style={{ color: 'var(--accent)' }} />
            Usage & Analytics
          </h1>
          <p className="page-subtitle">
            Theo dõi chi tiết agent đang call đến model nào, tài khoản Gmail nào đang đốt token và sơ đồ luồng dữ liệu phát sáng thời gian thực.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button
            className={`btn ${autoRefresh ? 'btn-primary' : 'btn-secondary'}`}
            style={{ padding: '8px 14px' }}
            onClick={() => setAutoRefresh(!autoRefresh)}
          >
            <RefreshCw size={14} className={autoRefresh ? 'spin' : ''} />
            {autoRefresh ? 'Live Updating (2.5s)' : 'Tạm dừng'}
          </button>
        </div>
      </div>

      {/* 1. INTERACTIVE GLOWING TOPOLOGY GRAPH (MATCHING 9ROUTER) */}
      <TopologyGraph
        activeRequests={activeRequests}
        recentLogs={logs}
        detectedAgents={detectedAgents}
        onRefresh={fetchData}
      />

      {/* 1.5. MITM LIVE EXECUTION TRACE (REAL-TIME ANTIGRAVITY ROUTING) */}
      <div className="card" style={{ marginBottom: '24px' }}>
        <div className="card-header">
          <span className="card-title">
            <Radio size={18} style={{ color: '#34d399' }} />
            MITM Live Execution Trace (Antigravity Real-Time)
          </span>
          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            Hiển thị chính xác tài khoản, gói (Ultra/Pro/Free) & model thực tế xử lý qua cổng MITM
          </span>
        </div>

        {mitmLogs.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-dim)', fontSize: '13px' }}>
            Chưa có request MITM nào được ghi nhận. Khi bạn gõ lệnh trong Antigravity IDE (lúc MITM đang bật), luồng chạy sẽ hiện tại đây theo thời gian thực.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '12.5px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-dim)', fontSize: '11px', letterSpacing: '0.04em' }}>
                  <th style={{ padding: '10px 14px' }}>THỜI GIAN</th>
                  <th style={{ padding: '10px 14px' }}>TÀI KHOẢN (IDE ➔ THỰC CHẠY)</th>
                  <th style={{ padding: '10px 14px' }}>MODEL (YÊU CẦU ➔ THỰC CHẠY)</th>
                  <th style={{ padding: '10px 14px' }}>ĐỊNH TUYẾN & RETRY</th>
                  <th style={{ padding: '10px 14px' }}>TOKENS</th>
                  <th style={{ padding: '10px 14px' }}>LATENCY</th>
                  <th style={{ padding: '10px 14px' }}>TRẠNG THÁI</th>
                </tr>
              </thead>
              <tbody>
                {mitmLogs.slice(0, 30).map((m) => {
                  const tier = (m.actualTier || 'free').toLowerCase();
                  const tierStyle = tier === 'ultra'
                    ? { background: 'rgba(168, 85, 247, 0.2)', color: '#d8b4fe', border: '1px solid rgba(168, 85, 247, 0.4)' }
                    : tier === 'pro'
                      ? { background: 'rgba(6, 182, 212, 0.16)', color: '#67e8f9', border: '1px solid rgba(6, 182, 212, 0.35)' }
                      : { background: 'rgba(148, 163, 184, 0.14)', color: '#94a3b8', border: '1px solid rgba(148, 163, 184, 0.25)' };
                  const isSwapped = m.ideEmail && m.actualEmail && m.ideEmail.toLowerCase() !== m.actualEmail.toLowerCase();
                  const shortMail = (em) => (em ? String(em).split('@')[0] : '');
                  const modelTierLabel = m.modelTier === 1 ? 'T1 Cao' : (m.modelTier === 3 ? 'T3 Nhẹ' : 'T2 Chuẩn');
                  const swapReasonMap = {
                    direct: { text: 'Direct', bg: 'rgba(16, 185, 129, 0.12)', fg: '#34d399' },
                    priority_override: { text: 'Priority #1', bg: 'rgba(56, 189, 248, 0.15)', fg: '#38bdf8' },
                    proactive_cooldown: { text: 'Cooldown Swap', bg: 'rgba(245, 158, 11, 0.16)', fg: '#fbbf24' },
                    smart_downgrade: { text: '⚠️ Smart Downgrade', bg: 'rgba(239, 68, 68, 0.18)', fg: '#fca5a5' },
                    capability_swap: { text: 'Capability Swap', bg: 'rgba(168, 85, 247, 0.16)', fg: '#d8b4fe' },
                    reactive_429: { text: '429 Failover', bg: 'rgba(245, 158, 11, 0.18)', fg: '#fbbf24' },
                    reactive_503: { text: '503 Failover', bg: 'rgba(245, 158, 11, 0.18)', fg: '#fbbf24' },
                    reactive_401: { text: '401 Failover', bg: 'rgba(239, 68, 68, 0.16)', fg: '#fca5a5' }
                  };
                  const rMeta = swapReasonMap[m.swapReason] || { text: m.swapReason || 'Direct', bg: 'rgba(148, 163, 184, 0.14)', fg: '#cbd5e1' };
                  const attempts = Array.isArray(m.attempts) ? m.attempts : [];

                  return (
                    <tr
                      key={m.id}
                      style={{
                        borderBottom: '1px solid var(--border)',
                        background: m.isDowngraded ? 'rgba(245, 158, 11, 0.05)' : undefined
                      }}
                    >
                      <td style={{ padding: '10px 14px', color: 'var(--text-dim)', whiteSpace: 'nowrap', fontFamily: 'var(--font-mono)' }}>
                        {formatTime(m.timestamp)}
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          {isSwapped ? (
                            <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>
                              <span style={{ color: 'var(--text-dim)', textDecoration: 'line-through', marginRight: '4px' }}>{shortMail(m.ideEmail)}</span>
                              ➔ {m.actualEmail}
                            </span>
                          ) : (
                            <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>{m.actualEmail}</span>
                          )}
                          <span className="mono-text" style={{ fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '4px', ...tierStyle }}>
                            {tier.toUpperCase()}
                          </span>
                        </div>
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <span style={{ color: m.isDowngraded ? '#fbbf24' : '#38bdf8', fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                              {m.isDowngraded && m.requestedModel ? `${m.requestedModel} ➔ ${m.actualModel}` : (m.actualModel || m.requestedModel)}
                            </span>
                            <span className="mono-text" style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '4px', background: 'rgba(255,255,255,0.06)', color: 'var(--text-muted)' }}>
                              {modelTierLabel}
                            </span>
                          </div>
                          {m.isDowngraded && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', fontWeight: 700, color: '#f87171' }}>
                              <AlertTriangle size={11} /> HẠ MODEL (Hết acc cấp cao)
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                          <span className="mono-text" style={{ display: 'inline-block', width: 'fit-content', fontSize: '10.5px', fontWeight: 700, padding: '2px 7px', borderRadius: '5px', background: rMeta.bg, color: rMeta.fg }}>
                            {rMeta.text}
                          </span>
                          {attempts.length > 1 && (
                            <span className="mono-text" style={{ fontSize: '10px', color: 'var(--text-dim)' }}>
                              {attempts.map(a => `${shortMail(a.email)}(${a.status})`).join(' ➔ ')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '10px 14px', fontWeight: 600, color: 'var(--accent)', fontFamily: 'var(--font-mono)' }}>
                        {m.status === 'streaming' ? '...' : formatNumber(m.totalTokens)}
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                        {m.durationMs ? `${m.durationMs}ms` : '...'}
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <span className={`badge ${m.status === 'ok' ? 'badge-success' : m.status === 'streaming' ? 'badge-dim' : 'badge-error'}`}>
                          {m.status === 'ok' ? (m.httpStatus || 200) : m.status === 'streaming' ? 'Streaming' : (m.httpStatus || 'ERR')}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 2. METRIC CARDS */}
      <div className="grid-4" style={{ marginBottom: '24px' }}>
        <div className="card" style={{ padding: '18px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-dim)', fontWeight: '600', letterSpacing: '0.04em' }}>TỔNG SỐ REQUESTS</span>
            <Activity size={18} style={{ color: '#38bdf8' }} />
          </div>
          <div style={{ fontSize: '26px', fontWeight: '600', color: 'var(--text-main)', marginTop: '8px', fontFamily: 'var(--font-mono)' }}>
            {formatNumber(summary?.totals?.total_requests)}
          </div>
        </div>

        <div className="card" style={{ padding: '18px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-dim)', fontWeight: '600', letterSpacing: '0.04em' }}>PROMPT TOKENS</span>
            <Zap size={18} style={{ color: '#f59e0b' }} />
          </div>
          <div style={{ fontSize: '26px', fontWeight: '600', color: 'var(--text-main)', marginTop: '8px', fontFamily: 'var(--font-mono)' }}>
            {formatNumber(summary?.totals?.total_prompt_tokens)}
          </div>
        </div>

        <div className="card" style={{ padding: '18px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-dim)', fontWeight: '600', letterSpacing: '0.04em' }}>COMPLETION TOKENS</span>
            <Zap size={18} style={{ color: '#ec4899' }} />
          </div>
          <div style={{ fontSize: '26px', fontWeight: '600', color: 'var(--text-main)', marginTop: '8px', fontFamily: 'var(--font-mono)' }}>
            {formatNumber(summary?.totals?.total_completion_tokens)}
          </div>
        </div>

        <div className="card" style={{ padding: '18px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-dim)', fontWeight: '600', letterSpacing: '0.04em' }}>TỔNG TOKENS ĐÃ ĐỐT</span>
            <BarChart3 size={18} style={{ color: 'var(--accent)' }} />
          </div>
          <div style={{ fontSize: '26px', fontWeight: '700', color: 'var(--accent)', marginTop: '8px', fontFamily: 'var(--font-mono)' }}>
            {formatNumber(summary?.totals?.total_tokens)}
          </div>
        </div>
      </div>

      {/* 4. BREAKDOWN SECTION (BY ACCOUNT & BY MODEL) */}
      <div className="card" style={{ marginBottom: '24px' }}>
        <div className="card-header" style={{ borderBottom: '1px solid var(--border)', paddingBottom: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              className={`btn ${breakdownTab === 'account' ? 'btn-primary' : 'btn-secondary'}`}
              style={{ fontSize: '12px', padding: '6px 14px' }}
              onClick={() => setBreakdownTab('account')}
            >
              <UserCheck size={14} /> Thống Kê Theo Tài Khoản & Gmail
            </button>
            <button
              className={`btn ${breakdownTab === 'model' ? 'btn-primary' : 'btn-secondary'}`}
              style={{ fontSize: '12px', padding: '6px 14px' }}
              onClick={() => setBreakdownTab('model')}
            >
              <Layers size={14} /> Thống Kê Theo Model
            </button>
          </div>

          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            Dữ liệu tổng hợp từ Database SQLite
          </span>
        </div>

        {breakdownTab === 'account' ? (
          <div>
            {!summary?.byAccount || summary.byAccount.length === 0 ? (
              <div style={{ padding: '30px', textAlign: 'center', color: 'var(--text-dim)' }}>
                Chưa có dữ liệu gọi token từ tài khoản nào.
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13.5px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-dim)', fontSize: '11.5px', letterSpacing: '0.04em' }}>
                    <th style={{ padding: '12px 16px' }}>TÀI KHOẢN (GMAIL)</th>
                    <th style={{ padding: '12px 16px' }}>PROVIDER</th>
                    <th style={{ padding: '12px 16px' }}>SỐ REQUESTS</th>
                    <th style={{ padding: '12px 16px' }}>PROMPT TOKENS</th>
                    <th style={{ padding: '12px 16px' }}>COMPLETION TOKENS</th>
                    <th style={{ padding: '12px 16px' }}>TỔNG TOKENS</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.byAccount.map((row) => (
                    <tr key={row.account_id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '12px 16px', fontWeight: '600', color: 'var(--text-main)' }}>
                        {row.account_name}
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <span className="badge badge-dim">{row.provider}</span>
                      </td>
                      <td style={{ padding: '12px 16px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                        {formatNumber(row.requests)}
                      </td>
                      <td style={{ padding: '12px 16px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                        {formatNumber(row.prompt_tokens)}
                      </td>
                      <td style={{ padding: '12px 16px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                        {formatNumber(row.completion_tokens)}
                      </td>
                      <td style={{ padding: '12px 16px', fontWeight: '600', color: 'var(--accent)', fontFamily: 'var(--font-mono)' }}>
                        {formatNumber(row.total_tokens)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ) : (
          <div>
            {!summary?.byModel || summary.byModel.length === 0 ? (
              <div style={{ padding: '30px', textAlign: 'center', color: 'var(--text-dim)' }}>
                Chưa có dữ liệu gọi model nào.
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13.5px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-dim)', fontSize: '11.5px', letterSpacing: '0.04em' }}>
                    <th style={{ padding: '12px 16px' }}>MODEL</th>
                    <th style={{ padding: '12px 16px' }}>PROVIDER</th>
                    <th style={{ padding: '12px 16px' }}>SỐ REQUESTS</th>
                    <th style={{ padding: '12px 16px' }}>PROMPT TOKENS</th>
                    <th style={{ padding: '12px 16px' }}>COMPLETION TOKENS</th>
                    <th style={{ padding: '12px 16px' }}>TỔNG TOKENS</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.byModel.map((row) => (
                    <tr key={row.model} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '12px 16px', fontWeight: '600', color: 'var(--text-main)', fontFamily: 'var(--font-mono)' }}>
                        {row.model}
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <span className="badge badge-dim">{row.provider}</span>
                      </td>
                      <td style={{ padding: '12px 16px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                        {formatNumber(row.requests)}
                      </td>
                      <td style={{ padding: '12px 16px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                        {formatNumber(row.prompt_tokens)}
                      </td>
                      <td style={{ padding: '12px 16px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                        {formatNumber(row.completion_tokens)}
                      </td>
                      <td style={{ padding: '12px 16px', fontWeight: '600', color: 'var(--accent)', fontFamily: 'var(--font-mono)' }}>
                        {formatNumber(row.total_tokens)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* 5. RECENT REQUEST LOGS TABLE */}
      <div className="card">
        <div className="card-header">
          <span className="card-title">
            <Clock size={18} style={{ color: 'var(--accent)' }} />
            Nhật Ký Gọi Token Gần Đây (Chi tiết từng Request)
          </span>
          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            Ghi nhận thời gian, tài khoản xử lý và latency
          </span>
        </div>

        {logs.length === 0 ? (
          <div style={{ padding: '30px', textAlign: 'center', color: 'var(--text-dim)' }}>
            Chưa có nhật ký request nào.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-dim)', fontSize: '11.5px', letterSpacing: '0.04em' }}>
                  <th style={{ padding: '10px 16px' }}>THỜI GIAN</th>
                  <th style={{ padding: '10px 16px' }}>PROVIDER</th>
                  <th style={{ padding: '10px 16px' }}>TÀI KHOẢN (GMAIL)</th>
                  <th style={{ padding: '10px 16px' }}>MODEL</th>
                  <th style={{ padding: '10px 16px' }}>TOKENS</th>
                  <th style={{ padding: '10px 16px' }}>DURATION</th>
                  <th style={{ padding: '10px 16px' }}>TRẠNG THÁI</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id} style={{ borderBottom: '1px solid var(--border)', background: log.is_downgraded ? 'rgba(245, 158, 11, 0.05)' : undefined }}>
                    <td style={{ padding: '10px 16px', color: 'var(--text-dim)', whiteSpace: 'nowrap', fontFamily: 'var(--font-mono)' }}>
                      {formatTime(log.timestamp)}
                    </td>
                    <td style={{ padding: '10px 16px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                        <span className="badge badge-dim">{log.provider}</span>
                        {log.source === 'mitm' && (
                          <span className="mono-text" style={{ fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '4px', background: 'rgba(16, 185, 129, 0.14)', color: '#34d399' }}>
                            MITM
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ padding: '10px 16px', fontWeight: '500', color: 'var(--text-main)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span>{log.account_name}</span>
                        {log.account_tier && (
                          <span className="mono-text" style={{
                            fontSize: '10px', fontWeight: 700, padding: '1px 5px', borderRadius: '4px',
                            background: log.account_tier === 'ultra' ? 'rgba(168, 85, 247, 0.2)' : (log.account_tier === 'pro' ? 'rgba(6, 182, 212, 0.16)' : 'rgba(148, 163, 184, 0.14)'),
                            color: log.account_tier === 'ultra' ? '#d8b4fe' : (log.account_tier === 'pro' ? '#67e8f9' : '#94a3b8')
                          }}>
                            {String(log.account_tier).toUpperCase()}
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ padding: '10px 16px', color: '#38bdf8', fontFamily: 'var(--font-mono)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ color: log.is_downgraded ? '#fbbf24' : '#38bdf8' }}>
                          {log.is_downgraded && log.requested_model && log.requested_model !== log.model
                            ? `${log.requested_model} ➔ ${log.model}`
                            : log.model}
                        </span>
                        {log.is_downgraded ? (
                          <span style={{ fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '4px', background: 'rgba(239, 68, 68, 0.18)', color: '#fca5a5' }}>
                            ⚠️ Hạ model
                          </span>
                        ) : log.swap_reason && log.swap_reason !== 'direct' ? (
                          <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '4px', background: 'rgba(56, 189, 248, 0.14)', color: '#38bdf8' }}>
                            {log.swap_reason}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td style={{ padding: '10px 16px', fontWeight: '600', color: 'var(--accent)', fontFamily: 'var(--font-mono)' }}>
                      {formatNumber(log.total_tokens)}
                    </td>
                    <td style={{ padding: '10px 16px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                      {log.duration_ms}ms
                    </td>
                    <td style={{ padding: '10px 16px' }}>
                      <span className={`badge ${log.status === 'ok' ? 'badge-success' : 'badge-error'}`}>
                        {log.status === 'ok' ? 'Success' : 'Error'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
