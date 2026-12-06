import React from 'react';
import {
  Cpu, Copy, Check, Edit2, Trash2, ArrowRight, Play, Loader2, X,
  CheckCircle2, AlertTriangle, Activity
} from 'lucide-react';
import {
  STRATEGY_LABELS,
  PROVIDER_SHORT,
  PROVIDER_NAMES,
  inferClientProvider,
  computeWeightShares
} from './comboUtils';

export default function ComboCard({
  combo,
  catalogModels,
  isCopied,
  testingComboId,
  testResult,
  onToggle,
  onCopy,
  onEdit,
  onDelete,
  onRunTest,
  onDismissTest
}) {
  const isActive = combo.is_active !== 0;
  const isTesting = testingComboId === combo.id;
  const strategy = combo.strategy || 'fallback';
  const strategyLabel = STRATEGY_LABELS[strategy] || '2-Tier Fallback';
  const modelHealth = Array.isArray(combo.modelHealth) ? combo.modelHealth : [];
  const totalModels = combo.models?.length || 0;
  const readyModelsCount = typeof combo.readyModelsCount === 'number'
    ? combo.readyModelsCount
    : modelHealth.filter((h) => h.status === 'ready').length;
  const stats = combo.stats || { requests24h: 0, okRequests24h: 0, avgLatencyMs: 0, lastActualModel: null };
  const shares = strategy === 'weighted' ? computeWeightShares(combo.models, combo.weights) : null;

  const readyBadgeClass = readyModelsCount === 0
    ? 'is-peach'
    : readyModelsCount === totalModels
      ? ''
      : 'is-muted';

  return (
    <div className={`combo-card-lock ${isActive ? '' : 'is-inactive'}`}>
      <div className="combo-card-head">
        <div className="combo-card-identity">
          <div className="combo-card-icon">
            <Cpu size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="combo-card-name-row">
              <span className="combo-card-name">{combo.name}</span>
              <span className={`combos-status-badge ${isActive ? '' : 'is-muted'}`}>
                {isActive ? 'Đang bật' : 'Đã tắt'}
              </span>
              <span className="combos-status-badge is-peach">{strategyLabel}</span>
              <span className={`combos-status-badge ${readyBadgeClass} tnum`}>
                {readyModelsCount}/{totalModels} sẵn sàng
              </span>
              {stats.requests24h > 0 && (
                <span className="combos-status-badge is-sky tnum" title={`Trung bình ${stats.avgLatencyMs || 0}ms trong 24h qua`}>
                  <Activity size={11} />
                  {stats.requests24h} req · 24h
                </span>
              )}
            </div>
            <div className="combo-card-meta">
              {totalModels} model · Gọi API:{' '}
              <code className="combos-inline-code">model: &quot;{combo.name}&quot;</code>
              {stats.lastActualModel && (
                <span>
                  {' · '}Thực chạy gần nhất:{' '}
                  <code className="combos-inline-code">{stats.lastActualModel}</code>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="combo-card-actions">
          <label
            className="fleet-switch"
            title={isActive ? 'Tắt combo này (ngưng nhận request)' : 'Bật kích hoạt combo này'}
          >
            <input
              type="checkbox"
              checked={isActive}
              onChange={() => onToggle(combo)}
            />
            <span className="fleet-slider"></span>
          </label>

          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={() => onRunTest(combo, 'live')}
            disabled={isTesting}
            title="Kiểm tra thực tế khả năng phản hồi & fallback của combo"
          >
            {isTesting ? <Loader2 size={13} className="combos-spin" /> : <Play size={13} />}
            <span>{isTesting ? 'Đang test...' : 'Test'}</span>
          </button>

          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={() => onCopy(combo.name, combo.id)}
            title="Sao chép tên combo"
          >
            {isCopied ? <Check size={13} /> : <Copy size={13} />}
            <span>{isCopied ? 'Đã copy' : 'Copy ID'}</span>
          </button>

          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={() => onEdit(combo)}
            title="Chỉnh sửa combo & sắp xếp model"
          >
            <Edit2 size={13} />
            <span>Sửa</span>
          </button>

          <button
            type="button"
            className="combos-btn-pill danger is-sm"
            onClick={() => onDelete(combo)}
            title="Xóa combo"
          >
            <Trash2 size={13} />
            <span>Xóa</span>
          </button>
        </div>
      </div>

      {/* Ordered Fallback Chain Chips with Live Health */}
      <div className="combo-chain-strip">
        {(combo.models || []).map((m, idx) => {
          const health = modelHealth[idx];
          const prov = health?.provider || inferClientProvider(m, catalogModels);
          const status = health?.status || 'offline';
          const dotCls = status === 'ready'
            ? 'is-ready'
            : status === 'cooldown'
              ? 'is-cooldown'
              : 'is-offline';
          const provName = PROVIDER_NAMES[prov] || prov;
          const provShort = PROVIDER_SHORT[prov] || prov.slice(0, 2).toUpperCase();
          const tooltip = status === 'ready'
            ? `${provName} • ${health.readyAccounts}/${health.activeAccounts} acc sẵn sàng`
            : status === 'cooldown'
              ? `${provName} • Đang cooldown 429 (${health.cooldownAccounts}/${health.activeAccounts} acc)`
              : `${provName} • Chưa nối tài khoản`;

          return (
            <React.Fragment key={`${combo.id}-${m}-${idx}`}>
              <div
                className={`combo-chain-chip ${status === 'offline' ? 'is-offline' : ''}`}
                title={tooltip}
              >
                <span className="combo-chain-rank">#{idx + 1}</span>
                <span className={`combo-chip-dot ${dotCls}`} />
                <span>{m}</span>
                <span className="combo-chip-prov">{provShort}</span>
                {shares && shares[m] && (
                  <span className="combo-chip-weight tnum">{shares[m].percent}%</span>
                )}
              </div>
              {idx < combo.models.length - 1 && (
                <ArrowRight size={14} style={{ color: 'var(--ink-secondary)', flexShrink: 0 }} />
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* Inline Expandable Diagnostic Test Result */}
      {testResult && (
        <div className={`combo-test-panel ${testResult.ok ? 'is-ok' : 'is-fail'}`}>
          <div className="combo-test-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span className={`combos-status-badge ${testResult.ok ? '' : 'is-peach'}`}>
                {testResult.ok ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                {testResult.ok ? 'TEST PASS' : 'TEST FAIL'}
              </span>
              <span className="combos-status-badge is-muted">
                {testResult.mode === 'dry-run' ? 'Dry-Run (Kiểm tra Pool)' : 'Live Ping'}
              </span>
              {testResult.selectedModel && (
                <span className="mono-text" style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>
                  {testResult.selectedModel} ({testResult.selectedProvider} · {testResult.selectedAccount})
                </span>
              )}
              {testResult.latencyMs > 0 && (
                <span className="combos-status-badge is-sky tnum">{testResult.latencyMs}ms</span>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                className="combos-btn-pill secondary is-sm"
                onClick={() => onRunTest(combo, 'dry-run')}
                disabled={isTesting}
              >
                Dry-Run
              </button>
              <button
                type="button"
                className="combos-btn-pill secondary is-sm"
                onClick={() => onRunTest(combo, 'live')}
                disabled={isTesting}
              >
                Chạy lại
              </button>
              <button
                type="button"
                className="combos-btn-pill secondary is-sm"
                onClick={() => onDismissTest(combo.id)}
                aria-label="Đóng kết quả test"
              >
                <X size={13} />
              </button>
            </div>
          </div>

          {testResult.replyPreview && (
            <div className="combo-test-preview">
              <strong>Phản hồi:</strong> <code className="combos-inline-code">{testResult.replyPreview}</code>
            </div>
          )}

          {testResult.error && (
            <div className="combo-test-error">
              <strong>Lỗi:</strong> {testResult.error}
            </div>
          )}

          {Array.isArray(testResult.attempts) && testResult.attempts.length > 0 && (
            <div className="combo-test-attempts">
              {testResult.attempts.map((att, idx) => (
                <div key={`${att.model}-${att.account || idx}-${idx}`} className="combo-test-attempt-row">
                  <span className={`combo-chip-dot ${att.ok ? 'is-ready' : 'is-cooldown'}`} />
                  <span className="mono-text" style={{ fontWeight: 700 }}>#{idx + 1} {att.model}</span>
                  <span className="combo-chip-prov">{PROVIDER_SHORT[att.provider] || att.provider}</span>
                  {att.account && <span className="mono-text" style={{ color: 'var(--ink-secondary)' }}>{att.account}</span>}
                  <span className="tnum" style={{ marginLeft: 'auto', fontWeight: 700 }}>
                    {att.ok ? `200 OK · ${att.latencyMs}ms` : `${att.status || 'ERR'} · ${att.latencyMs}ms`}
                  </span>
                  {att.error && (
                    <span className="combo-test-attempt-err" title={att.error}>
                      {att.error}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
