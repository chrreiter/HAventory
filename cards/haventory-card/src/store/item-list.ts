import { Coalesced, Latest } from './scheduling';
import { Slice } from './slice';
import { activeFilterCount, defaultFilters, toWireFilter } from './filters';
import { checkoutsOf, guessCheckout, guessUpdate, withCheckouts } from './item-functions';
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

/** One item's writes on their way. */
interface Unanswered {
  count: number;
  /** Settles once every write so far is answered; null with none. */
  all: Promise<unknown> | null;
  /** The same for the writes that carry a version. */
  versioned: Promise<unknown> | null;
  /** The newest version answered. */
  landed: number;
}

/** The loaded rows and paging, filters and selection, optimistic item writes, and removed ids. */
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
  /** Ids removed since connecting, mapped to whether this store sent the delete (see `noteRemoved`). */
  private readonly removedIds = new Map<string, boolean>();
  /** Deletes this store has sent in a batch that has not answered yet. */
  private readonly batchDeletes = new Set<string>();
  /** Creates sent but unanswered; the `created` event can arrive before the answer. */
  private creating = 0;
  /** Items this store has an unanswered write for; their event arrives before the answer. */
  private readonly writing = new Map<string, Unanswered>();
  /** The deferred work: every one of these is cancelled by `dispose`. */
  private readonly totalRefresh = new Coalesced();
  private readonly relist = new Coalesced();
  private readonly refill = new Coalesced();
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
    this.refill.cancel();
  }

  /** Swap in new filters and reset paging and selection; the caller refetches. */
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

  /** Hold an item the list lacks, so a sheet can open it without adding it to a filtered list. */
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
        // A change to a row on an unloaded page is not a new row. Under a filter the client cannot match, so it
        // refetches.
        const filtered = activeFilterCount(this.slice.value.filters) > 0;
        // A create of this store's own shows at once, matching or not, so a
        // save is seen to land. So does its edit of a listed row; a batch's or another client's
        // may have moved the row out of the filter.
        if (idx >= 0) {
          items[idx] = item;
          unmatched = filtered && this.slice.value.cursor === null && !this.writing.has(item.id);
        } else if (evt.action === 'created' && (!filtered || this.creating > 0)) items.unshift(item);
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
    // Adjust `total` by what the event did, a guess; with any filter on the server is asked for the real count.
    const total = this.slice.value.total;
    const delta = items.length - loadedBefore;
    this.slice.set(total !== null && delta !== 0 ? { items, total: Math.max(0, total + delta) } : { items });
    if (evt.action === 'deleted') this.scheduleRefill();
    if (unmatched) this.scheduleRelist();
    else if (activeFilterCount(this.slice.value.filters) > 0) this.scheduleTotalRefresh();
  }

  /**
   * Coalesced. Every match is fetched, as `loadAll` does, since a first page would drop rows and jump the
   * scroll.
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
    const { items, selection, peeked } = this.slice.value;
    const listed = new Set(res.items.map((i) => i.id));
    const dropped = items.filter((i) => !listed.has(i.id));
    this.slice.set({
      items: res.items,
      cursor: null,
      total: res.total,
      loading: false,
      // A sheet open on a dropped row stays up; a selection never holds a row nobody can see.
      peeked: [...dropped, ...peeked.filter((i) => !listed.has(i.id))].slice(0, PEEKED_MAX),
      selection: dropped.some((i) => selection.has(i.id))
        ? new Set([...selection].filter((id) => listed.has(id)))
        : selection,
    });
  }

  /**
   * After a delete: fewer rows than a page may leave nothing to scroll, and scrolling is what loads the next one.
   * An emptied list counts as loading until then. Coalesced, so a batch asks once.
   */
  private scheduleRefill(delayMs = 250) {
    const { items, cursor } = this.slice.value;
    if (cursor === null || items.length >= PAGE_LIMIT) return;
    if (items.length === 0) this.slice.set({ loading: true });
    this.refill.schedule(delayMs, () => void this.prefetchIfNeeded(1));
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

  /**
   * Fetch the first page (`reset`) or the next one. A refusal is reported unless `alongside`, the reads sent
   * with it, is refused too: the backend is away then, and the list stays loading until it is back.
   */
  async listItems(reset = false, alongside?: Promise<unknown>): Promise<void> {
    const st = this.slice.value;
    const filter = toWireFilter(st.filters);
    const sort = st.filters.sort;
    const limit = PAGE_LIMIT;
    const cursor = reset ? undefined : st.cursor || undefined;

    // A next page while every match is already loading would drop the list, so it waits; a reset still wins.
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
      .catch(async (err: unknown) => {
        const backendAway = await alongside?.then(
          () => false,
          () => true,
        );
        if (backendAway || !current()) return;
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
   * Load every match in one request (no `limit`), avoiding a round trip and backend sort per page.
   *
   * True when the list now holds every match; false on failure or when a filter change superseded it.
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

  /** Page in every match, then select all; without the whole list the selection is left alone. */
  async loadAllThenSelectAll(): Promise<void> {
    if (await this.loadAll()) this.selectAllLoaded();
  }

  /**
   * Show `patch` while the call runs, then take the server's copy or restore on refusal (null `patch`: no
   * guess). `details` lets a conflict banner offer the edit again. True once the server copy is in.
   */
  private async optimisticWrite(
    itemId: string,
    patch: ((before: Item) => Partial<Item>) | null,
    expectedVersion: number | undefined,
    call: (expectedVersion?: number) => Promise<Item>,
    details?: { itemId?: string; changes?: ItemUpdate },
  ): Promise<boolean> {
    let before: Item | undefined;
    const guess = () => {
      before = patch ? this.find(itemId) : undefined;
      if (patch && before) this.applyOptimistic({ ...before, ...patch(before) });
    };
    guess();
    try {
      // An answer that was waited for has replaced the guess.
      await this.whileWriting(itemId, expectedVersion, (version) => this.run(() => call(version)), guess);
      return true;
    } catch (err) {
      this.pushError(err, details);
      if (before) this.restore(before);
      return false;
    }
  }

  /** Put back what a refused write guessed over, unless a newer copy has come in since. */
  private restore(before: Item) {
    const now = this.find(before.id);
    if (!now || now.version <= before.version) this.applyOptimistic(before);
  }

  /**
   * Send a write and take its answer into the list. One that carries a version waits for this store's own writes
   * ahead of it, and expects the version they led to: they are not somebody else's change.
   */
  private async whileWriting(
    itemId: string,
    expectedVersion: number | undefined,
    send: (expectedVersion?: number) => Promise<Item>,
    onWaited?: () => void,
  ): Promise<Item> {
    const lane = this.writing.get(itemId) ?? { count: 0, all: null, versioned: null, landed: 0 };
    this.writing.set(itemId, lane);
    const ahead = lane.count;
    const turn = expectedVersion === undefined ? lane.versioned : lane.all;
    lane.count += 1;
    const write = async () => {
      try {
        if (turn) {
          await turn;
          onWaited?.();
        }
        // Each write moves the version by one, so anything beyond that is another client's.
        const own =
          expectedVersion !== undefined &&
          lane.landed > expectedVersion &&
          lane.landed <= expectedVersion + ahead;
        const answer = await send(own ? lane.landed : expectedVersion);
        lane.landed = Math.max(lane.landed, answer.version);
        this.applyOptimistic(answer);
        return answer;
      } finally {
        lane.count -= 1;
        if (lane.count === 0) this.writing.delete(itemId);
      }
    };
    const answered = write();
    const settled = answered.catch(() => undefined);
    lane.all = Promise.all([lane.all, settled]);
    if (expectedVersion !== undefined) lane.versioned = settled;
    return answered;
  }

  /** True once the item is saved; a refusal is queued instead. */
  async createItem(input: ItemCreate): Promise<boolean> {
    this.creating += 1;
    try {
      const created = await this.run(() => this.ws.createItem(input));
      // The items event carries this row too, so merge by id.
      this.slice.set({ items: mergeUniqueById(this.slice.value.items, [created]) });
      return true;
    } catch (err) {
      this.pushError(err);
      return false;
    } finally {
      this.creating -= 1;
    }
  }

  /** True once the server's copy is in the list; a refusal is queued instead. */
  async updateItem(itemId: string, changes: ItemUpdate, expectedVersion?: number): Promise<boolean> {
    return this.optimisticWrite(
      itemId,
      (before) => guessUpdate(before, changes),
      expectedVersion,
      (version) => this.ws.updateItem(itemId, changes, version),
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
      if (before) this.restore(before);
    }
  }

  async adjustQuantity(itemId: string, delta: number, expectedVersion?: number) {
    await this.optimisticWrite(
      itemId,
      (before) => ({ quantity: before.quantity + delta }),
      expectedVersion,
      (version) => this.ws.adjustQuantity(itemId, delta, version),
    );
  }

  async checkOut(
    itemId: string,
    dueDate?: string | null,
    expectedVersion?: number,
    note?: string,
    quantity?: number,
  ) {
    await this.optimisticWrite(
      itemId,
      (before) => guessCheckout(before, { quantity, due_date: dueDate ?? null, note: note || null }),
      expectedVersion,
      (version) => this.ws.checkOut(itemId, dueDate, version, note, quantity),
    );
  }

  /** One check-out, or all of them with no `checkoutId`. */
  async markCheckedIn(itemId: string, expectedVersion?: number, checkoutId?: string) {
    await this.optimisticWrite(
      itemId,
      (before) =>
        withCheckouts(checkoutId === undefined ? [] : checkoutsOf(before).filter((c) => c.id !== checkoutId)),
      expectedVersion,
      (version) => this.ws.markCheckedIn(itemId, version, checkoutId),
    );
  }

  /** Not optimistic: the next occurrence is month arithmetic from the series anchor. */
  async bumpReminder(itemId: string, expectedVersion?: number, reminderId?: string): Promise<boolean> {
    return this.optimisticWrite(itemId, null, expectedVersion, (version) =>
      this.ws.bumpReminder(itemId, version, reminderId),
    );
  }

  /**
   * The attachment calls return the item, so the form saves against the new version. They skip `run`: failures
   * show per file, and upload HTTP errors carry no code.
   */
  uploadAttachment(
    itemId: string,
    file: File,
    kind: AttachmentKind = 'picture',
    expectedVersion?: number,
  ): Promise<Item> {
    return this.whileWriting(itemId, expectedVersion, (version) =>
      this.ws.uploadAttachment(itemId, file, kind, version),
    );
  }

  /** Rename one attachment for display, leaving its filename and bytes alone. */
  updateAttachment(
    itemId: string,
    attachmentId: string,
    title: string,
    expectedVersion?: number,
  ): Promise<Item> {
    return this.whileWriting(itemId, expectedVersion, (version) =>
      this.ws.updateAttachment(itemId, attachmentId, title, version),
    );
  }

  /** Renumber one kind's attachments; the first id named becomes position 0. */
  reorderAttachments(
    itemId: string,
    kind: AttachmentKind,
    attachmentIds: string[],
    expectedVersion?: number,
  ): Promise<Item> {
    return this.whileWriting(itemId, expectedVersion, (version) =>
      this.ws.reorderAttachments(itemId, kind, attachmentIds, version),
    );
  }

  /** Detach one file; the backend deletes the bytes with it. */
  removeAttachment(itemId: string, attachmentId: string, expectedVersion?: number): Promise<Item> {
    return this.whileWriting(itemId, expectedVersion, (version) =>
      this.ws.removeAttachment(itemId, attachmentId, version),
    );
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
    this.scheduleRefill();
  }

  /** Run a batch with its deletes counted as this store's; their events land while it runs. */
  async sendingBatch<T>(deleteIds: readonly string[], send: () => Promise<T>): Promise<T> {
    for (const id of deleteIds) this.batchDeletes.add(id);
    try {
      return await send();
    } finally {
      for (const id of deleteIds) this.batchDeletes.delete(id);
    }
  }

  /**
   * Remember a removed id (bounded) and whether this store sent the delete, so an editor can tell a
   * filtered-off row from a deleted item, and its own delete from another's. A refetch dropping an id is not a
   * removal.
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
