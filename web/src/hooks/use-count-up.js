import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function subscribe(listener) {
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

function prefersReducedMotion() {
  return window.matchMedia(REDUCED_MOTION).matches;
}

export function useCountUp(target, { duration } = {}) {
  const reducedMotion = useSyncExternalStore(subscribe, prefersReducedMotion, () => true);
  const [displayed, setDisplayed] = useState(0);
  const lastDisplayed = useRef(0);
  const value = target == null || !Number.isFinite(Number(target)) ? 0 : Number(target);

  useLayoutEffect(() => {
    const start = lastDisplayed.current;
    const delta = value - start;
    const show = (next) => {
      lastDisplayed.current = next;
      setDisplayed(next);
    };

    if (reducedMotion || delta === 0 || Math.abs(delta) < Math.abs(start) * 0.01) {
      show(value);
      return;
    }

    const milliseconds = duration ?? Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--dur-enter')
    );
    if (!(milliseconds > 0)) {
      show(value);
      return;
    }

    const startedAt = performance.now();
    let frame;
    function tick(now) {
      const progress = Math.min(1, Math.max(0, (now - startedAt) / milliseconds));
      const eased = 1 - (1 - progress) ** 3;
      show(progress === 1 ? value : Math.round(start + delta * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
    }

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [duration, reducedMotion, value]);

  return reducedMotion ? value : displayed;
}
