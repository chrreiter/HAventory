import { Coalesced, Latest } from './scheduling';
import { Slice } from './slice';
import { activeFilterCount, defaultFilters, toWireFilter } from './filters';
import type { Run } from './connection-health';
import type { ErrorDetails } from './error-queue';
import type {
  AttachmentKind,
  ContentsOnDelete,
  Item,
  ItemCreate,
  ItemFilter,
  ItemUpdate,
  ItemsEventPayload,
  ListItemsResult,
  StoreFilters,
  StoreState,
} from './types';
import type { WSClient } from './ws';

const PAGE_LIMIT = 50;

/** Removed item ids kept for `wasRemoved`: enough to outlive a bulk delete. */
const REMOVED_ID_MEMORY = 200;

export type ListSlice = Pick<
  StoreState,
  'items' | 'cursor' | 'total' | 'loading' | 'filters' | 'selection' | 'peeked'
>;

/** Items opened from a link while off the list: enough for a sheet and the one it came from. */
const PEEKED_MAX = 8;

/**
 * The loaded rows and their paging, the filters and the selection, the
 * optimistic item writes, and the memory of which ids were removed.
 */
export class ItemList {
  readonly slice = new Slice<ListSlice>({
    items: [],
    cursor: null,
    total: null,
    loading: true,
    filters: defaultFilters(),
    selection: new Set<string>(),
    peeked: [],
  });
  private inflight: Map<string, Promise<unknown>> = new Map();
  /**
   * Ids removed since this store connected, each mapped to whether this store
   * sent the delete — see `noteRemoved`.
   */
  private readonly removedIds = new Map<string, boolean>();
  /** Deletes this store has sent in a batch that has not answered yet. */
  private readonly batchDeletes = new Set<string>();
  /**
   * Creates this store has sent that have not answered yet. The server
   * announces an item before it answers, so the `created` event of this
   * store's own create can arrive before its id is known.
   */
  private creating = 0;
  /** The deferred work: every one of these is cancelled by `dispose`. */
  private readonly totalRefresh = new Coalesced();
  private readonly relist = new Coalesced();
  private readonly latestTotal = new Latest();
  private readonly latestList = new Latest();
  /** The load-all in flight, with the check that says whether it still counts. */
  private loadingAll: { done: Promise<boolean>; current: () => boolean } | null = null;

  constructor(
    private readonly ws: WSClient,
    private readonly run: Run,
    private readonly pushError: (err: unknown, details?: ErrorDetails) => void,
  ) {}

  /** Cancel the deferred total refresh. */
  dispose() {
    this.totalRefresh.cancel();
    this.relist.cancel();
  }

  /**
   * Swap in new filters and reset the paging and selection; the caller
   * refetches.
   */
  applyFilters(next: StoreFilters) {
    // Loaded rows stay until the refetch replaces them: blanking them would tear
    // the scroller, and an open editor with it, down mid-edit.
    this.slice.set({ filters: next, cursor: null, loading: true, selection: new Set<string>() });
  }

  /** A loaded row, or an item opened from a link while off the list. */
  find(itemId: string): Item | undefined {
    const { items, peeked } = this.slice.value;
    return items.find((i) => i.id === itemId) ?? peeked.find((i) => i.id === itemId);
  }

  /**
   * Keep an item the list does not hold within reach, so a sheet can open it
   * from a link without adding it to a list its filter may not match.
   */
  peek(item: Item) {
    if (this.slice.value.items.some((i) => i.id === item.id)) return;
    const peeked = [item, ...this.slice.value.peeked.filter((i) => i.id !== item.id)].slice(0, PEEKED_MAX);
    this.slice.set({ peeked });
  }

  /** The peeked copy of `item` replaced, or dropped once deleted; false when it is not peeked. */
  private updatePeeked(item: Item, deleted = false): boolean {
    const { peeked } = this.slice.value;
    if (!peeked.some((i) => i.id === item.id)) return false;
    this.slice.set({
      peeked: deleted
        ? peeked.filter((i) => i.id !== item.id)
        : peeked.map((i) => (i.id === item.id ? item : i)),
    });
    return true;
  }

  /** Fold one items event into the loaded rows, the total and the removed-id memory. */
  applyItemsEvent(evt: ItemsEventPayload, item: Item) {
    this.updatePeeked(item, evt.action === 'deleted');
    const items = this.slice.value.items.slice();
    const loadedBefore = items.length;
    let unmatched = false;
    const idx = items.findIndex((x) => x.id === item.id);
    switch (evt.action) {
      case 'created':
      case 'updated':
      case 'moved':
      case 'checked_out':
      case 'checked_in':
      case 'quantity_changed': {
        // A change to a row on a page not yet loaded is not a new row: it
        // arrives with its page, in its place.
        // The client has no matcher for a filter, so under one an unloaded row
        // is not added on a guess: the server is asked for the matches again.
        const filtered = activeFilterCount(this.slice.value.filters) > 0;
        // A create of this store's own shows at once, matching or not, so a
        // save is seen to land.
        if (idx >= 0) items[idx] = item;
        else if (evt.action === 'created' && (!filtered || this.creating > 0)) items.unshift(item);
        else if (this.slice.value.cursor === null) {
          if (filtered) unmatched = true;
          else items.unshift(item);
        }
        this.forgetRemoved(item.id);
        break;
      }
      case 'deleted': {
        if (idx >= 0) items.splice(idx, 1);
        this.noteRemoved(item.id, this.batchDeletes.has(item.id));
        break;
      }
    }
    // Move `total` by what the event did to the loaded list, so the footer
    // agrees at once. That is a guess: the subscription is filtered by location
    // only, so with any filter on the server is asked for the real count.
    const total = this.slice.value.total;
    const delta = items.length - loadedBefore;
    this.slice.set(total !== null && delta !== 0 ? { items, total: Math.max(0, total + delta) } : { items });
    if (unmatched) this.scheduleRelist();
    else if (activeFilterCount(this.slice.value.filters) > 0) this.scheduleTotalRefresh();
  }

  /**
   * Coalesced, so a burst of events asks once. Every match is asked for, as
   * `loadAll` does, because the list held every match when the event came;
   * a first page would drop the rows below it and jump the scroll.
   */
  private scheduleRelist(delayMs = 250) {
    this.relist.schedule(delayMs, () => void this.relistAll().catch(() => undefined));
  }

  private async relistAll(): Promise<void> {
    // Pages still loading answer for themselves.
    if (this.slice.value.cursor !== null) return;
    const { filters } = this.slice.value;
    const current = this.latestList.claim();
    const res = await this.run(() => this.ws.listItems(toWireFilter(filters), filters.sort));
    if (!current()) return;
    this.slice.set({ items: res.items, cursor: null, total: res.total, loading: false });
  }

  /** Coalesced, so a burst of events asks once. */
  private scheduleTotalRefresh(delayMs = 250) {
    this.totalRefresh.schedule(delayMs, () => void this.refreshTotal().catch(() => undefined));
  }

  private async refreshTotal(): Promise<void> {
    const current = this.latestTotal.claim();
    const filters = this.slice.value.filters;
    const asked = JSON.stringify(toWireFilter(filters));
    const total = await this.countMatching(filters);
    // A moved filter is already answered by the `listItems` it triggered.
    if (!current() || total === null) return;
    if (JSON.stringify(toWireFilter(this.slice.value.filters)) !== asked) return;
    this.slice.set({ total });
  }

  async listItems(reset = false): Promise<void> {
    const st = this.slice.value;
    const filter = toWireFilter(st.filters);
    const sort = st.filters.sort;
    const limit = PAGE_LIMIT;
    const cursor = reset ? undefined : st.cursor || undefined;

    // A next page while every match is already on its way would claim the
    // newest answer and drop the whole list; it waits for that list instead.
    // A reset is a new filter or sort, and still wins over it.
    if (!reset && this.loadingAll?.current()) {
      await this.loadingAll.done;
      return;
    }

    const key = JSON.stringify({ op: 'list', filter, sort, limit, cursor });
    if (this.inflight.has(key)) return this.inflight.get(key) as Promise<void>;

    // Newest wins: an answer, or a refusal, for a filter or page the view has
    // since left does not land, whatever order the two arrive in.
    const current = this.latestList.claim();
    const p = this.run(() => this.ws.listItems(filter, sort, limit, cursor))
      .then((res: ListItemsResult) => {
        if (!current()) return;
        const merged = reset ? res.items : mergeUniqueById(this.slice.value.items, res.items);
        this.slice.set({
          items: merged,
          cursor: res.next_cursor,
          total: res.total,
          loading: false,
        });
      })
      .catch((err: unknown) => {
        if (!current()) return;
        this.slice.set({ loading: false });
        this.pushError(err);
      })
      .finally(() => this.inflight.delete(key));

    this.inflight.set(key, p);
    return p;
  }

  /** How many items a filter would match: one row asked for, `total` read off it. */
  async countMatching(filters: StoreFilters): Promise<number | null> {
    try {
      const res = await this.run(() => this.ws.listItems(toWireFilter(filters), filters.sort, 1));
      return res.total;
    } catch {
      return null;
    }
  }

  /** Every item matching a filter; no `limit` makes the backend return them all. */
  async listAllMatching(filter: ItemFilter): Promise<Item[]> {
    const res = await this.run(() => this.ws.listItems(filter));
    return res.items;
  }

  /**
   * Load every match of the current filter into the list in one request: with
   * no `limit` the backend answers every match in order, where paging would
   * cost a round trip, and a full sort on the backend, per page.
   *
   * True when the list now holds every match of the current filter. False when
   * the request failed, or when a filter or sort change superseded it: the rows
   * on screen are then a page of the old view, kept until the refetch lands.
   */
  async loadAll(): Promise<boolean> {
    if (!this.slice.value.cursor) return !this.slice.value.loading;
    const { filters } = this.slice.value;
    // Newest wins, as for a page: a filter changed meanwhile has its own answer.
    const current = this.latestList.claim();
    const done = (async () => {
      try {
        const res = await this.run(() => this.ws.listItems(toWireFilter(filters), filters.sort));
        if (!current()) return false;
        this.slice.set({ items: res.items, cursor: null, total: res.total, loading: false });
        return true;
      } catch (err) {
        if (current()) this.pushError(err);
        return false;
      }
    })();
    const entry = { done, current };
    this.loadingAll = entry;
    try {
      return await done;
    } finally {
      if (this.loadingAll === entry) this.loadingAll = null;
    }
  }

  async prefetchIfNeeded(scrollRatio: number) {
    if (scrollRatio < 0.7) return;
    if (!this.slice.value.cursor) return;
    await this.listItems(false);
  }

  toggleSelected(itemId: string) {
    const next = new Set(this.slice.value.selection);
    if (!next.delete(itemId)) next.add(itemId);
    this.setSelected(next);
  }

  setSelected(itemIds: Iterable<string>) {
    this.slice.set({ selection: new Set(itemIds) });
  }

  clearSelection() {
    if (this.slice.value.selection.size > 0) this.setSelected([]);
  }

  /** The loaded rows only; `loadAllThenSelectAll` is the explicit "all matching". */
  selectAllLoaded() {
    this.setSelected(this.slice.value.items.map((i) => i.id));
  }

  /**
   * Page in every remaining match, then select the lot. Without the whole list
   * the selection is left as the user made it: the rows on screen may belong
   * to a view the user has already left.
   */
  async loadAllThenSelectAll(): Promise<void> {
    if (await this.loadAll()) this.selectAllLoaded();
  }

  /**
   * Show `patch` on the row while the call is in flight, then take the server's
   * copy, or restore the row when refused. A null `patch` means the answer
   * cannot be guessed. `details` lets a conflict banner offer the edit again.
   * True once the server's copy is in the list; a refusal is queued instead.
   */
  private async optimisticWrite(
    itemId: string,
    patch: ((before: Item) => Partial<Item> | ItemUpdate) | null,
    call: () => Promise<Item>,
    details?: { itemId?: string; changes?: ItemUpdate },
  ): Promise<boolean> {
    const before = patch ? this.find(itemId) : undefined;
    if (patch && before) this.applyOptimistic({ ...before, ...patch(before) } as Item);
    try {
      this.applyOptimistic(await this.run(call));
      return true;
    } catch (err) {
      this.pushError(err, details);
      if (before) this.applyOptimistic(before);
      return false;
    }
  }

  async createItem(input: ItemCreate) {
    this.creating += 1;
    try {
      const created = await this.run(() => this.ws.createItem(input));
      // The items event carries this row too, so merge by id.
      this.slice.set({ items: mergeUniqueById(this.slice.value.items, [created]) });
    } catch (err) {
      this.pushError(err);
    } finally {
      this.creating -= 1;
    }
  }

  async updateItem(itemId: string, changes: ItemUpdate, expectedVersion?: number): Promise<boolean> {
    return this.optimisticWrite(
      itemId,
      () => changes,
      () => this.ws.updateItem(itemId, changes, expectedVersion),
      { itemId, changes },
    );
  }

  /** `contents` says what becomes of what the item holds; the backend refuses a box without it. */
  async deleteItem(itemId: string, expectedVersion?: number, contents?: ContentsOnDelete) {
    const before = this.slice.value.items.find((i) => i.id === itemId);
    if (before) this.removeById(itemId);
    try {
      await this.run(() => this.ws.deleteItem(itemId, expectedVersion, contents));
    } catch (err) {
      this.pushError(err);
      if (before) this.applyOptimistic(before);
    }
  }

  async adjustQuantity(itemId: string, delta: number, expectedVersion?: number) {
    await this.optimisticWrite(
      itemId,
      (before) => ({ quantity: before.quantity + delta }),
      () => this.ws.adjustQuantity(itemId, delta, expectedVersion),
    );
  }

  async checkOut(itemId: string, dueDate?: string | null, expectedVersion?: number, note?: string) {
    await this.optimisticWrite(
      itemId,
      // No date named keeps the one the item has. The server writes the note typed or none, also
      // on an item that is already out.
      (before) => ({
        checked_out: true,
        due_date: dueDate ?? before.due_date,
        checkout_note: note || null,
      }),
      () => this.ws.checkOut(itemId, dueDate, expectedVersion, note),
    );
  }

  async markCheckedIn(itemId: string, expectedVersion?: number) {
    await this.optimisticWrite(
      itemId,
      () => ({ checked_out: false, checkout_note: null }),
      () => this.ws.markCheckedIn(itemId, expectedVersion),
    );
  }

  /** Not optimistic: the next occurrence is month arithmetic from the series anchor. */
  async bumpReminder(itemId: string, expectedVersion?: number) {
    await this.optimisticWrite(itemId, null, () => this.ws.bumpReminder(itemId, expectedVersion));
  }

  /**
   * Take the answered item into the list and hand it back, one version on, so
   * the caller's form does not save against a stale version.
   *
   * Attachment calls skip `run`: their failures are shown per file, and an
   * upload's HTTP errors carry no code, so they would read as a lost connection.
   */
  private async applyResult(call: Promise<Item>): Promise<Item> {
    const updated = await call;
    this.applyOptimistic(updated);
    return updated;
  }

  uploadAttachment(
    itemId: string,
    file: File,
    kind: AttachmentKind = 'picture',
    expectedVersion?: number,
  ): Promise<Item> {
    return this.applyResult(this.ws.uploadAttachment(itemId, file, kind, expectedVersion));
  }

  /** Rename one attachment for display, leaving its filename and bytes alone. */
  updateAttachment(
    itemId: string,
    attachmentId: string,
    title: string,
    expectedVersion?: number,
  ): Promise<Item> {
    return this.applyResult(this.ws.updateAttachment(itemId, attachmentId, title, expectedVersion));
  }

  /** Renumber one kind's attachments; the first id named becomes position 0. */
  reorderAttachments(
    itemId: string,
    kind: AttachmentKind,
    attachmentIds: string[],
    expectedVersion?: number,
  ): Promise<Item> {
    return this.applyResult(this.ws.reorderAttachments(itemId, kind, attachmentIds, expectedVersion));
  }

  /** Detach one file; the backend deletes the bytes with it. */
  removeAttachment(itemId: string, attachmentId: string, expectedVersion?: number): Promise<Item> {
    return this.applyResult(this.ws.removeAttachment(itemId, attachmentId, expectedVersion));
  }

  /** Sign one attachment's media path so an `<img>` can load it. */
  signMediaPath(path: string, expires: number): Promise<string> {
    return this.ws.signPath(path, expires);
  }

  /** True once the server's copy is in the list; a refusal is queued instead. */
  async refreshItem(itemId: string): Promise<boolean> {
    try {
      this.applyOptimistic(await this.run(() => this.ws.getItem(itemId)));
      return true;
    } catch (err) {
      this.pushError(err);
      return false;
    }
  }

  applyOptimistic(item: Item) {
    if (!this.slice.value.items.some((x) => x.id === item.id) && this.updatePeeked(item)) return;
    const items = this.slice.value.items.slice();
    const idx = items.findIndex((x) => x.id === item.id);
    if (idx >= 0) items[idx] = item;
    else items.unshift(item);
    // A rolled-back delete puts the row back, so it is no longer gone.
    this.forgetRemoved(item.id);
    this.slice.set({ items });
  }

  /** Drop a row this store deleted: its own delete, or a batch row that succeeded. */
  removeById(itemId: string) {
    const items = this.slice.value.items.filter((x) => x.id !== itemId);
    this.noteRemoved(itemId, true);
    this.slice.set({ items });
  }

  /**
   * Run a batch with its deletes counted as this store's. The backend announces
   * each row before it answers the batch, so their events land while it runs.
   */
  async sendingBatch<T>(deleteIds: readonly string[], send: () => Promise<T>): Promise<T> {
    for (const id of deleteIds) this.batchDeletes.add(id);
    try {
      return await send();
    } finally {
      for (const id of deleteIds) this.batchDeletes.delete(id);
    }
  }

  /**
   * Remember an id the backend no longer has, bounded, and whether this store
   * sent the delete. An open editor must tell a row filtered off the page from
   * an item that is gone, and a delete from here from one made elsewhere; a
   * refetch that stops listing an id is not a removal. The event for a delete
   * sent from here can come after the removal it answers, so it never turns
   * that removal into someone else's.
   */
  private noteRemoved(itemId: string, here: boolean) {
    this.removedIds.set(itemId, here || this.removedIds.get(itemId) === true);
    // A Map iterates in insertion order, so the first entry is the oldest.
    if (this.removedIds.size > REMOVED_ID_MEMORY) {
      this.removedIds.delete(this.removedIds.keys().next().value as string);
    }
  }

  private forgetRemoved(itemId: string) {
    this.removedIds.delete(itemId);
  }

  /** True when this id was removed rather than merely filtered off the page. */
  wasRemoved(itemId: string): boolean {
    return this.removedIds.has(itemId);
  }

  /** True when this id was removed by a delete this store did not send. */
  wasRemovedElsewhere(itemId: string): boolean {
    return this.removedIds.get(itemId) === false;
  }
}

/** Existing rows in place (replaced when incoming has them), then the new ones. */
function mergeUniqueById(existing: Item[], incoming: Item[]): Item[] {
  const byId = new Map(incoming.map((i) => [i.id, i]));
  const known = new Set(existing.map((e) => e.id));
  return existing.map((e) => byId.get(e.id) ?? e).concat(incoming.filter((i) => !known.has(i.id)));
}
