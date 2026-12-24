import { t } from '../i18n';
import { normalizeTags, sameList } from '../utils/text';
import { PATH_SEPARATOR, itemPathParts, prettyPath } from './location-path';
import { checkoutsOf, inspectionsOf, remindersOf, sumOut } from '../store/item-functions';
import type {
  CheckoutWrite,
  InspectionWrite,
  Item,
  ItemCreate,
  ItemStatus,
  ItemUpdate,
  ReminderInterval,
  ReminderUnit,
  ReminderWrite,
  ScalarValue,
} from '../store/types';

/** Form model and payload building for the item edit surfaces, as pure functions. */

export type CustomFieldType = 'string' | 'number' | 'boolean' | 'date';

export interface CustomFieldRow {
  /** Stable row identity so re-ordering does not scramble inputs. */
  id: number;
  key: string;
  type: CustomFieldType;
  value: string;
}

/** One check-out, inspection or reminder in the form. */
interface EntryRow {
  /** The stored entry's id; null until a new one is saved. */
  id: string | null;
  /** Stable row identity, for the inputs and the errors. */
  key: string;
  note: string;
}

export interface CheckoutRow extends EntryRow {
  /** Null while its box is empty. */
  quantity: number | null;
  dueDate: string;
}

/** With an empty date the row is unfinished, and saves as no entry. */
export interface InspectionRow extends EntryRow {
  date: string;
}

/** As an inspection, and repeating when it has a count. */
export interface ReminderRow extends EntryRow {
  date: string;
  /** Empty means a one-off; the unit only matters beside a count. */
  count: number | null;
  unit: ReminderUnit;
}

export interface ItemFormModel {
  name: string;
  description: string;
  quantity: number;
  status: ItemStatus;
  lowStock: number | null;
  category: string;
  tags: string[];
  locationId: string | null;
  /** The area an item stands in directly; set only while `locationId` is null. */
  areaId: string | null;
  /** The item this one sits inside; set only while `locationId` and `areaId` are null. */
  container: ContainerPick | null;
  /** The items this one is linked to. */
  related: string[];
  checkouts: CheckoutRow[];
  inspections: InspectionRow[];
  reminders: ReminderRow[];
  customFields: CustomFieldRow[];
}

/** A container as the location field shows it: its name, and where it is. */
export interface ContainerPick {
  id: string;
  name: string;
  /** The container's own path, `›`-separated; empty when it is placed nowhere. */
  path: string;
}

/** The container `item` sits in, as the location field shows it; null when it is in none. */
function containerOf(item: Item): ContainerPick | null {
  const refs = item.container_path ?? [];
  const nearest = refs[refs.length - 1];
  if (!nearest) return null;
  const path = [prettyPath(item.location_path?.display_path ?? ''), ...refs.slice(0, -1).map((r) => r.name)];
  return { id: nearest.id, name: nearest.name, path: path.filter(Boolean).join(PATH_SEPARATOR) };
}

/** `item` as a container to pick: its name, and its own path, containers included. */
export function containerPick(item: Item): ContainerPick {
  return { id: item.id, name: item.name, path: itemPathParts(item, []).path };
}

export const REMINDER_UNITS: readonly ReminderUnit[] = ['days', 'weeks', 'months'];
/** The unit a form shows before the item has a repeat. */
export const DEFAULT_REMINDER_UNIT: ReminderUnit = 'months';

/** `REMINDER_COUNT_MAX` in `models.py`, held equal to it by the test named below. */
const REMINDER_COUNT_MAX = 1000;

/** A validation problem, scoped to the field that caused it. */
export interface FieldError {
  field: 'name' | 'quantity' | 'lowStock' | string;
  message: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A browser's date field takes "26" as the year 0026. */
export const hasFullYear = (date: string): boolean => !date.startsWith('0');

/**
 * The backend's input caps, held equal by `tests/test_item_form_caps.py`. A cap refuses growth past the stored
 * item only.
 */
const NAME_MAX_LENGTH = 120;
const DESCRIPTION_MAX_LENGTH = 4000;
const CATEGORY_MAX_LENGTH = 120;
const TAG_MAX_LENGTH = 64;
const TAGS_MAX_COUNT = 50;
const CUSTOM_FIELDS_MAX_KEYS = 50;
const CUSTOM_FIELD_KEY_MAX_LENGTH = 64;
const CUSTOM_FIELD_VALUE_MAX_LENGTH = 1000;
const NOTE_MAX_LENGTH = 200;
const CHECKOUTS_MAX_COUNT = 20;
const INSPECTIONS_MAX_COUNT = 10;
const REMINDERS_MAX_COUNT = 10;
/** For the surfaces that stop offering what a cap refuses. */
export { CHECKOUTS_MAX_COUNT, INSPECTIONS_MAX_COUNT, NOTE_MAX_LENGTH, REMINDERS_MAX_COUNT };

let rowSeq = 0;

export function newCustomFieldRow(partial: Partial<CustomFieldRow> = {}): CustomFieldRow {
  rowSeq += 1;
  return { id: rowSeq, key: '', type: 'string', value: '', ...partial };
}

const entryRow = (id: string | null, note: string | null = null): EntryRow => {
  rowSeq += 1;
  return { id, key: id ?? `new-${rowSeq}`, note: note ?? '' };
};

export const newCheckoutRow = (partial: Partial<CheckoutRow> = {}): CheckoutRow => ({
  ...entryRow(null),
  quantity: 1,
  dueDate: '',
  ...partial,
});

export const newInspectionRow = (): InspectionRow => ({ ...entryRow(null), date: '' });

export const newReminderRow = (): ReminderRow => ({
  ...entryRow(null),
  date: '',
  count: null,
  unit: DEFAULT_REMINDER_UNIT,
});

/** Best guess at the editor type for a stored scalar. */
export function inferType(value: ScalarValue): CustomFieldType {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string' && DATE_RE.test(value)) return 'date';
  return 'string';
}

function valueToString(value: ScalarValue): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

/** What a create form starts with, from the place it was opened in. None of it is typing to lose. */
export interface NewItemSeed {
  locationId?: string | null;
  areaId?: string | null;
  container?: ContainerPick | null;
  category?: string;
  tags?: string[];
}

/** The form for `item`, or a create form holding only `seed`. */
export function formFromItem(item: Item | null, seed: NewItemSeed = {}): ItemFormModel {
  return {
    name: item?.name ?? '',
    description: item?.description ?? '',
    quantity: item?.quantity ?? 1,
    status: item?.status ?? 'ok',
    lowStock: item?.low_stock_threshold ?? null,
    category: item ? (item.category ?? '') : (seed.category ?? ''),
    tags: [...((item ? item.tags : seed.tags) ?? [])],
    locationId: item ? item.location_id : (seed.locationId ?? null),
    areaId: item ? (item.area_id ?? null) : (seed.areaId ?? null),
    container: item ? containerOf(item) : (seed.container ?? null),
    related: [...(item?.related_ids ?? [])],
    checkouts: (item ? checkoutsOf(item) : []).map((c) => ({
      ...entryRow(c.id, c.note),
      quantity: c.quantity,
      dueDate: c.due_date ?? '',
    })),
    inspections: (item ? inspectionsOf(item) : []).map((i) => ({ ...entryRow(i.id, i.note), date: i.date })),
    reminders: (item ? remindersOf(item) : []).map((r) => ({
      ...entryRow(r.id, r.note),
      date: r.date,
      count: r.interval?.count ?? null,
      // A one-off has no unit; the picker opens on the most common one.
      unit: r.interval?.unit ?? DEFAULT_REMINDER_UNIT,
    })),
    customFields: Object.entries(item?.custom_fields ?? {}).map(([key, value]) =>
      newCustomFieldRow({ key, type: inferType(value), value: valueToString(value) }),
    ),
  };
}

/**
 * Every model problem in field order; empty means saveable. Caps apply to growth past `original` when given.
 */
export function validateForm(model: ItemFormModel, original: Item | null = null): FieldError[] {
  const errors: FieldError[] = [];
  if (!model.name.trim()) {
    errors.push({ field: 'name', message: t('hv.form.error.nameRequired') });
  } else if (model.name.trim().length > NAME_MAX_LENGTH) {
    errors.push({
      field: 'name',
      message: t('hv.form.error.nameTooLong', { max: NAME_MAX_LENGTH }),
    });
  }
  const storedDescription = original?.description ?? '';
  if (
    model.description.length > DESCRIPTION_MAX_LENGTH &&
    model.description.length > storedDescription.length
  ) {
    errors.push({
      field: 'description',
      message: t('hv.form.error.descriptionTooLong', { max: DESCRIPTION_MAX_LENGTH }),
    });
  }
  const storedCategory = original?.category ?? '';
  if (
    model.category.trim().length > CATEGORY_MAX_LENGTH &&
    model.category.trim().length > storedCategory.length
  ) {
    errors.push({
      field: 'category',
      message: t('hv.form.error.categoryTooLong', { max: CATEGORY_MAX_LENGTH }),
    });
  }
  if (!Number.isInteger(model.quantity) || model.quantity < 0) {
    errors.push({ field: 'quantity', message: t('hv.form.error.quantityNegative') });
  }
  if (model.lowStock !== null && (!Number.isInteger(model.lowStock) || model.lowStock < 0)) {
    errors.push({ field: 'lowStock', message: t('hv.form.error.lowStockRange') });
  }
  // Counted after normalization, as the backend counts them.
  const tags = normalizeTags(model.tags);
  const storedTags = normalizeTags(original?.tags ?? []);
  if (tags.length > TAGS_MAX_COUNT && tags.length > storedTags.length) {
    errors.push({ field: 'tags', message: t('hv.form.error.tooManyTags', { max: TAGS_MAX_COUNT }) });
  }
  if (tags.some((tag) => tag.length > TAG_MAX_LENGTH && !storedTags.includes(tag))) {
    errors.push({
      field: 'tags',
      message: t('hv.form.error.tagTooLong', { max: TAG_MAX_LENGTH }),
    });
  }
  const wrong = model.checkouts.filter(({ quantity: q }) => q === null || !Number.isInteger(q) || q < 1);
  for (const row of wrong) {
    errors.push({ field: `checkout:${row.key}`, message: t('hv.serverError.checkout_quantity_too_small') });
  }
  if (!wrong.length && Number.isInteger(model.quantity) && model.quantity >= 0) {
    // As the backend: an item stored with more out than it has stays editable while the gap does not grow.
    const over = overStock(model.checkouts, model.quantity);
    const stored = original ? overStock(checkoutsOf(original), original.quantity) : 0;
    if (over > Math.max(0, stored)) {
      errors.push({
        field: 'checkouts',
        message: t('hv.serverError.checkouts_over_stock', {
          out: over + model.quantity,
          quantity: model.quantity,
        }),
      });
    }
  }
  const dated: [string, string, { key: string; date: string }[]][] = [
    ['due', t('hv.field.due_date'), model.checkouts.map((r) => ({ key: r.key, date: r.dueDate }))],
    ['inspection', t('hv.field.inspection_date'), model.inspections],
    ['reminder', t('hv.field.reminder_date'), model.reminders],
  ];
  for (const [kind, key, rows] of dated) {
    for (const row of rows.filter(({ date }) => !hasFullYear(date))) {
      errors.push({ field: `${kind}:${row.key}`, message: t('hv.form.error.dateYear', { key }) });
    }
  }
  for (const row of model.reminders) {
    // Only while a date is set: without one the row is no reminder.
    if (!row.date || row.count === null) continue;
    if (!Number.isInteger(row.count) || row.count < 1 || row.count > REMINDER_COUNT_MAX) {
      errors.push({
        field: `reminder:${row.key}`,
        message: t('hv.form.error.reminderRange', { max: REMINDER_COUNT_MAX }),
      });
    }
  }
  const storedFields = original?.custom_fields ?? {};
  const seen = new Set<string>();
  for (const row of model.customFields) {
    const key = row.key.trim();
    if (!key) {
      if (holdsValue(row))
        errors.push({ field: `custom:${row.id}`, message: t('hv.form.error.customFieldNoName') });
      continue;
    }
    if (seen.has(key)) {
      errors.push({ field: `custom:${row.id}`, message: t('hv.form.error.customFieldDuplicate', { key }) });
      continue;
    }
    seen.add(key);
    if (key.length > CUSTOM_FIELD_KEY_MAX_LENGTH && !(key in storedFields)) {
      errors.push({
        field: `custom:${row.id}`,
        message: t('hv.form.error.customFieldKeyTooLong', { max: CUSTOM_FIELD_KEY_MAX_LENGTH }),
      });
    }
    if (row.type === 'number' && (row.value.trim() === '' || !Number.isFinite(Number(row.value)))) {
      errors.push({ field: `custom:${row.id}`, message: t('hv.form.error.customFieldNotNumber', { key }) });
    }
    if (row.type === 'date' && row.value.trim() !== '' && !DATE_RE.test(row.value.trim())) {
      errors.push({ field: `custom:${row.id}`, message: t('hv.form.error.customFieldNotDate', { key }) });
    } else if (row.type === 'date' && !hasFullYear(row.value.trim())) {
      errors.push({ field: `custom:${row.id}`, message: t('hv.form.error.dateYear', { key }) });
    }
    const storedValue = storedFields[key];
    const storedValueLength = typeof storedValue === 'string' ? storedValue.length : 0;
    if (
      row.type === 'string' &&
      row.value.length > CUSTOM_FIELD_VALUE_MAX_LENGTH &&
      row.value.length > storedValueLength
    ) {
      errors.push({
        field: `custom:${row.id}`,
        message: t('hv.form.error.customFieldValueTooLong', {
          key,
          max: CUSTOM_FIELD_VALUE_MAX_LENGTH,
        }),
      });
    }
  }
  if (seen.size > CUSTOM_FIELDS_MAX_KEYS && seen.size > Object.keys(storedFields).length) {
    errors.push({
      field: 'customFields',
      message: t('hv.form.error.tooManyCustomFields', { max: CUSTOM_FIELDS_MAX_KEYS }),
    });
  }
  return errors;
}

/** How many more are out than the item has; negative while some are in. */
const overStock = (checkouts: readonly { quantity: number | null }[], quantity: number): number =>
  sumOut(checkouts.map((c) => ({ quantity: c.quantity ?? 0 }))) - quantity;

/** How many of the form's quantity are not checked out in it. */
export const formQuantityLeft = (model: ItemFormModel): number =>
  Math.max(0, -overStock(model.checkouts, model.quantity ?? 0));

/** Whether a row carries something to lose; a switch left off does not. */
const holdsValue = (row: CustomFieldRow): boolean =>
  row.type === 'boolean' ? row.value === 'true' : row.value.trim() !== '';

/** The custom-field map: a blank key is an unfinished row; a blank value unsets the field. */
export function customFieldsFrom(model: ItemFormModel): Record<string, ScalarValue> {
  const out: Record<string, ScalarValue> = {};
  for (const row of model.customFields) {
    const key = row.key.trim();
    if (!key) continue;
    if (row.type === 'number') {
      const n = Number(row.value);
      if (row.value.trim() === '' || !Number.isFinite(n)) continue;
      out[key] = n;
    } else if (row.type === 'boolean') {
      out[key] = row.value === 'true';
    } else {
      if (row.value.trim() === '') continue; // cleared -> unset on save
      out[key] = row.value;
    }
  }
  return out;
}

/** Tags as the backend stores them: trimmed, lowercased, deduplicated, in order. */
export { normalizeTags };

/** Every field a create names and an update may name, as the wire spells them. */
type CommonFields = ReturnType<typeof commonFields>;

function commonFields(model: ItemFormModel) {
  return {
    name: model.name.trim(),
    description: model.description.trim() || null,
    quantity: model.quantity,
    status: model.status,
    low_stock_threshold: model.lowStock,
    category: model.category.trim() || null,
    tags: normalizeTags(model.tags),
    location_id: model.locationId,
    area_id: model.areaId,
    container_id: model.container?.id ?? null,
    ...functionLists(model),
  };
}

const entryFields = (row: EntryRow) => ({
  ...(row.id === null ? {} : { id: row.id }),
  note: row.note.trim() || null,
});

/** The three lists as the wire spells them; a row with no date yet is no entry. */
function functionLists(model: ItemFormModel): {
  checkouts: CheckoutWrite[];
  inspections: InspectionWrite[];
  reminders: ReminderWrite[];
} {
  return {
    checkouts: model.checkouts.map((row) => ({
      ...entryFields(row),
      quantity: row.quantity ?? 1,
      due_date: row.dueDate || null,
    })),
    inspections: model.inspections
      .filter((row) => row.date)
      .map((row) => ({ ...entryFields(row), date: row.date })),
    reminders: model.reminders
      .filter((row) => row.date)
      .map((row) => ({ ...entryFields(row), date: row.date, interval: reminderIntervalFrom(row) })),
  };
}

/** The interval a row describes, or none for a one-off. */
function reminderIntervalFrom(row: ReminderRow): ReminderInterval | null {
  return row.count === null || row.count < 1 ? null : { unit: row.unit, count: row.count };
}

/**
 * The form's list over `now`, the item as it is while saving. What somebody else added, changed or removed
 * since the form opened stays that way, except for the fields the form changed.
 */
function mergeEntries<T extends { id?: string }>(mine: T[], opened: T[], now: T[]): T[] {
  const byId = (list: T[]) => new Map(list.map((entry) => [entry.id, entry]));
  const [openedById, nowById] = [byId(opened), byId(now)];
  const kept = mine.flatMap((entry) => {
    const before = entry.id === undefined ? undefined : openedById.get(entry.id);
    if (before === undefined) return [entry];
    const changed = Object.entries(entry).filter(([key, value]) => !sameValue(value, before[key as keyof T]));
    const theirs = nowById.get(entry.id);
    if (theirs) return [{ ...theirs, ...Object.fromEntries(changed) }];
    return changed.length ? [entry] : [];
  });
  return [...kept, ...now.filter((entry) => !openedById.has(entry.id))];
}

export function toCreatePayload(model: ItemFormModel): ItemCreate {
  const { area_id: areaId, container_id: containerId, ...fields } = commonFields(model);
  // A new item names an area or a container only when it is placed in one.
  return {
    ...fields,
    ...(areaId === null ? {} : { area_id: areaId }),
    ...(containerId === null ? {} : { container_id: containerId }),
    ...(model.related.length ? { related_ids: [...model.related] } : {}),
    custom_fields: customFieldsFrom(model),
  };
}

/** Two field values, compared the way the wire sees them rather than by identity. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The update payload: only fields differing from `baseline`, so an untouched field never overwrites another
 * member's edit. Custom fields go as `custom_fields_set` / `custom_fields_unset`; a changed list of check-outs,
 * inspections or reminders goes whole, merged with what `current` gained since `baseline`.
 */
export function toUpdatePayload(model: ItemFormModel, baseline: Item, current: Item = baseline): ItemUpdate {
  const before = commonFields(formFromItem(baseline));
  const after = commonFields(model);
  const payload: ItemUpdate = {};
  const changed = payload as Record<string, unknown>;
  for (const key of Object.keys(after) as (keyof CommonFields)[]) {
    if (!sameValue(after[key], before[key])) changed[key] = after[key];
  }
  const now = functionLists(formFromItem(current));
  if (payload.checkouts) payload.checkouts = mergeEntries(after.checkouts, before.checkouts, now.checkouts);
  if (payload.inspections) {
    payload.inspections = mergeEntries(after.inspections, before.inspections, now.inspections);
  }
  if (payload.reminders) payload.reminders = mergeEntries(after.reminders, before.reminders, now.reminders);

  const stored = baseline.custom_fields ?? {};
  const described = customFieldsFrom(model);
  const set: Record<string, ScalarValue> = {};
  for (const [key, value] of Object.entries(described)) {
    if (stored[key] !== value) set[key] = value;
  }
  const unset = Object.keys(stored).filter((key) => !(key in described));
  if (Object.keys(set).length) payload.custom_fields_set = set;
  if (unset.length) payload.custom_fields_unset = unset;

  // As a difference, so a link another member made since the form opened stays.
  const linked = new Set(baseline.related_ids ?? []);
  const add = model.related.filter((id) => !linked.has(id));
  const remove = [...linked].filter((id) => !model.related.includes(id));
  if (add.length) payload.related_add = add;
  if (remove.length) payload.related_remove = remove;
  return payload;
}

/** True when the form differs from the item it was built from. */
export function isDirty(model: ItemFormModel, original: Item | null, seed: NewItemSeed = {}): boolean {
  const baseline = formFromItem(original, seed);
  if (
    model.name !== baseline.name ||
    model.description !== baseline.description ||
    model.quantity !== baseline.quantity ||
    model.status !== baseline.status ||
    model.lowStock !== baseline.lowStock ||
    model.category !== baseline.category ||
    model.locationId !== baseline.locationId ||
    model.areaId !== baseline.areaId ||
    (model.container?.id ?? null) !== (baseline.container?.id ?? null) ||
    !sameList([...model.related].sort(), [...baseline.related].sort()) ||
    // Through the built lists: a row with no date and a unit with no count are nothing to lose.
    !sameValue(functionLists(model), functionLists(baseline))
  ) {
    return true;
  }
  if (!sameList(normalizeTags(model.tags), normalizeTags(baseline.tags))) return true;
  if (model.customFields.some((row) => !row.key.trim() && holdsValue(row))) return true;
  return JSON.stringify(customFieldsFrom(model)) !== JSON.stringify(customFieldsFrom(baseline));
}
