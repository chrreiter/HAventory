import { t } from '../i18n';
import { LitElement, css, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { keyed } from 'lit/directives/keyed.js';
import { tokens, base } from '../ui/tokens';
import { chip, renderTagChip } from '../ui/chip';
import { icon } from '../ui/icons';
import { onDayChange } from '../ui/day-clock';
import { formatDate, isDue, isOverdue, relativeTime } from '../ui/relative-time';
import { customFieldLabel } from '../ui/field-label';
import { canBumpReminder, hasReminder, isReminderDue, reminderSummary } from '../ui/reminder';
import { inferType } from '../ui/item-form';
import { DEFAULT_STATUS, renderStatusChip } from '../ui/status';
import { checkedOutText, isLowStock } from '../ui/row-chrome';
import {
  areaMarkName,
  itemPathParts,
  pathTitle,
  renderAreaChip,
  renderPathLine,
  renderPathSegments,
} from '../ui/location-path';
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
  AreaItemCount,
  AreaRef,
  CreateLocation,
  Item,
  Location,
  LocationTreeNode,
  MediaConfig,
  ScalarValue,
  StatusDefinition,
} from '../store/types';
import './hv-bottom-sheet';
import './hv-checkout-popover';
import './hv-item-editor';
import './hv-item-relations';
import type { RelationBindings } from '../ui/relations';
import { emitter } from '../events';
import type { HvEvent } from '../events';
import type { HVBottomSheet } from './hv-bottom-sheet';
import type { HVItemEditor } from './hv-item-editor';

/** The note under the stepper; both buttons name it as their description. */
const QTY_HINT_ID = 'sheet-qty-hint';

/**
 * The narrow item surface: one sheet with a read view that swaps in place to
 * the edit form. The card and the full view both host it.
 *
 * - **In**: `item` and `open`; the store slices the read view and the form
 *   read; `busy` and `errorMessage` for the save in flight. A save that settles
 *   without an error lands on the read view; a refused one leaves the form up.
 *   `formGeneration` moving rebuilds an open form from `item`.
 * - **Out**: `save` (the editor's own detail), `increment` / `decrement`,
 *   `check-in`, `check-out-confirmed` and `set-due-date` with the date,
 *   `reminder-bump` and `request-delete`, each carrying `itemId`, and `cancel`
 *   once the sheet has closed.
 * - **Slot** `conflicts`: the host's conflict banners about this item, which
 *   the sheet's scrim would otherwise cover. They sit in the sheet's footer, in
 *   view however far the form is scrolled and after its controls in tab order.
 * - The sheet guards the form, which a host cannot see into: a dismissal (the
 *   scrim, a swipe, ✕, Escape over the read view) with unsaved typing asks
 *   first. The form's Cancel and Escape land on the read view, as Back does.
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
      .bar {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 6px 8px 6px 4px;
      }
      .bar.edit {
        border-bottom: 1px solid var(--hv-row-divider);
      }
      .bar .crumb {
        flex: 1;
        min-width: 0;
        font-size: 13.5px;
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
        font-size: 16px;
        font-weight: 500;
      }
      .bar button.tap {
        min-width: 44px;
        min-height: 44px;
        border: none;
        background: none;
        color: var(--hv-text-secondary);
        display: inline-grid;
        place-items: center;
        border-radius: 50%;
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
      .bar .text-action {
        border: none;
        background: none;
        color: var(--hv-primary-dark);
        min-height: 44px;
        padding: 0 14px;
        font: 500 14px var(--hv-font);
      }
      .title {
        padding: 2px 18px 10px;
      }
      .title h2 {
        margin: 0;
        font-size: 22px;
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
        margin: 0 14px 14px;
        background: var(--hv-surface-raised);
        border-radius: 14px;
        padding: 16px;
        display: flex;
        align-items: center;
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
        font-size: 13.5px;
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
        font-size: 22px;
        font-weight: 500;
        line-height: 1;
      }
      .hero .qty.low {
        color: var(--hv-warn);
      }
      .description {
        padding: 0 18px 12px;
        font-size: 13.5px;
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
        padding: 8px 18px;
        background: var(--hv-surface);
        font-size: 13.5px;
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
        font-size: 12.5px;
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
      /* The negative margin puts the tap target's padding in the row's gutter. */
      .fact .text-action {
        border: none;
        background: none;
        color: var(--hv-primary-dark);
        min-height: 44px;
        padding: 0 8px;
        margin-right: -8px;
        font: 500 13.5px var(--hv-font);
        white-space: nowrap;
      }
      .fact .text-action[disabled] {
        color: var(--hv-text-tertiary);
      }
      /* user-select: all takes the whole id in one tap, the copy route left
         when HA over plain http:// has no clipboard API. */
      .fact .value.id {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11.5px;
        overflow-wrap: anywhere;
        -webkit-user-select: all;
        user-select: all;
      }
      .actions {
        display: grid;
        gap: 9px;
        padding: 12px 14px 16px;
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
      /* Beside an .hv-pill.large, whose height the stretch grid shares. */
      .actions .outline {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        min-height: 48px;
        border: 1px solid var(--hv-input-border);
        background: none;
        color: var(--hv-text);
        border-radius: var(--hv-radius-chip);
        font: 500 14.5px var(--hv-font);
      }
      .actions .danger {
        min-height: 48px;
        border: none;
        background: none;
        color: var(--hv-error-soft);
        font: 400 14px var(--hv-font);
      }
      /* One sideways-scrolling row, so the facts below stay within reach. */
      .gallery {
        display: flex;
        gap: 8px;
        overflow-x: auto;
        padding: 0 14px 14px;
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
        border-radius: 10px;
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
        border-radius: 10px;
        background: var(--hv-surface-raised);
        color: var(--hv-text-tertiary);
      }
      .documents {
        padding: 0 18px 14px;
      }
      .documents h3 {
        margin: 0 0 6px;
        font-size: 12px;
        font-weight: 500;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: var(--hv-text-secondary);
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
        border-radius: 10px;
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
        font-size: 13.5px;
        color: var(--hv-text);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .documents .doc-meta {
        display: block;
        font-size: 11.5px;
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
        font: 500 13px var(--hv-font);
      }
      .documents li.missing .doc-title {
        color: var(--hv-text-secondary);
        text-decoration: line-through;
      }
    `,
  ];

  @property({ attribute: false }) item: Item | null = null;
  @property({ type: Boolean, reflect: true }) open = false;
  @property({ attribute: false }) locations: Location[] | null = null;
  @property({ attribute: false }) locationTree: LocationTreeNode[] = [];
  /** Items placed directly in each area, for the editor's picker. */
  @property({ attribute: false }) areaItemCounts: AreaItemCount[] = [];
  /** HA areas, for the editor this sheet hosts. */
  @property({ attribute: false }) areas: AreaRef[] = [];
  @property({ attribute: false }) categorySuggestions: string[] = [];
  @property({ attribute: false }) tagSuggestions: string[] = [];
  @property({ attribute: false }) customFieldKeys: string[] = [];
  /** Passed straight to the editor: creating a location from its picker. */
  @property({ attribute: false }) createLocation: CreateLocation | null = null;
  /**
   * The host's discard question for this sheet and its form. It outlives a
   * confirmed dismissal, so it is the host's; null asks nothing.
   */
  @property({ attribute: false }) confirmDiscard: ConfirmDiscard | null = null;
  @property({ type: Boolean }) busy = false;
  @property({ type: String }) errorMessage: string | null = null;
  /** Moved by the host to rebuild the open form from `item`, dropping its typing ("View latest"). */
  @property({ type: Number }) formGeneration = 0;

  /** The status vocabulary from `haventory/config`; the built-ins stand in until it answers. */
  @property({ attribute: false }) statuses: StatusDefinition[] | null = null;
  /** Picture access for the gallery, the lightbox and the editor it hosts. */
  @property({ attribute: false }) media: MediaBindings | null = null;
  /** Attachment caps and accepted types, forwarded to the editor's picker. */
  @property({ attribute: false }) mediaConfig: MediaConfig | null = null;
  /** Lookups for the items around this one, and the form's pickers; null shows none. */
  @property({ attribute: false }) relations: RelationBindings | null = null;
  /** The item this sheet was opened from by a link; its ✕ becomes a way back to it. */
  @property({ attribute: false }) backTo: { id: string; name: string } | null = null;

  @state() private _mode: 'read' | 'edit' = 'read';
  /** The check-out date step, shown inline in the sheet rather than as a popup. */
  @state() private _checkoutOpen = false;
  /** Which picture the lightbox was opened on, or null when it is closed. */
  @state() private _lightbox: number | null = null;

  private readonly _urls = new MediaUrls(this);
  /** The "Copied" label on the id fact's button. */
  private readonly _copyFlash = new CopyFlash(this);
  /** The item id shown; `undefined` so the first update settles as a move does. */
  private _shownItemId: string | null | undefined;

  /**
   * Another item, a re-open, or a finished save lands on the read view. Keyed
   * on the id: the host hands a new `item` object on every store broadcast.
   */
  protected override willUpdate(changed: Map<string, unknown>) {
    this._urls.configure(this.media?.sign ?? null);
    const id = this.item?.id ?? null;
    const moved = id !== this._shownItemId;
    this._shownItemId = id;
    if (moved || (changed.has('open') && this.open)) {
      this._mode = 'read';
      this._checkoutOpen = false;
      this._lightbox = null;
      this._copyFlash.reset();
    }
    // A host settles `busy` and `errorMessage` in one render, so a fall of
    // `busy` with no message is a save that landed.
    if (this._mode === 'edit' && changed.has('busy') && !this.busy && this.errorMessage === null) {
      this._mode = 'read';
    }
  }

  /** The overdue, inspection and reminder lines read the clock, and a sheet can stay open overnight. */
  override connectedCallback(): void {
    super.connectedCallback();
    this._dayUnsub = onDayChange(() => this.requestUpdate());
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._dayUnsub?.();
    this._dayUnsub = undefined;
  }

  private _dayUnsub?: () => void;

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
  private _emit(name: 'increment' | 'decrement' | 'check-in' | 'request-delete' | 'reminder-bump') {
    if (this.item) this._send(name, { itemId: this.item.id });
  }

  private _emitDueDate(name: 'check-out-confirmed' | 'set-due-date', dueDate: string | null, note?: string) {
    if (!this.item) return;
    if (name === 'check-out-confirmed') this._send(name, { itemId: this.item.id, dueDate, note });
    else this._send(name, { itemId: this.item.id, dueDate });
  }

  private _edit = () => {
    this._mode = 'edit';
  };

  private _close = () => {
    this.open = false;
    this._send('cancel');
  };

  /**
   * A banner leaves the footer once its button is used, and the focus on that
   * button falls to the page under the scrim. The panel takes it back, where
   * Escape is bound. A closing sheet takes its banners down too, and keeps none.
   */
  private _onConflictsChange = () => {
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

  /**
   * A fact that reads as a date, marked late once the day has passed. A fact
   * with no date is not listed, so the caller decides whether there is one.
   */
  private _renderDateFact(key: string, label: string, date: string, late: boolean, note: string | null) {
    return html`<div class="fact ${note ? 'has-note' : ''}" data-testid="sheet-fact" data-key=${key}>
      <span>${label}</span>
      <span class="value ${late ? 'late' : ''}">${formatDate(date)}</span>
      ${this._renderNote(note)}
    </div>`;
  }

  /** A function's note, one line under its fact; the whole text is the tooltip. */
  private _renderNote(note: string | null) {
    return note ? html`<span class="fact-note" data-testid="sheet-note" title=${note}>${note}</span>` : nothing;
  }

  /** The check-out fact: its due date, or a plain "no due date" when it has none. */
  private _renderCheckoutFact(item: Item, late: boolean) {
    return html`<div class="fact ${item.checkout_note ? 'has-note' : ''}" data-testid="sheet-fact" data-key="due">
      <span>${t('hv.field.dueShort')}</span>
      <span class="value ${item.due_date ? '' : 'unset'} ${late ? 'late' : ''}"
        >${item.due_date ? formatDate(item.due_date) : t('hv.checkout.noDueDate')}</span
      >
      ${this._renderNote(item.checkout_note)}
    </div>`;
  }

  /**
   * The picture strip, or nothing when the item has none. A missing file is
   * drawn as missing rather than as the browser's broken-image glyph.
   */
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
   * The item's documents, or nothing. Each row is an anchor to the signed URL,
   * since a handler that awaits a signature has its new tab popup-blocked.
   */
  private _renderDocuments(item: Item) {
    const docs = manuals(item.attachments);
    if (!docs.length) return null;
    return html`<div class="documents" data-testid="sheet-documents">
      <h3>${t('hv.field.documents')}</h3>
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
        class="text-action value"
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
        class="text-action back"
        data-testid="sheet-back-to"
        aria-label=${t('hv.relations.backTo', { name: back.name })}
        @click=${() => this._send('back', { itemId })}
      >
        ${icon('chevronLeft', 20)}<span class="back-name">${back.name}</span>
      </button>`;
    }
    return html`<button
      class="tap"
      data-testid="sheet-close"
      aria-label=${t('hv.action.close')}
      @click=${() => this._leaveEdit('close')}
    >
      ${icon('close', 22)}
    </button>`;
  }

  private _renderRead(item: Item) {
    const low = isLowStock(item);
    const overdue = isOverdue(item.due_date);
    // `inspection_date` is the day the item is next due to be inspected, so
    // that day is already asking — inclusive, unlike the due date above.
    const inspectionDue = isDue(item.inspection_date);
    const parts = itemPathParts(item, this.areas);
    const customEntries = Object.entries(item.custom_fields ?? {});

    return html`
      <div class="bar">
        ${this._renderCloseOrBack()}
        <span class="crumb hv-chip-line" data-testid="sheet-path" title=${pathTitle(parts)}
          >${renderAreaChip(areaMarkName(parts.areaName, parts.path))}<span class="hv-chip-line-text"
            >${parts.path ? renderPathLine(parts.segments) : parts.areaName ? '' : t('hv.term.noLocation')}</span
          ></span
        >
        <button class="text-action" data-testid="sheet-edit" @click=${this._edit}>
          ${t('hv.action.edit')}
        </button>
      </div>

      <div class="title">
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
                class="hv-chip ${overdue ? 'error' : 'state'} ${item.checkout_note ? 'elide' : ''}"
                data-testid="sheet-out"
                title=${ifDefined(item.checkout_note ? checkedOutText(item, { overdue, withDue: true }) : undefined)}
              >
                ${checkedOutText(item, { overdue, withDue: true })}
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
      </div>

      <div class="hero">
        <button
          class="minus"
          data-testid="sheet-decrement"
          aria-label=${t('hv.row.decreaseQuantity')}
          aria-describedby=${item.checked_out ? QTY_HINT_ID : nothing}
          ?disabled=${item.checked_out || item.quantity <= 0}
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
          aria-describedby=${item.checked_out ? QTY_HINT_ID : nothing}
          ?disabled=${item.checked_out}
          @click=${() => this._emit('increment')}
        >
          ${icon('plus', 22)}
        </button>
        ${
          item.checked_out
            ? html`<p class="hint" id=${QTY_HINT_ID} data-testid="sheet-qty-hint">
              ${t('hv.sheet.checkedOutQtyHint')}
            </p>`
            : null
        }
      </div>

      ${this._renderGallery(item)} ${this._renderDocuments(item)}

      ${
        item.description
          ? html`<div class="description" data-testid="sheet-description">${item.description}</div>`
          : null
      }

      <hv-item-relations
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
      ></hv-item-relations>

      <div class="facts">
        <div class="fact location" data-testid="sheet-fact" data-key="location">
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
        </div>
        ${this._renderContainerFact(item)}
        ${item.checked_out ? this._renderCheckoutFact(item, overdue) : nothing}
        ${
          item.inspection_date
            ? this._renderDateFact(
                'inspection',
                t('hv.field.inspection_date'),
                item.inspection_date,
                inspectionDue,
                item.inspection_note,
              )
            : nothing
        }
        ${
          hasReminder(item)
            ? html`<div
                class="fact ${item.reminder_note ? 'has-note' : ''}"
                data-testid="sheet-fact"
                data-key="reminder"
              >
                <span>${t('hv.field.reminder_date')}</span>
                <span class="value ${isReminderDue(item) ? 'late' : ''}" data-testid="sheet-reminder"
                  >${reminderSummary(item)}</span
                >
                ${
                  canBumpReminder(item)
                    ? html`<button
                      class="text-action"
                      data-testid="sheet-reminder-bump"
                      title=${t('hv.sheet.markDoneTitle')}
                      ?disabled=${this.busy}
                      @click=${() => this._emit('reminder-bump')}
                    >
                      ${t('hv.sheet.markDone')}
                    </button>`
                    : null
                }
                ${this._renderNote(item.reminder_note)}
              </div>`
            : nothing
        }
        <div class="fact" data-testid="sheet-fact" data-key="threshold">
          <span>${t('hv.field.lowStock')}</span>
          <span
            class="value ${item.low_stock_threshold === null ? 'unset' : ''}"
            data-testid="sheet-threshold"
            >${item.low_stock_threshold ?? t('hv.term.notSet')}</span
          >
        </div>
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
            class="text-action"
            data-testid="sheet-copy-id"
            @click=${() => void this._copyFlash.copy(item.id)}
          >
            ${this._copyFlash.copied ? t('hv.action.copied') : t('hv.action.copy')}
          </button>
        </div>
      </div>

      ${
        this._checkoutOpen
          ? html`<div style="padding: 0 14px 14px">
            <hv-checkout-popover
              inline
              touch
              open
              data-testid="sheet-checkout"
              .item=${item}
              .mode=${item.checked_out ? 'set-due-date' : 'check-out'}
              @check-out=${(e: HvEvent<'hv-checkout-popover', 'check-out'>) => {
                this._checkoutOpen = false;
                this._emitDueDate('check-out-confirmed', e.detail.dueDate, e.detail.note);
              }}
              @set-due-date=${(e: HvEvent<'hv-checkout-popover', 'set-due-date'>) => {
                this._checkoutOpen = false;
                this._emitDueDate('set-due-date', e.detail.dueDate);
              }}
              @cancel=${(e: HvEvent<'hv-checkout-popover', 'cancel'>) => {
                // Composed: unstopped, the host would read it as the sheet closing.
                e.stopPropagation();
                this._checkoutOpen = false;
              }}
            ></hv-checkout-popover>
          </div>`
          : null
      }

      <div class="actions">
        <div class="pair">
          ${
            item.checked_out
              ? html`<button class="outline" data-testid="sheet-check-in" @click=${() => this._emit('check-in')}>
                ${icon('account', 18)}${t('hv.action.checkIn')}
              </button>`
              : html`<button
                class="outline"
                data-testid="sheet-check-out"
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
        <button class="danger" data-testid="sheet-delete" @click=${() => this._emit('request-delete')}>
          ${t('hv.action.deleteItem')}
        </button>
      </div>
    `;
  }

  private _renderEdit(item: Item) {
    return html`
      <div class="bar edit">
        <button
          class="tap"
          data-testid="sheet-back"
          aria-label=${t('hv.action.back')}
          @click=${() => this._leaveEdit('read')}
        >
          ${icon('arrowLeft', 21)}
        </button>
        <span class="heading">${t('hv.action.editItem')}</span>
      </div>
      <!-- Keyed by item id and generation: a different item, or a moved generation, is a new form. -->
      ${keyed(
        `${item.id}:${this.formGeneration}`,
        html`<hv-item-editor
        .statuses=${this.statuses}
        .areas=${this.areas}
        .media=${this.media}
        .mediaConfig=${this.mediaConfig}
        .relations=${this.relations}
        data-testid="sheet-editor"
        mobile
        noHeader
        .item=${item}
        .locations=${this.locations}
        .locationTree=${this.locationTree}
        .areaItemCounts=${this.areaItemCounts}
        .categorySuggestions=${this.categorySuggestions}
        .tagSuggestions=${this.tagSuggestions}
        .customFieldKeys=${this.customFieldKeys}
        .createLocation=${this.createLocation}
        .confirmDiscard=${this.confirmDiscard}
        .busy=${this.busy}
        .errorMessage=${this.errorMessage}
        @cancel=${(e: HvEvent<'hv-item-editor', 'cancel'>) => {
          // Composed: unstopped, the bottom sheet would read it as a dismissal.
          // The form has already asked about unsaved typing.
          e.stopPropagation();
          this._mode = 'read';
        }}
        @delete-item=${(e: HvEvent<'hv-item-editor', 'delete-item'>) => {
          // Forwarded as the read view's `request-delete`, so the host confirms once.
          e.stopPropagation();
          this._emit('request-delete');
        }}
      ></hv-item-editor>`,
      )}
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
        ${item ? (this._mode === 'edit' ? this._renderEdit(item) : this._renderRead(item)) : null}
        <slot name="conflicts" slot="footer" @slotchange=${this._onConflictsChange}></slot>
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
