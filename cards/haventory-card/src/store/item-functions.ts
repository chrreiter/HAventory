/**
 * An item's check-outs, inspections and reminders. The backend keeps each list soonest first and sends the
 * flat fields (`due_date`, `inspection_date`, …) as a summary of entry 0; the store's guesses do the same.
 */
import type { Checkout, Inspection, Item, ItemUpdate, Reminder } from './types';

/** `?? []`: until Home Assistant restarts after an update, the old backend answers without the lists. */
export const checkoutsOf = (item: Item): readonly Checkout[] => item.checkouts ?? [];
export const inspectionsOf = (item: Item): readonly Inspection[] => item.inspections ?? [];
export const remindersOf = (item: Item): readonly Reminder[] => item.reminders ?? [];

export const sumOut = (checkouts: readonly { quantity: number }[]): number =>
  checkouts.reduce((sum, c) => sum + c.quantity, 0);

/** How many of the item are still in. */
export function quantityLeft(item: Item): number {
  const checkouts = checkoutsOf(item);
  // An old backend's flag alone means all of it.
  if (item.checked_out && !checkouts.length) return 0;
  return Math.max(0, item.quantity - sumOut(checkouts));
}

/** Out, with none left in. */
export const isFullyOut = (item: Item): boolean => item.checked_out && quantityLeft(item) === 0;

/** Out, with some still in. */
export const isPartlyOut = (item: Item): boolean => item.checked_out && quantityLeft(item) > 0;

type CheckoutFields = Pick<Item, 'checkouts' | 'checked_out' | 'due_date' | 'checkout_note'>;

export function withCheckouts(checkouts: readonly Checkout[]): CheckoutFields {
  // An undated check-out sorts last; '~' is after every digit.
  const sorted = [...checkouts].sort((a, b) => compare(a.due_date ?? '~', b.due_date ?? '~'));
  const first = sorted[0];
  return {
    checkouts: sorted,
    checked_out: sorted.length > 0,
    due_date: first?.due_date ?? null,
    checkout_note: first?.note ?? null,
  };
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byDate = (a: { date: string }, b: { date: string }): number => compare(a.date, b.date);

/** The id a new entry shows under until the server's copy arrives. */
const PENDING_ID = 'pending';

/** Whether an entry is still a guess, which the server has no id for yet. */
export const isPending = (entry: { id: string }): boolean => entry.id.startsWith(PENDING_ID);

/**
 * What `changes` makes of `before`, until the server answers. A list and its flat fields move together; a
 * flat field is only sent for an item with at most one entry.
 */
export function guessUpdate(before: Item, changes: ItemUpdate): Partial<Item> {
  const { checkouts, inspections, reminders, ...rest } = changes;
  const guess = { ...rest } as Partial<Item>;
  const pending = (index: number) => `${PENDING_ID}-${index}`;
  if (checkouts !== undefined) {
    Object.assign(
      guess,
      withCheckouts(
        (checkouts ?? []).map((c, i) => ({
          id: c.id ?? pending(i),
          quantity: c.quantity ?? 1,
          due_date: c.due_date ?? null,
          note: c.note ?? null,
        })),
      ),
    );
  } else if (changes.due_date !== undefined) {
    const due = changes.due_date;
    guess.checkouts = checkoutsOf(before).map((c) => ({ ...c, due_date: due }));
  }
  if (inspections !== undefined) {
    const list = (inspections ?? [])
      .map((e, i) => ({ id: e.id ?? pending(i), date: e.date, note: e.note ?? null }))
      .sort(byDate);
    Object.assign(guess, {
      inspections: list,
      inspection_date: list[0]?.date ?? null,
      inspection_note: list[0]?.note ?? null,
    });
  }
  if (reminders !== undefined) {
    const list = (reminders ?? [])
      .map((e, i) => ({
        id: e.id ?? pending(i),
        date: e.date,
        anchor: e.date,
        interval: e.interval ?? null,
        note: e.note ?? null,
      }))
      .sort(byDate);
    Object.assign(guess, {
      reminders: list,
      reminder_date: list[0]?.date ?? null,
      reminder_anchor: list[0]?.anchor ?? null,
      reminder_interval: list[0]?.interval ?? null,
      reminder_note: list[0]?.note ?? null,
    });
  }
  return guess;
}

/** One more check-out of `before`: `quantity`, or all that is left. */
export function guessCheckout(
  before: Item,
  added: { quantity?: number; due_date: string | null; note: string | null },
): Partial<Item> {
  const quantity = added.quantity ?? quantityLeft(before);
  if (quantity < 1) return {};
  return withCheckouts([...checkoutsOf(before), { ...added, id: PENDING_ID, quantity }]);
}
