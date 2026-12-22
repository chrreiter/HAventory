import { t } from '../i18n';
import { LitElement, css, html } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { tokens, base } from '../ui/tokens';
import { focusLoop } from '../ui/dialog-focus';
import { onEscape } from '../ui/keyboard';
import { icon } from '../ui/icons';
import { DEFAULT_CUSTOM_DAYS, addDays, formatDate } from '../ui/relative-time';
import { dayOffsets, renderDayOffsets } from '../ui/day-offsets';
import { OverlayLayer } from '../ui/modal';
import { emitter } from '../events';
import { NOTE_MAX_LENGTH, hasFullYear } from '../ui/item-form';
import { checkoutLine } from '../ui/row-chrome';
import { checkoutsOf, quantityLeft } from '../store/item-functions';
import type { Item } from '../store/types';

/** Offset the popover pre-selects when it opens. */
const DEFAULT_OFFSET = 7;

/**
 * Check-out with an optional due date, defaulted but skippable; also the pick of what came back when an item
 * has several check-outs.
 *
 * `inline` draws it inside the caller's body; `touch` sizes it for fingers. Otherwise it anchors to its opener,
 * or centres.
 */
@customElement('hv-checkout-popover')
export class HVCheckoutPopover extends LitElement {
  static override styles = [
    tokens,
    base,
    dayOffsets,
    css`
      :host {
        display: block;
      }
      .scrim {
        position: fixed;
        inset: 0;
      }
      /* Anchored, the scrim only catches the dismissing click. Centred, it dims
         like the confirm dialog it stands beside. */
      .scrim.dim {
        background: var(--hv-scrim);
      }
      .card {
        position: fixed;
        width: 300px;
        max-width: calc(100vw - 16px);
        box-sizing: border-box;
        background: var(--hv-surface);
        color: var(--hv-text);
        border-radius: var(--hv-radius-panel);
        box-shadow: var(--hv-shadow-dialog);
        overflow: hidden auto;
      }
      :host([inline]) .card {
        position: static;
        width: auto;
        border: 1px solid var(--hv-primary);
        box-shadow: none;
        background: var(--hv-surface-raised);
        /* Clears the editor's pinned Save bar when the step scrolls itself into view. */
        scroll-margin-bottom: 80px;
      }
      .head .sub {
        font-size: var(--hv-font-meta);
        color: var(--hv-text-secondary);
        line-height: 1.45;
      }
      .body {
        padding: 0 var(--hv-gutter) 12px;
        display: grid;
        gap: 8px;
      }
      :host([touch]) .offset {
        min-height: 40px;
        padding: 0 15px;
        font-size: var(--hv-font-body);
      }
      :host([touch]) .day-box input {
        min-height: 44px;
        width: 88px;
        font-size: var(--hv-input-font, 14.5px);
      }
      .date {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 12px;
        border: 1px solid var(--hv-primary);
        border-radius: var(--hv-radius-input);
        font-size: var(--hv-font-body);
      }
      :host([touch]) .date {
        min-height: 48px;
        font-size: var(--hv-input-font, 13.5px);
      }
      .date input {
        flex: 1;
        min-width: 0;
        border: none;
        background: none;
        outline: none;
        font: inherit;
        color: inherit;
      }
      .note {
        display: grid;
        gap: 4px;
      }
      :host([touch]) .note input {
        min-height: 48px;
        font-size: var(--hv-input-font, 14.5px);
      }
      /* The number stays typed in for a count that would take many presses. */
      .count {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: var(--hv-font-body);
        color: var(--hv-text-secondary);
      }
      .count input {
        width: 5.5rem;
        text-align: center;
      }
      .count .hv-text-button {
        margin-left: auto;
      }
      .returns {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: 4px;
        max-height: 40dvh;
        overflow-y: auto;
      }
      .returns li {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .returns .what {
        flex: 1;
        min-width: 0;
        overflow-wrap: anywhere;
        font-size: var(--hv-font-body);
      }
      .date.none {
        border-color: var(--hv-divider);
        color: var(--hv-text-tertiary);
      }
      /* Three buttons do not fit across 300px once the confirm label carries a
         date, so the no-date button takes a row of its own. */
      .actions {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        padding: 0 12px 14px;
      }
      .actions .none-button {
        flex-basis: 100%;
      }
      :host(:not([touch])) .actions .none-button {
        text-align: left;
      }
      :host([touch]) .actions {
        display: grid;
        gap: 9px;
      }
      .actions .spacer {
        margin-left: auto;
      }
      .confirm {
        border: none;
        border-radius: var(--hv-radius-chip);
        background: var(--hv-primary);
        color: var(--hv-text-on-primary);
        padding: 8px var(--hv-gutter);
        font: 500 var(--hv-font-body) var(--hv-font);
      }
      :host([touch]) .confirm {
        min-height: 50px;
        font-size: var(--hv-font-body-lg);
      }
      :host([touch]) .none-button {
        min-height: 48px;
        border: 1px solid var(--hv-input-border);
        background: none;
        color: var(--hv-chip-text);
        border-radius: var(--hv-radius-chip);
        font: 400 var(--hv-font-body-lg) var(--hv-font);
      }
    `,
  ];

  @property({ attribute: false }) item: Item | null = null;
  @property({ type: Boolean, reflect: true }) open = false;
  /** Draw as a step inside the caller's body instead of placing itself. */
  @property({ type: Boolean, reflect: true }) inline = false;
  /** Size the controls for a finger. */
  @property({ type: Boolean, reflect: true }) touch = false;
  /** Rectangle of the control that opened it; anchors to this when given one. */
  @property({ attribute: false }) anchor: DOMRect | null = null;
  /**
   * `check-out` adds a check-out; `set-due-date` changes the date of an item's only one; `check-in` asks which
   * of several came back.
   */
  @property({ type: String }) mode: 'check-out' | 'set-due-date' | 'check-in' = 'check-out';
  /** How many can go out, where `item` does not say; null with no item asks for no number. */
  @property({ attribute: false }) left: number | null = null;
  /** Heading name when there is no saved item, as for an item still being created. */
  @property({ type: String }) itemName = '';

  @state() private _due: string | null = null;
  /** How many go out, as typed; null for an empty box. */
  @state() private _quantity: number | null = 1;
  /** The check-out's note as typed; a due-date change has none. */
  @state() private _note = '';
  /** The +X days field is showing, and owns the date instead of a preset. */
  @state() private _customOpen = false;
  @state() private _customDays = DEFAULT_CUSTOM_DAYS;

  private readonly _emit = emitter<'hv-checkout-popover'>(this);

  @query('.card') private _card!: HTMLElement | null;

  /** Opening a surface must put focus in it, or Escape never reaches it. */
  private readonly _layer = new OverlayLayer(this, { open: () => this.open, panel: () => this._card });

  protected override updated(changed: Map<string, unknown>) {
    // Inline it can open below the fold, and the focus above does not scroll.
    if (changed.has('open') && this.open && this.inline) this._card?.scrollIntoView?.({ block: 'nearest' });
  }

  protected override willUpdate(changed: Map<string, unknown>) {
    if (changed.has('open') && this.open) {
      this._due = (this.mode === 'set-due-date' && this.item?.due_date) || addDays(DEFAULT_OFFSET);
      this._quantity = 1;
      this._customOpen = false;
      this._customDays = DEFAULT_CUSTOM_DAYS;
      this._note = '';
    }
  }

  private get _left(): number | null {
    return this.left ?? (this.item ? quantityLeft(this.item) : null);
  }

  /** Asked only where there is a choice. */
  private get _asksQuantity(): boolean {
    return this.mode === 'check-out' && (this._left ?? 0) > 1;
  }

  private get _quantityValid(): boolean {
    const quantity = this._quantity;
    return (
      !this._asksQuantity ||
      (quantity !== null && Number.isInteger(quantity) && quantity >= 1 && quantity <= (this._left ?? 0))
    );
  }

  private _checkIn(checkoutId: string | null) {
    this.open = false;
    if (this.item) this._emit('check-in', { itemId: this.item.id, ...(checkoutId ? { checkoutId } : {}) });
  }

  private _commit(dueDate: string | null) {
    this.open = false;
    const itemId = this.item?.id ?? null;
    if (this.mode === 'set-due-date') {
      this._emit('set-due-date', { itemId, dueDate });
      return;
    }
    const note = this._note.trim();
    this._emit('check-out', {
      itemId,
      dueDate,
      ...(note ? { note } : {}),
      ...(this._asksQuantity && this._quantity !== null ? { quantity: this._quantity } : {}),
    });
  }

  private _cancel = () => {
    this.open = false;
    this._emit('cancel');
  };

  private get _position(): string {
    if (!this.anchor) return 'top: 20dvh; left: 50%; transform: translateX(-50%);';
    const width = 300;
    const gap = 6;
    const viewportHeight = window.innerHeight;
    const left = Math.max(8, Math.min(this.anchor.left, window.innerWidth - width - 8));
    // Roughly the card's height; it hangs above the anchor when that much room
    // is not left below.
    const height = this._asksQuantity ? 480 : 370;
    const below = viewportHeight - this.anchor.bottom - gap;
    const above = this.anchor.top - gap;
    const hangs = below < height && above > below;
    const side = hangs
      ? `bottom: ${Math.round(viewportHeight - this.anchor.top + gap)}px`
      : `top: ${Math.round(this.anchor.bottom + gap)}px`;
    // A window too low for the card either way scrolls it instead of cutting off its buttons.
    return `${side}; left: ${left}px; max-height: ${Math.round((hangs ? above : below) - 8)}px;`;
  }

  /** How many of what is left go out. */
  private _renderQuantity(left: number) {
    const quantity = this._quantity ?? 0;
    const set = (value: number | null) => {
      this._quantity = value;
    };
    return html`<div class="note">
      <label class="hv-label" for="checkout-quantity">${t('hv.checkout.quantity')}</label>
      <div class="count">
        <button
          class="hv-icon-button outline"
          data-testid="checkout-fewer"
          aria-label=${t('hv.checkout.fewer')}
          ?disabled=${quantity <= 1}
          @click=${() => set(Math.min(quantity - 1, left))}
        >
          ${icon('minus', 16)}
        </button>
        <input
          id="checkout-quantity"
          class="hv-input"
          type="number"
          inputmode="numeric"
          min="1"
          max=${left}
          data-testid="checkout-quantity"
          .value=${this._quantity === null ? '' : String(this._quantity)}
          @input=${(e: Event) => {
            const raw = (e.target as HTMLInputElement).value.trim();
            set(raw === '' ? null : Number(raw));
          }}
        />
        <button
          class="hv-icon-button outline"
          data-testid="checkout-more"
          aria-label=${t('hv.checkout.more')}
          ?disabled=${quantity >= left}
          @click=${() => set(Math.max(1, quantity + 1))}
        >
          ${icon('plus', 16)}
        </button>
        <span data-testid="checkout-left">${t('hv.checkout.ofLeft', { count: left })}</span>
        <button class="hv-text-button inline" data-testid="checkout-all" @click=${() => set(left)}>
          ${t('hv.checkout.all')}
        </button>
      </div>
    </div>`;
  }

  /** Every check-out of the item, each with its own way back in. */
  private _renderReturns(item: Item) {
    return html`<div class="body">
        <ul class="returns">
          ${checkoutsOf(item).map(
            (checkout) => html`<li data-testid="checkin-entry" data-id=${checkout.id}>
              <span class="what" id=${`checkin-${checkout.id}`}>${checkoutLine(checkout)}</span>
              <button
                class="hv-pill outline"
                data-testid="checkin-one"
                aria-describedby=${`checkin-${checkout.id}`}
                @click=${() => this._checkIn(checkout.id)}
              >
                ${t('hv.action.checkIn')}
              </button>
            </li>`,
          )}
        </ul>
      </div>
      <div class="actions">
        ${this.touch ? null : html`<span class="spacer"></span>`}
        <button class="hv-text-button" data-testid="checkout-cancel" @click=${this._cancel}>
          ${t('hv.action.cancel')}
        </button>
        <button class="confirm" data-testid="checkin-all" @click=${() => this._checkIn(null)}>
          ${t('hv.action.checkInAll')}
        </button>
      </div>`;
  }

  override render() {
    const subject = this.item?.name || this.itemName;
    if (!this.open || !subject) return null;
    const z = this._layer.z;
    const [title, label] = {
      'check-out': [t('hv.checkout.checkOutNamed', { name: subject }), null],
      'check-in': [t('hv.checkout.checkInNamed', { name: subject }), null],
      'set-due-date': [t('hv.checkout.setADueDate'), t('hv.checkout.setDueDate')],
    }[this.mode];

    const card = html`
      <div
        class="card"
        role="dialog"
        aria-modal="true"
        aria-label=${label ?? title}
        data-testid="checkout-popover"
        style=${this.inline ? '' : `z-index:${z + 1}; ${this._position}`}
        @keydown=${onEscape(() => this._cancel())}
      >
        <div class="hv-sheet-head stack head">
          <div class="hv-sheet-title" data-testid="checkout-title">${title}</div>
          <div class="sub">${this.mode === 'check-in' ? t('hv.checkout.checkInSub') : t('hv.checkout.sub')}</div>
        </div>
        ${this.mode === 'check-in' && this.item ? this._renderReturns(this.item) : this._renderDue()}
      </div>
    `;

    if (this.inline) return card;
    return html`
      <div
        class="scrim ${this.anchor ? '' : 'dim'}"
        role="presentation"
        style="z-index:${z}"
        @click=${this._cancel}
      ></div>
      ${focusLoop(card)}
    `;
  }

  /** The check-out's own fields, and its buttons. */
  private _renderDue() {
    const settingOnly = this.mode === 'set-due-date';
    const action = settingOnly ? t('hv.action.set') : t('hv.action.checkOut');
    return html`
        <div class="body">
          ${
            this._asksQuantity
              ? html`${this._renderQuantity(this._left ?? 0)}
                <span class="hv-label">${t('hv.field.due_date')}</span>`
              : null
          }
          ${renderDayOffsets(
            { current: this._due, customOpen: this._customOpen, customDays: this._customDays },
            {
              prefix: 'checkout',
              onPick: (date) => {
                this._customOpen = false;
                this._due = date;
              },
              onCustom: (date) => {
                this._customOpen = true;
                this._due = date;
              },
              // A cleared box leaves no due date, and the confirm button
              // disables itself on one.
              onDays: (days, date) => {
                this._customDays = days;
                this._due = date;
              },
            },
          )}
          <label class="date ${this._due ? '' : 'none'}" data-testid="checkout-date">
            ${icon('calendar', 17)}
            <span class="hv-sr-only">${t('hv.field.due_date')}</span>
            <input
              type="date"
              .value=${this._due ?? ''}
              @input=${(e: Event) => {
                this._due = (e.target as HTMLInputElement).value || null;
              }}
            />
            <span data-testid="checkout-date-label"
              >${this._due ? formatDate(this._due) : t('hv.checkout.noDueDate')}</span
            >
          </label>
          ${
            settingOnly
              ? null
              : html`<div class="note">
                <label class="hv-label" for="checkout-note">${t('hv.field.note')}</label>
                <input
                  id="checkout-note"
                  class="hv-input"
                  type="text"
                  maxlength=${NOTE_MAX_LENGTH}
                  placeholder=${t('hv.editor.notePlaceholder.checkout')}
                  data-testid="checkout-note"
                  .value=${this._note}
                  @input=${(e: Event) => {
                    this._note = (e.target as HTMLInputElement).value;
                  }}
                />
              </div>`
          }
        </div>
        <div class="actions">
          <button
            class="hv-text-button none-button"
            data-testid="checkout-no-date"
            ?disabled=${!this._quantityValid}
            @click=${() => this._commit(null)}
          >
            ${settingOnly ? t('hv.checkout.clearDueDate') : t('hv.checkout.withoutDueDate')}
          </button>
          ${this.touch ? null : html`<span class="spacer"></span>`}
          <button class="hv-text-button" data-testid="checkout-cancel" @click=${this._cancel}>
            ${t('hv.action.cancel')}
          </button>
          <button
            class="confirm"
            data-testid="checkout-confirm"
            ?disabled=${!this._due || !hasFullYear(this._due) || !this._quantityValid}
            @click=${() => this._commit(this._due)}
          >
            ${this._due ? t('hv.checkout.confirmWithDate', { action, date: formatDate(this._due) }) : action}
          </button>
        </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-checkout-popover': HVCheckoutPopover;
  }
}
