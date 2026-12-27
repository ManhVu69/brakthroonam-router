import { useLayoutEffect, useRef } from 'react';

export function useStretchyIndicator(containerRef, activeKey, axis, layoutKey) {
  const previous = useRef(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const indicator = container?.querySelector('[data-stretchy-indicator]');
    if (!indicator || typeof window.CSS?.registerProperty !== 'function') return;

    const items = [...container.querySelectorAll('[data-indicator-key]')];
    const active = items.find((item) => item.dataset.indicatorKey === activeKey);

    function measure() {
      if (!active?.offsetWidth || !active.offsetHeight) {
        delete container.dataset.indicatorReady;
        previous.current = null;
        return;
      }

      const top = active.offsetTop;
      const left = active.offsetLeft;
      const bottom = container.clientHeight - top - active.offsetHeight;
      const right = container.clientWidth - left - active.offsetWidth;
      const edges = [top, right, bottom, left];
      const before = previous.current;
      if (before?.key === activeKey && edges.every((edge, i) => edge === before.edges[i])) return;

      const start = axis === 'y' ? top : left;
      const end = axis === 'y' ? -bottom : -right;
      const sameRow = axis === 'y' || before?.edges[0] === top;
      const moving = before && before.key !== activeKey && sameRow && before.layoutKey === layoutKey;
      indicator.dataset.direction = moving ? (start + end < before.center ? 'backward' : 'forward') : 'snap';
      indicator.style.setProperty('--indicator-start', `${axis === 'y' ? top : left}px`);
      indicator.style.setProperty('--indicator-end', `${axis === 'y' ? bottom : right}px`);
      indicator.style.setProperty('--indicator-cross-start', `${axis === 'y' ? left : top}px`);
      indicator.style.setProperty('--indicator-cross-end', `${axis === 'y' ? right : bottom}px`);
      previous.current = { key: activeKey, edges, center: start + end, layoutKey };
      container.dataset.indicatorReady = '';
    }

    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    items.forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, [containerRef, activeKey, axis, layoutKey]);
}
