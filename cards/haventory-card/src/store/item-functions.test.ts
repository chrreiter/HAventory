/** The counts an item's check-outs add up to, and what the store guesses before the server answers. */
import { makeItem } from '../test.utils';
import { guessCheckout, guessUpdate, isFullyOut, isPartlyOut, quantityLeft } from './item-functions';
import type { Checkout, Item } from './types';

const out = (
  id: string,
  quantity: number,
  due: string | null = null,
  note: string | null = null,
): Checkout => ({
  id,
  quantity,
  due_date: due,
  note,
});

/** What an item answered by a backend without the lists looks like. */
const withoutLists = (partial: Partial<Item>): Item => {
  const item = makeItem(partial) as Partial<Item>;
  delete item.checkouts;
  delete item.inspections;
  delete item.reminders;
  return item as Item;
};

describe('how much of an item is out', () => {
  it.each([
    ['nothing out', makeItem({ quantity: 3 }), 3, false, false],
    ['a part out', makeItem({ quantity: 3, checkouts: [out('a', 1)] }), 2, true, false],
    ['all out in two parts', makeItem({ quantity: 3, checkouts: [out('a', 1), out('b', 2)] }), 0, false, true],
    ['more out than there is', makeItem({ quantity: 1, checkouts: [out('a', 2)] }), 0, false, true],
    ['old backend, in', withoutLists({ quantity: 3 }), 3, false, false],
    ['old backend, out', withoutLists({ quantity: 3, checked_out: true }), 0, false, true],
  ])('%s', (_name, item, left, partly, fully) => {
    expect([quantityLeft(item), isPartlyOut(item), isFullyOut(item)]).toEqual([left, partly, fully]);
  });
});

describe('the guess before the server answers', () => {
  const item = makeItem({ quantity: 4, checkouts: [out('a', 1, '2026-05-01', 'Tom')] });

  it('adds a check-out of a part beside the others, soonest first', () => {
    const guess = guessCheckout(item, { quantity: 2, due_date: '2026-03-01', note: 'Ann' });
    expect(guess.checkouts?.map((c) => [c.quantity, c.note])).toEqual([
      [2, 'Ann'],
      [1, 'Tom'],
    ]);
    expect(guess).toMatchObject({ checked_out: true, due_date: '2026-03-01', checkout_note: 'Ann' });
  });

  it('takes all that is left with no quantity, and guesses nothing with none left', () => {
    expect(guessCheckout(item, { due_date: null, note: null }).checkouts?.map((c) => c.quantity)).toEqual([
      1, 3,
    ]);
    const full = makeItem({ quantity: 1, checked_out: true });
    expect(guessCheckout(full, { due_date: null, note: null })).toEqual({});
  });

  it('writes a changed due date onto the check-out as well', () => {
    expect(guessUpdate(item, { due_date: '2026-09-09' })).toMatchObject({
      due_date: '2026-09-09',
      checkouts: [{ id: 'a', due_date: '2026-09-09', note: 'Tom' }],
    });
  });

  it('summarises each list it is sent, and clears the flat fields with an emptied one', () => {
    const guess = guessUpdate(item, {
      checkouts: [],
      inspections: [{ date: '2027-02-01' }, { date: '2027-01-01', note: 'first' }],
      reminders: [{ id: 'r', date: '2027-03-01', interval: { unit: 'weeks', count: 2 } }],
    });
    expect(guess).toMatchObject({
      checkouts: [],
      checked_out: false,
      due_date: null,
      checkout_note: null,
      inspection_date: '2027-01-01',
      inspection_note: 'first',
      reminder_date: '2027-03-01',
      reminder_interval: { unit: 'weeks', count: 2 },
    });
    expect(guessUpdate(item, { name: 'x' })).toEqual({ name: 'x' });
  });
});
