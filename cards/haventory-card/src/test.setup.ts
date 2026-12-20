import { afterAll, beforeEach } from 'vitest';
import { setLanguage } from './i18n';

/* The language is a module singleton shared across a spec file's tests, so reset it before each. */
beforeEach(() => {
  setLanguage('en');
});

// jsdom polyfills: `ui/responsive.ts` needs a ResizeObserver.
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver || RO;

/* Clear intervals still pending when a spec file ends (e.g. register.ts re-asserts every 250 ms for 15 s); a
   tick after jsdom teardown fails the run with an uncaught ReferenceError. */
const liveIntervals = new Set<number>();
const scheduleInterval = window.setInterval.bind(window);
const cancelInterval = window.clearInterval.bind(window);

window.setInterval = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
  const id = scheduleInterval(handler, timeout, ...args);
  liveIntervals.add(id);
  return id;
}) as typeof window.setInterval;

window.clearInterval = ((id?: number) => {
  if (id !== undefined) liveIntervals.delete(id);
  cancelInterval(id);
}) as typeof window.clearInterval;

/** Cancel every interval still pending in this spec file's window. */
export function stopPendingIntervals(): void {
  for (const id of liveIntervals) cancelInterval(id);
  liveIntervals.clear();
}

/* Pending timeouts fail the same way; the wrapper drops each id as it fires so the set holds only what is
   pending. */
const liveTimeouts = new Set<number>();
const scheduleTimeout = window.setTimeout.bind(window);
const cancelTimeout = window.clearTimeout.bind(window);

window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
  // A string handler would have to be wrapped through `eval` to learn when it
  // fired; nothing here schedules one, so it is passed straight through.
  if (typeof handler !== 'function') return scheduleTimeout(handler, timeout, ...args);
  let id = 0;
  id = scheduleTimeout(
    (...fired: unknown[]) => {
      liveTimeouts.delete(id);
      handler(...fired);
    },
    timeout,
    ...args,
  );
  liveTimeouts.add(id);
  return id;
}) as typeof window.setTimeout;

window.clearTimeout = ((id?: number) => {
  if (id !== undefined) liveTimeouts.delete(id);
  cancelTimeout(id);
}) as typeof window.clearTimeout;

/** Cancel every timeout still pending in this spec file's window. */
export function stopPendingTimeouts(): void {
  for (const id of liveTimeouts) cancelTimeout(id);
  liveTimeouts.clear();
}

// Per spec file, just before teardown. Fake timers clean up after themselves, so only real-timer work reaches
// here.
afterAll(() => {
  stopPendingIntervals();
  stopPendingTimeouts();
});
