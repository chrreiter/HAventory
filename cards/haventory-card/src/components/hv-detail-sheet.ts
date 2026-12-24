import { t } from '../i18n';
import { LitElement, css, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { tokens, base } from '../ui/tokens';
import { chip, renderTagChip } from '../ui/chip';
import { icon, ICON_SIZE } from '../ui/icons';
import { DayRedraw } from '../ui/day-clock';
import { formatDate, isDue, isOverdue, relativeTime } from '../ui/relative-time';
import { customFieldLabel } from '../ui/field-label';
import { reminderSummary } from '../ui/reminder';
import { inferType } from '../ui/item-form';
import { DEFAULT_STATUS, renderStatusChip } from '../ui/status';
import {
  canCheckOut,
  checkedOutText,
  checkedOutTitle,
  checkoutLine,
  checkoutNotes,
  dueState,
} from '../ui/row-chrome';
import { checkoutsOf, inspectionsOf, isFullyOut, isPending, remindersOf } from '../store/item-functions';
import {
  areaMarkName,
  itemPathParts,
  pathTitle,
  renderAreaChip,
  renderPathLine,
  renderPathSegments,
} from '../ui/location-path';
import type { ItemPathParts } from '../ui/location-path';
import {
  MediaUrls,
  attachmentNameToken,
  attachmentTitle,
  formatBytes,
  manuals,
  pictureAlt,
  pictures,
} from '../ui/media';
import type { MediaBindings } from '../ui/media';
import { docIcon, renderDocumentRow, renderLightboxHost, renderPhotoFigure } from '../ui/attachments';
import type { ConfirmDiscard } from '../ui/discard';
import { focusStranded } from '../ui/dialog-focus';
import { CopyFlash } from '../ui/clipboard';
import type {
  AreaRef,
  Checkout,
  Inspection,
  Item,
  Reminder,
  ScalarValue,
  StatusDefinition,
} from '../store/types';
import './hv-bottom-sheet';
import './hv-checkout-popover';
import './hv-item-relations';
import type { RelationBindings } from '../ui/relations';
import { emitter } from '../events';
import type { CheckinDetail, CheckoutDetail, HvEvent, MarkDoneDetail } from '../events';
import type { HVBottomSheet } from './hv-bottom-sheet';
import type { HVItemEditor } from './hv-item-editor';

/** The note under the stepper; both buttons name it as their description. */
const QTY_HINT_ID = 'sheet-qty-hint';

/** What a check-in leaves in place, so the next tap hits the row it aimed at. */
interface Returned {
  /** The check-outs as they were listed. */
  rows: readonly Checkout[];
  /** The ones that came back, by id, and how tall their rows were. */
  heights: ReadonlyMap<string, number>;
  /** The height of the part above the facts, whose chip and hint get shorter. */
  top: number;
}

const heightOf = (el: Element | null) => el?.getBoundingClientRect().height ?? 0;
const keepHeight = (px = 0) => (px ? `box-sizing: border-box; min-height: ${px}px` : nothing);

/** What Cancel and Delete in an item's form do, which is up to the surface around it. */
export interface EditorActions {
  cancel: (e: Event) => void;
  deleteItem: (e: HvEvent<'hv-item-editor', 'delete-item'>) => void;
}

/**
 * The narrow item surface: one sheet whose read view swaps in place to the edit form. Hosted by the card and
 * the full view.
 *
 * - **In**: `item`, `open`, store slices, `editorTemplate` (the form), `busy`, `errorMessage`. A clean save
 *   returns to the read view; a refused one keeps the form.
 * - **Out**: `increment` / `decrement`, `check-in`, `check-out-confirmed`, `set-due-date`,
 *   `mark-done`, `request-delete` (each with `itemId`), and `cancel` after closing.
 * - **Slot** `conflicts`: the host's conflict banners and its "done" note, in the footer so the scrim does
 *   not cover them.
 * - A dismissal with unsaved typing asks first. The form's Cancel and Escape return to the read view.
 */
@customElement('hv-detail-sheet')
export class HVDetailSheet extends LitElement {
  static override styles = [
    tokens,
    base,
    chip,
    docIcon,
    css`
      :host {
        display: block;
      }
      .bar.edit {
        border-bottom: 1px solid var(--hv-row-divider);
      }
      .bar .crumb {
        flex: 1;
        min-width: 0;
        font-size: var(--hv-font-body);
        color: var(--hv-text-secondary);
        overflow: hidden;
      }
      /* The path elides; the chip ahead of it does not. */
      .bar .crumb > .hv-chip-line-text {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .bar .heading {
        flex: 1;
      }
      .bar .back {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        max-width: 45%;
        padding: 0 8px 0 4px;
      }
      .bar .back-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      /* The stepper's box takes up the room a check-in leaves. */
      .top {
        display: flex;
        flex-direction: column;
      }
      .title {
        padding: 2px var(--hv-gutter) 10px;
      }
      .title h2 {
        margin: 0;
        font-size: var(--hv-font-heading);
        font-weight: 500;
        line-height: 1.25;
      }
      .chips {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 8px;
      }
      /* This row wraps, so a chip with a note moves to the next line before it gives up its words. */
      .chips .hv-chip.elide {
        flex: 0 1 auto;
        max-width: 100%;
      }
      .hero {
        flex: 1 0 auto;
        margin: 0 14px 14px;
        background: var(--hv-surface-raised);
        border-radius: var(--hv-radius-dialog);
        padding: 16px;
        display: flex;
        align-items: center;
        align-content: center;
        justify-content: center;
        flex-wrap: wrap;
        gap: 10px 14px;
      }
      /* The note takes a line of its own under the stepper, so the buttons keep
         their place beside the number. */
      .hero .hint {
        flex: 0 0 100%;
        margin: 0;
        text-align: center;
        font-size: var(--hv-font-body);
        line-height: 1.4;
        color: var(--hv-text-secondary);
      }
      .hero button {
        width: 52px;
        height: 52px;
        border-radius: 50%;
        display: inline-grid;
        place-items: center;
        flex: none;
        padding: 0;
      }
      .hero .minus {
        border: 1px solid var(--hv-input-border);
        background: none;
        color: var(--hv-text);
      }
      .hero .plus {
        border: none;
        background: var(--hv-primary);
        color: var(--hv-text-on-primary);
      }
      .hero button[disabled] {
        opacity: 0.4;
      }
      .hero .readout {
        text-align: center;
        min-width: 90px;
      }
      .hero .qty {
        /* The item name's size: the biggest number without out-shouting it. */
        font-size: var(--hv-font-heading);
        font-weight: 500;
        line-height: 1;
      }
      .hero .qty.low {
        color: var(--hv-warn);
      }
      .description {
        padding: 0 var(--hv-gutter) 12px;
        font-size: var(--hv-font-body);
        line-height: 1.55;
        color: var(--hv-text-secondary);
      }
      /* Not an auto column: a note on one line would widen it past the sheet and take every value along. */
      .facts {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 1px;
        background: var(--hv-row-divider);
      }
      .fact {
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 48px;
        padding: 8px var(--hv-gutter);
        background: var(--hv-surface);
        font-size: var(--hv-font-body);
        color: var(--hv-text-secondary);
      }
      /* The note takes a line of its own under the fact, cut off rather than wrapped. */
      .fact.has-note {
        flex-wrap: wrap;
        row-gap: 2px;
      }
      .fact-note {
        flex: 1 0 100%;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: var(--hv-font-meta);
        color: var(--hv-text-tertiary);
      }
      .fact .value {
        margin-left: auto;
        color: var(--hv-text);
        text-align: right;
      }
      .fact .value.unset {
        color: var(--hv-text-tertiary);
      }
      .fact .value.yes {
        color: var(--hv-success);
      }
      /* A date that has passed, in the table's red; the chips name the kind. */
      .fact .value.late {
        color: var(--hv-error);
        font-weight: 500;
      }
      /* The full path the crumb cuts off. Each segment is a flex item, so a
         line breaks on a "›" rather than inside a name. */
      .fact.location .value,
      .fact.location .hv-chip-line-text {
        flex-wrap: wrap;
        justify-content: flex-end;
        row-gap: 2px;
      }
      .fact.location .hv-chip-line-text {
        display: flex;
        align-items: center;
      }
      /* Otherwise a flex item's edge drops the separator's spaces. */
      .fact.location .hv-path-sep {
        white-space: pre;
      }
      /* A flex item's automatic minimum would push a long name past the sheet. */
      .fact.location .hv-path-seg {
        min-width: 0;
        overflow-wrap: anywhere;
      }
      /* user-select: all takes the whole id in one tap, the copy route left
         when HA over plain http:// has no clipboard API. */
      .fact .value.id {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: var(--hv-font-caption);
        overflow-wrap: anywhere;
        -webkit-user-select: all;
        user-select: all;
      }
      .actions {
        display: grid;
        gap: 9px;
        padding: 12px var(--hv-gutter) 16px;
      }
      /* Equal halves while both labels fit; a longer label takes what it needs
         rather than wrapping inside a 48px pill. */
      .actions .pair {
        display: grid;
        grid-template-columns: minmax(max-content, 1fr) minmax(max-content, 1fr);
        gap: 10px;
      }
      .actions .pair > button {
        white-space: nowrap;
      }
      /* One sideways-scrolling row, so the facts below stay within reach. */
      .gallery {
        display: flex;
        gap: 8px;
        overflow-x: auto;
        padding: 0 var(--hv-gutter) 14px;
        margin: 0;
        scroll-snap-type: x mandatory;
      }
      .gallery figure {
        margin: 0;
        flex: none;
        scroll-snap-align: start;
      }
      .gallery button {
        display: block;
        padding: 0;
        border: none;
        background: none;
        border-radius: var(--hv-radius-box);
        overflow: hidden;
      }
      .gallery img {
        display: block;
        width: 116px;
        height: 116px;
        object-fit: cover;
        background: var(--hv-surface-raised);
      }
      /* A picture whose file is missing keeps the box, with the documents' mark. */
      .gallery .missing {
        display: grid;
        place-items: center;
        gap: 6px;
        box-sizing: border-box;
        width: 116px;
        height: 116px;
        border: 1px dashed var(--hv-divider);
        border-radius: var(--hv-radius-box);
        background: var(--hv-surface-raised);
        color: var(--hv-text-tertiary);
      }
      .documents {
        padding: 0 var(--hv-gutter) 14px;
      }
      .documents h3 {
        margin: 0 0 6px;
      }
      .documents ul {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        /* One track the list's width, or a row's unshrinkable tail widens it
           and the overflow cuts off the Open link. */
        grid-template-columns: minmax(0, 1fr);
        gap: 1px;
        background: var(--hv-row-divider);
        border-radius: var(--hv-radius-box);
        overflow: hidden;
      }
      .documents li {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
        min-height: 52px;
        padding: 8px 12px;
        background: var(--hv-surface);
      }
      .documents .doc-text {
        flex: 1;
        min-width: 0;
      }
      .documents .doc-title {
        display: block;
        font-size: var(--hv-font-body);
        color: var(--hv-text);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .documents .doc-meta {
        display: block;
        font-size: var(--hv-font-caption);
        color: var(--hv-text-secondary);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .documents .doc-open {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex: none;
        min-height: 40px;
        padding: 0 12px;
        border-radius: var(--hv-radius-chip);
        color: var(--hv-primary-dark);
        text-decoration: none;
        font: 500 var(--hv-font-body) var(--hv-font);
      }
      .documents li.missing .doc-title {
        color: var(--hv-text-secondary);
        text-decoration: line-through;
      }
    `,
  ];

  @property({ attribute: false }) item: Item | null = null;
  @property({ type: Boolean, reflect: true }) open = false;
  @property({ attribute: false }) areas: AreaRef[] = [];
  /** Draws the host's `hv-item-editor` for `item`, with this sheet's Cancel and Delete. */
  @property({ attribute: false }) editorTemplate: ((on: EditorActions) => unknown) | null = null;
  /** The host's discard question; it outlives a confirmed dismissal. Null asks nothing. */
  @property({ attribute: false }) confirmDiscard: ConfirmDiscard | null = null;
  @property({ type: Boolean }) busy = false;
  @property({ type: String }) errorMessage: string | null = null;

  /** The status vocabulary from `haventory/config`; the built-ins stand in until it answers. */
  @property({ attribute: false }) statuses: StatusDefinition[] | null = null;
  /** Picture access for the gallery and the lightbox. */
  @property({ attribute: false }) media: MediaBindings | null = null;
  /** Lookups for the items around this one; null shows none. */
  @property({ attribute: false }) relations: RelationBindings | null = null;
  /** The entry last marked done, which offers no second tap; until `landed`, none does. */
  @property({ attribute: false }) markedDone: { entryId: string; landed: boolean } | null = null;
  /** The item this sheet was opened from by a link; its ✕ becomes a way back to it. */
  @property({ attribute: false }) backTo: { id: string; name: string } | null = null;

  @state() private _mode: 'read' | 'edit' = 'read';
  /** The check-out date step, shown inline in the sheet rather than as a popup. */
  @state() private _checkoutOpen = false;
  /** Until the sheet closes, opens its form or moves to another item. */
  @state() private _returned: Returned | null = null;
  /** Which picture the lightbox was opened on, or null when it is closed. */
  @state() private _lightbox: number | null = null;

  private readonly _urls = new MediaUrls(this);
  /** The "Copied" label on the id fact's button. */
  private readonly _copyFlash = new CopyFlash(this);
  /** The item id shown; `undefined` so the first update settles as a move does. */
  private _shownItemId: string | null | undefined;

  /** The overdue, inspection and reminder lines read the clock, and a sheet can stay open overnight. */
  constructor() {
    super();
    new DayRedraw(this);
  }

  /**
   * A different item, a re-open or a finished save returns to the read view; keyed on id, since `item` is a new
   * object every broadcast.
   */
  protected override willUpdate(changed: Map<string, unknown>) {
    this._urls.configure(this.media?.sign ?? null);
    const id = this.item?.id ?? null;
    const moved = id !== this._shownItemId;
    this._shownItemId = id;
    if (moved || (changed.has('open') && this.open)) {
      this._mode = 'read';
      this._checkoutOpen = false;
      this._returned = null;
      this._lightbox = null;
      this._copyFlash.reset();
    }
    // A host settles `busy` and `errorMessage` in one render, so a fall of
    // `busy` with no message is a save that landed.
    if (this._mode === 'edit' && changed.has('busy') && !this.busy && this.errorMessage === null) {
      this._mode = 'read';
    }
  }

  /** Another view or another item starts at its own heading, and takes the focus the last one left. */
  protected override updated(changed: Map<string, unknown>) {
    const last = changed.get('item') as Item | null | undefined;
    if (changed.has('_mode') || (last && last.id !== this.item?.id)) {
      this._sheet?.scrollToTop();
      this._holdFocus();
    }
  }

  /** True when the edit form is open with unsaved changes. */
  get dirty(): boolean {
    if (this._mode !== 'edit') return false;
    return this._editor?.dirty ?? false;
  }

  private get _editor(): HVItemEditor | null {
    return this.shadowRoot?.querySelector('hv-item-editor') ?? null;
  }

  private get _sheet(): HVBottomSheet | null {
    return this.shadowRoot?.querySelector('hv-bottom-sheet') ?? null;
  }

  private readonly _send = emitter<'hv-detail-sheet'>(this);

  /** A listener can do nothing with an event that names no item, so none is sent. */
  private _emit(
    name: 'increment' | 'decrement' | 'check-in' | 'request-delete',
    detail: Omit<CheckinDetail, 'itemId'> = {},
  ) {
    if (this.item) this._send(name, { itemId: this.item.id, ...detail });
  }

  private _confirmCheckout({ dueDate, note, quantity }: CheckoutDetail) {
    if (this.item) this._send('check-out-confirmed', { itemId: this.item.id, dueDate, note, quantity });
  }

  private _edit = () => {
    this._returned = null;
    this._mode = 'edit';
  };

  private _close = () => {
    this.open = false;
    this._send('cancel');
  };

  /** What held the focus left the sheet, a used banner say: the panel takes it, where Escape is bound. */
  private _holdFocus = () => {
    if (this.open && focusStranded()) this._sheet?.focusPanel();
  };

  /** Leave the form for the read view (Back) or dismiss the sheet, asking first about unsaved typing. */
  private _leaveEdit(to: 'read' | 'close') {
    const leave = () => {
      this._mode = 'read';
      if (to === 'close') this._close();
    };
    if (this.dirty && this.confirmDiscard) this.confirmDiscard(leave);
    else leave();
  }

  /** One custom field; `data-key` carries the stored key the label is written from. */
  private _renderCustomFact(key: string, value: ScalarValue) {
    const type = inferType(value);
    const on = value === true;
    return html`<div class="fact" data-testid="sheet-fact" data-key=${key}>
      <span>${customFieldLabel(key)}</span>
      ${
        type === 'boolean'
          ? html`<span class="value ${on ? 'yes' : 'unset'}">
            ${on ? html`${icon('check', 15)} ${t('hv.term.yes')}` : t('hv.term.no')}
          </span>`
          : html`<span class="value">${type === 'date' ? formatDate(String(value)) : String(value)}</span>`
      }
    </div>`;
  }

  /** A function's note, one line under its fact; the whole text is the tooltip. */
  private _renderNote(note: string | null) {
    return note ? html`<span class="fact-note" data-testid="sheet-note" title=${note}>${note}</span>` : nothing;
  }

  /**
   * One check-out: its due date, or a plain "no due date". `own` names how many it covers and gives it its own
   * way back in, which the sheet's one button covers while it is the whole item.
   */
  private _renderCheckoutFact(item: Item, checkout: Checkout, own: boolean) {
    const { due_date: due, note } = checkout;
    return html`<div class="fact ${note ? 'has-note' : ''}" data-testid="sheet-fact" data-key="due" data-id=${checkout.id}>
      <span>${own ? t('hv.term.quantityOut', { count: checkout.quantity }) : t('hv.field.dueShort')}</span>
      <span class="value ${due ? '' : 'unset'} ${isOverdue(due) ? 'late' : ''}"
        >${
          due
            ? own
              ? t('hv.term.due', { date: formatDate(due) })
              : formatDate(due)
            : t('hv.checkout.noDueDate')
        }</span
      >
      ${
        own
          ? html`<button
            class="hv-text-button inline"
            data-testid="sheet-check-in-one"
            title=${checkoutLine(checkout)}
            ?disabled=${this.busy || isPending(checkout)}
            @click=${(e: Event) => this._checkIn(item, checkout.id, e.currentTarget as HTMLElement)}
          >
            ${t('hv.action.checkIn')}
          </button>`
          : null
      }
      ${this._renderNote(note)}
    </div>`;
  }

  /** A check-out that came back while the sheet was open, in the place it had. */
  private _renderReturnedFact({ id, quantity, note }: Checkout) {
    return html`<div
      class="fact ${note ? 'has-note' : ''}"
      style=${keepHeight(this._returned?.heights.get(id))}
      data-testid="sheet-fact"
      data-key="returned"
      data-id=${id}
    >
      <span>${t('hv.term.quantityBack', { count: quantity })}</span>
      <span class="value yes">${icon('check', 15)} ${t('hv.sheet.checkedIn')}</span>
      ${this._renderNote(note)}
    </div>`;
  }

  /** The item's check-outs, with those that came back still among them. */
  private _checkoutRows(item: Item): readonly Checkout[] {
    const out = checkoutsOf(item);
    if (!this._returned) return out;
    const { rows, heights } = this._returned;
    const kept = rows.flatMap((row) => out.find(({ id }) => id === row.id) ?? (heights.has(row.id) ? row : []));
    return [...kept, ...out.filter((checkout) => !kept.includes(checkout))];
  }

  private _checkIn(item: Item, checkoutId: string, button: HTMLElement) {
    this._returned = {
      rows: this._checkoutRows(item),
      heights: new Map(this._returned?.heights).set(checkoutId, heightOf(button.closest('.fact'))),
      top: heightOf(this.renderRoot.querySelector('.top')),
    };
    this._emit('check-in', { checkoutId });
  }

  private _renderCheckoutFacts(item: Item) {
    const out = checkoutsOf(item);
    const own = out.length > 1 || !isFullyOut(item);
    return this._checkoutRows(item).map((checkout) =>
      out.includes(checkout)
        ? this._renderCheckoutFact(item, checkout, own)
        : this._renderReturnedFact(checkout),
    );
  }

  /** One reminder or inspection, with "Mark done": a series moves on, anything else is finished with. */
  private _renderDatedFact(kind: MarkDoneDetail['kind'], entry: Inspection | Reminder) {
    const repeats = 'interval' in entry && entry.interval !== null;
    const { markedDone } = this;
    const taken = markedDone !== null && (!markedDone.landed || markedDone.entryId === entry.id);
    return html`<div class="fact ${entry.note ? 'has-note' : ''}" data-testid="sheet-fact" data-key=${kind}>
      <span>${t(kind === 'reminder' ? 'hv.field.reminder_date' : 'hv.field.inspection_date')}</span>
      <span class="value ${isDue(entry.date) ? 'late' : ''}" data-testid="sheet-${kind}"
        >${'interval' in entry ? reminderSummary(entry) : formatDate(entry.date)}</span
      >
      <button
        class="hv-text-button inline"
        data-testid="sheet-mark-done"
        title=${t(repeats ? 'hv.sheet.markDoneTitle' : 'hv.sheet.markDoneRemovesTitle')}
        ?disabled=${this.busy || taken || isPending(entry)}
        @click=${() => this._markDone(kind, entry.id)}
      >
        ${t('hv.sheet.markDone')}
      </button>
      ${this._renderNote(entry.note)}
    </div>`;
  }

  private _markDone(kind: MarkDoneDetail['kind'], entryId: string) {
    if (this.item) this._send('mark-done', { itemId: this.item.id, kind, entryId });
  }

  /** The picture strip, or nothing; missing files are drawn as missing. */
  private _renderGallery(item: Item) {
    const shots = pictures(item.attachments);
    if (!shots.length) return null;
    return html`<div class="gallery" data-testid="sheet-gallery">
      ${shots.map((picture, index) => {
        const alt = pictureAlt(item.name, index, shots.length);
        const missing = this._urls.presence(item.id, picture.id) === 'missing';
        return renderPhotoFigure(
          {
            src: missing ? null : this._urls.get(item.id, picture.id, attachmentNameToken(picture)),
            missing,
            alt,
            openLabel: t('hv.sheet.openPhoto', { photo: alt }),
            onOpen: () => {
              this._lightbox = index;
            },
          },
          { testid: 'sheet-photo', glyph: 24 },
        );
      })}
    </div>`;
  }

  /**
   * The item's documents, each an anchor to its signed URL (an awaited signature would get the new tab
   * popup-blocked).
   */
  private _renderDocuments(item: Item) {
    const docs = manuals(item.attachments);
    if (!docs.length) return null;
    return html`<div class="documents" data-testid="sheet-documents">
      <h3 class="hv-label">${t('hv.field.documents')}</h3>
      <ul>
        ${docs.map((doc) => {
          const src = this._urls.get(item.id, doc.id, attachmentNameToken(doc));
          const missing = this._urls.presence(item.id, doc.id) === 'missing';
          const title = attachmentTitle(doc);
          // The title falls back to the filename; do not print it twice.
          const meta = [
            ...(title === doc.filename ? [] : [doc.filename]),
            formatBytes(doc.size),
            t('hv.sheet.documentAdded', { when: relativeTime(doc.uploaded_at) }),
          ].join(' · ');
          return renderDocumentRow(
            { src, missing },
            { testid: 'sheet-document', glyph: 20, openText: t('hv.action.open') },
            html`<span class="doc-text">
              <span class="doc-title" data-testid="sheet-document-title">${title}</span>
              <span class="doc-meta" data-testid="sheet-document-meta">${meta}</span>
            </span>`,
          );
        })}
      </ul>
    </div>`;
  }

  /** Where an item inside another is: the nearest container, which opens in the sheet's place. */
  private _renderContainerFact(item: Item) {
    const refs = item.container_path ?? [];
    const nearest = refs[refs.length - 1];
    if (!nearest) return null;
    return html`<div class="fact" data-testid="sheet-fact" data-key="container">
      <span>${t('hv.relations.inside')}</span>
      <button
        class="hv-text-button inline value"
        data-testid="sheet-container"
        @click=${() => this._send('open-related', { itemId: nearest.id })}
      >
        ${icon('box', 15)} ${nearest.name}
      </button>
    </div>`;
  }

  /** ✕, or after following a link, a way back to the item it was followed from. */
  private _renderCloseOrBack() {
    const back = this.backTo;
    if (back && this.item) {
      const itemId = this.item.id;
      return html`<button
        class="hv-text-button back"
        data-testid="sheet-back-to"
        aria-label=${t('hv.relations.backTo', { name: back.name })}
        @click=${() => this._send('back', { itemId })}
      >
        ${icon('chevronLeft', 20)}<span class="back-name">${back.name}</span>
      </button>`;
    }
    return html`<button
      class="hv-icon-button lg"
      data-testid="sheet-close"
      aria-label=${t('hv.action.close')}
      @click=${() => this._leaveEdit('close')}
    >
      ${icon('close', ICON_SIZE.close)}
    </button>`;
  }

  /** The bar over the read view: the way out, where the item is, and Edit. */
  private _renderHead(parts: ItemPathParts) {
    return html`<div class="hv-sheet-head bar">
      ${this._renderCloseOrBack()}
      <span class="crumb hv-chip-line" data-testid="sheet-path" title=${pathTitle(parts)}
        >${renderAreaChip(areaMarkName(parts.areaName, parts.path))}<span class="hv-chip-line-text"
          >${parts.path ? renderPathLine(parts.segments) : parts.areaName ? '' : t('hv.term.noLocation')}</span
        ></span
      >
      <button class="hv-text-button inline" data-testid="sheet-edit" @click=${this._edit}>
        ${t('hv.action.edit')}
      </button>
    </div>`;
  }

  /** The name, and a chip for each thing worth knowing at a glance. */
  private _renderTitle(item: Item) {
    const { low, overdue, inspectionDue } = dueState(item);
    const outText = checkedOutText(item, { overdue, withDue: true });
    return html`<div class="title">
      <h2 data-testid="sheet-name">${item.name}</h2>
      <div class="chips">
        ${
          low
            ? html`<span
              class="hv-chip warning"
              data-testid="sheet-low"
              aria-label=${t('hv.term.lowStock')}
              >${t('hv.term.low')}</span
            >`
            : null
        }
        ${
          item.status !== DEFAULT_STATUS
            ? renderStatusChip(item.status, this.statuses, { testid: 'sheet-status' })
            : null
        }
        ${
          item.checked_out
            ? html`<span
              class="hv-chip ${overdue ? 'error' : 'state'} ${checkoutNotes(item).length ? 'elide' : ''}"
              data-testid="sheet-out"
              title=${ifDefined(checkedOutTitle(item, outText))}
            >
              ${outText}
            </span>`
            : null
        }
        ${
          inspectionDue
            ? html`<span class="hv-chip warning" data-testid="sheet-inspection-due">
              ${t('hv.term.inspectionDueOn', { date: formatDate(item.inspection_date) })}
            </span>`
            : null
        }
        ${item.category ? html`<span class="hv-chip" data-testid="sheet-category">${item.category}</span>` : null}
        ${item.tags.map((t) => renderTagChip(t, 'sheet-tag'))}
      </div>
    </div>`;
  }

  /** The stepper; with everything out it is off, and says why. */
  private _renderQuantity(item: Item) {
    const { low } = dueState(item);
    const fullyOut = isFullyOut(item);
    return html`<div class="hero">
      <button
        class="minus"
        data-testid="sheet-decrement"
        aria-label=${t('hv.row.decreaseQuantity')}
        aria-describedby=${fullyOut ? QTY_HINT_ID : nothing}
        ?disabled=${fullyOut || item.quantity <= 0}
        @click=${() => this._emit('decrement')}
      >
        ${icon('minus', 22)}
      </button>
      <span class="readout">
        <span class="qty ${low ? 'low' : ''}" data-testid="sheet-qty">${item.quantity}</span>
      </span>
      <button
        class="plus"
        data-testid="sheet-increment"
        aria-label=${t('hv.row.increaseQuantity')}
        aria-describedby=${fullyOut ? QTY_HINT_ID : nothing}
        ?disabled=${fullyOut}
        @click=${() => this._emit('increment')}
      >
        ${icon('plus', 22)}
      </button>
      ${
        fullyOut
          ? html`<p class="hint" id=${QTY_HINT_ID} data-testid="sheet-qty-hint">
            ${t('hv.sheet.checkedOutQtyHint')}
          </p>`
          : null
      }
    </div>`;
  }

  /** The items around this one. Its events are composed, so each is stopped and sent on as the sheet's. */
  private _renderRelations(item: Item) {
    return html`<hv-item-relations
      data-testid="sheet-relations"
      .item=${item}
      .relations=${this.relations}
      .areas=${this.areas}
      @open-item=${(e: HvEvent<'hv-item-relations', 'open-item'>) => {
        e.stopPropagation();
        this._send('open-related', { itemId: e.detail.itemId });
      }}
      @link=${(e: HvEvent<'hv-item-relations', 'link'>) => {
        e.stopPropagation();
        this._send('link', { itemId: item.id, other: e.detail.item });
      }}
      @put-inside=${(e: HvEvent<'hv-item-relations', 'put-inside'>) => {
        e.stopPropagation();
        this._send('put-inside', { itemId: item.id, other: e.detail.item });
      }}
      @add-inside=${(e: HvEvent<'hv-item-relations', 'add-inside'>) => {
        e.stopPropagation();
        this._send('add-inside', { itemId: item.id });
      }}
    ></hv-item-relations>`;
  }

  private _renderLocationFact(parts: ItemPathParts) {
    return html`<div class="fact location" data-testid="sheet-fact" data-key="location">
      <span>${t('hv.field.location')}</span>
      <span
        class="value hv-chip-line ${parts.path || parts.areaName ? '' : 'unset'}"
        data-testid="sheet-location"
        >${renderAreaChip(areaMarkName(parts.areaName, parts.path))}<span
          class="hv-chip-line-text"
          >${
            parts.path ? renderPathSegments(parts.segments) : parts.areaName ? '' : t('hv.term.noLocation')
          }</span
        ></span
      >
    </div>`;
  }

  private _renderFacts(item: Item, parts: ItemPathParts) {
    // A service or an import can store a blank string; the form never does.
    const customEntries = Object.entries(item.custom_fields ?? {}).filter(
      ([, value]) => typeof value !== 'string' || value.trim() !== '',
    );
    return html`<div class="facts">
      ${this._renderLocationFact(parts)}
      ${this._renderContainerFact(item)}
      ${this._renderCheckoutFacts(item)}
      ${inspectionsOf(item).map((inspection) => this._renderDatedFact('inspection', inspection))}
      ${remindersOf(item).map((reminder) => this._renderDatedFact('reminder', reminder))}
      ${
        item.low_stock_threshold !== null
          ? html`<div class="fact" data-testid="sheet-fact" data-key="threshold">
              <span>${t('hv.field.lowStock')}</span>
              <span class="value" data-testid="sheet-threshold">${item.low_stock_threshold}</span>
            </div>`
          : nothing
      }
      ${customEntries.map(([key, value]) => this._renderCustomFact(key, value))}
      <div class="fact" data-testid="sheet-fact" data-key="updated">
        <span>${t('hv.field.updated_at')}</span>
        <span class="value" data-testid="sheet-updated"
          >${t('hv.sheet.updatedValue', {
            when: relativeTime(item.updated_at),
            version: item.version,
          })}</span
        >
      </div>
      <!-- The item_id every haventory action takes. -->
      <div class="fact" data-testid="sheet-fact" data-key="id">
        <span>${t('hv.term.id')}</span>
        <code class="value id" data-testid="sheet-id">${item.id}</code>
        <button
          class="hv-text-button inline"
          data-testid="sheet-copy-id"
          @click=${() => void this._copyFlash.copy(item.id)}
        >
          ${this._copyFlash.copied ? t('hv.action.copied') : t('hv.action.copy')}
        </button>
      </div>
    </div>`;
  }

  /** The check-out date step, shown in the sheet while it is open. */
  private _renderCheckoutStep(item: Item) {
    if (!this._checkoutOpen) return null;
    const onlyChangesDue = isFullyOut(item) && checkoutsOf(item).length === 1;
    return html`<div style="padding: 0 var(--hv-gutter) 14px">
      <hv-checkout-popover
        inline
        touch
        open
        data-testid="sheet-checkout"
        .item=${item}
        .mode=${onlyChangesDue ? 'set-due-date' : 'check-out'}
        @check-out=${(e: HvEvent<'hv-checkout-popover', 'check-out'>) => {
          this._checkoutOpen = false;
          this._confirmCheckout(e.detail);
        }}
        @set-due-date=${(e: HvEvent<'hv-checkout-popover', 'set-due-date'>) => {
          this._checkoutOpen = false;
          this._send('set-due-date', { itemId: item.id, dueDate: e.detail.dueDate });
        }}
        @cancel=${(e: HvEvent<'hv-checkout-popover', 'cancel'>) => {
          // Composed: unstopped, the host would read it as the sheet closing.
          e.stopPropagation();
          this._checkoutOpen = false;
        }}
      ></hv-checkout-popover>
    </div>`;
  }

  private _renderActions(item: Item) {
    return html`<div class="actions">
      <div class="pair">
        ${
          isFullyOut(item)
            ? html`<button class="hv-pill outline large" data-testid="sheet-check-in" @click=${() => this._emit('check-in')}>
              ${icon('account', 18)}${checkoutsOf(item).length > 1 ? t('hv.action.checkInAll') : t('hv.action.checkIn')}
            </button>`
            : html`<button
              class="hv-pill outline large"
              data-testid="sheet-check-out"
              ?disabled=${!canCheckOut(item)}
              @click=${() => {
                this._checkoutOpen = true;
              }}
            >
              ${icon('account', 18)}${t('hv.action.checkOut')}
            </button>`
        }
        <button class="hv-pill large" data-testid="sheet-edit-details" @click=${this._edit}>
          ${icon('pencil', 18)}${t('hv.sheet.editDetails')}
        </button>
      </div>
      <button class="hv-text-button danger large" data-testid="sheet-delete" @click=${() => this._emit('request-delete')}>
        ${t('hv.action.deleteItem')}
      </button>
    </div>`;
  }

  private _renderRead(item: Item) {
    const parts = itemPathParts(item, this.areas);
    return html`
      ${this._renderHead(parts)}
      <div class="top" style=${keepHeight(this._returned?.top)}>
        ${this._renderTitle(item)} ${this._renderQuantity(item)}
      </div>
      ${this._renderGallery(item)} ${this._renderDocuments(item)}
      ${
        item.description
          ? html`<div class="description" data-testid="sheet-description">${item.description}</div>`
          : null
      }
      ${this._renderRelations(item)} ${this._renderFacts(item, parts)} ${this._renderCheckoutStep(item)}
      ${this._renderActions(item)}
    `;
  }

  private _renderEdit() {
    return html`
      <div class="hv-sheet-head bar edit">
        <button
          class="hv-icon-button lg"
          data-testid="sheet-back"
          aria-label=${t('hv.action.back')}
          @click=${() => this._leaveEdit('read')}
        >
          ${icon('arrowLeft', ICON_SIZE.close)}
        </button>
        <span class="hv-sheet-title heading">${t('hv.action.editItem')}</span>
      </div>
      ${this.editorTemplate?.({
        cancel: (e) => {
          // Composed: unstopped, the bottom sheet would read it as a dismissal.
          // The form has already asked about unsaved typing.
          e.stopPropagation();
          this._mode = 'read';
        },
        deleteItem: (e) => {
          // Forwarded as the read view's `request-delete`, so the host confirms once.
          e.stopPropagation();
          this._emit('request-delete');
        },
      })}
    `;
  }

  override render() {
    const item = this.item;
    return html`<hv-bottom-sheet
        data-testid="detail-sheet"
        ?open=${this.open && !!item}
        ?noHandle=${this._mode === 'edit'}
        label=${item?.name ?? t('hv.term.item')}
        @cancel=${(e: HvEvent<'hv-bottom-sheet', 'cancel'>) => {
          // The host hears only the cancel `_close` sends, once the discard question is settled.
          e.stopPropagation();
          this._leaveEdit('close');
        }}
      >
        ${item ? (this._mode === 'edit' ? this._renderEdit() : this._renderRead(item)) : null}
        <slot name="conflicts" slot="footer" @slotchange=${this._holdFocus}></slot>
      </hv-bottom-sheet>

      ${renderLightboxHost({
        testid: 'sheet-lightbox-host',
        item,
        media: this.media,
        index: this._lightbox,
        onOpenerGone: () => this._sheet?.focusPanel(),
        onClose: () => {
          this._lightbox = null;
        },
      })}`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-detail-sheet': HVDetailSheet;
  }
}
