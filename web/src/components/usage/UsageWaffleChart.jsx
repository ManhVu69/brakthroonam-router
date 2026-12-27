import { useRef, useState } from 'react';
import { getWaffleCells, getWaffleUnit, getWaffleValue, USAGE_SOURCES, WAFFLE_ROWS } from './waffle-scale';

export default function UsageWaffleChart({ buckets, metric, ready, formatNumber }) {
  const [focusedHour, setFocusedHour] = useState(buckets.length - 1);
  const gridRef = useRef(null);
  const maximum = Math.max(0, ...buckets.map((bucket) => getWaffleValue(bucket, metric)));
  const unit = getWaffleUnit(maximum);
  const unitLabel = metric === 'tokens' ? 'token' : 'request';

  function handleColumnKey(event, hour) {
    let next;
    if (event.key === 'ArrowRight') next = Math.min(hour + 1, buckets.length - 1);
    else if (event.key === 'ArrowLeft') next = Math.max(hour - 1, 0);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buckets.length - 1;
    else return;

    event.preventDefault();
    gridRef.current.children[next].focus();
  }

  return (
    <div className="usage-chart-wrap">
      <div className="usage-waffle-scroll">
        <div className="usage-waffle-grid" ref={gridRef} role="group" aria-label="Lưu lượng từng giờ">
          {buckets.map((bucket, hour) => {
            const sources = getWaffleCells(bucket, metric, unit);
            const tokens = formatNumber(bucket.totalTokens);
            const requests = formatNumber(bucket.requests);
            const sourceInfo = USAGE_SOURCES.map(({ field, label }) => `${label} ${formatNumber(bucket[field])}`).join(' · ');
            const time = new Date(bucket.slotKey).toLocaleString();
            return (
              <button
                key={hour}
                type="button"
                className="usage-chart-col"
                tabIndex={hour === focusedHour ? 0 : -1}
                onFocus={() => setFocusedHour(hour)}
                onKeyDown={(event) => handleColumnKey(event, hour)}
                aria-label={`${time}. Tokens: ${tokens}. Requests: ${requests}. ${sourceInfo}`}
              >
                <span className="usage-chart-tooltip" aria-hidden="true">
                  <strong className="usage-mono">{bucket.localLabel}</strong>
                  <span className="usage-tnum">Tokens: {tokens}</span>
                  <span className="usage-tnum">Requests: {requests}</span>
                  {bucket.requests > 0 && <span className="usage-chart-source-mix">{sourceInfo}</span>}
                </span>
                <span
                  key={`${metric}-${ready}`}
                  className={`usage-waffle-stack${ready ? ' usage-waffle-stack--enter' : ''}`}
                  aria-hidden="true"
                >
                  {Array.from({ length: WAFFLE_ROWS }, (_, row) => (
                    <span
                      key={row}
                      className={`usage-waffle-cell is-${sources[row] || 'empty'}`}
                      style={{ '--waffle-hour': hour, '--waffle-row': row }}
                    />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        <div className="usage-chart-axis" aria-hidden="true">
          {buckets.map((bucket, hour) => (
            <span key={bucket.slotKey} className="usage-chart-tick usage-tnum">
              {hour % 4 === 0 || hour === 23 ? bucket.localLabel : ''}
            </span>
          ))}
        </div>
      </div>
      <div className="usage-waffle-legend">
        <span>1 ô ≈ {formatNumber(unit)} {unitLabel}</span>
        {metric === 'tokens' && <span>Màu theo tỷ lệ request:</span>}
        {USAGE_SOURCES.map(({ key, label }) => (
          <span key={key}><i className={`usage-waffle-cell is-${key}`} aria-hidden="true" />{label}</span>
        ))}
      </div>
      {ready && maximum === 0 && <div className="usage-empty">Chưa có lưu lượng 24h</div>}
    </div>
  );
}
