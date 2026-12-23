/**
 * The full view's optional table columns between Name and the actions, persisted per browser in localStorage.
 */

import { t } from '../i18n';
import type { TranslationKey } from '../i18n';

export type ColumnKey =
  | 'quantity'
  | 'status'
  | 'category'
  | 'location'
  | 'tags'
  | 'due_date'
  | 'inspection_date'
  | 'reminder_date'
  | 'updated_at';

export interface ColumnDef {
  key: ColumnKey;
  /** grid-template-columns sizing for the full-view table. */
  tableSize: string;
  /** The backend sort field, when there is one; a header without it is not clickable. */
  sortField?: 'quantity' | 'due_date' | 'inspection_date' | 'reminder_date' | 'updated_at' | 'location';
}

/** Headers on a track too narrow for the full word take the short spelling. */
const SHORT_HEADERS: Partial<Record<ColumnKey, TranslationKey>> = {
  quantity: 'hv.field.quantityShort',
  due_date: 'hv.field.dueShort',
};

/** A column's label in the language in force; the same key every other surface names the field by. */
export function columnLabel(key: ColumnKey): string {
  return t(SHORT_HEADERS[key] ?? `hv.field.${key}`);
}

/** Canonical column order — the default, and what "Reset order" restores. */
export const COLUMN_DEFS: readonly ColumnDef[] = [
  // Beside the name, since a tablet has room for the name and two columns. A path and a tag set have no
  // natural end and wrap, so surplus width goes to those two.
  { key: 'location', tableSize: 'minmax(140px, 2fr)', sortField: 'location' },
  { key: 'quantity', tableSize: '70px', sortField: 'quantity' },
  // Wide enough for the "Needs repair" chip on one line.
  { key: 'status', tableSize: '112px' },
  // One word: the smallest floor and share, so the name beside it gets the rest.
  { key: 'category', tableSize: 'minmax(92px, 1fr)' },
  { key: 'tags', tableSize: 'minmax(130px, 2fr)' },
  { key: 'due_date', tableSize: '100px', sortField: 'due_date' },
  // The header, not the date below it, sets this floor.
  { key: 'inspection_date', tableSize: '124px', sortField: 'inspection_date' },
  // The cell shows the repeat beside the date: "Aug 31 · every 3 months".
  { key: 'reminder_date', tableSize: '150px', sortField: 'reminder_date' },
  { key: 'updated_at', tableSize: '96px', sortField: 'updated_at' },
];

const COLUMN_ORDER: ColumnKey[] = COLUMN_DEFS.map((c) => c.key);

/** Default: every column but Reminder, which the panel table has no width for and most items lack. */
export const DEFAULT_COLUMNS: readonly ColumnKey[] = COLUMN_ORDER.filter((key) => key !== 'reminder_date');

export const COLUMN_PREFS_STORAGE_KEY = 'haventory:columns:v1';

/** Filter to known keys and dedupe, keeping the user's order. */
export function normalizeColumns(keys: unknown): ColumnKey[] {
  if (!Array.isArray(keys)) return [];
  return [...new Set(keys.filter((k): k is ColumnKey => COLUMN_ORDER.includes(k as ColumnKey)))];
}

/** The canonical order, restricted to the columns currently switched on. */
export function canonicalOrder(keys: ColumnKey[]): ColumnKey[] {
  const wanted = new Set(normalizeColumns(keys));
  return COLUMN_ORDER.filter((k) => wanted.has(k));
}

/** Move one column one place up or down; an impossible move returns the order unchanged. */
export function moveColumn(keys: ColumnKey[], key: ColumnKey, delta: -1 | 1): ColumnKey[] {
  const order = normalizeColumns(keys);
  const from = order.indexOf(key);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return order;
  const next = [...order];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

const COLUMN_TABLE_SIZE = Object.fromEntries(COLUMN_DEFS.map((c) => [c.key, c.tableSize])) as Record<
  ColumnKey,
  string
>;

/**
 * The name track. Its 250px floor outranks the flexible columns and holds ~35 characters beside the chip (~31
 * with a thumbnail); longer names wrap. Surplus goes to Location and Tags.
 */
const NAME_COLUMN_SIZE = 'minmax(250px, 2fr)';

/**
 * The name track without Location or Tags: a length ceiling so Qty and Status do not drift to the far end. Not
 * used beside them, since a bounded track grows before `fr` tracks.
 */
const NAME_COLUMN_SIZE_CAPPED = 'minmax(250px, 360px)';

/** The columns that have a use for surplus width, which the name leaves to them. */
const SURPLUS_COLUMNS: readonly ColumnKey[] = ['location', 'tags'];

/** The selection track; the table pins the name cell right of it while scrolling. */
export const SELECT_COLUMN_WIDTH = '40px';

/** Fits two 26px quantity buttons, a 30px Edit and the 34px menu; narrower squashes the circles. */
const ACTIONS_COLUMN_WIDTH = '140px';

export function tableTemplateFor(columns: ColumnKey[], opts: { selectable: boolean }): string {
  const shown = normalizeColumns(columns);
  const cols = [
    ...(opts.selectable ? [SELECT_COLUMN_WIDTH] : []),
    shown.some((k) => SURPLUS_COLUMNS.includes(k)) ? NAME_COLUMN_SIZE : NAME_COLUMN_SIZE_CAPPED,
    ...shown.map((k) => COLUMN_TABLE_SIZE[k]),
    ACTIONS_COLUMN_WIDTH,
  ];
  return cols.join(' ');
}

/** The persisted selection, or the defaults on any problem (storage access itself can throw). */
export function loadColumnPrefs(): ColumnKey[] {
  try {
    const raw = localStorage.getItem(COLUMN_PREFS_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as { expanded?: unknown } | null) : null;
    if (parsed && 'expanded' in parsed) return normalizeColumns(parsed.expanded);
  } catch {
    // Fall through to the defaults.
  }
  return [...DEFAULT_COLUMNS];
}

/** Persist the column selection, best-effort. */
export function saveColumnPrefs(columns: ColumnKey[]): void {
  try {
    localStorage.setItem(COLUMN_PREFS_STORAGE_KEY, JSON.stringify({ expanded: normalizeColumns(columns) }));
  } catch {
    // Blocked storage or a full quota: nothing is persisted.
  }
}
