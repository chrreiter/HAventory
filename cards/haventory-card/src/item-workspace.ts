import { AREAS_NOT_LOADED } from './ui/area';
import { html } from 'lit';
import { keyed } from 'lit/directives/keyed.js';
import { createRef, ref } from 'lit/directives/ref.js';
import type { ReactiveController, ReactiveControllerHost, TemplateResult } from 'lit';
import { t } from './i18n';
import {
  isRecoverableConflict,
  renderDegradedBanners,
  renderErrorBanner,
  renderErrorBanners,
} from './ui/banners';
import type { BannerHooks } from './ui/banners';
import { endClickSeries } from './ui/after-press';
import { focusStranded } from './ui/dialog-focus';
import { editorErrorText } from './ui/editor-error';
import { HostState } from './ui/host-state';
import { icon, ICON_SIZE } from './ui/icons';
import { TRANSPORT_ERROR_CODE } from './store/error-queue';
import type { ConfirmDiscard } from './ui/discard';
import { LeaveGuard } from './ui/leave-guard';
import type { MediaBindings } from './ui/media';
import type { RelationBindings } from './ui/relations';
import { containerPick } from './ui/item-form';
import type { ContainerPick } from './ui/item-form';
import { checkoutsOf, inspectionsOf, quantityLeft, remindersOf } from './store/item-functions';
import { formatDate } from './ui/relative-time';
import type { Store } from './store/store';
import type { CreateLocation, ErrorEntry, Item, ItemUpdate, StoreState } from './store/types';
import type { HVBanner } from './components/hv-banner';
import type { EditorActions, HVDetailSheet } from './components/hv-detail-sheet';
import type { HVItemEditor } from './components/hv-item-editor';
import type { CheckinDetail, HvEvent, HvEventName, MarkDoneDetail, RowEventDetail } from './events';
import './components/hv-banner';
import './components/hv-bottom-sheet';
import './components/hv-checkout-popover';
import './components/hv-detail-sheet';
import './components/hv-item-editor';

interface SurfaceOptions {
  /** The per-surface `data-testid`; the browser harnesses locate these. */
  testid: string;
  mobile: boolean;
}

export type { RowEventDetail } from './events';

/** The ways a host differs; everything else in this workspace is identical. */
export interface WorkspaceHooks {
  /** The host's discard question; `null` leaves a form without one. */
  confirmDiscard: () => ConfirmDiscard | null;
  /** The open form, in whichever shadow root this host renders it. */
  editor: () => HVItemEditor | null;
  /** A row was tapped or entered; on a phone the card opens the read sheet. */
  openItem: (itemId: string) => void;
  /** The row menu's Edit entry. */
  editItem: (itemId: string) => void;
  /** Read everything again, from a banner. */
  refresh: () => void;
  /** A delete was asked for, from a row menu, the open form or the read sheet. */
  requestDelete: (detail: { itemId: string; name?: string }) => void;
  /** Whether this host opens items and the create form in sheets, which it does where it lays out for a phone. */
  drawsSheet: () => boolean;
  /** Focus what the closed form was opened from: its row, or the add button for `'new'`. */
  focusOpener: (from: string | 'new') => void;
  /** Focus the row of the item the read sheet showed, once it has closed and focus went with it. */
  focusSheetRow?: (itemId: string) => void;
}

type CheckoutStep = {
  itemId: string;
  mode: 'check-out' | 'set-due-date' | 'check-in';
  anchor: DOMRect | null;
};

/** An entry marked done, and the write that takes it back; `landed` once the store has answered. */
interface DoneEntry extends MarkDoneDetail {
  undo: ItemUpdate;
  landed: boolean;
}

/** What the workspace shows; changed only through `HostState.set`, which renders. */
interface WorkspaceState {
  /** Row expanded into the editor, or `'new'` for the create form. */
  editing: string | 'new' | null;
  /** The create form opened in the add sheet, where it stays: moving it on a rotation would drop its typing. */
  addInSheet: boolean;
  /** The location the create form files its item in, when it was opened from one. */
  newLocationId: string | null;
  /** The area it files its item in directly, when it was opened from an area. */
  newAreaId: string | null;
  /** The container it files its item in, when it was opened from one. */
  newContainer: ContainerPick | null;
  editorBusy: boolean;
  /** A refused save, said inside the form only: a tall form can scroll the banners out of sight. */
  editorError: string | null;
  /**
   * Why a form or read sheet just closed: another member's delete took its item. `unsaved` if it held typing,
   * `clean` otherwise; cleared on dismiss or the next open/close.
   */
  deletedElsewhere: 'unsaved' | 'clean' | null;
  /** The last copy of the row being edited, so a refetch dropping it does not wipe the typing. */
  pinnedItem: Item | null;
  /** Item shown in the read sheet, which is the phone's read surface. */
  detailItemId: string | null;
  /** The item the sheet came from by a link, which its back button returns to. */
  detailBack: { id: string; name: string } | null;
  /** What was marked done in the read sheet, until it closes, moves on or the note is dismissed. */
  done: DoneEntry | null;
  /** Item whose check-out, due-date or check-in step is open, with where to anchor it. */
  checkout: CheckoutStep | null;
  /** Per item, how often `showLatest` restarted its form; part of the form's key. */
  formResets: Readonly<Record<string, number>>;
}

/**
 * Everything both card shells do to one item: the edit form, saving, the phone read sheet and the check-out
 * step. Shared like `HostSurfaces` so the two cannot drift.
 */
export class ItemWorkspace implements ReactiveController {
  private readonly ui: HostState<WorkspaceState>;
  private readonly host: ReactiveControllerHost & EventTarget;
  private readonly getStore: () => Store | undefined;
  private readonly hooks: WorkspaceHooks;
  private storeUnsub?: () => void;
  private subscribedTo?: Store;
  private mediaFor?: Store;
  private mediaBindings: MediaBindings | null = null;
  private relationsFor?: Store;
  private relationBindings: RelationBindings | null = null;
  /** The read sheet, whose open form's typing a host cannot see into. */
  private readonly sheet = createRef<HVDetailSheet>();
  private readonly notice = createRef<HVBanner>();
  /** Set when a notice is raised, so the update that draws it brings it into view. */
  private noticeRaised = false;
  /** The form drawn by the last update, to see one close. */
  private lastEditing: string | 'new' | null = null;
  /** The item the read sheet showed at the last update. */
  private lastDetail: string | null = null;

  constructor(
    host: ReactiveControllerHost & EventTarget,
    getStore: () => Store | undefined,
    hooks: WorkspaceHooks,
  ) {
    this.host = host;
    this.getStore = getStore;
    this.hooks = hooks;
    this.ui = new HostState<WorkspaceState>(host, {
      editing: null,
      addInSheet: false,
      newLocationId: null,
      newAreaId: null,
      newContainer: null,
      editorBusy: false,
      editorError: null,
      deletedElsewhere: null,
      pinnedItem: null,
      detailItemId: null,
      detailBack: null,
      done: null,
      checkout: null,
      formResets: {},
    });
    host.addController(this);
    new LeaveGuard(host, () => this.dirty, hooks.confirmDiscard);
  }

  /** Whether an open form, in the row or in the read sheet, holds typing that is not saved. */
  private get dirty(): boolean {
    return Boolean(this.hooks.editor()?.dirty || this.sheet.value?.dirty);
  }

  /** Row expanded into the editor, or `'new'` for the create form. */
  get editing(): string | 'new' | null {
    return this.ui.value.editing;
  }

  /** The same, for a host's own inline form: null while the form is in the add sheet. */
  get editingInline(): string | 'new' | null {
    return this.ui.value.addInSheet ? null : this.editing;
  }

  get editorBusy(): boolean {
    return this.ui.value.editorBusy;
  }

  /** A refused save, shown inside the form. */
  get editorError(): string | null {
    return this.ui.value.editorError;
  }

  /** The last copy of the row being edited, kept while a refetch drops it. */
  get pinnedItem(): Item | null {
    return this.ui.value.pinnedItem;
  }

  /** The `showLatest` counts; a new object on every bump. */
  get formResets(): Readonly<Record<string, number>> {
    return this.ui.value.formResets;
  }

  hostConnected(): void {
    this.subscribe();
  }

  hostDisconnected(): void {
    this.storeUnsub?.();
    this.storeUnsub = undefined;
    this.subscribedTo = undefined;
  }

  /** A store handed in after the first render still has to be watched. */
  hostUpdate(): void {
    this.subscribe();
  }

  /** A notice raised in this update is on the page now, though the banners may have scrolled away. */
  hostUpdated(): void {
    const closed = this.editing === null ? this.lastEditing : null;
    this.lastEditing = this.editing;
    if (closed !== null) {
      endClickSeries();
      // A frame later the form and a discard dialog over it are gone, and whether focus went with them shows.
      requestAnimationFrame(() => {
        if (this.editing === null && focusStranded()) this.hooks.focusOpener(closed);
      });
    }
    const { detailItemId } = this.ui.value;
    const left = detailItemId === null ? this.lastDetail : null;
    this.lastDetail = detailItemId;
    if (left !== null) {
      requestAnimationFrame(() => {
        const open = this.editing ?? this.ui.value.detailItemId;
        if (open === null && focusStranded()) this.hooks.focusSheetRow?.(left);
      });
    }
    if (!this.noticeRaised) return;
    this.noticeRaised = false;
    // Optional: a test DOM without layout has no scrollIntoView.
    this.notice.value?.scrollIntoView?.({ block: 'nearest' });
  }

  /** The `store` object is stable, so a property binding never re-renders the host. */
  private subscribe(): void {
    const store = this.getStore();
    if (!store || store === this.subscribedTo) return;
    this.storeUnsub?.();
    this.subscribedTo = store;
    this.storeUnsub = store.state.onChange(() => this.host.requestUpdate());
  }

  private get st(): StoreState | null {
    return this.getStore()?.state.value ?? null;
  }

  /** A listed item, or one the sheet opened from a link while the list does not hold it. */
  private itemById(itemId: string | null | undefined): Item | undefined {
    if (!itemId) return undefined;
    return this.getStore()?.list.find(itemId);
  }

  /** The relation lookups, built once per store like `media`. */
  get relations(): RelationBindings | null {
    const store = this.getStore();
    if (!store) return null;
    if (this.relationsFor !== store) {
      this.relationsFor = store;
      this.relationBindings = {
        search: (q) => store.searchItems(q),
        related: (itemId) => store.list.listAllMatching({ related_to: itemId }),
        contents: (itemId) => store.list.listAllMatching({ container_id: itemId }),
        get: (itemId) => store.peekItem(itemId),
        onItemEvent: (cb) => store.onItemEvent(cb),
      };
    }
    return this.relationBindings;
  }

  /** Picture access, built once per store: a fresh object would re-render every row. */
  get media(): MediaBindings | null {
    const store = this.getStore();
    if (!store) return null;
    if (this.mediaFor !== store) {
      this.mediaFor = store;
      this.mediaBindings = {
        sign: (path, expires) => store.list.signMediaPath(path, expires),
        upload: (itemId, file, kind) => store.list.uploadAttachment(itemId, file, kind),
        remove: (itemId, attachmentId) => store.list.removeAttachment(itemId, attachmentId),
        retitle: (itemId, attachmentId, title) => store.list.updateAttachment(itemId, attachmentId, title),
        reorder: (itemId, kind, attachmentIds) => store.list.reorderAttachments(itemId, kind, attachmentIds),
      };
    }
    return this.mediaBindings;
  }

  /** The item the open form edits — the listed row, or the pinned copy of it. */
  get editorItem(): Item | null {
    const id = this.editing;
    if (id === null || id === 'new') return null;
    return this.itemById(id) ?? (this.pinnedItem?.id === id ? this.pinnedItem : null);
  }

  /**
   * Keep the edited row, and close surfaces on an item the store says was removed (not just filtered off). Runs
   * before the render drops the form, so it can still report typing.
   */
  syncPinnedItem(): void {
    const { detailItemId } = this.ui.value;
    if (detailItemId !== null && this.getStore()?.list.wasRemoved(detailItemId)) {
      this.noteClosedByDelete(detailItemId, this.sheet.value?.dirty ?? false);
      this.ui.set({ detailItemId: null });
    }
    const editing = this.editing;
    if (editing === null || editing === 'new') {
      this.ui.set({ pinnedItem: null });
      return;
    }
    if (this.getStore()?.list.wasRemoved(editing)) {
      this.noteClosedByDelete(editing, this.hooks.editor()?.dirty ?? false);
      this.ui.set({ pinnedItem: null, editing: null, editorError: null });
      return;
    }
    const listed = this.itemById(editing);
    if (listed) this.ui.set({ pinnedItem: listed });
  }

  /** A surface is closing because `itemId` is gone; only a delete made elsewhere is announced. */
  private noteClosedByDelete(itemId: string, unsaved: boolean): void {
    if (!this.getStore()?.list.wasRemovedElsewhere(itemId)) return;
    // The sheet and the inline form can both close in one pass; typing in either counts.
    const typed = unsaved || this.ui.value.deletedElsewhere === 'unsaved';
    this.ui.set({ deletedElsewhere: typed ? 'unsaved' : 'clean' });
    this.noticeRaised = true;
  }

  /**
   * Open a form, closing any other; one row edits at a time. `newLocationId` / `newAreaId` file a new item
   * there.
   */
  startEdit(
    next: string | 'new' | null,
    newLocationId: string | null = null,
    newAreaId: string | null = null,
    newContainer: ContainerPick | null = null,
  ): void {
    const { ui } = this;
    if (
      this.editing === next &&
      (next !== 'new' ||
        (ui.value.newLocationId === newLocationId &&
          ui.value.newAreaId === newAreaId &&
          ui.value.newContainer?.id === newContainer?.id))
    ) {
      return;
    }
    this.leave(() => this.setEditing(next, newLocationId, newAreaId, newContainer));
  }

  /** Leave the open form for `go`, asking first if there is typing to lose. */
  leave(go: () => void): void {
    const ask = this.hooks.confirmDiscard();
    if (ask && this.editing !== null && this.hooks.editor()?.dirty) {
      ask(go);
      return;
    }
    go();
  }

  /** Show `next` in the form, dropping what the last save said and the last delete notice. */
  setEditing(
    next: string | 'new' | null,
    newLocationId: string | null = null,
    newAreaId: string | null = null,
    newContainer: ContainerPick | null = null,
  ): void {
    this.ui.set({
      editing: next,
      addInSheet: next === 'new' && this.hooks.drawsSheet(),
      newLocationId: next === 'new' ? newLocationId : null,
      newAreaId: next === 'new' ? newAreaId : null,
      newContainer: next === 'new' ? newContainer : null,
      editorError: null,
      deletedElsewhere: null,
    });
  }

  openDetail(itemId: string): void {
    this.ui.set({ detailItemId: itemId, detailBack: null, done: null, deletedElsewhere: null });
  }

  closeDetail(): void {
    this.ui.set({
      detailItemId: null,
      detailBack: null,
      done: null,
      editorError: null,
      deletedElsewhere: null,
    });
  }

  /**
   * Show an item reached by a link or container, fetching it if the list lacks it. In the read sheet it
   * replaces the sheet with one step back.
   */
  async openRelated(itemId: string): Promise<void> {
    const store = this.getStore();
    const target = await store?.peekItem(itemId);
    if (!target) return;
    const { detailItemId } = this.ui.value;
    const from = detailItemId ? this.itemById(detailItemId) : undefined;
    if (from) {
      this.ui.set({ detailItemId: target.id, detailBack: { id: from.id, name: from.name } });
      return;
    }
    this.hooks.openItem(target.id);
  }

  /** The sheet's back button: the item it came from, with no further step back. */
  private backFromRelated(): void {
    const back = this.ui.value.detailBack;
    if (back) this.ui.set({ detailItemId: back.id, detailBack: null });
  }

  /** A new item filed inside `boxId`, from the box's own sheet. */
  startCreateInside(boxId: string): void {
    const box = this.itemById(boxId);
    if (!box) return;
    if (this.ui.value.detailItemId !== null) this.closeDetail();
    this.startEdit('new', null, null, containerPick(box));
  }

  /**
   * "View latest" loaded the server's copy of `itemId`: a form on it restarts from that copy; forms on other
   * items keep their state.
   */
  private showLatest(itemId: string): void {
    const { editing, detailItemId, formResets } = this.ui.value;
    if (editing !== itemId && detailItemId !== itemId) return;
    this.ui.set({
      formResets: { ...formResets, [itemId]: (formResets[itemId] ?? 0) + 1 },
      editorError: null,
    });
  }

  /**
   * The refusal on `itemId` is dismissed, or "Re-apply" saved its changes: a form on it keeps its typing and
   * drops the message.
   */
  private refusalSettled(itemId: string): void {
    const { editing, detailItemId } = this.ui.value;
    if (editing !== itemId && detailItemId !== itemId) return;
    this.ui.set({ editorError: null });
  }

  /** How often `showLatest` started `itemId`'s form over; the form is keyed on it. */
  private formGeneration(itemId: string): number {
    return this.ui.value.formResets[itemId] ?? 0;
  }

  /** A confirmed delete: close whatever still points at the item. */
  forgetItem(itemId: string): void {
    const { editing, detailItemId } = this.ui.value;
    this.ui.set({
      editing: editing === itemId ? null : editing,
      detailItemId: detailItemId === itemId ? null : detailItemId,
    });
  }

  /** A location made from the editor's picker, where the picker put it. */
  readonly createLocationForEditor: CreateLocation = (name, parentId, areaId) => {
    const store = this.getStore();
    if (!store) return Promise.reject(new Error(t('hv.card.notConnected')));
    return store.reference.createLocation(name, parentId, parentId === null ? areaId : null);
  };

  readonly onEditorSave = async (e: HvEvent<'hv-item-editor', 'save'>): Promise<void> => {
    // Ctrl+Enter reaches here while a save runs; a second create would make a second item.
    if (this.editorBusy) return;
    const detail = e.detail;
    const store = this.getStore();
    this.ui.set({ editorBusy: true, editorError: null });
    // This save answers what the last one left in the form.
    for (const entry of this.conflictsOn(detail.itemId ?? null)) store?.errors.dismiss(entry.id);
    const before = new Set(this.st?.errorQueue.map((entry) => entry.id));
    let landed: boolean | undefined;
    try {
      if (detail.itemId && detail.changes) {
        landed = await store?.list.updateItem(detail.itemId, detail.changes, detail.expectedVersion);
      } else if (detail.create) {
        landed = await store?.list.createItem(detail.create);
      }
    } finally {
      this.ui.set({ editorBusy: false });
    }
    if (landed !== false) {
      this.ui.set({ editing: null, addInSheet: false });
      return;
    }
    // `busy` and the message settle in one run, since the read sheet reads `busy` falling with no message as a
    // landed save.
    const queue = this.st?.errorQueue ?? [];
    const refusal = queue.filter((entry) => !before.has(entry.id)).pop();
    // During an outage the queue keeps the entry it has instead of adding one.
    const said = refusal ?? queue.find((entry) => entry.code === TRANSPORT_ERROR_CODE);
    this.ui.set({ editorError: said ? editorErrorText(said) : t('hv.store.unknownError') });
    if (refusal && !isRecoverableConflict(refusal)) store?.errors.dismiss(refusal.id);
  };

  /** What a row's ⋮ entry means, the same wherever it was reached. */
  private onRowAction(item: Item, detail: RowEventDetail): void {
    switch (detail.action) {
      case 'check-out':
      case 'set-due-date':
        this.ui.set({ checkout: { itemId: item.id, mode: detail.action, anchor: detail.anchor ?? null } });
        break;
      case 'check-in':
        this.checkItemIn(item, detail);
        break;
      case 'edit':
        this.hooks.editItem(item.id);
        break;
      case 'delete':
        this.hooks.requestDelete({ itemId: item.id, name: item.name });
        break;
    }
  }

  /** Take an item's only check-out back in; with several, ask which. */
  private checkItemIn(item: Item, { anchor }: RowEventDetail): void {
    if (checkoutsOf(item).length > 1) {
      this.ui.set({ checkout: { itemId: item.id, mode: 'check-in', anchor: anchor ?? null } });
    } else {
      void this.getStore()?.list.markCheckedIn(item.id, item.version);
    }
  }

  private onCheckIn({ itemId, checkoutId }: CheckinDetail): void {
    const item = this.itemById(itemId);
    if (item) void this.getStore()?.list.markCheckedIn(item.id, item.version, checkoutId);
  }

  /** Move a series to its next date; a single date is done with and goes. */
  private async onMarkDone({ itemId, kind, entryId }: MarkDoneDetail): Promise<void> {
    const item = this.itemById(itemId);
    const store = this.getStore();
    if (!item || !store) return;
    // A second tap before the button is redrawn as taken.
    const last = this.ui.value.done;
    if (last?.itemId === itemId && (!last.landed || last.entryId === entryId)) return;
    const reminders = remindersOf(item);
    const inspections = inspectionsOf(item);
    const undo = kind === 'reminder' ? { reminders: [...reminders] } : { inspections: [...inspections] };
    const done: DoneEntry = { itemId, kind, entryId, undo, landed: false };
    this.ui.set({ done });
    const repeats = kind === 'reminder' && reminders.some((r) => r.id === entryId && r.interval);
    const without = <E extends { id: string }>(entries: readonly E[]) =>
      entries.filter((e) => e.id !== entryId);
    const landed = repeats
      ? await store.list.bumpReminder(item.id, item.version, entryId)
      : await store.list.updateItem(
          item.id,
          kind === 'reminder' ? { reminders: without(reminders) } : { inspections: without(inspections) },
          item.version,
        );
    if (this.ui.value.done === done) this.ui.set({ done: landed ? { ...done, landed } : null });
  }

  /** Write the list back as it was before the entry was marked done. */
  private undoDone({ itemId, undo }: DoneEntry): void {
    const item = this.itemById(itemId);
    this.ui.set({ done: null });
    if (item) void this.getStore()?.list.updateItem(item.id, undo, item.version);
  }

  /** Everything a row or the read sheet can raise about one item: bind it to each of the row events. */
  readonly onRowEvent = (e: CustomEvent<RowEventDetail>): void => {
    const { detail } = e;
    const item = this.itemById(detail.itemId);
    if (!item) return;
    const store = this.getStore();
    switch (e.type as HvEventName<'hv-list-row'>) {
      case 'increment':
        void store?.list.adjustQuantity(item.id, +1);
        break;
      case 'decrement':
        // What is out still counts, so only what is left in can go.
        if (item.checked_out ? quantityLeft(item) > 0 : item.quantity > 0) {
          void store?.list.adjustQuantity(item.id, -1);
        }
        break;
      case 'check-in':
        this.checkItemIn(item, detail);
        break;
      case 'request-delete':
        this.hooks.requestDelete({ itemId: item.id });
        break;
      case 'row-action':
        this.onRowAction(item, detail);
        break;
      case 'edit':
      case 'open-item':
        this.hooks.openItem(item.id);
        break;
    }
  };

  /**
   * The form for `item`, or the create form for null: the same in a row, the add sheet and the read sheet. Keyed by
   * item id and `showLatest` count (or, for a create, its location), so each change is a new form.
   */
  private form(
    item: Item | null,
    opts: SurfaceOptions & { noHeader?: boolean },
    on: EditorActions,
    conflictBanners: unknown = null,
  ): unknown {
    const st = this.st;
    const newLocationId = item ? null : this.ui.value.newLocationId;
    const newAreaId = item ? null : this.ui.value.newAreaId;
    const newContainer = item ? null : this.ui.value.newContainer;
    return keyed(
      item
        ? `${item.id}:${this.formGeneration(item.id)}`
        : `new:${newLocationId ?? ''}:${newAreaId ?? ''}:${newContainer?.id ?? ''}`,
      html`<hv-item-editor
      .statuses=${st?.statuses ?? null}
      data-testid=${opts.testid}
      .areas=${st?.areasCache ?? AREAS_NOT_LOADED}
      .media=${this.media}
      .mediaConfig=${st?.mediaConfig ?? null}
      ?noHeader=${opts.noHeader ?? false}
      .item=${item}
      .newLocationId=${newLocationId}
      .newAreaId=${newAreaId}
      .newContainer=${newContainer}
      .relations=${this.relations}
      .locations=${st?.locationsFlatCache ?? null}
      .locationTree=${st?.locationTreeCache ?? []}
      .areaItemCounts=${st?.areaItemCountsCache ?? []}
      .categorySuggestions=${(st?.distinctValuesCache?.categories ?? []).map((c) => c.value)}
      .tagSuggestions=${(st?.distinctValuesCache?.tags ?? []).map((tag) => tag.value)}
      .customFieldKeys=${st?.distinctValuesCache?.custom_field_keys ?? []}
      .createLocation=${this.createLocationForEditor}
      .confirmDiscard=${this.hooks.confirmDiscard()}
      ?mobile=${opts.mobile}
      ?soleView=${!opts.mobile}
      .busy=${this.editorBusy}
      .errorMessage=${this.conflictsOn(item?.id ?? null).length ? null : this.editorError}
      @save=${this.onEditorSave}
      @delete-item=${on.deleteItem}
      @open-related=${(e: HvEvent<'hv-item-editor', 'open-related'>) => void this.openRelated(e.detail.itemId)}
      @put-inside=${(e: HvEvent<'hv-item-editor', 'put-inside'>) => this.onPutInside(e.detail.itemId, e.detail.other)}
      @add-inside=${(e: HvEvent<'hv-item-editor', 'add-inside'>) => this.startCreateInside(e.detail.itemId)}
      @cancel=${on.cancel}
    >
      ${conflictBanners}
    </hv-item-editor>`,
    );
  }

  /** The edit form; `noHeader` for the phone add sheet. Conflicts about its item go beside Save. */
  renderEditor(opts: SurfaceOptions & { noHeader?: boolean }): unknown {
    const item = this.editorItem;
    const conflicts = this.conflictsOn(item?.id ?? null);
    return this.form(
      item,
      opts,
      {
        cancel: () => this.setEditing(null),
        deleteItem: (e) => this.hooks.requestDelete(e.detail),
      },
      conflicts.length
        ? html`<div slot="conflicts" data-testid="editor-conflicts">
            ${conflicts.map((e) => renderErrorBanner(e, this.bannerHooks))}
          </div>`
        : null,
    );
  }

  /** What the banner stacks act through. */
  private get bannerHooks(): BannerHooks {
    return {
      store: this.getStore(),
      onRefresh: this.hooks.refresh,
      onLatestShown: (itemId) => this.showLatest(itemId),
      onRefusalSettled: (itemId) => this.refusalSettled(itemId),
      drawnElsewhere: (entry) => this.drawsConflict(entry),
    };
  }

  /** The problem stacks over the host's list. What the open form or the read sheet draws itself is left out. */
  renderBanners(): TemplateResult {
    return html`${renderDegradedBanners(this.st, this.bannerHooks)}
    ${renderErrorBanners(this.st, this.bannerHooks)} ${this.renderDeletedNotice()}`;
  }

  /** The notice when a form or read sheet closed because a delete elsewhere took its item. */
  private renderDeletedNotice(): TemplateResult | null {
    const notice = this.ui.value.deletedElsewhere;
    if (notice === null) return null;
    const unsaved = notice === 'unsaved';
    return html`<div class="banners" data-testid="deleted-notice">
      <hv-banner
        ${ref(this.notice)}
        kind=${unsaved ? 'warning' : 'info'}
        .glyph=${'del'}
        .message=${unsaved ? t('hv.banner.deletedElsewhere.unsaved') : t('hv.banner.deletedElsewhere.message')}
      >
        <button
          slot="actions"
          class="hv-icon-button"
          data-testid="deleted-notice-dismiss"
          aria-label=${t('hv.action.dismiss')}
          @click=${() => this.ui.set({ deletedElsewhere: null })}
        >
          ${icon('close', ICON_SIZE.close)}
        </button>
      </hv-banner>
    </div>`;
  }

  /** The item the read sheet is up on: drawn by the host, and only over a listed item. */
  private get sheetItemId(): string | null {
    const { detailItemId } = this.ui.value;
    if (detailItemId === null) return null;
    return this.itemById(detailItemId) ? detailItemId : null;
  }

  /** The conflicts about `itemId`, oldest first. */
  private conflictsOn(itemId: string | null): ErrorEntry[] {
    if (itemId === null) return [];
    return (this.st?.errorQueue ?? []).filter((e) => e.itemId === itemId && isRecoverableConflict(e));
  }

  /**
   * Whether the open form or the read sheet draws `entry` instead of the host: a conflict about the item it
   * shows. The form can be scrolled past the host's stack, and the sheet's scrim covers it.
   */
  private drawsConflict(entry: ErrorEntry): boolean {
    return [this.editingInline, this.sheetItemId].some((id) => this.conflictsOn(id).includes(entry));
  }

  /** The phone's create form in its sheet, which stays up at any width once opened. */
  renderAddSheet(opts: Pick<SurfaceOptions, 'testid'>): TemplateResult | null {
    const open = this.ui.value.addInSheet;
    if (!open && !this.hooks.drawsSheet()) return null;
    const close = () => this.startEdit(null);
    return html`<hv-bottom-sheet
      label=${t('hv.editor.heading.new')}
      ?open=${open}
      data-testid="add-sheet"
      @cancel=${close}
    >
      <div class="hv-sheet-head filters sheet-head">
        <span class="hv-sheet-title">${t('hv.editor.heading.new')}</span>
        <button
          class="hv-icon-button"
          style="margin-left:auto"
          data-testid="add-sheet-close"
          aria-label=${t('hv.action.close')}
          @click=${close}
        >
          ${icon('close', ICON_SIZE.close)}
        </button>
      </div>
      ${open ? this.renderEditor({ testid: opts.testid, mobile: true, noHeader: true }) : null}
    </hv-bottom-sheet>`;
  }

  /**
   * The phone read sheet; its footer carries the conflicts `drawsConflict` takes from the host. An open one stays
   * up at any width: a rotated phone would otherwise drop what is typed in its form.
   */
  renderDetailSheet(opts: Pick<SurfaceOptions, 'testid'>): TemplateResult | null {
    const st = this.st;
    const { detailItemId } = this.ui.value;
    const done = this.ui.value.done?.itemId === detailItemId ? this.ui.value.done : null;
    if (detailItemId === null && !this.hooks.drawsSheet()) return null;
    const item = detailItemId ? (this.itemById(detailItemId) ?? null) : null;
    const conflicts = this.conflictsOn(this.sheetItemId);
    return html`<hv-detail-sheet
      ${ref(this.sheet)}
      .statuses=${st?.statuses ?? null}
      data-testid=${opts.testid}
      .areas=${st?.areasCache ?? AREAS_NOT_LOADED}
      .media=${this.media}
      .relations=${this.relations}
      .backTo=${this.ui.value.detailBack}
      .markedDone=${done}
      ?open=${detailItemId !== null}
      .item=${item}
      .editorTemplate=${(on: EditorActions) =>
        this.form(item, { testid: 'sheet-editor', mobile: true, noHeader: true }, on)}
      .confirmDiscard=${this.hooks.confirmDiscard()}
      .busy=${this.editorBusy}
      .errorMessage=${this.editorError}
      @cancel=${() => this.closeDetail()}
      @increment=${this.onRowEvent}
      @decrement=${this.onRowEvent}
      @check-in=${(e: HvEvent<'hv-detail-sheet', 'check-in'>) => this.onCheckIn(e.detail)}
      @mark-done=${(e: HvEvent<'hv-detail-sheet', 'mark-done'>) => void this.onMarkDone(e.detail)}
      @request-delete=${this.onRowEvent}
      @check-out-confirmed=${(e: HvEvent<'hv-detail-sheet', 'check-out-confirmed'>) => this.onCheckOut(e)}
      @set-due-date=${(e: HvEvent<'hv-detail-sheet', 'set-due-date'>) => this.onSetDueDate(e)}
      @open-related=${(e: HvEvent<'hv-detail-sheet', 'open-related'>) => void this.openRelated(e.detail.itemId)}
      @back=${() => this.backFromRelated()}
      @link=${(e: HvEvent<'hv-detail-sheet', 'link'>) => this.onLink(e.detail.itemId, e.detail.other)}
      @put-inside=${(e: HvEvent<'hv-detail-sheet', 'put-inside'>) =>
        this.onPutInside(e.detail.itemId, e.detail.other)}
      @add-inside=${(e: HvEvent<'hv-detail-sheet', 'add-inside'>) => this.startCreateInside(e.detail.itemId)}
    >
      ${
        conflicts.length || done?.landed
          ? html`<div class="banners in-sheet" slot="conflicts" data-testid="sheet-banners">
            ${conflicts.map((e) => renderErrorBanner(e, this.bannerHooks))}
            ${done?.landed ? this.renderDoneNotice(done) : null}
          </div>`
          : null
      }
    </hv-detail-sheet>`;
  }

  /** What "Mark done" did, with the way back for a tap that slipped. */
  private renderDoneNotice(done: DoneEntry): TemplateResult {
    const item = this.itemById(done.itemId);
    const next = item && remindersOf(item).find((r) => r.id === done.entryId);
    const what = done.kind === 'reminder' ? 'hv.sheet.reminderDone' : 'hv.sheet.inspectionDone';
    return html`<hv-banner
      kind="success"
      data-testid="done-notice"
      .message=${next ? t('hv.sheet.doneNext', { date: formatDate(next.date) }) : t(what)}
    >
      <button slot="actions" class="hv-pill outline" data-testid="done-undo" @click=${() => this.undoDone(done)}>
        ${t('hv.action.undo')}
      </button>
      <button
        slot="actions"
        class="hv-icon-button"
        data-testid="done-dismiss"
        aria-label=${t('hv.action.dismiss')}
        @click=${() => this.ui.set({ done: null })}
      >
        ${icon('close', ICON_SIZE.close)}
      </button>
    </hv-banner>`;
  }

  /** The check-out or check-in step for one row, anchored to its rectangle if given, else centred. */
  renderCheckoutPopover(opts: SurfaceOptions): TemplateResult {
    const close = () => this.ui.set({ checkout: null });
    const { checkout } = this.ui.value;
    return html`<hv-checkout-popover
      data-testid=${opts.testid}
      ?open=${checkout !== null}
      ?touch=${opts.mobile}
      .mode=${checkout?.mode ?? 'check-out'}
      .anchor=${checkout?.anchor ?? null}
      .item=${checkout ? (this.itemById(checkout.itemId) ?? null) : null}
      @check-out=${(e: HvEvent<'hv-checkout-popover', 'check-out'>) => {
        close();
        this.onCheckOut(e);
      }}
      @set-due-date=${(e: HvEvent<'hv-checkout-popover', 'set-due-date'>) => {
        close();
        this.onSetDueDate(e);
      }}
      @check-in=${(e: HvEvent<'hv-checkout-popover', 'check-in'>) => {
        // Composed: unstopped, a host would read it as a row's own check-in.
        e.stopPropagation();
        close();
        this.onCheckIn(e.detail);
      }}
      @cancel=${close}
    ></hv-checkout-popover>`;
  }

  /** Link `other` to `itemId` from the sheet, at once, as the quantity stepper writes. */
  private onLink(itemId: string, other: Item): void {
    const item = this.itemById(itemId);
    if (item) void this.getStore()?.list.updateItem(item.id, { related_add: [other.id] }, item.version);
  }

  /** Put `other` inside `boxId`, checked against the version the search found it at. */
  private onPutInside(boxId: string, other: Item): void {
    void this.getStore()?.list.updateItem(other.id, { container_id: boxId }, other.version);
  }

  private onCheckOut(
    e: HvEvent<'hv-checkout-popover', 'check-out'> | HvEvent<'hv-detail-sheet', 'check-out-confirmed'>,
  ): void {
    const { itemId, dueDate, note, quantity } = e.detail;
    const item = this.itemById(itemId);
    if (item) void this.getStore()?.list.checkOut(item.id, dueDate, item.version, note, quantity);
  }

  /** The date of the item's only check-out, so the flat field is enough. */
  private onSetDueDate(
    e: HvEvent<'hv-checkout-popover', 'set-due-date'> | HvEvent<'hv-detail-sheet', 'set-due-date'>,
  ): void {
    const { itemId, dueDate } = e.detail;
    const item = this.itemById(itemId);
    if (item) void this.getStore()?.list.updateItem(item.id, { due_date: dueDate }, item.version);
  }
}
