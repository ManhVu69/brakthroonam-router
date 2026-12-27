export const MOTION_STORAGE_KEY = 'ai_router_motion_mode';
export const MOTION_MODES = ['on', 'system', 'off'];
export const MOTION_EVENT = 'ai-router-motion-change';
const OS_QUERY = '(prefers-reduced-motion: reduce)';

let currentMode = 'on';
let mediaQuery;

export function getStoredMotionMode() {
  try {
    const mode = window.localStorage.getItem(MOTION_STORAGE_KEY);
    return MOTION_MODES.includes(mode) ? mode : 'on';
  } catch {
    return 'on';
  }
}

export function resolveEffectiveMotion(mode, osPrefersReduce = false) {
  if (mode === 'off') return 'reduce';
  if (mode === 'system') return osPrefersReduce ? 'reduce' : 'full';
  return 'full';
}

export function applyMotionAttribute(effective) {
  document.documentElement.dataset.motion = effective;
}

export function isMotionReduced() {
  return document.documentElement.dataset.motion === 'reduce';
}

function applyCurrentMotion(notify) {
  const effective = resolveEffectiveMotion(currentMode, mediaQuery?.matches);
  applyMotionAttribute(effective);
  if (notify) {
    window.dispatchEvent(new CustomEvent(MOTION_EVENT, { detail: { mode: currentMode, effective } }));
  }
}

function handleSystemMotionChange() {
  if (currentMode === 'system') applyCurrentMotion(true);
}

export function initMotion() {
  currentMode = getStoredMotionMode();
  if (mediaQuery === undefined) {
    mediaQuery = null;
    try {
      mediaQuery = window.matchMedia?.(OS_QUERY) ?? null;
      if (mediaQuery?.addEventListener) {
        mediaQuery.addEventListener('change', handleSystemMotionChange);
      } else {
        mediaQuery?.addListener?.(handleSystemMotionChange);
      }
    } catch {
      mediaQuery = null;
    }
  }
  applyCurrentMotion(false);
}

export function setMotionMode(mode) {
  currentMode = MOTION_MODES.includes(mode) ? mode : 'on';
  try {
    window.localStorage.setItem(MOTION_STORAGE_KEY, currentMode);
  } catch {
    // Keep the current choice active when storage is unavailable.
  }
  applyCurrentMotion(true);
}

export function subscribeMotionChanges(listener) {
  const handleChange = (event) => listener(event.detail);
  window.addEventListener(MOTION_EVENT, handleChange);
  return () => window.removeEventListener(MOTION_EVENT, handleChange);
}

export function nextMotionMode(mode) {
  return MOTION_MODES[(MOTION_MODES.indexOf(mode) + 1) % MOTION_MODES.length];
}
