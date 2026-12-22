import { formatInterval, reminderSummary } from './reminder';

const AUG_15_2026 = new Date('2026-08-15T12:00:00').getTime();

describe('formatInterval', () => {
  it('says a repeat the way a household does', () => {
    expect(formatInterval({ unit: 'months', count: 3 })).toBe('every 3 months');
    expect(formatInterval({ unit: 'days', count: 1 })).toBe('every day');
    expect(formatInterval({ unit: 'weeks', count: 1 })).toBe('every week');
    expect(formatInterval({ unit: 'months', count: 1 })).toBe('every month');
  });

  it('has nothing to say about a one-off', () => {
    expect(formatInterval(null)).toBe(null);
    expect(formatInterval(undefined)).toBe(null);
  });
});

describe('reminderSummary', () => {
  it('carries the repeat beside the date for a series', () => {
    const reminder = { date: '2026-08-31', interval: { unit: 'months', count: 3 } } as const;
    expect(reminderSummary(reminder, AUG_15_2026)).toBe('Aug 31 · every 3 months');
  });

  // The date alone is what a one-off is; adding a repeat would invent one.
  it('is the date alone for a one-off', () => {
    expect(reminderSummary({ date: '2026-08-31', interval: null }, AUG_15_2026)).toBe('Aug 31');
  });
});
