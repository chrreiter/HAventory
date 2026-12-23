/** Frontend models and WS shapes, mirroring the contract in custom_components/haventory/ws.py. */

import type { QuickFilterKey } from '../ui/quick-filters';

export type ScalarValue = string | number | boolean;

/** A status slug; `ok` is the default. A string, not a union: households define their own. */
export type ItemStatus = string;

/** A status tone: five hues, each in a light and a strong form. */
export type StatusColor =
  | 'neutral'
  | 'neutral_strong'
  | 'green'
  | 'green_strong'
  | 'blue'
  | 'blue_strong'
  | 'amber'
  | 'amber_strong'
  | 'red'
  | 'red_strong';

/** One of the ten tones or a `#rrggbb` literal; an unknown token renders neutral. */
export type StatusColorValue = StatusColor | string;

/** A status: an immutable `slug` (what items store) and an editable `label`. */
export interface StatusDefinition {
  slug: string;
  label: string;
  order: number;
  color: StatusColorValue;
  /** One of the glyph names in `ui/icons.ts`. */
  icon: string;
}

export type AttachmentKind = 'picture' | 'manual';

/** Metadata for one attached file. Exports carry only this, so a reference can outlive its file. */
export interface Attachment {
  id: string;
  kind: AttachmentKind;
  filename: string;
  mime: string;
  size: number;
  uploaded_at: string;
  /** What the user called it. Empty means show `filename` instead. */
  title: string;
  /** Position within the item's attachments of this kind; 0 is the cover. */
  order: number;
}

export interface LocationPath {
  id_path: string[];
  name_path: string[];
  display_path: string;
  sort_key: string;
}

/**
 * Creates a location from the item's picker. A nested location takes no area, or the backend files it on the
 * root.
 */
export type CreateLocation = (
  name: string,
  parentId: string | null,
  areaId: string | null,
) => Promise<Location>;

export interface Location {
  id: string;
  parent_id: string | null;
  name: string;
  area_id: string | null;
  path: LocationPath;
}

/** How far apart a recurring reminder's occurrences fall. */
export type ReminderUnit = 'days' | 'weeks' | 'months';

export interface ReminderInterval {
  unit: ReminderUnit;
  count: number;
}

/** Part of an item's quantity that is out. */
export interface Checkout {
  id: string;
  quantity: number;
  due_date: string | null;
  note: string | null;
}

export interface Inspection {
  id: string;
  date: string;
  note: string | null;
}

/** `date` alone is a one-off; with an interval it is the next occurrence. `anchor` is backend-written only. */
export interface Reminder {
  id: string;
  date: string;
  anchor: string;
  interval: ReminderInterval | null;
  note: string | null;
}

/** An entry as a client writes it: without an `id` it is a new one. */
export type CheckoutWrite = Partial<Checkout>;
export type InspectionWrite = Partial<Inspection> & Pick<Inspection, 'date'>;
export type ReminderWrite = Partial<Omit<Reminder, 'anchor'>> & Pick<Reminder, 'date'>;

export interface Item {
  id: string;
  name: string;
  description: string | null;
  quantity: number;
  status: ItemStatus;
  /** Each soonest first. The flat fields below summarise entry 0; `quantity` counts what is out too. */
  checkouts: Checkout[];
  inspections: Inspection[];
  reminders: Reminder[];
  checked_out: boolean;
  due_date: string | null;
  /** One line each, present only while the function is in use (checked out, a date set). */
  checkout_note: string | null;
  inspection_date: string | null;
  inspection_note: string | null;
  reminder_date: string | null;
  reminder_anchor: string | null;
  reminder_interval: ReminderInterval | null;
  reminder_note: string | null;
  /** An item has at most one of a location, an area and a container of its own. */
  location_id: string | null;
  /** The area an item stands in directly; null while it has a location, which carries the area. */
  area_id: string | null;
  /** The item this one sits inside. Its place, path and area are read from the outermost one. */
  container_id: string | null;
  tags: string[];
  category: string | null;
  low_stock_threshold: number | null;
  custom_fields: Record<string, ScalarValue>;
  /** Linked items, sorted; a link is saved on both items. */
  related_ids: string[];
  created_at: string;
  updated_at: string;
  version: number;
  /** The location tree's area, or the item's own `area_id` when it has no location. */
  effective_area_id: string | null;
  /** For an item inside another, the outermost container's path. */
  location_path: LocationPath;
  /** The containers around the item, outermost first; empty when it is in none. */
  container_path: ContainerRef[];
  /** How many items sit directly inside this one. */
  content_count: number;
  /** Written only by the attachment commands, never by an item save. */
  attachments: Attachment[];
}

export interface ContainerRef {
  id: string;
  name: string;
}

export interface ItemCreate {
  name: string;
  description?: string | null;
  quantity?: number;
  status?: ItemStatus;
  /** The whole list; naming one beside its flat fields is refused. */
  checkouts?: CheckoutWrite[] | null;
  inspections?: InspectionWrite[] | null;
  reminders?: ReminderWrite[] | null;
  checked_out?: boolean;
  due_date?: string | null;
  checkout_note?: string | null;
  inspection_date?: string | null;
  inspection_note?: string | null;
  reminder_date?: string | null;
  reminder_interval?: ReminderInterval | null;
  reminder_note?: string | null;
  location_id?: string | null;
  /** Naming one placement field non-null clears the others; naming two is refused. */
  area_id?: string | null;
  container_id?: string | null;
  tags?: string[];
  category?: string | null;
  low_stock_threshold?: number | null;
  custom_fields?: Record<string, ScalarValue>;
  related_ids?: string[];
}

export interface ItemUpdate {
  name?: string;
  description?: string | null;
  quantity?: number;
  /** Non-nullable: `ok` is how a flagged state clears, never `null`. */
  status?: ItemStatus;
  /** The whole list, `null` clearing it; naming one beside its flat fields is refused. */
  checkouts?: CheckoutWrite[] | null;
  inspections?: InspectionWrite[] | null;
  reminders?: ReminderWrite[] | null;
  checked_out?: boolean;
  due_date?: string | null;
  checkout_note?: string | null;
  inspection_date?: string | null;
  inspection_note?: string | null;
  reminder_date?: string | null;
  reminder_interval?: ReminderInterval | null;
  reminder_note?: string | null;
  location_id?: string | null;
  /** Naming one placement field non-null clears the others; naming two is refused. */
  area_id?: string | null;
  container_id?: string | null;
  tags?: string[] | null;
  category?: string | null;
  low_stock_threshold?: number | null;
  custom_fields_set?: Record<string, ScalarValue>;
  custom_fields_unset?: string[];
  /** Links to add and to take away; the other item is edited too. */
  related_add?: string[];
  related_remove?: string[];
}

export interface ItemFilter {
  q?: string;
  tags_any?: string[];
  tags_all?: string[];
  category?: string;
  /** Unioned with `category`; an empty list does not narrow. */
  categories?: string[];
  status?: ItemStatus;
  checked_out?: boolean;
  low_stock_only?: boolean;
  low_stock_first?: boolean;
  orphaned_only?: boolean;
  /** `overdue_only` / `inspection_overdue_only`: the date is before today in HA's time zone. */
  overdue_only?: boolean;
  /** The `*_due_only` keys: the date is on or before that same day. */
  checked_out_due_only?: boolean;
  inspection_overdue_only?: boolean;
  inspection_due_only?: boolean;
  reminder_due_only?: boolean;
  location_id?: string | null;
  /** Unioned with `location_id`; `include_subtree` applies to the whole selection. */
  location_ids?: string[];
  area_id?: string;
  include_subtree?: boolean;
  /** The items directly inside that item. */
  container_id?: string;
  /** The items linked to that item. */
  related_to?: string;
  updated_after?: string;
  created_after?: string;
  updated_before?: string;
  created_before?: string;
}

export type SortField =
  | 'updated_at'
  | 'created_at'
  | 'name'
  | 'quantity'
  | 'due_date'
  | 'inspection_date'
  | 'reminder_date'
  /** The item's denormalized location path. Not an area sort — see the contract. */
  | 'location';
export type SortOrder = 'asc' | 'desc';

export interface Sort {
  field: SortField;
  order: SortOrder;
}

export interface ListItemsResult {
  items: Item[];
  next_cursor: string | null;
  /** Count of items matching the filter across all pages, independent of limit/cursor. */
  total: number;
}

export interface StatsCounts {
  items_total: number;
  low_stock_count: number;
  checked_out_count: number;
  /** Date-derived counts change with no event. `*_overdue` is before today; `*_due` includes today. */
  overdue_count: number;
  checked_out_due_count: number;
  inspection_overdue_count: number;
  inspection_due_count: number;
  reminder_due_count: number;
  /** Every defined status slug to its item count, `ok` included. */
  status_counts: Record<string, number>;
  locations_total: number;
  /** Items without a location (location_id == null). */
  no_location_count: number;
}

/** An HA area as `haventory/area/list` reports it: registry id and display name. */
export interface AreaRef {
  id: string;
  name: string;
}

/** An area holding directly placed items, whether or not HA still knows it. */
export interface AreaItemCount {
  area_id: string;
  direct_item_count: number;
  /** Present only when a filter was sent; may be 0. */
  matching_direct_count?: number;
}

/** A distinct field value with its usage count (see haventory/item/distinct_values). */
export interface DistinctValue {
  value: string;
  count: number;
  /** Present only when the request carried a filter; `undefined` is not zero. */
  matching_count?: number;
}

/** Result of haventory/item/distinct_values: distinct categories, tags and statuses with counts. */
export interface DistinctValues {
  categories: DistinctValue[];
  tags: DistinctValue[];
  /**
   * One entry per carried status, matching count taken without the filter's own status. Absent from older
   * backends.
   */
  statuses?: DistinctValue[];
  /** Distinct custom-field keys across all items (sorted, case-insensitive). */
  custom_field_keys: string[];
}

/** Result of haventory/version. */
export interface VersionInfo {
  integration_version: string;
  schema_version: number;
}

/** Attachment limits from `haventory/config` for early refusal; the backend re-checks from the bytes. */
export interface MediaConfig {
  picture_mime_types: string[];
  max_pictures_per_item: number;
  manual_mime_types?: string[];
  max_manuals_per_item?: number;
  max_attachment_bytes: number;
}

/** Result of haventory/config: the config-entry settings the card renders. */
export interface IntegrationConfig {
  /** Heading set in the integration's options flow. */
  card_title: string;
  /** `null` defers to the dashboard's `quick_filters:`; `[]` means no pills. */
  quick_filters?: string[] | null;
  statuses?: StatusDefinition[];
  media?: MediaConfig;
}

/** A node of haventory/location/tree, with the per-location item counts. */
export interface LocationTreeNode {
  id: string;
  name: string;
  parent_id: string | null;
  area_id: string | null;
  path: LocationPath;
  direct_item_count: number;
  /** Items on this location or any descendant. */
  subtree_item_count: number;
  /** The two counts above under a filter; present only when one was sent. */
  matching_direct_count?: number;
  matching_subtree_count?: number;
  children: LocationTreeNode[];
}

// ---------- Bulk operations (haventory/item/bulk) ----------

/** The batch endpoint has no `item_create`. */
export type BulkOpKind =
  | 'item_update'
  | 'item_delete'
  | 'item_move'
  | 'item_adjust_quantity'
  | 'item_set_quantity'
  | 'item_check_out'
  | 'item_check_in'
  | 'item_add_tags'
  | 'item_remove_tags'
  | 'item_update_custom_fields'
  | 'item_set_low_stock_threshold';

export interface BulkOperation {
  /** Unique per call: the backend keys results by it and refuses a whole call that repeats one. */
  op_id: string;
  kind: BulkOpKind;
  payload: Record<string, unknown>;
}

/** Per-operation failure. The backend names this key `context`, not `data`. */
export interface BulkOpError {
  code: string;
  /** English; what the row shows when the catalog has no `translation_key` for it. */
  message: string;
  /** The refused row's context, under the key a whole command's refusal uses. */
  data: Record<string, unknown>;
  translation_domain?: string;
  translation_key?: string;
  translation_placeholders?: Record<string, string>;
}

/**
 * The `error` a refused call rejects with. HA's own refusals (`invalid_format`, `unknown_command`) carry only
 * `code` and `message`.
 */
export interface ServerError {
  code: string;
  /** English; what is shown when the catalog has no `translation_key` for it. */
  message: string;
  /** The operation and the request fields the refusal concerns. */
  data?: Record<string, unknown>;
  translation_domain?: string;
  translation_key?: string;
  translation_placeholders?: Record<string, string>;
}

export type BulkOpResult = { success: true; result: Item } | { success: false; error: BulkOpError };

/** Raw haventory/item/bulk response: one entry per op_id. */
export interface BulkResults {
  results: Record<string, BulkOpResult>;
}

/** A failed operation paired back up with the op that produced it. */
export interface BulkFailure {
  op: BulkOperation;
  /** No `data` when the card reports the failure itself (a lost call, a missing result). */
  error: Omit<BulkOpError, 'data'> & Partial<Pick<BulkOpError, 'data'>>;
  /** Item id the op targeted, when it had one — lets the UI name the row. */
  itemId: string | null;
}

/** Aggregated outcome of a chunked bulk run. */
export interface BulkOutcome {
  succeeded: Item[];
  failed: BulkFailure[];
  /** True when the caller cancelled between chunks; already-applied chunks stand. */
  cancelled: boolean;
}

// ---------- Import / export (data safety) ----------

/** Conflict resolution policy for import/execute and import/preview. */
export type ImportPolicy = 'merge' | 'replace' | 'skip';

/** A versioned backup document produced by haventory/export. */
export interface ExportDocument {
  haventory_export_version: number;
  schema_version: number;
  exported_at: string;
  integration_version: string;
  items: unknown[];
  locations: unknown[];
}

export interface ImportError {
  path: string;
  /** English; the row shows it when the catalog has no `translation_key` for it. */
  message: string;
  translation_domain?: string;
  translation_key?: string;
  translation_placeholders?: Record<string, string>;
}

/**
 * A finding that never affects `valid`. `name_collision`: an incoming entity takes a stored entity's name under
 * a different id.
 */
export interface ImportWarning {
  code: 'name_collision' | string;
  path: string;
  message: string;
  name?: string;
  existing_ids?: string[];
}

export interface ImportBucketCounts {
  total: number;
  add: number;
  update: number;
  conflict: number;
  unchanged: number;
}

export interface ImportBuckets {
  add: string[];
  update: string[];
  conflict: string[];
  unchanged: string[];
}

/** Result of haventory/import/preview: validation + classification, no mutation. */
export interface ImportPreview {
  valid: boolean;
  errors: ImportError[];
  warnings?: ImportWarning[];
  policy: ImportPolicy;
  document: {
    haventory_export_version: number | null;
    schema_version: number | null;
    exported_at: string | null;
    integration_version: string | null;
  };
  items: ImportBuckets;
  locations: ImportBuckets;
  counts: { items?: ImportBucketCounts; locations?: ImportBucketCounts };
  /** Attachment references the import would hold, and how many name no file here. */
  attachments?: { referenced: number; missing: number };
}

/** Result of haventory/import/execute after a successful apply. */
export interface ImportSummary {
  applied: boolean;
  policy: ImportPolicy;
  items: ImportBucketCounts;
  locations: ImportBucketCounts;
  totals: StatsCounts;
}

// WS subscription event payloads
export interface BaseEventPayload {
  domain: 'haventory';
  topic: 'items' | 'locations' | 'stats' | 'statuses';
  action: string;
  ts: string;
}

/** Sent on every open subscription when the config entry serving it tears down. */
export type TeardownAction = 'unavailable';

/** The teardown notice: the same four keys on every topic, and nothing else. */
export interface BackendUnavailableEventPayload extends BaseEventPayload {
  action: TeardownAction;
}

export interface ItemsEventPayload extends BaseEventPayload {
  topic: 'items';
  // Absent when the dataset moved wholesale, which is a refetch signal.
  item?: Item;
  action:
    | 'created'
    | 'updated'
    | 'moved'
    | 'deleted'
    | 'checked_out'
    | 'checked_in'
    | 'quantity_changed'
    | 'reloaded';
}

export interface LocationsEventPayload extends BaseEventPayload {
  topic: 'locations';
  // Absent on `reloaded`.
  location?: Location;
  action: 'created' | 'updated' | 'moved' | 'deleted' | 'reloaded';
}

export interface StatsEventPayload extends BaseEventPayload {
  topic: 'stats';
  action: 'counts';
  counts: StatsCounts;
}

/** `statuses` carries the whole vocabulary after a reorder; `status` the one entry otherwise. */
export interface StatusesEventPayload extends BaseEventPayload {
  topic: 'statuses';
  action: 'created' | 'updated' | 'deleted' | 'reordered';
  status?: StatusDefinition;
  statuses?: StatusDefinition[];
}

export type AnyEventPayload =
  | ItemsEventPayload
  | LocationsEventPayload
  | StatsEventPayload
  | StatusesEventPayload
  | BackendUnavailableEventPayload;

/** What a topic handler receives once the teardown notice is taken out. */
export type LiveEventPayload = Exclude<AnyEventPayload, BackendUnavailableEventPayload>;

export type Unsubscribe = () => void;

export type { HassLike } from '../ha-contract';

export type TagMatchMode = 'any' | 'all';

export interface StoreFilters {
  q: string;
  areaId: string | null;
  /** Unioned; empty means every location. `includeSubtree` covers the whole selection. */
  locationIds: string[];
  includeSubtree: boolean;
  checkedOutOnly: boolean;
  /** A sort hint, not a filter: low-stock items first. */
  lowStockFirst: boolean;
  orphansOnly: boolean;
  lowStockOnly: boolean;
  /** Due date before today. */
  overdueOnly: boolean;
  /** Inspection / reminder date on or before today. */
  inspectionDueOnly: boolean;
  reminderDueOnly: boolean;
  /** null means any. */
  status: ItemStatus | null;
  /** Unioned; empty means every category. */
  categories: string[];
  tags: string[];
  tagsMode: TagMatchMode;
  /** ISO-8601 instants; the backend compares strictly greater-than. */
  updatedAfter: string | null;
  createdAfter: string | null;
  /** ISO-8601 instants; the backend compares strictly less-than. */
  updatedBefore: string | null;
  createdBefore: string | null;
  sort: Sort;
}

/**
 * Conditions that make the card quietly untrustworthy; recovery is an explicit re-list, since events carry no
 * sequence number.
 */
export interface DegradedState {
  /** The socket closed and stayed closed, or calls keep failing before they reach a server. */
  connectionLost: boolean;
  /** True while reloading after an import replaced the dataset. */
  reloading: boolean;
  liveUpdates: LiveUpdateState;
  /** null while live. */
  liveUpdatesReason: LiveUpdatePause | null;
  /** Epoch ms of the next automatic re-subscribe, when one is scheduled. */
  nextLiveRetryAt: number | null;
}

/** `retrying`: a refused subscribe is on a bounded backoff. `paused`: only a refresh resumes. */
export type LiveUpdateState = 'live' | 'retrying' | 'paused';

/** `unavailable`: no config entry owns the data, so every command is refused too. */
export type LiveUpdatePause = 'unavailable';

/** What `item/delete` does with what a container holds. */
export type ContentsOnDelete = 'release' | 'delete';

export interface StoreState {
  items: Item[];
  /** Items opened from a link while the list does not hold them, kept current by events. */
  peeked: Item[];
  cursor: string | null;
  /** Items matching the active filter across all pages. */
  total: number | null;
  /** True until the first list resolves. */
  loading: boolean;
  filters: StoreFilters;
  selection: Set<string>;
  errorQueue: ErrorEntry[];
  areasCache: AreaRef[] | null;
  locationTreeCache: LocationTreeNode[] | null;
  /** Items placed directly in an area, per area, read with the tree under the same filter. */
  areaItemCountsCache: AreaItemCount[] | null;
  /** Items matching the active filter ignoring its locations; null when no filter is on. */
  locationMatchTotal: number | null;
  locationsFlatCache: Location[] | null;
  statsCounts: StatsCounts | null;
  versionInfo: VersionInfo | null;
  cardTitle: string | null;
  /** The integration's pills; a dashboard's own `quick_filters:` outranks it. */
  quickFilters: QuickFilterKey[] | null;
  mediaConfig: MediaConfig | null;
  /** null until read; `ui/status` falls back to the built-in three. */
  statuses: StatusDefinition[] | null;
  distinctValuesCache: DistinctValues | null;
  /** The live subscriptions are open. */
  connected: boolean;
  degraded: DegradedState;
}

export interface ErrorEntry {
  id: string;
  code: string;
  message: string;
  context?: Record<string, unknown>;
  kind?: 'conflict' | 'error';
  itemId?: string;
  changes?: ItemUpdate;
}
