import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Coalesced } from './scheduling';

// The unit under test *is* a timer, so every case here drives a fake clock:
// waiting out a real 50 ms window can only ever assert "by now", while advancing
// to the millisecond before and the millisecond itself asserts the delay.
describe('Coalesced', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fires once the delay has passed, and is pending until then', async () => {
    const fn = vi.fn();
    const delay = new Coalesced();

    delay.schedule(50, fn);
    await vi.advanceTimersByTimeAsync(49);
    expect(fn).not.toHaveBeenCalled();
    expect(delay.pending).toBe(true);

    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(delay.pending).toBe(false);
  });

  it('measures the window from the last schedule, and runs only the last', async () => {
    const delay = new Coalesced();
    const seen: string[] = [];

    delay.schedule(50, () => seen.push('first'));
    await vi.advanceTimersByTimeAsync(30);
    delay.schedule(50, () => seen.push('second'));
    await vi.advanceTimersByTimeAsync(30);
    delay.schedule(50, () => seen.push('third'));

    await vi.advanceTimersByTimeAsync(49);
    expect(seen).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual(['third']);
  });

  it('drops a booked fire on cancel', async () => {
    const fn = vi.fn();
    const delay = new Coalesced();

    delay.schedule(50, fn);
    delay.cancel();
    await vi.advanceTimersByTimeAsync(100);

    expect(fn).not.toHaveBeenCalled();
    expect(delay.pending).toBe(false);
  });
});
