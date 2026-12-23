import { css, html, unsafeCSS } from 'lit';
import type { TemplateResult } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import { t, tn } from '../i18n';
import { icon } from './icons';
import { formatDate, isDue, isOverdue } from './relative-time';
import { DEFAULT_STATUS, renderStatusChip } from './status';
import { MEDIA_VARIANT_THUMB, ROW_THUMB_SIZE, attachmentNameToken, pictureAlt, pictures } from './media';
import type { MediaUrls, PictureFallback } from './media';
import { checkoutsOf, isPartlyOut, quantityLeft, sumOut } from '../store/item-functions';
import { CHECKOUTS_MAX_COUNT } from './item-form';
import type { Checkout, Item, StatusDefinition } from '../store/types';
import type { OverflowMenuEntry } from '../components/hv-overflow-menu';

/**
 * Row building blocks shared by `hv-list-row` and `hv-data-table`: picture tile, name chips, selection
 * checkbox, keys and ⋮ list.
 */

/** True when an item is at or under its low-stock threshold. */
export function isLowStock(item: Item): boolean {
  return typeof item.low_stock_threshold === 'number' && item.quantity <= item.low_stock_threshold;
}

/** What an item's dates and count ask for today, as every row and sheet flags it. */
export interface DueState {
  low: boolean;
  /** The due date has passed: the day itself is not yet late. */
  overdue: boolean;
  /** Inspection is due on the day itself, unlike the due date. */
  inspectionDue: boolean;
}

export function dueState(item: Item, now: number = Date.now()): DueState {
  return {
    low: isLowStock(item),
    overdue: isOverdue(item.due_date, now),
    inspectionDue: isDue(item.inspection_date, now),
  };
}

/** "due 5 Jan", or null for a check-out with no due date. */
const dueText = (due: string | null): string | null =>
  due ? t('hv.term.due', { date: formatDate(due) }) : null;

const joined = (parts: readonly (string | null | undefined)[]): string => parts.filter(Boolean).join(' · ');

/** Every check-out's note, each once. */
export const checkoutNotes = (item: Item): string[] => [
  ...new Set(checkoutsOf(item).flatMap((c) => (c.note ? [c.note] : []))),
];

/** One check-out in words: how many, the note, the due date. */
export const checkoutLine = (checkout: Checkout): string =>
  joined([t('hv.term.quantityOut', { count: checkout.quantity }), checkout.note, dueText(checkout.due_date)]);

/**
 * A checked-out item's words: `head` (default "Checked out" or "Overdue"), how many while some are still in,
 * the notes, then with `withDue` the soonest due date, "first due" over several.
 */
export function checkedOutText(
  item: Item,
  opts: { overdue: boolean; withDue?: boolean; head?: string },
): string {
  const partly = isPartlyOut(item)
    ? t('hv.term.partlyOut', { out: sumOut(checkoutsOf(item)), quantity: item.quantity })
    : null;
  const head =
    opts.head ?? (opts.overdue ? t('hv.term.overdue') : partly === null ? t('hv.term.checkedOut') : null);
  const first = checkoutsOf(item).length > 1 && item.due_date;
  const due = first ? t('hv.term.firstDue', { date: formatDate(first) }) : dueText(item.due_date);
  return joined([head, partly, checkoutNotes(item).join(', '), opts.withDue ? due : null]);
}

/** The tooltip for words that may be cut off: `text`, or a line for each of several check-outs. */
export function checkedOutTitle(item: Item, text: string): string | undefined {
  const checkouts = checkoutsOf(item);
  if (checkouts.length > 1) return checkouts.map(checkoutLine).join('\n');
  return checkoutNotes(item).length ? text : undefined;
}

/** Whether another check-out can be added: something is left in, and the item is under the cap. */
export const canCheckOut = (item: Item): boolean =>
  quantityLeft(item) > 0 && checkoutsOf(item).length < CHECKOUTS_MAX_COUNT;

/** What a row's ⋮ offers, with one set of ids on both surfaces. */
export function rowMenuEntries(item: Item): OverflowMenuEntry[] {
  const several = checkoutsOf(item).length > 1;
  const left = quantityLeft(item) > 0;
  const entries: OverflowMenuEntry[] = [];
  if (left || !item.checked_out) {
    entries.push({
      id: 'check-out',
      label: t('hv.action.checkOutEllipsis'),
      glyph: 'account',
      disabled: !canCheckOut(item),
    });
  }
  if (item.checked_out) {
    entries.push({
      id: 'check-in',
      label: several ? t('hv.action.checkInEllipsis') : t('hv.action.checkIn'),
      glyph: 'account',
    });
  }
  // With several, each has a date of its own, which the form edits.
  if (item.checked_out && !several) {
    entries.push({
      id: 'set-due-date',
      label: item.due_date ? t('hv.row.menu.changeDueDate') : t('hv.row.menu.setDueDate'),
      glyph: 'calendar',
    });
  }
  if (left || several || !item.checked_out) {
    entries.push({ id: 'edit', label: t('hv.action.edit'), glyph: 'pencil' });
  }
  return [...entries, { divider: true }, { id: 'delete', label: t('hv.action.deleteItem'), glyph: 'del' }];
}

/**
 * The selection checkbox, and the leading tile, a fixed box drawn only with a picture; its width cost is on
 * `NAME_COLUMN_SIZE`.
 *
 * Usage: `static styles = [tokens, base, chip, rowChrome, css\`...\`]`.
 */
export const rowChrome = css`
  .hv-chip.contents {
    flex: none;
    gap: 3px;
  }
  .thumb {
    flex: none;
    width: ${unsafeCSS(ROW_THUMB_SIZE)}px;
    height: ${unsafeCSS(ROW_THUMB_SIZE)}px;
    border-radius: 6px;
    object-fit: cover;
    background: var(--hv-surface-raised);
  }
  /* A missing file keeps the box, so a restore without media does not reflow the list. */
  .thumb.missing {
    display: inline-grid;
    place-items: center;
    box-sizing: border-box;
    border: 1px dashed var(--hv-divider);
    color: var(--hv-text-tertiary);
  }
  /* Until the probe answers, hide the browser's broken-image glyph and alt text. */
  .thumb.broken {
    visibility: hidden;
  }
  .box {
    display: inline-grid;
    place-items: center;
    flex: none;
    position: relative;
    width: 16px;
    height: 16px;
    border-radius: 3px;
    border: 1.5px solid var(--hv-text-tertiary);
    background: none;
    color: var(--hv-text-on-primary);
    padding: 0;
  }
  /* A touch-sized hit area around a checkbox-sized box. */
  .box::after {
    content: '';
    position: absolute;
    inset: calc((var(--hv-tap-min, 16px) - 16px) / -2);
  }
  .box.on,
  .box.mixed {
    background: var(--hv-primary);
    border-color: var(--hv-primary);
  }
`;

/** What a selection checkbox shows; `mixed` is "Select all" with some rows selected. */
export type Checked = boolean | 'mixed';

/** A row's selection checkbox, or the one for all rows. Its click stays off the row, which toggles too. */
export function renderSelectBox(
  checked: Checked,
  opts: { testid: string; label: string; onToggle: () => void },
): TemplateResult {
  return html`<button
    class="box ${checked === 'mixed' ? 'mixed' : checked ? 'on' : ''}"
    role="checkbox"
    aria-checked=${String(checked)}
    aria-label=${opts.label}
    data-testid=${opts.testid}
    @click=${(e: Event) => {
      e.stopPropagation();
      opts.onToggle();
    }}
  >
    ${checked === 'mixed' ? icon('minus', 13) : checked ? icon('check', 13) : null}
  </button>`;
}

/** What "Select all" shows, counted again only when the rows or the selection change. */
export class AllSelected {
  private memo: { items: Item[]; selection: Set<string>; checked: Checked } | null = null;

  of(items: Item[], selection: Set<string>): Checked {
    const { memo } = this;
    if (memo && memo.items === items && memo.selection === selection) return memo.checked;
    const count = items.reduce((n, i) => (selection.has(i.id) ? n + 1 : n), 0);
    const checked = count > 0 && (count === items.length || 'mixed');
    this.memo = { items, selection, checked };
    return checked;
  }
}

/** How many items sit directly in a container; nothing when it holds none. */
export function renderContentsBadge(item: Item, prefix: string): TemplateResult | null {
  if (!(item.content_count > 0)) return null;
  const label = tn('hv.relations.holds', item.content_count);
  return html`<span class="hv-chip contents" data-testid=${`${prefix}-contents`} title=${label} aria-label=${label}
    >${icon('box', 12)}${item.content_count}</span
  >`;
}

/**
 * A row's thumbnail: the first picture's `thumb` variant. A missing file is detected from the failure
 * (`PictureFallback`).
 */
export function renderRowThumb(item: Item, urls: MediaUrls, thumbs: PictureFallback): TemplateResult | null {
  const first = pictures(item.attachments)[0];
  if (!first) return null;
  const state = thumbs.state(item.id, first.id);
  if (state === 'missing') {
    return html`<span
      class="thumb missing"
      data-testid="row-thumb-missing"
      role="img"
      aria-label=${t('hv.term.fileMissing')}
      title=${t('hv.term.fileMissing')}
      >${icon('camera', 18)}</span
    >`;
  }
  const src = urls.get(item.id, first.id, attachmentNameToken(first), MEDIA_VARIANT_THUMB);
  if (!src) return null;
  return html`<img
    class=${state === 'errored' ? 'thumb broken' : 'thumb'}
    data-testid="row-thumb"
    src=${src}
    alt=${pictureAlt(item.name, 0, 1)}
    loading="lazy"
    decoding="async"
    @error=${() => thumbs.noteError(item.id, first.id)}
    @load=${() => thumbs.noteLoad(item.id, first.id)}
  />`;
}

/** What a row does with a key, named as the event the surface emits for it. */
export type RowKeyAction = 'open-item' | 'toggle-select' | 'request-delete' | 'increment' | 'decrement';

/** `=` is an unshifted `+` on a US layout; `Add` and `Subtract` are the numpad's. */
const ROW_KEYS = new Map<string, RowKeyAction>([
  ['Enter', 'open-item'],
  ['Delete', 'request-delete'],
  ['+', 'increment'],
  ['=', 'increment'],
  ['Add', 'increment'],
  ['-', 'decrement'],
  ['Subtract', 'decrement'],
]);

/** What a keypress on the row means, or null; Enter selects while `selecting`. Keys on inner controls are theirs. */
export function rowKeyAction(e: KeyboardEvent, selecting = false): RowKeyAction | null {
  if (e.target !== e.currentTarget) return null;
  const action = ROW_KEYS.get(e.key);
  if (!action) return null;
  e.preventDefault();
  return action === 'open-item' && selecting ? 'toggle-select' : action;
}

/** How a surface names and gates the chips beside an item's name. */
export interface NameChipOptions {
  /** Test-id prefix: `row` on the card's list, `table` in the full view. */
  prefix: string;
  lowChip?: boolean;
  /** Off where the status has a column of its own. */
  statusChip?: boolean;
  /** `overdueOn` spells the date into the chip; `overdue` leaves it to a column. */
  overdueText: 'overdue' | 'overdueOn';
}

function renderCheckedOutChip(item: Item, overdue: boolean, opts: NameChipOptions): TemplateResult {
  const head = overdue
    ? opts.overdueText === 'overdueOn'
      ? t('hv.term.overdueOn', { date: formatDate(item.due_date) })
      : t('hv.term.overdue')
    : undefined;
  const text = checkedOutText(item, { overdue, head });
  return html`<span
    class="hv-chip ${overdue ? 'error' : 'state'} ${checkoutNotes(item).length ? 'elide' : ''}"
    data-testid=${`${opts.prefix}-checked-out`}
    title=${ifDefined(checkedOutTitle(item, text))}
    >${text}</span
  >`;
}

/** The chips that qualify an item's name, in one order: low stock, status, loan. */
export function renderNameChips(
  item: Item,
  statuses: readonly StatusDefinition[] | null | undefined,
  opts: NameChipOptions,
): TemplateResult {
  const status = item.status;
  const overdue = isOverdue(item.due_date);
  return html`${
    opts.lowChip !== false && isLowStock(item)
      ? html`<span
        class="hv-chip warning"
        data-testid=${`${opts.prefix}-low`}
        aria-label=${t('hv.term.lowStock')}
        >${t('hv.term.low')}</span
      >`
      : null
  }${
    opts.statusChip !== false && status !== DEFAULT_STATUS
      ? renderStatusChip(status, statuses, { testid: `${opts.prefix}-status` })
      : null
  }${item.checked_out ? renderCheckedOutChip(item, overdue, opts) : null}`;
}
