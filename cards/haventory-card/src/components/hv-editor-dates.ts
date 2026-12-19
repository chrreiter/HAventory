import { t } from '../i18n';
import { LitElement, css, html } from 'lit';
import type { PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { emitter } from '../events';
import type { HvEvent } from '../events';
import { tokens, base } from '../ui/tokens';
import { editorFields, selectChevron } from '../ui/editor-fields';
import { icon, ICON_SIZE } from '../ui/icons';
import { DEFAULT_CUSTOM_DAYS } from '../ui/relative-time';
import { dayOffsets, renderDayOffsets } from '../ui/day-offsets';
import { onDayChange } from '../ui/day-clock';
import { DEFAULT_REMINDER_UNIT, NOTE_MAX_LENGTH, REMINDER_UNITS } from '../ui/item-form';
import type { ItemFormModel } from '../ui/item-form';
import type { Item, ReminderUnit } from '../store/types';
import './hv-checkout-popover';

/**
 * The item editor's dates: the check-out with its due date (live only while
 * out), the unrelated inspection date, and the reminder. A function that is in
 * use shows as a section; an unused one is a button in the row below the
 * sections. Checking out writes `checkedOut` into the form model rather than
 * sending the command, since a new item has no id yet. It owns the check-out
 * dialog's open state and the inspection field's "+X days" row; the values are
 * the editor's, which this element hears back as `.model` after each `change`.
 *
 * An inspection or reminder section the user opened but has not filled exists
 * only here. The editor renders this element keyed by item id, so a different
 * item, a fresh create form or a reopened item starts with every empty section
 * closed.
 *
 * The day offsets are computed from today, so it re-renders at midnight.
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

  /** The editor's whole form model; this element reads the dates, the reminder and the name. */
  @property({ attribute: false }) model!: ItemFormModel;
  /** The item being edited, for the check-out dialog's own suggestions; null while creating. */
  @property({ attribute: false }) item: Item | null = null;
  @property({ type: Boolean, reflect: true }) mobile = false;

  /** The check-out dialog, and the button it hangs from on a wide screen. */
  @state() private _checkoutOpen = false;
  @state() private _checkoutAnchor: DOMRect | null = null;
  /** The inspection field's "+X days" row is showing, and owns the date. */
  @state() private _inspectionCustomOpen = false;
  @state() private _inspectionCustomDays = DEFAULT_CUSTOM_DAYS;
  /**
   * Sections shown. Once the model has shown a date, or the user asked for the
   * section, it stays until removed, so emptying its date with the native
   * input does not close it under the finger. Check-out is read off the model.
   */
  @state() private _inspectionOpen = false;
  @state() private _reminderOpen = false;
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

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (!changed.has('model')) return;
    if (this.model.inspectionDate) this._inspectionOpen = true;
    if (this.model.reminderDate) this._reminderOpen = true;
  }

  protected override updated(): void {
    const testid = this._pendingFocus;
    if (!testid) return;
    const target = this.renderRoot.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
    if (!target) return;
    this._pendingFocus = null;
    target.focus();
  }

  /**
   * Focus a control once it is drawn. A removed section's button comes back
   * only after the editor has handed this element the emptied model, so the
   * request waits for the render that has it.
   */
  private _focusWhenDrawn(testid: string) {
    this._pendingFocus = testid;
    this.requestUpdate();
  }

  /**
   * A section's one-line note. Without its date an inspection or reminder
   * drops the note on save, so the field waits for the date.
   */
  private _renderNote(
    kind: 'checkout' | 'inspection' | 'reminder',
    value: string,
    field: 'checkoutNote' | 'inspectionNote' | 'reminderNote',
    placeholder: string,
    disabled = false,
  ) {
    const id = `editor-${kind}-note`;
    return html`<div class="note-field">
      <label class="hv-label ${disabled ? 'muted' : ''}" for=${id}>${t('hv.field.note')}</label>
      <input
        id=${id}
        class="hv-input"
        type="text"
        maxlength=${NOTE_MAX_LENGTH}
        placeholder=${placeholder}
        data-testid=${id}
        ?disabled=${disabled}
        .value=${value}
        @input=${(e: Event) => this._emit('change', { [field]: (e.target as HTMLInputElement).value })}
      />
    </div>`;
  }

  /**
   * A date that comes round again, with an optional repeat (blank is a one-off).
   * Saved with the rest of the form, not through `haventory/reminder/set`.
   */
  private _renderReminderFields() {
    const model = this.model;
    return html`<div class="group reminder" role="group" aria-labelledby="editor-reminder-caption">
      <div class="group-head">
        <span class="hv-label group-caption" id="editor-reminder-caption" data-testid="editor-reminder-caption">
          ${icon('clock', 14)} ${t('hv.field.reminder_date')}
        </span>
        <button
          class="hv-icon-button"
          data-testid="editor-reminder-remove"
          aria-label=${t('hv.editor.removeReminder')}
          @click=${this._removeReminder}
        >
          ${icon('close', ICON_SIZE.remove)}
        </button>
      </div>
      <div class="group-body">
        <input
          id="editor-reminder-date"
          class="hv-input"
          type="date"
          aria-label=${t('hv.editor.reminderDate')}
          data-testid="editor-reminder-date"
          .value=${model.reminderDate}
          @input=${(e: Event) => this._emit('change', { reminderDate: (e.target as HTMLInputElement).value })}
        />
        <div class="repeat">
          <label class="hv-label ${model.reminderDate ? '' : 'muted'}" for="editor-reminder-count">
            ${t('hv.editor.repeatEvery')}
          </label>
          <input
            id="editor-reminder-count"
            class="hv-input repeat-count"
            type="number"
            min="1"
            max="1000"
            placeholder="—"
            data-testid="editor-reminder-count"
            ?disabled=${!model.reminderDate}
            title=${model.reminderDate ? '' : t('hv.editor.reminderHint')}
            .value=${model.reminderCount === null ? '' : String(model.reminderCount)}
            @input=${(e: Event) => {
              const raw = (e.target as HTMLInputElement).value.trim();
              this._emit('change', { reminderCount: raw === '' ? null : Number(raw) });
            }}
          />
          <span class="hv-select">
            <select
              class="hv-input repeat-unit"
              aria-label=${t('hv.editor.repeatUnit')}
              data-testid="editor-reminder-unit"
              ?disabled=${!model.reminderDate}
              .value=${model.reminderUnit}
              @change=${(e: Event) =>
                this._emit('change', { reminderUnit: (e.target as HTMLSelectElement).value as ReminderUnit })}
            >
              ${REMINDER_UNITS.map(
                (unit) => html`<option value=${unit} ?selected=${unit === model.reminderUnit}>
                  ${t(`hv.editor.unit.${unit}`)}
                </option>`,
              )}
            </select>
            ${selectChevron()}
          </span>
        </div>
        ${this._renderNote(
          'reminder',
          model.reminderNote,
          'reminderNote',
          t('hv.editor.notePlaceholder.reminder'),
          !model.reminderDate,
        )}
        ${
          model.reminderDate
            ? null
            : html`<span class="group-hint" data-testid="editor-reminder-hint">${t('hv.editor.reminderHint')}</span>`
        }
      </div>
    </div>`;
  }

  /** The `ui/day-offsets` quick jumps for the inspection date. */
  private _renderInspectionOffsets(current: string) {
    return renderDayOffsets(
      {
        current,
        customOpen: this._inspectionCustomOpen,
        customDays: this._inspectionCustomDays,
      },
      {
        prefix: 'editor-inspection',
        onPick: (date) => {
          this._inspectionCustomOpen = false;
          this._emit('change', { inspectionDate: date });
        },
        onCustom: (date) => {
          this._inspectionCustomOpen = true;
          this._emit('change', { inspectionDate: date });
        },
        onDays: (days, date) => {
          this._inspectionCustomDays = days;
          this._emit('change', { inspectionDate: date ?? '' });
        },
      },
    );
  }

  private _removeInspection = () => {
    this._inspectionCustomOpen = false;
    this._inspectionOpen = false;
    this._emit('change', { inspectionDate: '', inspectionNote: '' });
    this._focusWhenDrawn('editor-add-inspection');
  };

  private _removeReminder = () => {
    this._reminderOpen = false;
    this._emit('change', {
      reminderDate: '',
      reminderCount: null,
      reminderUnit: DEFAULT_REMINDER_UNIT,
      reminderNote: '',
    });
    this._focusWhenDrawn('editor-add-reminder');
  };

  private _checkIn = () => {
    this._emit('change', { checkedOut: false, dueDate: '', checkoutNote: '' });
    this._focusWhenDrawn('editor-checked-out');
  };

  private _openCheckout = (e: Event) => {
    this._checkoutAnchor = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this._checkoutOpen = true;
  };

  /** One check-out, drawn from what it is passed rather than from the model, so a second would be a second call. */
  private _renderCheckout(checkout: { dueDate: string; note: string }) {
    return html`<div class="group" role="group" aria-labelledby="editor-checkout-caption">
      <div class="group-head">
        <span class="hv-label group-caption" id="editor-checkout-caption" data-testid="editor-checkout-caption">
          ${icon('account', 14)} ${t('hv.editor.checkOutCaption')}
        </span>
        <button class="head-action" data-testid="editor-check-in" @click=${this._checkIn}>
          ${t('hv.action.checkIn')}
        </button>
      </div>
      <div class="group-body">
        <label class="hv-label" for="editor-due">${t('hv.field.due_date')}</label>
        <input
          id="editor-due"
          class="hv-input"
          type="date"
          data-testid="editor-due-date"
          .value=${checkout.dueDate}
          @input=${(e: Event) => this._emit('change', { dueDate: (e.target as HTMLInputElement).value })}
        />
        ${this._renderNote('checkout', checkout.note, 'checkoutNote', t('hv.editor.notePlaceholder.checkout'))}
      </div>
    </div>`;
  }

  private _renderInspection(date: string, note: string) {
    return html`<div class="group">
      <div class="group-head">
        <label class="hv-label group-caption" for="editor-inspection" data-testid="editor-inspection-caption">
          ${icon('calendar', 14)} ${t('hv.field.inspection_date')}
        </label>
        <button
          class="hv-icon-button"
          data-testid="editor-inspection-remove"
          aria-label=${t('hv.editor.removeInspection')}
          @click=${this._removeInspection}
        >
          ${icon('close', ICON_SIZE.remove)}
        </button>
      </div>
      <div class="group-body">
        <input
          id="editor-inspection"
          class="hv-input"
          type="date"
          data-testid="editor-inspection-date"
          .value=${date}
          @input=${(e: Event) => this._emit('change', { inspectionDate: (e.target as HTMLInputElement).value })}
        />
        ${this._renderInspectionOffsets(date)}
        ${this._renderNote('inspection', note, 'inspectionNote', t('hv.editor.notePlaceholder.inspection'), !date)}
      </div>
    </div>`;
  }

  /** The unused functions, one button each, in the fixed order. */
  private _renderAddRow(checkedOut: boolean) {
    if (checkedOut && this._inspectionOpen && this._reminderOpen) return null;
    return html`<div class="add-row">
      ${
        checkedOut
          ? null
          : html`<button class="hv-dashed" data-testid="editor-checked-out" @click=${this._openCheckout}>
            ${icon('account', 15)}${t('hv.action.checkOutEllipsis')}
          </button>`
      }
      ${
        this._inspectionOpen
          ? null
          : html`<button
            class="hv-dashed"
            data-testid="editor-add-inspection"
            @click=${() => {
              this._inspectionOpen = true;
              this._focusWhenDrawn('editor-inspection-date');
            }}
          >
            ${icon('plus', ICON_SIZE.add)}${t('hv.field.inspection_date')}
          </button>`
      }
      ${
        this._reminderOpen
          ? null
          : html`<button
            class="hv-dashed"
            data-testid="editor-add-reminder"
            @click=${() => {
              this._reminderOpen = true;
              this._focusWhenDrawn('editor-reminder-date');
            }}
          >
            ${icon('plus', ICON_SIZE.add)}${t('hv.field.reminder_date')}
          </button>`
      }
    </div>`;
  }

  override render() {
    const model = this.model;
    return html`<div class="state">
      ${model.checkedOut ? this._renderCheckout({ dueDate: model.dueDate, note: model.checkoutNote }) : null}
      ${this._inspectionOpen ? this._renderInspection(model.inspectionDate, model.inspectionNote) : null}
      ${this._reminderOpen ? this._renderReminderFields() : null}
      ${this._renderAddRow(model.checkedOut)}
      <hv-checkout-popover
        data-testid="editor-checkout"
        .item=${this.item}
        .itemName=${model.name.trim() || t('hv.editor.thisItem')}
        .anchor=${this._checkoutAnchor}
        ?inline=${this.mobile}
        ?touch=${this.mobile}
        ?open=${this._checkoutOpen}
        @check-out=${(e: HvEvent<'hv-checkout-popover', 'check-out'>) => {
          // A form event only: the shell would send the real command.
          e.stopPropagation();
          const { dueDate, note } = e.detail;
          this._emit('change', { checkedOut: true, dueDate: dueDate ?? '', checkoutNote: note ?? '' });
          this._checkoutOpen = false;
          // The dialog hands focus back to its opener, which this check-out removes from the row.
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

declare global {
  interface HTMLElementTagNameMap {
    'hv-editor-dates': HVEditorDates;
  }
}
