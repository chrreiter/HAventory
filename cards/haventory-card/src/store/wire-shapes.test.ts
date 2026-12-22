import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  Attachment,
  BackendUnavailableEventPayload,
  BulkOpError,
  Checkout,
  Inspection,
  Item,
  ItemCreate,
  ItemFilter,
  ItemUpdate,
  ItemsEventPayload,
  Location,
  LocationPath,
  LocationTreeNode,
  LocationsEventPayload,
  Reminder,
  ReminderInterval,
  ServerError,
  Sort,
  SortField,
  SortOrder,
  StatsCounts,
  StatsEventPayload,
  StatusDefinition,
  StatusesEventPayload,
} from './types';

/**
 * The interfaces in `types.ts` against the keys the backend sends.
 *
 * `tests/integration/test_wire_shapes.py` records them in `tests/fixtures/wire_shapes.json` (required and
 * optional keys per output shape, `TypedDict` keys per input shape). That test fails when the file is stale;
 * this one fails when `types.ts` disagrees with it.
 */

const PINNED = JSON.parse(
  readFileSync(join(__dirname, '../../../../tests/fixtures/wire_shapes.json'), 'utf8'),
) as {
  outputs: Record<string, { required: string[]; optional: string[] }>;
  inputs: Record<string, string[]>;
  values: Record<string, string[]>;
};

type Presence = 'required' | 'optional';
type PresenceOf<T, K extends keyof T> = Record<never, never> extends Pick<T, K> ? 'optional' : 'required';
/** Every key of `T`, each marked the way `T` declares it; `satisfies` refuses a missing or extra key. */
type KeySpec<T> = { [K in keyof T]-?: PresenceOf<T, K> };
/** Every key of `T`, for an input shape, where only the key set is compared. */
type KeySet<T> = { [K in keyof T]-?: true };

/** A list of every member of a string union, and nothing else. */
function everyOf<T extends string>() {
  return <const A extends readonly T[]>(
    values: A & ([Exclude<T, A[number]>] extends [never] ? unknown : { missing: Exclude<T, A[number]> }),
  ): readonly string[] => values;
}

const LOCATION_PATH = {
  id_path: 'required',
  name_path: 'required',
  display_path: 'required',
  sort_key: 'required',
} satisfies KeySpec<LocationPath>;

const EVENT_BASE = {
  domain: 'required',
  topic: 'required',
  action: 'required',
  ts: 'required',
} as const;

const OUTPUTS: Record<string, Record<string, Presence>> = {
  Item: {
    id: 'required',
    name: 'required',
    description: 'required',
    quantity: 'required',
    status: 'required',
    checkouts: 'required',
    inspections: 'required',
    reminders: 'required',
    checked_out: 'required',
    due_date: 'required',
    checkout_note: 'required',
    inspection_date: 'required',
    inspection_note: 'required',
    reminder_date: 'required',
    reminder_anchor: 'required',
    reminder_interval: 'required',
    reminder_note: 'required',
    location_id: 'required',
    area_id: 'required',
    tags: 'required',
    category: 'required',
    low_stock_threshold: 'required',
    custom_fields: 'required',
    created_at: 'required',
    updated_at: 'required',
    version: 'required',
    effective_area_id: 'required',
    location_path: 'required',
    attachments: 'required',
    container_id: 'required',
    related_ids: 'required',
    container_path: 'required',
    content_count: 'required',
  } satisfies KeySpec<Item>,
  LocationPath: LOCATION_PATH,
  Attachment: {
    id: 'required',
    kind: 'required',
    filename: 'required',
    mime: 'required',
    size: 'required',
    uploaded_at: 'required',
    title: 'required',
    order: 'required',
  } satisfies KeySpec<Attachment>,
  Checkout: {
    id: 'required',
    quantity: 'required',
    due_date: 'required',
    note: 'required',
  } satisfies KeySpec<Checkout>,
  Inspection: { id: 'required', date: 'required', note: 'required' } satisfies KeySpec<Inspection>,
  Reminder: {
    id: 'required',
    date: 'required',
    anchor: 'required',
    interval: 'required',
    note: 'required',
  } satisfies KeySpec<Reminder>,
  ReminderInterval: { unit: 'required', count: 'required' } satisfies KeySpec<ReminderInterval>,
  Location: {
    id: 'required',
    parent_id: 'required',
    name: 'required',
    area_id: 'required',
    path: 'required',
  } satisfies KeySpec<Location>,
  LocationTreeNode: {
    id: 'required',
    name: 'required',
    parent_id: 'required',
    area_id: 'required',
    path: 'required',
    direct_item_count: 'required',
    subtree_item_count: 'required',
    matching_direct_count: 'optional',
    matching_subtree_count: 'optional',
    children: 'required',
  } satisfies KeySpec<LocationTreeNode>,
  StatusDefinition: {
    slug: 'required',
    label: 'required',
    order: 'required',
    color: 'required',
    icon: 'required',
  } satisfies KeySpec<StatusDefinition>,
  StatsCounts: {
    items_total: 'required',
    low_stock_count: 'required',
    checked_out_count: 'required',
    overdue_count: 'required',
    checked_out_due_count: 'required',
    inspection_overdue_count: 'required',
    inspection_due_count: 'required',
    reminder_due_count: 'required',
    status_counts: 'required',
    locations_total: 'required',
    no_location_count: 'required',
  } satisfies KeySpec<StatsCounts>,
  ServerError: {
    code: 'required',
    message: 'required',
    data: 'optional',
    translation_domain: 'optional',
    translation_key: 'optional',
    translation_placeholders: 'optional',
  } satisfies KeySpec<ServerError>,
  BulkOpError: {
    code: 'required',
    message: 'required',
    data: 'required',
    translation_domain: 'optional',
    translation_key: 'optional',
    translation_placeholders: 'optional',
  } satisfies KeySpec<BulkOpError>,
  ItemsEventPayload: { ...EVENT_BASE, item: 'optional' } satisfies KeySpec<ItemsEventPayload>,
  LocationsEventPayload: { ...EVENT_BASE, location: 'optional' } satisfies KeySpec<LocationsEventPayload>,
  StatsEventPayload: { ...EVENT_BASE, counts: 'required' } satisfies KeySpec<StatsEventPayload>,
  StatusesEventPayload: {
    ...EVENT_BASE,
    status: 'optional',
    statuses: 'optional',
  } satisfies KeySpec<StatusesEventPayload>,
  BackendUnavailableEventPayload: EVENT_BASE satisfies KeySpec<BackendUnavailableEventPayload>,
};

const INPUTS: Record<string, Record<string, true>> = {
  ItemCreate: {
    name: true,
    description: true,
    quantity: true,
    status: true,
    checkouts: true,
    inspections: true,
    reminders: true,
    checked_out: true,
    due_date: true,
    checkout_note: true,
    inspection_date: true,
    inspection_note: true,
    reminder_date: true,
    reminder_interval: true,
    reminder_note: true,
    location_id: true,
    area_id: true,
    tags: true,
    category: true,
    low_stock_threshold: true,
    custom_fields: true,
    container_id: true,
    related_ids: true,
  } satisfies KeySet<ItemCreate>,
  ItemUpdate: {
    name: true,
    description: true,
    quantity: true,
    status: true,
    checkouts: true,
    inspections: true,
    reminders: true,
    checked_out: true,
    due_date: true,
    checkout_note: true,
    inspection_date: true,
    inspection_note: true,
    reminder_date: true,
    reminder_interval: true,
    reminder_note: true,
    location_id: true,
    area_id: true,
    tags: true,
    category: true,
    low_stock_threshold: true,
    custom_fields_set: true,
    custom_fields_unset: true,
    container_id: true,
    related_add: true,
    related_remove: true,
  } satisfies KeySet<ItemUpdate>,
  ItemFilter: {
    q: true,
    tags_any: true,
    tags_all: true,
    category: true,
    categories: true,
    status: true,
    checked_out: true,
    low_stock_only: true,
    low_stock_first: true,
    orphaned_only: true,
    overdue_only: true,
    checked_out_due_only: true,
    inspection_overdue_only: true,
    inspection_due_only: true,
    reminder_due_only: true,
    location_id: true,
    location_ids: true,
    area_id: true,
    include_subtree: true,
    container_id: true,
    related_to: true,
    updated_after: true,
    created_after: true,
    updated_before: true,
    created_before: true,
  } satisfies KeySet<ItemFilter>,
  Sort: { field: true, order: true } satisfies KeySet<Sort>,
};

const VALUES: Record<string, readonly string[]> = {
  SortField: everyOf<SortField>()([
    'updated_at',
    'created_at',
    'name',
    'quantity',
    'due_date',
    'inspection_date',
    'reminder_date',
    'location',
  ]),
  SortOrder: everyOf<SortOrder>()(['asc', 'desc']),
};

function outputDrift(
  shape: string,
  declared: Record<string, Presence>,
  sent: { required: string[]; optional: string[] },
): string[] {
  const problems: string[] = [];
  const presence = new Map<string, Presence>([
    ...sent.required.map((key) => [key, 'required'] as const),
    ...sent.optional.map((key) => [key, 'optional'] as const),
  ]);
  for (const [key, wire] of presence) {
    const typed = declared[key];
    if (typed === undefined)
      problems.push(`${shape}.${key}: the backend sends it, types.ts does not declare it`);
    else if (wire === 'required' && typed === 'optional')
      problems.push(`${shape}.${key}: always sent, types.ts marks it optional`);
    else if (wire === 'optional' && typed === 'required')
      problems.push(`${shape}.${key}: not always sent, types.ts marks it required`);
  }
  for (const key of Object.keys(declared)) {
    if (!presence.has(key)) problems.push(`${shape}.${key}: types.ts declares it, the backend never sends it`);
  }
  return problems;
}

function setDrift(shape: string, declared: readonly string[], pinned: readonly string[]): string[] {
  return [
    ...pinned.filter((key) => !declared.includes(key)).map((key) => `${shape}.${key}: missing from types.ts`),
    ...declared
      .filter((key) => !pinned.includes(key))
      .map((key) => `${shape}.${key}: the backend does not know it`),
  ];
}

describe('the wire types against what the backend sends', () => {
  it('covers exactly the shapes the backend pins', () => {
    expect(Object.keys(OUTPUTS).sort()).toEqual(Object.keys(PINNED.outputs).sort());
    expect(Object.keys(INPUTS).sort()).toEqual(Object.keys(PINNED.inputs).sort());
    expect(Object.keys(VALUES).sort()).toEqual(Object.keys(PINNED.values).sort());
  });

  it.each(Object.keys(PINNED.outputs))('%s declares every key the backend sends, as it sends it', (shape) => {
    const sent = PINNED.outputs[shape];
    const declared = OUTPUTS[shape];
    if (!sent || !declared) throw new Error(`${shape}: no spec on one side`);
    expect(outputDrift(shape, declared, sent)).toEqual([]);
  });

  it.each(Object.keys(PINNED.inputs))('%s has the keys the backend validates against', (shape) => {
    expect(setDrift(shape, Object.keys(INPUTS[shape] ?? {}), PINNED.inputs[shape] ?? [])).toEqual([]);
  });

  it.each(Object.keys(PINNED.values))('%s has the values the backend accepts', (shape) => {
    expect(setDrift(shape, VALUES[shape] ?? [], PINNED.values[shape] ?? [])).toEqual([]);
  });

  it('names the field when the two sides disagree', () => {
    const declared: Record<string, Presence> = { id: 'required', status: 'optional', gone: 'required' };

    expect(outputDrift('Item', declared, { required: ['id', 'status', 'added'], optional: [] })).toEqual([
      'Item.status: always sent, types.ts marks it optional',
      'Item.added: the backend sends it, types.ts does not declare it',
      'Item.gone: types.ts declares it, the backend never sends it',
    ]);
    expect(outputDrift('Item', declared, { required: [], optional: ['id', 'status', 'gone'] })).toEqual([
      'Item.id: not always sent, types.ts marks it required',
      'Item.gone: not always sent, types.ts marks it required',
    ]);
  });
});
