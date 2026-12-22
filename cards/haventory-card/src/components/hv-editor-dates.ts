import { t } from '../i18n';
import { LitElement, css, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';
import { emitter } from '../events';
import type { HvEvent } from '../events';
import { tokens, base } from '../ui/tokens';
import { editorFields } from '../ui/editor-fields';
import { selectChevron } from '../ui/select';
import { icon, ICON_SIZE } from '../ui/icons';
import { DEFAULT_CUSTOM_DAYS } from '../ui/relative-time';
import { dayOffsets, renderDayOffsets } from '../ui/day-offsets';
import { onDayChange } from '../ui/day-clock';
import {
  CHECKOUTS_MAX_COUNT,
  INSPECTIONS_MAX_COUNT,
  NOTE_MAX_LENGTH,
  REMINDERS_MAX_COUNT,
  REMINDER_UNITS,
  formQuantityLeft,
  newCheckoutRow,
  newInspectionRow,
  newReminderRow,
} from '../ui/item-form';
import type { CheckoutRow, FieldError, InspectionRow, ItemFormModel, ReminderRow } from '../ui/item-form';
import type { ReminderUnit } from '../store/types';
import './hv-checkout-popover';

/**
 * The editor's dates: a section for each check-out, inspection and reminder, and below them the buttons that
 * add one.
 *
 * Every row lives in the form model and is saved with the form; one with no date yet saves as nothing.
 * Re-renders at midnight for the day offsets.
 */
@customElement('hv-editor-dates')
export class HVEditorDates extends LitElement {
  static override styles = [
    tokens,
    base,
    editorFields,
    dayOffsets,
    css`
      /* The open sections, in a grid of two; the button row and the reminder take the whole width. */
      .state {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        gap: 12px;
      }
      :host([mobile]) .state {
        grid-template-columns: 1fr;
      }
      /* The reminder has three controls, and the button row and the inline dialog sit under everything. */
      .state .reminder,
      .state > .field-error,
      .add-row,
      hv-checkout-popover {
        grid-column: 1 / -1;
      }
      .add-row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .repeat {
        display: grid;
        grid-template-columns: auto minmax(0, 4.5rem) minmax(0, 7rem);
        align-items: center;
        gap: 8px;
      }
      :host([mobile]) .repeat {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      }
      :host([mobile]) .repeat > label {
        grid-column: 1 / -1;
      }
      /* Packed to the top, as the editor's .cell, inside a box stretched to its neighbour. */
      .group {
        display: grid;
        align-content: start;
        gap: 9px;
        min-width: 0;
        border: 1px solid var(--hv-divider);
        border-radius: var(--hv-radius-input);
        padding: 9px 11px 11px;
      }
      /* The caption and the section's one way out. */
      .group-head {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .group-caption {
        flex: 1;
        min-width: 0;
        display: flex;
        align-items: center;
        gap: 5px;
      }
      .group-caption .hv-icon {
        flex: none;
        opacity: 0.8;
      }
      .head-action {
        border: none;
        background: none;
        min-height: var(--hv-tap-min, auto);
        padding: 0 6px;
        font: 500 var(--hv-font-meta) var(--hv-font);
        color: var(--hv-primary-dark);
      }
      .group-body {
        display: grid;
        gap: 12px;
        min-width: 0;
      }
      .note-field {
        display: grid;
        gap: 4px;
        min-width: 0;
      }
      /* Shut, it would still take a grid row and a gap. */
      hv-checkout-popover:not([open]) {
        display: none;
      }
      .group-hint {
        font-size: var(--hv-editor-note);
        line-height: 1.4;
        color: var(--hv-text-tertiary);
      }
      :host([mobile]) .offset {
        min-height: var(--hv-tap-min, auto);
        padding: 0 15px;
        font-size: var(--hv-font-body);
      }
      :host([mobile]) .day-box input {
        min-height: 44px;
        width: 88px;
        font-size: var(--hv-input-font, 14.5px);
      }
    `,
  ];

  /** The editor's whole form model; this element reads the dates, the quantity and the name. */
  @property({ attribute: false }) model!: ItemFormModel;
  /** The form's problems once it has been refused; those of a row show inside its section. */
  @property({ attribute: false }) errors: readonly FieldError[] = [];
  @property({ type: Boolean, reflect: true }) mobile = false;

  /** The check-out dialog, and the button it hangs from on a wide screen. */
  @state() private _checkoutOpen = false;
  @state() private _checkoutAnchor: DOMRect | null = null;
  /** The inspections whose "+X days" row is showing and owns the date, by row, with its count. */
  @state() private _customDays: Readonly<Record<string, number>> = {};
  /** The test id to focus once the next render has drawn it. */
  private _pendingFocus: string | null = null;

  private readonly _emit = emitter<'hv-editor-dates'>(this);
  private _dayUnsub?: () => void;

  /** Whether the check-out dialog is showing, for the editor deciding what Escape takes back. */
  get checkoutOpen(): boolean {
    return this._checkoutOpen;
  }

  closeCheckout(): void {
    this._checkoutOpen = false;
  }

  /** Re-render at midnight, since the day offsets are worked out from today. */
  override connectedCallback(): void {
    super.connectedCallback();
    this._dayUnsub = onDayChange(() => this.requestUpdate());
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._dayUnsub?.();
    this._dayUnsub = undefined;
  }

  protected override updated(): void {
    const testid = this._pendingFocus;
    if (!testid) return;
    // A row just added is the last of its kind.
    const drawn = this.renderRoot.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`);
    const target = drawn[drawn.length - 1];
    if (!target) return;
    this._pendingFocus = null;
    target.focus();
  }

  /**
   * Focus a control after the render that draws it (a removed section's button returns only with the emptied
   * model).
   */
  private _focusWhenDrawn(testid: string) {
    this._pendingFocus = testid;
    this.requestUpdate();
  }

  private _patchCheckout(key: string, patch: Partial<CheckoutRow>) {
    this._emit('change', { checkouts: patched(this.model.checkouts, key, patch) });
  }

  private _patchInspection(key: string, patch: Partial<InspectionRow>) {
    this._emit('change', { inspections: patched(this.model.inspections, key, patch) });
  }

  private _patchReminder(key: string, patch: Partial<ReminderRow>) {
    this._emit('change', { reminders: patched(this.model.reminders, key, patch) });
  }

  private _renderError(field: string) {
    const message = this.errors.find((e) => e.field === field)?.message;
    return message
      ? html`<span class="field-error" role="alert" data-testid="editor-dates-error">${message}</span>`
      : null;
  }

  /** A section's note; held back until its date is set, since the note is dropped without one. */
  private _renderNote(
    kind: 'checkout' | 'inspection' | 'reminder',
    row: CheckoutRow | InspectionRow | ReminderRow,
    onNote: (note: string) => void,
    disabled = false,
  ) {
    const id = `editor-${kind}-note`;
    return html`<div class="note-field">
      <label class="hv-label ${disabled ? 'muted' : ''}" for=${`${id}-${row.key}`}>${t('hv.field.note')}</label>
      <input
        id=${`${id}-${row.key}`}
        class="hv-input note"
        type="text"
        maxlength=${NOTE_MAX_LENGTH}
        placeholder=${t(`hv.editor.notePlaceholder.${kind}`)}
        data-testid=${id}
        ?disabled=${disabled}
        .value=${row.note}
        @input=${(e: Event) => onNote((e.target as HTMLInputElement).value)}
      />
    </div>`;
  }

  /** A recurring date with optional repeat (blank is one-off), saved with the form. */
  private _renderReminder(row: ReminderRow) {
    const caption = `editor-reminder-caption-${row.key}`;
    const count = `editor-reminder-count-${row.key}`;
    const field = `reminder:${row.key}`;
    const error = this._renderError(field);
    return html`<div class="group reminder ${error ? 'invalid' : ''}" role="group" aria-labelledby=${caption}>
      <div class="group-head">
        <span class="hv-label group-caption" id=${caption} data-testid="editor-reminder-caption">
          ${icon('clock', 14)} ${t('hv.field.reminder_date')}
        </span>
        <button
          class="hv-icon-button"
          data-testid="editor-reminder-remove"
          aria-label=${t('hv.editor.removeReminder')}
          @click=${() => {
            this._emit('change', { reminders: without(this.model.reminders, row.key) });
            this._focusWhenDrawn('editor-add-reminder');
          }}
        >
          ${icon('close', ICON_SIZE.remove)}
        </button>
      </div>
      <div class="group-body">
        <input
          class="hv-input"
          type="date"
          aria-label=${t('hv.editor.reminderDate')}
          data-testid="editor-reminder-date"
          .value=${row.date}
          @input=${(e: Event) => this._patchReminder(row.key, { date: (e.target as HTMLInputElement).value })}
        />
        <div class="repeat">
          <label class="hv-label ${row.date ? '' : 'muted'}" for=${count}>
            ${t('hv.editor.repeatEvery')}
          </label>
          <input
            id=${count}
            class="hv-input repeat-count"
            type="number"
            min="1"
            max="1000"
            placeholder="—"
            data-testid="editor-reminder-count"
            ?disabled=${!row.date}
            title=${row.date ? '' : t('hv.editor.reminderHint')}
            .value=${row.count === null ? '' : String(row.count)}
            @input=${(e: Event) => {
              const raw = (e.target as HTMLInputElement).value.trim();
              this._patchReminder(row.key, { count: raw === '' ? null : Number(raw) });
            }}
          />
          <span class="hv-select">
            <select
              class="hv-input repeat-unit"
              aria-label=${t('hv.editor.repeatUnit')}
              data-testid="editor-reminder-unit"
              ?disabled=${!row.date}
              .value=${row.unit}
              @change=${(e: Event) =>
                this._patchReminder(row.key, { unit: (e.target as HTMLSelectElement).value as ReminderUnit })}
            >
              ${REMINDER_UNITS.map(
                (unit) => html`<option value=${unit} ?selected=${unit === row.unit}>
                  ${t(`hv.editor.unit.${unit}`)}
                </option>`,
              )}
            </select>
            ${selectChevron()}
          </span>
        </div>
        ${error}
        ${this._renderNote('reminder', row, (note) => this._patchReminder(row.key, { note }), !row.date)}
        ${
          row.date
            ? null
            : html`<span class="group-hint" data-testid="editor-reminder-hint">${t('hv.editor.reminderHint')}</span>`
        }
      </div>
    </div>`;
  }

  /** The `ui/day-offsets` quick jumps for an inspection date. */
  private _renderInspectionOffsets(row: InspectionRow) {
    const custom = this._customDays[row.key];
    const setDate = (date: string) => this._patchInspection(row.key, { date });
    return renderDayOffsets(
      { current: row.date, customOpen: custom !== undefined, customDays: custom ?? DEFAULT_CUSTOM_DAYS },
      {
        prefix: 'editor-inspection',
        onPick: (date) => {
          const open = { ...this._customDays };
          delete open[row.key];
          this._customDays = open;
          setDate(date);
        },
        onCustom: (date) => {
          this._customDays = { [row.key]: DEFAULT_CUSTOM_DAYS, ...this._customDays };
          setDate(date);
        },
        onDays: (days, date) => {
          this._customDays = { ...this._customDays, [row.key]: days };
          setDate(date ?? '');
        },
      },
    );
  }

  private _openCheckout = (e: Event) => {
    this._checkoutAnchor = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this._checkoutOpen = true;
  };

  private _renderCheckout(row: CheckoutRow) {
    const caption = `editor-checkout-caption-${row.key}`;
    const due = `editor-due-${row.key}`;
    const quantity = `editor-checkout-quantity-${row.key}`;
    const error = this._renderError(`checkout:${row.key}`);
    const dueError = this._renderError(`due:${row.key}`);
    return html`<div class="group" role="group" aria-labelledby=${caption}>
      <div class="group-head">
        <span class="hv-label group-caption" id=${caption} data-testid="editor-checkout-caption">
          ${icon('account', 14)} ${t('hv.editor.checkOutCaption')}
        </span>
        <button
          class="head-action"
          data-testid="editor-check-in"
          @click=${() => {
            this._emit('change', { checkouts: without(this.model.checkouts, row.key) });
            this._focusWhenDrawn('editor-checked-out');
          }}
        >
          ${t('hv.action.checkIn')}
        </button>
      </div>
      <div class="group-body">
        ${
          // One of one has no number to choose.
          this.model.quantity === 1 && row.quantity === 1
            ? null
            : html`<div class="note-field ${error ? 'invalid' : ''}">
              <label class="hv-label" for=${quantity}>${t('hv.checkout.quantity')}</label>
              <input
                id=${quantity}
                class="hv-input"
                type="number"
                min="1"
                data-testid="editor-checkout-quantity"
                .value=${row.quantity === null ? '' : String(row.quantity)}
                @input=${(e: Event) => {
                  const raw = (e.target as HTMLInputElement).value.trim();
                  this._patchCheckout(row.key, { quantity: raw === '' ? null : Number(raw) });
                }}
              />
              ${error}
            </div>`
        }
        <div class="note-field ${dueError ? 'invalid' : ''}">
          <label class="hv-label" for=${due}>${t('hv.field.due_date')}</label>
          <input
            id=${due}
            class="hv-input"
            type="date"
            data-testid="editor-due-date"
            .value=${row.dueDate}
            @input=${(e: Event) => this._patchCheckout(row.key, { dueDate: (e.target as HTMLInputElement).value })}
          />
          ${dueError}
        </div>
        ${this._renderNote('checkout', row, (note) => this._patchCheckout(row.key, { note }))}
      </div>
    </div>`;
  }

  private _renderInspection(row: InspectionRow) {
    const id = `editor-inspection-${row.key}`;
    const error = this._renderError(`inspection:${row.key}`);
    return html`<div class="group ${error ? 'invalid' : ''}">
      <div class="group-head">
        <label class="hv-label group-caption" for=${id} data-testid="editor-inspection-caption">
          ${icon('calendar', 14)} ${t('hv.field.inspection_date')}
        </label>
        <button
          class="hv-icon-button"
          data-testid="editor-inspection-remove"
          aria-label=${t('hv.editor.removeInspection')}
          @click=${() => {
            this._emit('change', { inspections: without(this.model.inspections, row.key) });
            this._focusWhenDrawn('editor-add-inspection');
          }}
        >
          ${icon('close', ICON_SIZE.remove)}
        </button>
      </div>
      <div class="group-body">
        <input
          id=${id}
          class="hv-input"
          type="date"
          data-testid="editor-inspection-date"
          .value=${row.date}
          @input=${(e: Event) => this._patchInspection(row.key, { date: (e.target as HTMLInputElement).value })}
        />
        ${error}
        ${this._renderInspectionOffsets(row)}
        ${this._renderNote('inspection', row, (note) => this._patchInspection(row.key, { note }), !row.date)}
      </div>
    </div>`;
  }

  /** What can still be added, one button each, in the fixed order. */
  private _renderAddRow() {
    const { checkouts, inspections, reminders } = this.model;
    const checkout = formQuantityLeft(this.model) > 0 && checkouts.length < CHECKOUTS_MAX_COUNT;
    const inspection = inspections.length < INSPECTIONS_MAX_COUNT;
    const reminder = reminders.length < REMINDERS_MAX_COUNT;
    if (!checkout && !inspection && !reminder) return null;
    return html`<div class="add-row">
      ${
        checkout
          ? html`<button class="hv-dashed" data-testid="editor-checked-out" @click=${this._openCheckout}>
            ${icon('account', 15)}${t('hv.action.checkOutEllipsis')}
          </button>`
          : null
      }
      ${
        inspection
          ? html`<button
            class="hv-dashed"
            data-testid="editor-add-inspection"
            @click=${() => {
              this._emit('change', { inspections: [...inspections, newInspectionRow()] });
              this._focusWhenDrawn('editor-inspection-date');
            }}
          >
            ${icon('plus', ICON_SIZE.add)}${t('hv.field.inspection_date')}
          </button>`
          : null
      }
      ${
        reminder
          ? html`<button
            class="hv-dashed"
            data-testid="editor-add-reminder"
            @click=${() => {
              this._emit('change', { reminders: [...reminders, newReminderRow()] });
              this._focusWhenDrawn('editor-reminder-date');
            }}
          >
            ${icon('plus', ICON_SIZE.add)}${t('hv.field.reminder_date')}
          </button>`
          : null
      }
    </div>`;
  }

  override render() {
    const model = this.model;
    const byKey = (row: { key: string }) => row.key;
    return html`<div class="state">
      ${repeat(model.checkouts, byKey, (row) => this._renderCheckout(row))}
      ${this._renderError('checkouts')}
      ${repeat(model.inspections, byKey, (row) => this._renderInspection(row))}
      ${repeat(model.reminders, byKey, (row) => this._renderReminder(row))}
      ${this._renderAddRow()}
      <hv-checkout-popover
        data-testid="editor-checkout"
        .itemName=${model.name.trim() || t('hv.editor.thisItem')}
        .left=${formQuantityLeft(model)}
        .anchor=${this._checkoutAnchor}
        ?inline=${this.mobile}
        ?touch=${this.mobile}
        ?open=${this._checkoutOpen}
        @check-out=${(e: HvEvent<'hv-checkout-popover', 'check-out'>) => {
          // A form event only: the shell would send the real command.
          e.stopPropagation();
          const { dueDate, note, quantity } = e.detail;
          const row = newCheckoutRow({ quantity: quantity ?? 1, dueDate: dueDate ?? '', note: note ?? '' });
          this._emit('change', { checkouts: [...model.checkouts, row] });
          this._checkoutOpen = false;
          // The dialog hands focus back to its opener, which this check-out may remove from the row.
          this._focusWhenDrawn('editor-due-date');
        }}
        @cancel=${(e: HvEvent<'hv-checkout-popover', 'cancel'>) => {
          e.stopPropagation();
          this._checkoutOpen = false;
        }}
      ></hv-checkout-popover>
    </div>`;
  }
}

const patched = <T extends { key: string }>(rows: readonly T[], key: string, patch: Partial<T>): T[] =>
  rows.map((row) => (row.key === key ? { ...row, ...patch } : row));

const without = <T extends { key: string }>(rows: readonly T[], key: string): T[] =>
  rows.filter((row) => row.key !== key);

declare global {
  interface HTMLElementTagNameMap {
    'hv-editor-dates': HVEditorDates;
  }
}
