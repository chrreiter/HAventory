import type {
  LiveEventPayload,
  BulkOperation,
  BulkOutcome,
  ExportDocument,
  HassLike,
  ImportPolicy,
  ImportPreview,
  ImportSummary,
  Item,
  Location,
  StoreFilters,
  StoreState,
  ItemsEventPayload,
} from './types';
import { WSClient } from './ws';
import { ConnectionHealth } from './connection-health';
import type { ConnectionSlice } from './connection-health';
import { opTargetId, runBulk } from './bulk';
import type { BulkOptions } from './bulk';
import { Facets } from './facets';
import { ItemList } from './item-list';
import type { ListSlice } from './item-list';
import type { FacetsSlice } from './facets';
import { ReferenceData } from './reference-data';
import type { ConfigSlice, LocationsSlice, StatsSlice } from './reference-data';
import { ErrorQueue } from './error-queue';
import type { ErrorsSlice } from './error-queue';
import { activeFilterCount, defaultFilters, toWireFilter } from './filters';
import { LiveSubscriptions, backendAway } from './live-subscriptions';
import { combineSlices } from './slice';
import type { Observable } from './slice';

/** Matches a picker lists for a search: enough to find a box, few enough to scan. */
const ITEM_SEARCH_LIMIT = 8;

export interface StoreOptions {
  /** Base backoff for the re-subscribe ladder; set to 0 in tests. */
  retryBaseMs?: number;
}

export { activeFilterCount, defaultFilters, soleAreaId, soleLocationId, toWireFilter } from './filters';
export type { Observable } from './slice';
export { subscribeRetryDelayMs } from './live-subscriptions';
export { BULK_CHUNK_SIZE, makeBulkOp } from './bulk';

/**
 * The card's data, in parts a caller uses directly: `store.list.createItem(…)`. What needs more than one part is
 * a method here, and the part's own version of it is not for callers.
 */
export class Store {
  private ws: WSClient;
  readonly errors = new ErrorQueue();
  private readonly health: ConnectionHealth;
  readonly list: ItemList;
  readonly facets: Facets;
  readonly reference: ReferenceData;
  readonly subscriptions: LiveSubscriptions;
  /** Each part's state, notified on its own; `state` reads them as one. */
  readonly slices: {
    connection: Observable<ConnectionSlice>;
    list: Observable<ListSlice>;
    errors: Observable<ErrorsSlice>;
    facets: Observable<FacetsSlice>;
    locations: Observable<LocationsSlice>;
    stats: Observable<StatsSlice>;
    config: Observable<ConfigSlice>;
  };
  private readonly combined: Observable<Readonly<StoreState>>;
  /** True once `dispose` ran, so a load still in flight wires nothing. */
  private disposed = false;
  private readonly itemEventListeners = new Set<(itemId: string | null) => void>();

  constructor(hass: HassLike, options: StoreOptions = {}) {
    this.ws = new WSClient(hass);

    this.health = new ConnectionHealth(this.ws);
    this.list = new ItemList(this.ws, this.health.run, (err, details) => this.errors.push(err, details));
    this.facets = new Facets(this.ws, this.health.run, () => this.list.slice.value.filters);
    this.reference = new ReferenceData(
      this.ws,
      this.health.run,
      () => this.list.slice.value.filters,
      (filters) => this.list.countMatching(filters),
    );
    this.subscriptions = new LiveSubscriptions(
      this.ws,
      this.health,
      (err) => this.errors.push(err),
      options.retryBaseMs ?? 400,
      {
        onItemsEvent: (evt) => this.onItemsEvent(evt),
        onStatsEvent: (evt) => this.onStatsEvent(evt),
        onLocationsEvent: (evt) => this.onLocationsEvent(evt),
        onStatusesEvent: () => void this.reference.refreshStatuses(),
        onAreasChanged: () => this.reference.scheduleAreasRefresh(),
        onRestored: () => void this.reloadAll().catch(() => undefined),
      },
    );
    const slices = {
      connection: this.health.slice,
      list: this.list.slice,
      errors: this.errors.slice,
      facets: this.facets.slice,
      locations: this.reference.locationsSlice,
      stats: this.reference.statsSlice,
      config: this.reference.configSlice,
    };
    this.slices = slices;
    this.combined = combineSlices(slices);
  }

  /** Every slice as one flat state; `onChange` fires when any of them moves. */
  get state(): Observable<Readonly<StoreState>> {
    return this.combined;
  }

  /** Watch only the named slices: a change elsewhere does not call `cb`. */
  watch(names: readonly (keyof Store['slices'])[], cb: () => void): () => void {
    const offs = names.map((name) => this.slices[name].onChange(cb));
    return () => offs.forEach((off) => off());
  }

  // ---------- Initialization and subscriptions ----------
  /**
   * Load everything, then start the staleness watches. The list goes out with the rest, so the rows wait for no
   * other answer.
   *
   * The watches are wired in a `finally`: on reconnect the first load can be refused while the integration
   * restarts, and the refused subscribe is what retries and re-reads.
   */
  async init() {
    try {
      const reference = Promise.all([
        this.reference.refreshStats(),
        this.reference.refreshAreas(),
        this.reference.refreshLocationTree(),
        this.reference.refreshLocationsFlat(),
        this.facets.refresh(),
        this.reference.refreshVersion(),
        this.reference.refreshConfig(),
      ]);
      await Promise.all([reference, this.list.listItems(true, reference)]);
    } finally {
      // The element can be unmounted while the first load is in flight, and
      // nobody would be left to close subscriptions opened then.
      if (!this.disposed) {
        this.subscriptions.subscribeTopics();
        this.subscriptions.watchAreaRegistry();
        this.health.watchConnectionGaps(() => {
          // The events fired while the socket was down went nowhere, the area
          // registry's included.
          void this.reloadAll().catch((err: unknown) => {
            // After a restart HA's own re-subscribe was refused as well, without telling anybody.
            if (backendAway(err)) this.subscriptions.subscribeTopics();
          });
        });
        this.reference.watchDayChange();
      }
    }
  }

  /** Release everything this store holds outside itself. */
  dispose() {
    this.disposed = true;
    this.subscriptions.dispose();
    this.reference.dispose();
    this.list.dispose();
    this.itemEventListeners.clear();
    this.facets.dispose();
    this.health.dispose();
  }

  /** Watch live item events, after the list has folded each in; returns the stop call. */
  onItemEvent(cb: (itemId: string | null) => void): () => void {
    this.itemEventListeners.add(cb);
    return () => this.itemEventListeners.delete(cb);
  }

  private onItemsEvent(evt: LiveEventPayload) {
    if (evt.topic !== 'items') return;
    const item = evt.item;
    try {
      this.foldItemsEvent(evt, item);
    } finally {
      this.itemEventListeners.forEach((cb) => cb(item?.id ?? null));
    }
  }

  private foldItemsEvent(evt: ItemsEventPayload, item: Item | undefined) {
    if (evt.action === 'reloaded' || item === undefined) {
      // The dataset moved wholesale: refetch, and say so while it is in flight,
      // because an open editor may be holding data that no longer exists.
      this.health.setDegraded({ reloading: true });
      void this.list
        .listItems(true)
        .catch(() => undefined)
        .finally(() => this.health.setDegraded({ reloading: false }));
      void this.facets.refresh().catch(() => undefined);
      this.reference.scheduleTreeRefresh();
      return;
    }
    this.list.applyItemsEvent(evt, item);
    // Coalesced: a batch edit announces one event per row, and each tally is a
    // full scan on the backend.
    // Under a filter the tallies and the tree count matches, which any change can move.
    const filtered = activeFilterCount(this.list.slice.value.filters) > 0;
    if (filtered || evt.action === 'created' || evt.action === 'updated' || evt.action === 'deleted') {
      this.facets.scheduleRefresh();
    }
    // Per-location counts ride the tree, which is not pushed.
    if (filtered || evt.action === 'created' || evt.action === 'deleted' || evt.action === 'moved') {
      this.reference.scheduleTreeRefresh();
    }
  }

  private onStatsEvent(evt: LiveEventPayload) {
    if (evt.topic !== 'stats') return;
    this.reference.applyStatsCounts(evt.counts);
  }

  private onLocationsEvent(evt: LiveEventPayload) {
    if (evt.topic !== 'locations') return;
    void Promise.all([this.reference.refreshLocationsFlat(), this.reference.refreshLocationTree()]).catch(
      () => undefined,
    );
    // Moving or renaming a location rewrites every `location_path` in its subtree.
    if (evt.action === 'reloaded' || evt.action === 'moved' || evt.action === 'updated') {
      void this.list.listItems(true);
    }
  }

  // ---------- Filters ----------
  setFilters(patch: Partial<StoreFilters>) {
    const next = { ...this.list.slice.value.filters, ...patch };
    this.list.applyFilters(next);
    void this.list.listItems(true);
    // The counts move with every filter but not with the sort.
    if (Object.keys(patch).some((key) => key !== 'sort')) {
      this.reference.scheduleTreeRefresh();
      this.facets.scheduleRefresh();
    }
  }

  /** Drop every filter, keeping the current sort. */
  clearFilters() {
    this.setFilters({ ...defaultFilters(), sort: this.list.slice.value.filters.sort });
  }

  // ---------- Recovery ----------
  /** The user-triggered recovery the contract prescribes: re-read and re-subscribe. */
  async refreshAll(): Promise<void> {
    this.health.reset();
    // First, so a refused re-read still leaves the subscriptions retrying.
    this.subscriptions.subscribeTopics();
    await this.reloadAll();
  }

  // ---------- Items off the list ----------
  /** Fetch an item and keep it within reach of a sheet, without adding it to the list. */
  async peekItem(itemId: string): Promise<Item | null> {
    const known = this.list.find(itemId);
    if (known) return known;
    try {
      const item = await this.ws.getItem(itemId);
      this.list.peek(item);
      return item;
    } catch (err) {
      this.errors.push(err);
      return null;
    }
  }

  /** The items whose name or path matches `q`, by name, for a picker; the list is left alone. */
  async searchItems(q: string, limit = ITEM_SEARCH_LIMIT): Promise<Item[]> {
    const query = q.trim();
    if (!query) return [];
    const res = await this.ws.listItems({ q: query }, { field: 'name', order: 'asc' }, limit);
    return res.items;
  }

  // ---------- Writes that touch more than one part ----------
  /** Move a whole subtree under a new parent (null = top level). Descendant paths update live. */
  async moveLocationSubtree(locationId: string, parentId: string | null): Promise<Location> {
    const moved = await this.reference.moveLocationSubtree(locationId, parentId);
    // Denormalized item location_path values changed for the whole subtree.
    await this.list.listItems(true);
    return moved;
  }

  /**
   * Delete a status, moving its items to `reassignTo` (required while items carry it); re-reads items and
   * counts.
   */
  async deleteStatus(slug: string, reassignTo?: string): Promise<number> {
    const { reassigned } = await this.reference.deleteStatus(slug, reassignTo);
    if (reassigned > 0) await Promise.all([this.list.listItems(true), this.reference.refreshStats()]);
    return reassigned;
  }

  /** Run item operations in chunks with progress. Partial failure is normal: nothing rolls back. */
  async bulkExecute(ops: BulkOperation[], opts: BulkOptions = {}): Promise<BulkOutcome> {
    const deleteIds = ops.flatMap((op) => (op.kind === 'item_delete' ? (opTargetId(op) ?? []) : []));
    const { succeeded, failed, cancelled, succeededOpIds } = await this.list.sendingBatch(deleteIds, () =>
      runBulk(ops, opts, {
        run: this.health.run,
        send: (chunk) => this.ws.bulk(chunk),
        apply: (item) => this.list.applyOptimistic(item),
      }),
    );

    // Deletes are not echoed as items — drop them from the list here.
    for (const op of ops) {
      if (op.kind !== 'item_delete' || !succeededOpIds.has(op.op_id)) continue;
      const id = opTargetId(op);
      if (id) this.list.removeById(id);
    }

    // Counts and per-location totals moved; refresh what the UI reads.
    void this.reference.refreshStats().catch(() => undefined);
    void this.facets.refresh().catch(() => undefined);
    this.reference.scheduleTreeRefresh();

    return { succeeded, failed, cancelled };
  }

  // ---------- Import / export (data safety) ----------
  /** Build a versioned backup document; `scope: 'view'` applies the active filter. */
  async exportDocument(scope: 'all' | 'view' = 'all'): Promise<ExportDocument> {
    return this.health.run(() =>
      this.ws.exportDocument(scope === 'view' ? toWireFilter(this.list.slice.value.filters) : undefined),
    );
  }

  /** Validate + classify an import document without mutating state. */
  async previewImport(document: unknown, policy: ImportPolicy): Promise<ImportPreview> {
    return this.health.run(() => this.ws.importPreview(document, policy));
  }

  /** Apply an import document, then reload local caches to reflect the new dataset. */
  async executeImport(document: unknown, policy: ImportPolicy): Promise<ImportSummary> {
    const summary = await this.health.run(() => this.ws.importExecute(document, policy));
    await this.reloadAll();
    return summary;
  }

  /** Refresh every derived cache and the item list (used after a wholesale import). */
  async reloadAll(): Promise<void> {
    await Promise.all([
      this.reference.refreshStats(),
      this.reference.refreshAreas(),
      this.reference.refreshLocationsFlat(),
      this.reference.refreshLocationTree(),
      this.facets.refresh(),
      this.reference.refreshConfig(),
    ]);
    await this.list.listItems(true);
  }
}
