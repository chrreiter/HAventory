/**
 * Every custom event the card's elements send, by element tag and event name, with its detail.
 *
 * An entry lists what a listener on that element hears, including nested events it deliberately lets bubble.
 * Every event is `bubbles: true, composed: true`.
 *
 * `cancel`, `change`, `select` and `close` are also native names, but native ones are not composed and no
 * `hv-*` element has a native control in its light DOM, so they do not reach these listeners. The one
 * exception, the forms `hv-organize-locations` slots into its tree, stops `select` itself. Bind on the `hv-*`
 * element, not a plain wrapper.
 */
import type { HAventoryCardConfig } from './haventory-card-editor';
import type { FilterChipKey } from './components/hv-filter-chips';
import type { BulkRunDetail } from './components/hv-bulk-bar';
import type { SidebarSection } from './components/hv-full-sidebar';
import type { OrganizeTab } from './components/hv-organize-dialog';
import type { EmptyOffer } from './ui/empty-state';
import type { ColumnKey } from './store/columns';
import type { ItemFormModel, NewItemSeed } from './ui/item-form';
import type {
  ImportPolicy,
  Item,
  ItemCreate,
  ItemUpdate,
  LocationTreeNode,
  Sort,
  StoreFilters,
} from './store/types';

/** No detail: the element sends `detail: null`. */
type None = null;

/**
 * A row, table or read-sheet event about one item. `action` rides on `row-action`; `anchor` is where a step it
 * opens hangs from.
 */
export interface RowEventDetail {
  itemId: string;
  /** The one check-out that came back; without it, the item's only one or a question which. */
  checkoutId?: string;
  action?: string;
  anchor?: DOMRect;
}

/** One reminder or inspection of an item, marked done in the read sheet. */
export interface MarkDoneDetail {
  itemId: string;
  kind: 'reminder' | 'inspection';
  entryId: string;
}

/** The row-level events a list row, a table row and the read sheet share. */
interface RowEvents {
  increment: RowEventDetail;
  decrement: RowEventDetail;
  'check-in': RowEventDetail;
  'request-delete': RowEventDetail;
  edit: RowEventDetail;
  'open-item': RowEventDetail;
  'row-action': RowEventDetail;
}

/** What the list and the table raise in selection mode. */
interface SelectionEvents {
  'toggle-select': { itemId: string };
  'select-all-loaded': None;
  'clear-selection': None;
}

export interface DueDateDetail {
  itemId: string;
  dueDate: string | null;
}

/** The popover also runs with no item: for a bulk check-out, and in a form for an item not created yet. */
export interface CheckoutDetail {
  itemId: string | null;
  dueDate: string | null;
  /** The check-out's note, trimmed; empty when none was typed. Only a check-out carries one. */
  note?: string;
  /** How many go out; left off where there was nothing to choose. */
  quantity?: number;
}

/** What came back: one check-out, or all of them with no `checkoutId`. */
export interface CheckinDetail {
  itemId: string;
  checkoutId?: string;
}

/** A check-out confirmed in the detail sheet. */
export interface SheetCheckoutDetail extends DueDateDetail {
  note?: string;
  quantity?: number;
}

/** A pick in the location tree; clearing the pick sends both as `null`. */
export type LocationSelectDetail =
  { locationId: string; node: LocationTreeNode } | { locationId: null; node: null };

export interface LocationRowDetail {
  locationId: string;
  node: LocationTreeNode;
}

export interface SaveDetail {
  itemId: string | null;
  expectedVersion?: number;
  changes?: ItemUpdate;
  create?: ItemCreate;
}

export interface ImportDetail {
  document: unknown;
  policy: ImportPolicy;
}

/** A ⋮ entry or a toolbar button handed to the host's surfaces. */
export interface MenuActionDetail {
  id: string;
  tab?: OrganizeTab;
}

export interface HvEventMap {
  'haventory-card-editor': {
    /** Home Assistant's card-editor event; its name and shape are HA's. */
    'config-changed': { config: HAventoryCardConfig };
  };
  'hv-bottom-sheet': { cancel: None };
  'hv-bulk-bar': {
    run: BulkRunDetail;
    'cancel-run': None;
    'dismiss-result': None;
    'retry-failed': None;
  };
  'hv-checkout-popover': {
    'check-out': CheckoutDetail;
    'set-due-date': CheckoutDetail;
    'check-in': CheckinDetail;
    cancel: None;
  };
  'hv-chip-input': { change: { values: string[] } };
  'hv-choice': { pick: { value: string } };
  'hv-column-picker': {
    change: { columns: ColumnKey[] };
    cancel: None;
  };
  'hv-confirm': { confirm: { choice: string | null }; cancel: None };
  'hv-data-table': Omit<RowEvents, 'check-in'> &
    SelectionEvents & {
      'near-end': { ratio: number };
      'sort-change': { sort: Sort };
    };
  'hv-detail-sheet': Pick<RowEvents, 'increment' | 'decrement' | 'request-delete'> & {
    'check-in': CheckinDetail;
    'mark-done': MarkDoneDetail;
    'check-out-confirmed': SheetCheckoutDetail;
    'set-due-date': DueDateDetail;
    cancel: None;
    /** A linked item, a container or an item inside, to show in the sheet's place. */
    'open-related': { itemId: string };
    /** The item the sheet came from by a link. */
    back: { itemId: string };
    link: { itemId: string; other: Item };
    'put-inside': { itemId: string; other: Item };
    'add-inside': { itemId: string };
  };
  'hv-diagnostics-panel': { refresh: None; cancel: None };
  /** The item editor's attachments; focus lost to a surface that closed is the editor's to catch. */
  'hv-editor-attachments': { 'focus-stranded': None };
  /** The item editor's own fields, each sending the slice of the form it changed. */
  'hv-editor-category': { change: Partial<ItemFormModel> };
  'hv-editor-dates': { change: Partial<ItemFormModel> };
  'hv-editor-location': { change: Pick<ItemFormModel, 'locationId' | 'areaId' | 'container'> };
  'hv-item-search': { pick: { item: Item } };
  'hv-item-relations': {
    'open-item': { itemId: string };
    link: { item: Item };
    'put-inside': { item: Item };
    'add-inside': None;
  };
  'hv-editor-related': { change: Pick<ItemFormModel, 'related'>; 'open-item': { itemId: string } };
  'hv-filter-chips': {
    'remove-filter': { key: FilterChipKey; patch: Partial<StoreFilters> };
    'clear-filters': None;
  };
  'hv-filter-panel': {
    /** A desktop edit, applied at once. */
    change: Partial<StoreFilters>;
    /** A phone edit, staged until Apply. */
    stage: { filters: StoreFilters };
    apply: StoreFilters;
    'clear-filters': None;
  };
  'hv-full-app-bar': {
    /** The close button. */
    'request-close': None;
    /** Add item. */
    'add-item': None;
    /** The ⋮ entry that enters selection mode. */
    'select-items': None;
    /** The selection bar's ✕. */
    'exit-selection': None;
    /** The Organize button and every other ⋮ entry. */
    'menu-action': MenuActionDetail;
  };
  'hv-full-view': {
    close: None;
    'menu-action': MenuActionDetail;
    /** Its own delete hook, and a row's Delete key. */
    'request-delete': { itemId: string; name?: string };
  };
  'hv-full-sidebar': {
    /** A heading's "+" for a vocabulary that is created in the organize dialog. */
    organize: { tab: OrganizeTab };
    /** A heading toggle, or "+ new location" opening the section its field sits in. */
    'toggle-section': { section: SidebarSection; open: boolean };
  };
  'hv-import-sheet': {
    preview: ImportDetail;
    execute: ImportDetail;
    'invalidate-preview': None;
    cancel: None;
  };
  'hv-item-editor': {
    save: SaveDetail;
    cancel: None;
    'delete-item': { itemId: string; name: string };
    /** A linked item, or an item inside, to open in the form's place. */
    'open-related': { itemId: string };
    'put-inside': { itemId: string; other: Item };
    'add-inside': { itemId: string };
  };
  'hv-lightbox': { close: None };
  /** Its own two, and the row events of the rows inside it. */
  'hv-list': RowEvents &
    SelectionEvents & {
      'near-end': { ratio: number };
      'empty-action': { id: EmptyOffer['id'] };
    };
  'hv-list-row': RowEvents & Pick<SelectionEvents, 'toggle-select'>;
  'hv-location-tree': {
    select: LocationSelectDetail;
    'select-area': { areaId: string };
    'select-orphans': None;
    'more-location': LocationRowDetail;
    'add-location': LocationRowDetail;
    'edit-location': LocationRowDetail;
    'merge-location': LocationRowDetail;
    'delete-location': LocationRowDetail;
    'create-location': { name: string; parentId: string | null; areaId: string | null };
  };
  'hv-organize-dialog': { cancel: None; browse: None; 'add-item': NewItemSeed | null };
  'hv-organize-locations': { browse: None; 'add-item': None };
  'hv-organize-statuses': { browse: None };
  'hv-organize-values': { browse: None; 'add-item': NewItemSeed };
  'hv-overflow-menu': { select: { id: string } };
}

export type HvTag = keyof HvEventMap;
export type HvEventName<T extends HvTag> = keyof HvEventMap[T] & string;
export type HvDetail<T extends HvTag, N extends HvEventName<T>> = HvEventMap[T][N];

/** The event a listener bound on `<T>` receives for `N`; annotate the handler's parameter with it. */
export type HvEvent<T extends HvTag, N extends HvEventName<T>> = CustomEvent<HvDetail<T, N>>;

/** An event with no detail is sent without one; every other event must carry its declared detail. */
type DetailArgs<D> = [D] extends [None] ? [] : [detail: D];

/** The element class registered for `T`, which ties a component's tag to its own class. */
type HostOf<T extends HvTag> = T extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[T] : HTMLElement;

/** Sends `T`'s declared events from `host`, each bubbling and composed. */
export type Emitter<T extends HvTag> = <N extends HvEventName<T>>(
  name: N,
  ...detail: DetailArgs<HvDetail<T, N>>
) => boolean;

/**
 * The one way a component sends a custom event: `private readonly _send = emitter<'hv-confirm'>(this);` then
 * `this._send('cancel')`.
 */
export function emitter<T extends HvTag>(host: HostOf<T>): Emitter<T> {
  return (name, ...detail) =>
    host.dispatchEvent(new CustomEvent(name, { detail: detail[0] ?? null, bubbles: true, composed: true }));
}
