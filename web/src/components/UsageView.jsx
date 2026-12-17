import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  BarChart3, Activity, Layers, UserCheck, RefreshCw, Zap, Clock,
  Radio, AlertTriangle, Trash2, Search, Server, CheckCircle2, AlertCircle, Workflow
} from 'lucide-react';
import TopologyGraph from './TopologyGraph';
import CustomSelect from './CustomSelect';

function parseUtcDate(ts) {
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

function formatNumber(num) {
  return new Intl.NumberFormat().format(num || 0);
}

function formatCompact(num) {
  const n = Number(num || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

function formatTime(isoStr) {
  if (!isoStr) return 'Vừa xong';
  const d = parseUtcDate(isoStr);
  if (!d) return String(isoStr);
  return `${d.toLocaleTimeString()} ${d.toLocaleDateString()}`;
}

function buildHourlyBuckets(chartRows) {
  const map = new Map();
  for (const r of Array.isArray(chartRows) ? chartRows : []) {
    if (r?.time_slot) {
      map.set(r.time_slot, r);
    }
  }

  const buckets = [];
  const now = new Date();
  const endHourMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    now.getUTCHours(),
    0,
    0,
    0
  );

  for (let i = 23; i >= 0; i--) {
    const slotMs = endHourMs - i * 3600 * 1000;
    const d = new Date(slotMs);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const slotKey = `${yyyy}-${mm}-${dd}T${hh}:00:00Z`;
    const row = map.get(slotKey);
    const localHour = String(d.getHours()).padStart(2, '0');

    buckets.push({
      slotKey,
      localLabel: `${localHour}:00`,
      requests: Number(row?.requests || 0),
      totalTokens: Number(row?.total_tokens || 0),
      promptTokens: Number(row?.prompt_tokens || 0),
      completionTokens: Number(row?.completion_tokens || 0),
      mitmRequests: Number(row?.mitm_requests || 0),
      proxyRequests: Number(row?.proxy_requests || 0),
      transcriptRequests: Number(row?.transcript_requests || 0)
    });
  }
  return buckets;
}

const SWAP_REASON_META = {
  direct: { text: 'Direct', cls: 'is-mint' },
  priority_override: { text: 'Priority #1', cls: 'is-sky' },
  proactive_cooldown: { text: 'Cooldown Swap', cls: 'is-peach' },
  smart_downgrade: { text: 'Smart Downgrade', cls: 'is-danger' },
  capability_swap: { text: 'Capability Swap', cls: 'is-nav' },
  reactive_429: { text: '429 Failover', cls: 'is-peach' },
  reactive_503: { text: '503 Failover', cls: 'is-peach' },
  reactive_401: { text: '401 Failover', cls: 'is-danger' },
  flow_combo_override: { text: 'Flow Combo', cls: 'is-nav' },
  flow_400_fallback: { text: '400 Safe Rollback', cls: 'is-peach' }
};

function isMitmTraceSwapped(m) {
  if (!m) return false;
  return Boolean(
    (m.ideEmail && m.actualEmail && m.ideEmail.toLowerCase() !== m.actualEmail.toLowerCase()) ||
    (m.swapReason && m.swapReason !== 'direct')
  );
}

export default function UsageView() {
  const [summary, setSummary] = useState(null);
  const [logs, setLogs] = useState([]);
  const [chartRows, setChartRows] = useState([]);
  const [mitmLogs, setMitmLogs] = useState([]);
  const [activeRequests, setActiveRequests] = useState([]);
  const [detectedAgents, setDetectedAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [breakdownTab, setBreakdownTab] = useState('account'); // 'account' | 'model' | 'provider'
  const [chartMetric, setChartMetric] = useState('tokens'); // 'tokens' | 'requests'
  const [logSourceFilter, setLogSourceFilter] = useState('all'); // 'all' | 'mitm' | 'proxy' | 'transcript'
  const [logStatusFilter, setLogStatusFilter] = useState('all'); // 'all' | 'ok' | 'error'
  const [logSearch, setLogSearch] = useState('');
  const [mitmFilter, setMitmFilter] = useState('all'); // 'all' | 'streaming' | 'swapped' | 'downgraded' | 'error'
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((message, isError = false) => {
    setToast({ message, isError });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3500);
  }, []);

  const fetchData = useCallback(async () => {
    try {
      const now = Date.now();
      const [sumRes, logsRes, activeRes, chartRes] = await Promise.all([
        fetch(`/api/usage/summary?_t=${now}`, { cache: 'no-store' }),
        fetch(`/api/usage/logs?limit=100&_t=${now}`, { cache: 'no-store' }),
        fetch(`/api/usage/active?_t=${now}`, { cache: 'no-store' }),
        fetch(`/api/usage/chart?_t=${now}`, { cache: 'no-store' })
      ]);
      const sumData = await sumRes.json();
      const logsData = await logsRes.json();
      const activeData = await activeRes.json();
      const chartData = chartRes.ok ? await chartRes.json() : [];

      setSummary(sumData);
      setLogs(Array.isArray(logsData) ? logsData : []);
      setChartRows(Array.isArray(chartData) ? chartData : []);
      const activeList = Array.isArray(activeData) ? activeData : (activeData.activeRequests || []);
      const agentsList = Array.isArray(activeData.detectedAgents) ? activeData.detectedAgents : [];
      setActiveRequests(activeList);
      setDetectedAgents(agentsList);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initTimer = setTimeout(() => {
      fetchData();
    }, 0);
    let interval = null;
    if (autoRefresh) {
      interval = setInterval(fetchData, 2500);
    }
    return () => {
      clearTimeout(initTimer);
      if (interval) clearInterval(interval);
    };
  }, [autoRefresh, fetchData]);

  useEffect(() => {
    let es = null;
    fetch('/api/antigravity/mitm/logs?limit=40', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => {
        if (Array.isArray(d)) setMitmLogs(d);
      })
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
            setMitmLogs((prev) => {
              const filtered = prev.filter((x) => x.id !== msg.data.id);
              return [msg.data, ...filtered].slice(0, 50);
            });
          }
        } catch {}
      };
    } catch {}

    return () => {
      if (es) es.close();
    };
  }, []);

  const handleClearLogs = async () => {
    try {
      setClearingLogs(true);
      const res = await fetch('/api/usage/clear-logs', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Không thể xóa nhật ký');
      setConfirmClear(false);
      setLogs([]);
      setMitmLogs([]);
      setChartRows([]);
      await fetchData();
      showToast(data?.message || 'Đã dọn dẹp toàn bộ lịch sử request logs!');
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setClearingLogs(false);
    }
  };

  const sourceCounts = useMemo(() => {
    const counts = { all: logs.length, mitm: 0, proxy: 0, transcript: 0 };
    for (const log of logs) {
      const src = log.source || 'proxy';
      if (src === 'mitm') counts.mitm++;
      else if (src === 'transcript') counts.transcript++;
      else counts.proxy++;
    }
    return counts;
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((log) => {
      const src = log.source || 'proxy';
      if (logSourceFilter !== 'all' && src !== logSourceFilter) return false;
      if (logStatusFilter !== 'all' && log.status !== logStatusFilter) return false;
      if (q) {
        const hay = `${log.model || ''} ${log.requested_model || ''} ${log.account_name || ''} ${log.provider || ''} ${log.flow_slug || ''} ${log.flow_step || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, logSourceFilter, logStatusFilter, logSearch]);

  const hourlyBuckets = useMemo(() => buildHourlyBuckets(chartRows), [chartRows]);
  const chartMax = useMemo(() => {
    let max = 0;
    for (const b of hourlyBuckets) {
      const val = chartMetric === 'tokens' ? b.totalTokens : b.requests;
      if (val > max) max = val;
    }
    return max;
  }, [hourlyBuckets, chartMetric]);

  const chartTotals = useMemo(() => {
    return hourlyBuckets.reduce(
      (acc, b) => ({
        requests: acc.requests + b.requests,
        tokens: acc.tokens + b.totalTokens
      }),
      { requests: 0, tokens: 0 }
    );
  }, [hourlyBuckets]);

  const liveGatewayRequests = useMemo(() => {
    return activeRequests.filter((r) => r && r.source !== 'mitm');
  }, [activeRequests]);

  const mitmCounts = useMemo(() => {
    const counts = { all: mitmLogs.length, streaming: 0, swapped: 0, downgraded: 0, error: 0 };
    for (const m of mitmLogs) {
      if (m.status === 'streaming') counts.streaming++;
      else if (m.status !== 'ok') counts.error++;
      if (isMitmTraceSwapped(m)) counts.swapped++;
      if (m.isDowngraded) counts.downgraded++;
    }
    return counts;
  }, [mitmLogs]);

  const filteredMitmLogs = useMemo(() => {
    return mitmLogs.filter((m) => {
      if (mitmFilter === 'streaming') return m.status === 'streaming';
      if (mitmFilter === 'error') return m.status !== 'ok' && m.status !== 'streaming';
      if (mitmFilter === 'downgraded') return Boolean(m.isDowngraded);
      if (mitmFilter === 'swapped') return isMitmTraceSwapped(m);
      return true;
    });
  }, [mitmLogs, mitmFilter]);

  const liveActiveCount = mitmCounts.streaming + liveGatewayRequests.length;

  const totalTokensOverall = Number(summary?.totals?.total_tokens || 0);
  const bySourceMap = useMemo(() => {
    const map = {};
    for (const s of summary?.bySource || []) {
      map[s.source] = Number(s.requests || 0);
    }
    return map;
  }, [summary]);

  const breakdownRows = useMemo(() => {
    if (breakdownTab === 'account') return summary?.byAccount || [];
    if (breakdownTab === 'model') return summary?.byModel || [];
    if (breakdownTab === 'flow') return summary?.byFlow || [];
    return summary?.byProvider || [];
  }, [breakdownTab, summary]);

  const breakdownMaxTokens = useMemo(() => {
    let max = 0;
    for (const r of breakdownRows) {
      const val = Number(r.total_tokens || 0);
      if (val > max) max = val;
    }
    return max;
  }, [breakdownRows]);

  return (
    <div className="usage-shell">
      {toast && (
        <div className={`usage-toast-fixed ${toast.isError ? 'is-error' : ''}`}>
          {toast.isError ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* 1. HEADER & ACTION BAR */}
      <div className="usage-page-header">
        <div className="usage-title-group">
          <div className="usage-title-badge">
            <BarChart3 size={20} />
          </div>
          <div>
            <h1 className="usage-page-title">Usage &amp; Analytics</h1>
            <p className="usage-page-subtitle">
              Theo dõi lưu lượng MITM, Gateway Proxy, chi phí token theo tài khoản &amp; sơ đồ định tuyến thời gian thực
            </p>
          </div>
        </div>

        <div className="usage-header-actions">
          <button
            type="button"
            className={`usage-btn-pill ${autoRefresh ? 'is-active' : ''}`}
            onClick={() => setAutoRefresh(!autoRefresh)}
          >
            <span className={`usage-status-dot ${autoRefresh ? 'is-live' : 'is-idle'}`} />
            <RefreshCw size={13} className={autoRefresh ? 'usage-spin' : ''} />
            <span>{autoRefresh ? 'Live Sync (2.5s)' : 'Tạm dừng'}</span>
          </button>

          <button
            type="button"
            className="usage-btn-icon"
            onClick={fetchData}
            title="Làm mới ngay"
            aria-label="Làm mới dữ liệu"
          >
            <RefreshCw size={14} className={loading ? 'usage-spin' : ''} />
          </button>

          {!confirmClear ? (
            <button
              type="button"
              className="usage-btn-pill is-danger"
              onClick={() => setConfirmClear(true)}
            >
              <Trash2 size={13} />
              <span>Xóa nhật ký</span>
            </button>
          ) : (
            <div className="usage-confirm-inline">
              <span>Xác nhận xóa toàn bộ?</span>
              <button
                type="button"
                className="usage-btn-pill is-sm is-danger"
                disabled={clearingLogs}
                onClick={handleClearLogs}
              >
                {clearingLogs ? 'Đang xóa...' : 'Xóa'}
              </button>
              <button
                type="button"
                className="usage-btn-pill is-sm"
                disabled={clearingLogs}
                onClick={() => setConfirmClear(false)}
              >
                Hủy
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 2. 4 KPI METRIC CARDS */}
      <div className="usage-kpi-grid">
        <div className="usage-kpi-card is-sky">
          <div className="usage-kpi-top">
            <span className="usage-kpi-label">Tổng Requests</span>
            <span className="usage-kpi-icon is-sky">
              <Activity size={15} />
            </span>
          </div>
          <div className="usage-kpi-value usage-tnum">
            {formatNumber(summary?.totals?.total_requests)}
          </div>
          <div className="usage-kpi-sub usage-tnum">
            MITM {formatNumber(bySourceMap.mitm)} · Gateway {formatNumber(bySourceMap.proxy)} · IDE {formatNumber(bySourceMap.transcript)}
          </div>
        </div>

        <div className="usage-kpi-card is-peach">
          <div className="usage-kpi-top">
            <span className="usage-kpi-label">Prompt Tokens</span>
            <span className="usage-kpi-icon is-peach">
              <Zap size={15} />
            </span>
          </div>
          <div className="usage-kpi-value usage-tnum">
            {formatNumber(summary?.totals?.total_prompt_tokens)}
          </div>
          <div className="usage-kpi-sub usage-tnum">
            {totalTokensOverall > 0
              ? `${Math.round((Number(summary?.totals?.total_prompt_tokens || 0) / totalTokensOverall) * 100)}% tổng đầu vào`
              : 'Chưa có dữ liệu đầu vào'}
          </div>
        </div>

        <div className="usage-kpi-card is-gray">
          <div className="usage-kpi-top">
            <span className="usage-kpi-label">Completion Tokens</span>
            <span className="usage-kpi-icon">
              <Zap size={15} />
            </span>
          </div>
          <div className="usage-kpi-value usage-tnum">
            {formatNumber(summary?.totals?.total_completion_tokens)}
          </div>
          <div className="usage-kpi-sub usage-tnum">
            {totalTokensOverall > 0
              ? `${Math.round((Number(summary?.totals?.total_completion_tokens || 0) / totalTokensOverall) * 100)}% tổng sinh mã`
              : 'Chưa có dữ liệu đầu ra'}
          </div>
        </div>

        <div className="usage-kpi-card is-mint">
          <div className="usage-kpi-top">
            <span className="usage-kpi-label">Tổng Tokens Đã Đốt</span>
            <span className="usage-kpi-icon is-mint">
              <BarChart3 size={15} />
            </span>
          </div>
          <div className="usage-kpi-value usage-tnum">
            {formatNumber(summary?.totals?.total_tokens)}
          </div>
          <div className="usage-kpi-sub usage-tnum">
            {Number(summary?.totals?.avg_latency_ms || 0) > 0
              ? `Latency TB ${formatNumber(summary.totals.avg_latency_ms)}ms`
              : 'Chưa có đo đạc latency'}
            {Number(summary?.totals?.error_requests || 0) > 0
              ? ` · ${summary.totals.error_requests} lỗi`
              : ''}
          </div>
        </div>
      </div>

      {/* 3. INTERACTIVE TOPOLOGY & LIVE STREAMING CONSOLE */}
      <TopologyGraph
        activeRequests={activeRequests}
        recentLogs={logs}
        detectedAgents={detectedAgents}
        onRefresh={fetchData}
      />

      {/* 4. 24H HOURLY TRAFFIC CHART */}
      <div className="usage-panel">
        <div className="usage-panel-head">
          <div className="usage-panel-title-wrap">
            <BarChart3 size={17} />
            <span className="usage-panel-title">Biểu Đồ Lưu Lượng 24 Giờ</span>
            <span className="usage-badge is-muted is-mono usage-tnum">
              {formatNumber(chartTotals.requests)} req · {formatCompact(chartTotals.tokens)} tok
            </span>
          </div>

          <div className="usage-filter-group">
            <button
              type="button"
              className={`usage-btn-pill is-sm ${chartMetric === 'tokens' ? 'is-active' : ''}`}
              onClick={() => setChartMetric('tokens')}
            >
              Tokens / giờ
            </button>
            <button
              type="button"
              className={`usage-btn-pill is-sm ${chartMetric === 'requests' ? 'is-active' : ''}`}
              onClick={() => setChartMetric('requests')}
            >
              Requests / giờ
            </button>
          </div>
        </div>

        <div className="usage-chart-wrap">
          <div className="usage-chart-bars">
            {hourlyBuckets.map((b) => {
              const val = chartMetric === 'tokens' ? b.totalTokens : b.requests;
              const pct = chartMax > 0 ? Math.max(val > 0 ? 6 : 0, Math.round((val / chartMax) * 100)) : 0;
              return (
                <div key={b.slotKey} className="usage-chart-col">
                  <div className="usage-chart-tooltip">
                    <div className="usage-mono" style={{ fontWeight: 700, marginBottom: '2px' }}>
                      {b.localLabel}
                    </div>
                    <div className="usage-tnum">Tokens: {formatNumber(b.totalTokens)}</div>
                    <div className="usage-tnum">Requests: {formatNumber(b.requests)}</div>
                    {b.requests > 0 && (
                      <div className="usage-tnum" style={{ color: 'var(--ink-secondary)', fontSize: '10px', marginTop: '2px' }}>
                        MITM {b.mitmRequests} · API {b.proxyRequests} · IDE {b.transcriptRequests}
                      </div>
                    )}
                  </div>
                  <div
                    className={`usage-chart-bar ${chartMetric === 'requests' ? 'is-requests' : ''} ${val === 0 ? 'is-empty' : ''}`}
                    style={{ height: val === 0 ? '2px' : `${pct}%` }}
                  />
                </div>
              );
            })}
          </div>
          <div className="usage-chart-axis">
            {hourlyBuckets.map((b, idx) => (
              <span key={`tick-${b.slotKey}`} className="usage-chart-tick usage-tnum">
                {idx % 4 === 0 || idx === 23 ? b.localLabel : ''}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* 5. LIVE EXECUTION TRACE (MITM & GATEWAY REAL-TIME) */}
      <div className="usage-panel">
        <div className="usage-panel-head">
          <div className="usage-panel-title-wrap">
            <Radio size={17} />
            <span className="usage-panel-title">Live Execution Trace (MITM &amp; Gateway Real-Time)</span>
            <span className="usage-badge is-mint is-mono usage-tnum">
              {mitmLogs.length} traces
            </span>
            {liveActiveCount > 0 && (
              <span className="usage-badge is-sky is-mono usage-tnum">
                <span className="usage-status-dot is-live" />
                {liveActiveCount} đang chạy
              </span>
            )}
          </div>
          <span className="usage-panel-meta">
            Theo dõi trực tiếp tài khoản thực chạy, gói (Ultra/Pro/Free), model yêu cầu ➔ thực tế, failover &amp; request Gateway đang chạy
          </span>
        </div>

        {liveGatewayRequests.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {liveGatewayRequests.map((req, idx) => {
              const reqModel = req.requestedModel || req.requested_model || '';
              const actModel = req.model || reqModel || 'auto';
              const modelLabel = reqModel && reqModel !== actModel ? `${reqModel} ➔ ${actModel}` : actModel;
              const srcLabel = req.provider === 'antigravity' ? 'IDE' : (req.provider || 'Gateway');
              return (
                <div key={req.id || `gw-live-${idx}`} className="usage-stream-item">
                  <div className="usage-stream-row">
                    <div className="usage-stream-route">
                      <span className="usage-badge is-mono is-sky">{srcLabel}</span>
                      {req.flowSlug && (
                        <span className="usage-badge is-mono is-mint">
                          /flow {req.flowSlug}{req.flowStep ? `:${req.flowStep}` : ''}
                        </span>
                      )}
                      {req.agentRole && (
                        <span className="usage-badge is-mono is-muted">{req.agentRole}</span>
                      )}
                      <span className="usage-stream-model">{modelLabel}</span>
                    </div>
                    <span className="usage-badge is-mono is-sky">
                      <span className="usage-status-dot is-live" />
                      Streaming
                    </span>
                  </div>
                  <div className="usage-stream-meta">
                    <span>Tài khoản: {req.accountName || 'Active Account'}</span>
                    {req.task && <span>{req.task}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {mitmLogs.length > 0 && (
          <div className="usage-toolbar">
            <div className="usage-filter-group">
              {[
                { id: 'all', label: 'Tất cả', count: mitmCounts.all },
                { id: 'streaming', label: 'Đang chạy', count: mitmCounts.streaming },
                { id: 'swapped', label: 'Đổi tài khoản', count: mitmCounts.swapped },
                { id: 'downgraded', label: 'Hạ model', count: mitmCounts.downgraded },
                { id: 'error', label: 'Lỗi', count: mitmCounts.error }
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`usage-btn-pill is-sm ${mitmFilter === item.id ? 'is-active' : ''}`}
                  onClick={() => setMitmFilter(item.id)}
                >
                  <span>{item.label}</span>
                  <span className="usage-mono usage-tnum" style={{ opacity: 0.75 }}>({item.count})</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {mitmLogs.length === 0 && liveGatewayRequests.length === 0 ? (
          <div className="usage-empty">
            Chưa có request MITM hoặc Gateway nào đang chạy. Khi bạn gửi lệnh qua Antigravity IDE (MITM) hoặc `/v1`, luồng thực thi sẽ hiển thị tại đây theo thời gian thực.
          </div>
        ) : mitmLogs.length === 0 ? null : filteredMitmLogs.length === 0 ? (
          <div className="usage-empty">
            Không có trace nào khớp bộ lọc hiện tại.
          </div>
        ) : (
          <div className="usage-table-wrap">
            <table className="usage-table">
              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Tài khoản (IDE ➔ Thực chạy)</th>
                  <th>Model (Yêu cầu ➔ Thực chạy)</th>
                  <th>Định tuyến &amp; Retry</th>
                  <th>Tokens</th>
                  <th>Latency</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {filteredMitmLogs.slice(0, 30).map((m) => {
                  const tier = (m.actualTier || 'free').toLowerCase();
                  const tierCls = tier === 'ultra' ? 'is-nav' : tier === 'pro' ? 'is-sky' : 'is-muted';
                  const isSwapped = m.ideEmail && m.actualEmail && m.ideEmail.toLowerCase() !== m.actualEmail.toLowerCase();
                  const shortMail = (em) => (em ? String(em).split('@')[0] : '');
                  const modelTierLabel = m.modelTier === 1 ? 'T1 Cao' : (m.modelTier === 3 ? 'T3 Nhẹ' : 'T2 Chuẩn');
                  const rMeta = SWAP_REASON_META[m.swapReason] || { text: m.swapReason || 'Direct', cls: 'is-muted' };
                  const attempts = Array.isArray(m.attempts) ? m.attempts : [];

                  return (
                    <tr key={m.id} className={m.isDowngraded ? 'is-downgraded' : ''}>
                      <td className="usage-mono usage-tnum" style={{ color: 'var(--ink-secondary)', whiteSpace: 'nowrap' }}>
                        {formatTime(m.timestamp)}
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          {isSwapped ? (
                            <span style={{ fontWeight: 600 }}>
                              <span className="usage-strike">{shortMail(m.ideEmail)}</span>
                              ➔ {m.actualEmail}
                            </span>
                          ) : (
                            <span style={{ fontWeight: 600 }}>{m.actualEmail}</span>
                          )}
                          <span className={`usage-badge is-mono ${tierCls}`}>
                            {tier.toUpperCase()}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <span className="usage-mono" style={{ fontWeight: 600 }}>
                              {m.requestedModel && m.actualModel && m.requestedModel !== m.actualModel
                                ? `${m.requestedModel} ➔ ${m.actualModel}`
                                : (m.actualModel || m.requestedModel)}
                            </span>
                            <span className="usage-badge is-mono is-muted">
                              {modelTierLabel}
                            </span>
                          </div>
                          {m.isDowngraded && (
                            <span className="usage-badge is-danger" style={{ width: 'fit-content' }}>
                              <AlertTriangle size={11} /> Hạ model (Hết acc cấp cao)
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                          <span className={`usage-badge is-mono ${rMeta.cls}`} style={{ width: 'fit-content' }}>
                            {rMeta.text}
                          </span>
                          {attempts.length > 1 && (
                            <span className="usage-mono" style={{ fontSize: '10.5px', color: 'var(--ink-secondary)' }}>
                              {attempts.map((a) => `${shortMail(a.email)}(${a.status})`).join(' ➔ ')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="usage-mono usage-tnum" style={{ fontWeight: 700 }}>
                        {m.status === 'streaming' ? '...' : formatNumber(m.totalTokens)}
                      </td>
                      <td className="usage-mono usage-tnum" style={{ color: 'var(--ink-secondary)' }}>
                        {m.durationMs ? `${m.durationMs}ms` : '...'}
                      </td>
                      <td>
                        <span className={`usage-badge is-mono ${m.status === 'ok' ? 'is-mint' : m.status === 'streaming' ? 'is-sky' : 'is-danger'}`}>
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

      {/* 6. BREAKDOWN SECTION (BY ACCOUNT / MODEL / PROVIDER) */}
      <div className="usage-panel">
        <div className="usage-panel-head">
          <div className="usage-filter-group">
            <button
              type="button"
              className={`usage-btn-pill is-sm ${breakdownTab === 'account' ? 'is-active' : ''}`}
              onClick={() => setBreakdownTab('account')}
            >
              <UserCheck size={13} />
              <span>Theo Tài Khoản</span>
            </button>
            <button
              type="button"
              className={`usage-btn-pill is-sm ${breakdownTab === 'model' ? 'is-active' : ''}`}
              onClick={() => setBreakdownTab('model')}
            >
              <Layers size={13} />
              <span>Theo Model</span>
            </button>
            <button
              type="button"
              className={`usage-btn-pill is-sm ${breakdownTab === 'provider' ? 'is-active' : ''}`}
              onClick={() => setBreakdownTab('provider')}
            >
              <Server size={13} />
              <span>Theo Provider</span>
            </button>
            <button
              type="button"
              className={`usage-btn-pill is-sm ${breakdownTab === 'flow' ? 'is-active' : ''}`}
              onClick={() => setBreakdownTab('flow')}
            >
              <Workflow size={13} />
              <span>Theo Flow</span>
            </button>
          </div>

          <span className="usage-panel-meta">
            Dữ liệu tổng hợp từ Database SQLite
          </span>
        </div>

        {breakdownRows.length === 0 ? (
          <div className="usage-empty">
            Chưa có dữ liệu thống kê cho mục này.
          </div>
        ) : (
          <div className="usage-table-wrap">
            <table className="usage-table">
              <thead>
                <tr>
                  <th>
                    {breakdownTab === 'account'
                      ? 'Tài khoản (Gmail)'
                      : breakdownTab === 'model'
                      ? 'Model'
                      : breakdownTab === 'flow'
                      ? 'Flow (/flow)'
                      : 'Provider'}
                  </th>
                  {breakdownTab === 'flow' && <th>Tỷ lệ OK</th>}
                  {breakdownTab !== 'provider' && breakdownTab !== 'flow' && <th>Provider</th>}
                  <th>Số Requests</th>
                  <th>Prompt Tokens</th>
                  <th>Completion Tokens</th>
                  <th>Tổng Tokens</th>
                  <th>Tỷ trọng</th>
                </tr>
              </thead>
              <tbody>
                {breakdownRows.map((row) => {
                  const rowKey = breakdownTab === 'account'
                    ? `${row.account_id}-${row.account_name}-${row.provider}`
                    : breakdownTab === 'model'
                    ? `${row.model}-${row.provider}`
                    : breakdownTab === 'flow'
                    ? `flow-${row.flow_slug || 'untagged'}`
                    : row.provider;
                  const rowTokens = Number(row.total_tokens || 0);
                  const rowReqs = Number(row.requests || 0);
                  const flowOkPct = rowReqs > 0 ? Math.round((Number(row.ok_requests || 0) / rowReqs) * 100) : 100;
                  const sharePct = totalTokensOverall > 0 ? Math.round((rowTokens / totalTokensOverall) * 100) : 0;
                  const barPct = breakdownMaxTokens > 0 ? Math.max(rowTokens > 0 ? 4 : 0, Math.round((rowTokens / breakdownMaxTokens) * 100)) : 0;

                  return (
                    <tr key={rowKey}>
                      <td style={{ fontWeight: 600 }} className={breakdownTab === 'model' ? 'usage-mono' : ''}>
                        {breakdownTab === 'account'
                          ? row.account_name
                          : breakdownTab === 'model'
                          ? row.model
                          : breakdownTab === 'flow'
                          ? (row.flow_slug && row.flow_slug !== 'untagged'
                            ? <span className="usage-badge is-mono is-mint">/flow {row.flow_slug}</span>
                            : <span style={{ color: 'var(--ink-secondary)' }}>Trực tiếp (Không gắn Flow)</span>)
                          : row.provider}
                      </td>
                      {breakdownTab === 'flow' && (
                        <td>
                          <span className={`usage-badge is-mono ${flowOkPct >= 90 ? 'is-mint' : 'is-sky'}`}>
                            {flowOkPct}% OK
                          </span>
                        </td>
                      )}
                      {breakdownTab !== 'provider' && breakdownTab !== 'flow' && (
                        <td>
                          <span className="usage-badge is-mono is-muted">{row.provider}</span>
                        </td>
                      )}
                      <td className="usage-mono usage-tnum" style={{ color: 'var(--ink-secondary)' }}>
                        {formatNumber(row.requests)}
                      </td>
                      <td className="usage-mono usage-tnum" style={{ color: 'var(--ink-secondary)' }}>
                        {formatNumber(row.prompt_tokens)}
                      </td>
                      <td className="usage-mono usage-tnum" style={{ color: 'var(--ink-secondary)' }}>
                        {formatNumber(row.completion_tokens)}
                      </td>
                      <td className="usage-mono usage-tnum" style={{ fontWeight: 700 }}>
                        {formatNumber(row.total_tokens)}
                      </td>
                      <td>
                        <div className="usage-share-cell">
                          <div className="usage-share-track">
                            <div className="usage-share-fill" style={{ width: `${barPct}%` }} />
                          </div>
                          <span className="usage-mono usage-tnum" style={{ fontSize: '11px', minWidth: '34px', textAlign: 'right' }}>
                            {sharePct}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 7. RECENT REQUEST LOGS TABLE WITH FILTERS & SEARCH */}
      <div className="usage-panel">
        <div className="usage-panel-head">
          <div className="usage-panel-title-wrap">
            <Clock size={17} />
            <span className="usage-panel-title">Nhật Ký Gọi Token Gần Đây</span>
            <span className="usage-badge is-muted is-mono usage-tnum">
              {filteredLogs.length}/{logs.length}
            </span>
          </div>
          <span className="usage-panel-meta">
            Lọc theo nguồn (MITM, Gateway, Transcript), trạng thái &amp; tìm kiếm nhanh
          </span>
        </div>

        <div className="usage-toolbar">
          <div className="usage-filter-group">
            {[
              { id: 'all', label: 'Tất cả', count: sourceCounts.all },
              { id: 'mitm', label: 'MITM', count: sourceCounts.mitm },
              { id: 'proxy', label: 'Gateway', count: sourceCounts.proxy },
              { id: 'transcript', label: 'Transcript', count: sourceCounts.transcript }
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                className={`usage-btn-pill is-sm ${logSourceFilter === item.id ? 'is-active' : ''}`}
                onClick={() => setLogSourceFilter(item.id)}
              >
                <span>{item.label}</span>
                <span className="usage-mono usage-tnum" style={{ opacity: 0.75 }}>({item.count})</span>
              </button>
            ))}
          </div>

          <div className="usage-search-wrap">
            <div className="usage-select-status">
              <CustomSelect
                size="sm"
                ariaLabel="Lọc theo trạng thái"
                value={logStatusFilter}
                onChange={(val) => setLogStatusFilter(val)}
                options={[
                  { value: 'all', label: 'Tất cả trạng thái' },
                  { value: 'ok', label: 'Thành công (OK)' },
                  { value: 'error', label: 'Lỗi (Error)' }
                ]}
              />
            </div>

            <div className="usage-search-box">
              <Search size={13} />
              <input
                type="text"
                className="usage-search-input"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Tìm model, /flow, email, provider..."
              />
            </div>
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="usage-empty">
            {logs.length === 0 ? 'Chưa có nhật ký request nào.' : 'Không có bản ghi nào khớp bộ lọc hiện tại.'}
          </div>
        ) : (
          <div className="usage-table-wrap">
            <table className="usage-table">
              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Provider &amp; Nguồn</th>
                  <th>Tài khoản (Gmail)</th>
                  <th>Model</th>
                  <th>Tokens</th>
                  <th>Duration</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.map((log) => {
                  const src = log.source || 'proxy';
                  const srcLabel = src === 'mitm' ? 'MITM' : src === 'transcript' ? 'IDE' : 'Gateway';
                  const srcCls = src === 'mitm' ? 'is-mint' : src === 'transcript' ? 'is-peach' : 'is-sky';
                  const tier = log.account_tier ? String(log.account_tier).toLowerCase() : null;
                  const tierCls = tier === 'ultra' ? 'is-nav' : tier === 'pro' ? 'is-sky' : 'is-muted';
                  const showDuration = Number(log.duration_ms || 0) > 0 && src !== 'transcript';

                  return (
                    <tr key={log.id} className={log.is_downgraded ? 'is-downgraded' : ''}>
                      <td className="usage-mono usage-tnum" style={{ color: 'var(--ink-secondary)', whiteSpace: 'nowrap' }}>
                        {formatTime(log.timestamp)}
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                          <span className="usage-badge is-mono is-muted">{log.provider}</span>
                          <span className={`usage-badge is-mono ${srcCls}`}>{srcLabel}</span>
                        </div>
                      </td>
                      <td style={{ fontWeight: 600 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span>{log.account_name}</span>
                          {tier && (
                            <span className={`usage-badge is-mono ${tierCls}`}>
                              {tier.toUpperCase()}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="usage-mono">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 600 }}>
                            {log.requested_model && log.model && log.requested_model !== log.model
                              ? `${log.requested_model} ➔ ${log.model}`
                              : log.model}
                          </span>
                          {log.flow_slug && (
                            <span className="usage-badge is-mono is-mint">
                              /flow {log.flow_slug}{log.flow_step ? `:${log.flow_step}` : ''}
                            </span>
                          )}
                          {log.is_downgraded ? (
                            <span className="usage-badge is-danger">
                              <AlertTriangle size={11} /> Hạ model
                            </span>
                          ) : log.swap_reason && log.swap_reason !== 'direct' ? (
                            <span className={`usage-badge is-mono ${SWAP_REASON_META[log.swap_reason]?.cls || 'is-sky'}`}>
                              {SWAP_REASON_META[log.swap_reason]?.text || log.swap_reason}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="usage-mono usage-tnum" style={{ fontWeight: 700 }}>
                        {formatNumber(log.total_tokens)}
                      </td>
                      <td className="usage-mono usage-tnum" style={{ color: 'var(--ink-secondary)' }}>
                        {showDuration ? `${log.duration_ms}ms` : '—'}
                      </td>
                      <td>
                        <span className={`usage-badge ${log.status === 'ok' ? 'is-mint' : 'is-danger'}`}>
                          {log.status === 'ok' ? 'Success' : 'Error'}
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
    </div>
  );
}
