import { useRef, useState } from 'react';
import { smoothPath } from './smooth-path';
import { getWaffleUnit, getWaffleValue, WAFFLE_ROWS } from './waffle-scale';

const WIDTH = 720;
const HEIGHT = 220;
const xProgress = (index, length) => (index + 0.5) / length;

function getPoints(values, ceiling) {
  return values.map((value, index) => ({
    x: WIDTH * xProgress(index, values.length),
    y: HEIGHT * (1 - value / ceiling)
  }));
}

export default function UsageCompareLineChart({ current, previous, metric, ready, formatNumber, formatCompact }) {
  const [compare, setCompare] = useState(true);
  const [focusedHour, setFocusedHour] = useState(current.length - 1);
  const [hasFocus, setHasFocus] = useState(false);
  const [hoveredHour, setHoveredHour] = useState(null);
  const hitsRef = useRef(null);

  const hasPrevious = previous.some((bucket) => bucket.requests > 0 || bucket.totalTokens > 0);
  const showPrevious = compare && hasPrevious;
  const currentValues = current.map((bucket) => getWaffleValue(bucket, metric));
  const previousValues = previous.map((bucket) => getWaffleValue(bucket, metric));
  const maximum = Math.max(0, ...currentValues, ...(showPrevious ? previousValues : []));
  const ceiling = getWaffleUnit(maximum) * WAFFLE_ROWS;
  const points = getPoints(currentValues, ceiling);
  const currentPath = smoothPath(points, 0.5, HEIGHT);
  const previousPath = showPrevious ? smoothPath(getPoints(previousValues, ceiling), 0.5, HEIGHT) : '';
  const areaPath = currentPath && `${currentPath} L ${points.at(-1).x} ${HEIGHT} H ${points[0].x} Z`;
  const activeHour = hoveredHour ?? (hasFocus ? focusedHour : null);
  const activePosition = activeHour === null ? undefined : `${100 * xProgress(activeHour, current.length)}%`;
  const unit = metric === 'tokens' ? 'token' : 'request';

  function hourDetails(index) {
    const currentValue = formatNumber(currentValues[index]);
    return `Nay: ${currentValue}${showPrevious ? ` · Hôm qua: ${formatNumber(previousValues[index])}` : ''}`;
  }

  function handleHourKey(event, index) {
    let next;
    if (event.key === 'ArrowRight') next = Math.min(index + 1, current.length - 1);
    else if (event.key === 'ArrowLeft') next = Math.max(index - 1, 0);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = current.length - 1;
    else return;

    event.preventDefault();
    setHoveredHour(null);
    hitsRef.current.children[next].focus();
  }

  return (
    <div className="usage-compare-chart">
      <div className="usage-compare-grid">
        <div className="usage-compare-axis-y usage-tnum" aria-hidden="true">
          {[ceiling, ceiling / 2, 0].map((value) => <span key={value}>{formatCompact(value)}</span>)}
        </div>
        <div className="usage-compare-plot">
          <div className="usage-compare-grid-lines" aria-hidden="true"><span /><span /><span /></div>
          <svg viewBox="0 0 720 220" preserveAspectRatio="none" aria-hidden="true">
            {ready && <>
              <path className="usage-compare-area" d={areaPath} />
              {showPrevious && (
                <path className="usage-compare-previous" d={previousPath} vectorEffect="non-scaling-stroke" />
              )}
              <path
                key={metric}
                className="usage-compare-current"
                d={currentPath}
                pathLength="1"
                vectorEffect="non-scaling-stroke"
              />
            </>}
          </svg>
          {ready && (
            <div
              className="usage-compare-hit-areas"
              ref={hitsRef}
              role="group"
              aria-label={`Lưu lượng từng giờ (${unit})`}
              onPointerLeave={() => setHoveredHour(null)}
              onFocus={() => setHasFocus(true)}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setHasFocus(false);
              }}
            >
              {current.map((bucket, index) => (
                <button
                  key={index}
                  type="button"
                  tabIndex={index === focusedHour ? 0 : -1}
                  aria-label={`${new Date(bucket.slotKey).toLocaleString()} · ${hourDetails(index)} ${unit}`}
                  onPointerEnter={() => setHoveredHour(index)}
                  onFocus={() => setFocusedHour(index)}
                  onClick={(event) => event.currentTarget.focus()}
                  onKeyDown={(event) => handleHourKey(event, index)}
                />
              ))}
            </div>
          )}
          {activeHour !== null && (
            <div className="usage-compare-inspection" aria-hidden="true" style={{ '--compare-x': activePosition }}>
              <span className="usage-compare-guide" />
              <div className="usage-compare-tooltip usage-tnum">
                <strong>{current[activeHour].localLabel}</strong> · {hourDetails(activeHour)}
              </div>
            </div>
          )}
        </div>
        <div className="usage-compare-axis-x usage-tnum" aria-hidden="true">
          {current.map((bucket, index) => (
            <span key={bucket.slotKey}>
              {index % 4 === 0 || index === current.length - 1 ? bucket.localLabel : ''}
            </span>
          ))}
        </div>
      </div>
      {ready && (hasPrevious ? (
        <button className="usage-compare-switch" type="button" role="switch" aria-checked={compare} onClick={() => setCompare((enabled) => !enabled)}>
          <span aria-hidden="true" />
          So sánh với 24h trước
        </button>
      ) : (
        <div className="usage-compare-note">Chưa có dữ liệu 24h trước</div>
      ))}
      {ready && maximum === 0 && <div className="usage-empty">Chưa có lưu lượng 24h</div>}
    </div>
  );
}
