import { isMotionReduced } from './motion-preference';

export const THEME_STORAGE_KEY = 'ai_router_theme_mode';
export const VALID_MODES = ['light', 'dark', 'system'];
export const THEME_EVENT = 'ai-router-theme-change';

let switchTimer = null;
let instantSnapTimer = null;
let activeTransitionId = 0;

/**
 * Return the persisted theme mode preference ('light' | 'dark' | 'system').
 */
export function getStoredThemeMode() {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (VALID_MODES.includes(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return 'light';
}

/**
 * Resolve the effective visual theme ('light' | 'dark') for a given mode.
 */
export function resolveEffectiveTheme(mode) {
  if (mode === 'dark') return 'dark';
  if (mode === 'system') {
    try {
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark';
      }
    } catch {
      // ignore matchMedia errors
    }
  }
  return 'light';
}

/**
 * Apply the effective theme attribute and native color-scheme to <html>.
 */
export function applyThemeAttribute(effective) {
  const root = document.documentElement;
  root.setAttribute('data-theme', effective);
  root.style.colorScheme = effective;
}

/**
 * Apply the effective theme immediately while temporarily suppressing element-level CSS transitions.
 */
function applyThemeInstant(effective) {
  const root = document.documentElement;
  const transitionId = ++activeTransitionId;
  if (instantSnapTimer) {
    clearTimeout(instantSnapTimer);
    instantSnapTimer = null;
  }
  root.classList.add('theme-instant-snap');
  void root.offsetWidth;
  applyThemeAttribute(effective);
  void root.offsetWidth;
  instantSnapTimer = setTimeout(() => {
    instantSnapTimer = null;
    if (activeTransitionId === transitionId) {
      root.classList.remove('theme-instant-snap');
    }
  }, 50);
}

/**
 * Synchronously initialize the theme on boot and return { mode, effective }.
 */
export function initTheme() {
  const mode = getStoredThemeMode();
  const effective = resolveEffectiveTheme(mode);
  applyThemeAttribute(effective);
  return { mode, effective };
}

function getTransitionOrigin(event) {
  const target = event?.currentTarget;
  if (target && typeof target.getBoundingClientRect === 'function') {
    const rect = target.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      return {
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(rect.top + rect.height / 2)
      };
    }
  }
  if (typeof event?.clientX === 'number' && typeof event?.clientY === 'number' && (event.clientX > 0 || event.clientY > 0)) {
    return { x: event.clientX, y: event.clientY };
  }
  return { x: 180, y: 96 };
}

/**
 * Persist and transition smoothly to a new theme mode ('light' | 'dark' | 'system').
 */
export function setThemeMode(nextMode, event = null) {
  const mode = VALID_MODES.includes(nextMode) ? nextMode : 'light';
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }

  const nextEffective = resolveEffectiveTheme(mode);
  const prevEffective = document.documentElement.getAttribute('data-theme') || 'light';

  window.dispatchEvent(
    new CustomEvent(THEME_EVENT, {
      detail: { mode, effective: nextEffective }
    })
  );

  if (nextEffective === prevEffective) {
    applyThemeAttribute(nextEffective);
    return { mode, effective: nextEffective };
  }

  const reducedMotion = isMotionReduced();

  if (!reducedMotion && typeof document.startViewTransition === 'function') {
    const { x, y } = getTransitionOrigin(event);
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    const transitionId = ++activeTransitionId;
    if (instantSnapTimer) {
      clearTimeout(instantSnapTimer);
      instantSnapTimer = null;
    }
    try {
      const root = document.documentElement;
      root.classList.add('theme-instant-snap');
      // Force synchronous style recalc so transition: none is committed before ViewTransition captures old/new frames
      void root.offsetWidth;
      const transition = document.startViewTransition(() => {
        applyThemeAttribute(nextEffective);
        void root.offsetWidth;
      });
      transition.finished.finally(() => {
        if (activeTransitionId === transitionId) {
          root.classList.remove('theme-instant-snap');
        }
      });
      transition.ready
        .then(() => {
          document.documentElement.animate(
            {
              clipPath: [
                `circle(0px at ${x}px ${y}px)`,
                `circle(${endRadius}px at ${x}px ${y}px)`
              ]
            },
            {
              // Matches the day/night switch so the page reveal and the sun→moon slide finish together
              duration: 550,
              easing: 'cubic-bezier(0.645, 0.045, 0.355, 1)',
              pseudoElement: '::view-transition-new(root)'
            }
          );
        })
        .catch(() => {});
      return { mode, effective: nextEffective };
    } catch {
      if (activeTransitionId === transitionId) {
        document.documentElement.classList.remove('theme-instant-snap');
      }
      // fall through to class transition
    }
  }

  if (!reducedMotion) {
    const root = document.documentElement;
    if (switchTimer) clearTimeout(switchTimer);
    root.classList.add('theme-switching');
    applyThemeAttribute(nextEffective);
    switchTimer = setTimeout(() => {
      root.classList.remove('theme-switching');
      switchTimer = null;
    }, 220);
  } else {
    applyThemeInstant(nextEffective);
  }

  return { mode, effective: nextEffective };
}

/**
 * Subscribe to theme changes from UI controls, other tabs, or OS color-scheme changes.
 */
export function subscribeThemeChanges(listener) {
  const handleCustomEvent = (e) => {
    const detail = e?.detail || {};
    const mode = VALID_MODES.includes(detail.mode) ? detail.mode : getStoredThemeMode();
    const effective = detail.effective || resolveEffectiveTheme(mode);
    listener({ mode, effective });
  };

  const handleStorage = (e) => {
    if (e.key && e.key !== THEME_STORAGE_KEY) return;
    const mode = getStoredThemeMode();
    const effective = resolveEffectiveTheme(mode);
    applyThemeInstant(effective);
    listener({ mode, effective });
  };

  const mediaQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const handleMediaChange = () => {
    const mode = getStoredThemeMode();
    if (mode !== 'system') return;
    const effective = resolveEffectiveTheme('system');
    applyThemeInstant(effective);
    listener({ mode: 'system', effective });
  };

  window.addEventListener(THEME_EVENT, handleCustomEvent);
  window.addEventListener('storage', handleStorage);
  if (mediaQuery) {
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleMediaChange);
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleMediaChange);
    }
  }

  return () => {
    window.removeEventListener(THEME_EVENT, handleCustomEvent);
    window.removeEventListener('storage', handleStorage);
    if (mediaQuery) {
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', handleMediaChange);
      } else if (typeof mediaQuery.removeListener === 'function') {
        mediaQuery.removeListener(handleMediaChange);
      }
    }
  };
}
