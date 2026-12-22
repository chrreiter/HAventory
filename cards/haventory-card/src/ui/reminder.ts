/** Reading a reminder, for every surface that shows one. */

import { tn } from '../i18n';
import type { PluralKey } from '../i18n';
import type { Reminder, ReminderInterval, ReminderUnit } from '../store/types';
import { formatDate } from './relative-time';

const UNIT_KEYS = {
  days: 'hv.reminder.every.days',
  weeks: 'hv.reminder.every.weeks',
  months: 'hv.reminder.every.months',
} as const satisfies Record<ReminderUnit, PluralKey>;

/** "every 3 months", "every day". */
export function formatInterval(interval: ReminderInterval | null | undefined): string | null {
  return interval ? tn(UNIT_KEYS[interval.unit], interval.count) : null;
}

/** The whole reminder on one line: the date, plus the repeat for a series. */
export function reminderSummary(
  reminder: Pick<Reminder, 'date' | 'interval'>,
  now: number = Date.now(),
): string {
  const repeat = formatInterval(reminder.interval);
  const date = formatDate(reminder.date, now);
  return repeat ? `${date} · ${repeat}` : date;
}
