const Z_BASE_START = 10000;
const Z_INCREMENT = 2;
const GLOBAL_KEY = '__haventoryZBase';

declare global {
  interface Window {
    [GLOBAL_KEY]?: number;
  }
}

/**
 * The next modal base z-index, so the last opened is on top. Allocated in pairs (backdrop, surface + 1); the
 * counter is on `window` because card instances share one stacking context.
 */
export function nextZBase(): number {
  const stored = window[GLOBAL_KEY];
  const next = (typeof stored === 'number' ? stored : Z_BASE_START) + Z_INCREMENT;
  window[GLOBAL_KEY] = next;
  return next;
}
