import { LitElement, css, html } from 'lit';
import { customElement, property, query } from 'lit/decorators.js';
import { emitter } from '../events';
import { tokens, base } from '../ui/tokens';
import { chip } from '../ui/chip';
import { browseRow, renderCheckLead } from '../ui/browse-row';
import { Picker, pickerChrome } from '../ui/picker';
import { icon, ICON_SIZE } from '../ui/icons';
import { AfterPress } from '../ui/after-press';
import { focusStranded } from '../ui/dialog-focus';
import { onEscape } from '../ui/keyboard';
import { rovingTarget } from '../ui/roving-list';

/** One entry of the list. `label` may be a template, such as a chip. */
export interface ChoiceOption {
  value: string;
  label: unknown;
}

const LIST_ID = 'choice-list';

/** The card's select: a field that opens a list below itself, as the location picker does. Sends `pick`. */
@customElement('hv-choice')
export class HVChoice extends LitElement {
  static override styles = [
    tokens,
    base,
    chip,
    browseRow,
    pickerChrome,
    css`
      :host {
        display: block;
        min-width: 0;
      }
      /* Opened low in a form, the list stops above the form's pinned buttons. */
      .hv-holder {
        scroll-margin-bottom: var(--hv-pinned-height, 0px);
      }
      /* Trigger and list become items of the host's grid or flex row, the list on a line of its own. */
      :host([inline]) {
        display: contents;
      }
      :host([inline]) button.hv-field {
        grid-area: var(--hv-choice-area, auto);
        flex: 1 1 140px;
      }
      :host([inline]) .hv-holder {
        box-sizing: border-box;
        grid-column: 1 / -1;
        flex: 1 0 100%;
        order: 1;
        margin-top: 0;
      }
    `,
  ];

  @property({ attribute: false }) options: readonly ChoiceOption[] = [];
  @property({ type: String }) value = '';
  /** The field's accessible name; a visible label is the host's. */
  @property({ type: String }) label = '';
  /** The trigger's test id; the rows add `-option`. */
  @property({ type: String }) testid = '';
  @property({ type: Boolean }) disabled = false;
  /** For a field that shares its row with others. */
  @property({ type: Boolean, reflect: true }) inline = false;
  @property({ type: Boolean, reflect: true }) mobile = false;

  @query('button[aria-controls]') private _trigger!: HTMLButtonElement | null;
  @query('.hv-holder') private _holder!: HTMLElement | null;

  private _opening = false;
  private readonly _list = new Picker(this, { onOpen: () => (this._opening = true) });
  private readonly _emit = emitter<'hv-choice'>(this);
  private readonly _left = new AfterPress(this, () => {
    if (!this.shadowRoot?.activeElement && !focusStranded()) this._list.close();
  });

  /** On the shadow root: at the element itself every event's target reads as the element. */
  protected override firstUpdated() {
    this.renderRoot.addEventListener('focusout', this._left.blur);
    this.renderRoot.addEventListener('keydown', this._onKeydown as EventListener);
    // WebKit drops the focus when a button is pressed, which would close the list before the click.
    this.renderRoot.addEventListener('mousedown', (e) => e.preventDefault());
  }

  override focus(): void {
    this._trigger?.focus();
  }

  private get _rows(): HTMLElement[] {
    return [...this.renderRoot.querySelectorAll<HTMLElement>('.hv-browse-row')];
  }

  protected override updated() {
    if (!this._opening) return;
    this._opening = false;
    // Optional: a test DOM without layout has no scrollIntoView.
    this._holder?.scrollIntoView?.({ block: 'nearest' });
    const rows = this._rows;
    (rows.find((row) => row.dataset.value === this.value) ?? rows[0])?.focus();
  }

  private _onKeydown = (e: KeyboardEvent) => {
    if (!this._list.open) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      e.stopPropagation();
      this._trigger?.click();
    } else if (e.key === 'Tab') {
      // Focus is back on the trigger before the browser moves it on from there.
      this._list.close();
    } else if (!onEscape(() => this._list.close())(e)) {
      rovingTarget(e, this._rows)?.focus();
    }
  };

  override render() {
    const picked = this.options.find((option) => option.value === this.value);
    return this._list.render(
      {
        triggerClass: `hv-field ${this.value ? '' : 'empty'}`,
        testid: this.testid,
        holderId: LIST_ID,
        disabled: this.disabled,
        trigger: html`<span class="hv-sr-only">${this.label}</span
          ><span class="value">${picked?.label ?? this.value}</span>${icon('chevronDown', ICON_SIZE.chevron)}`,
      },
      () =>
        this.options.map((option) => {
          const on = option === picked;
          return html`<button
            class="hv-browse-row ${on ? 'selected' : ''}"
            data-testid=${`${this.testid}-option`}
            data-value=${option.value}
            aria-pressed=${String(on)}
            tabindex="-1"
            @click=${() => {
              this._emit('pick', { value: option.value });
              this._list.close();
            }}
          >
            ${renderCheckLead(on)}
            <span class="hv-browse-row-label">${option.label}</span>
          </button>`;
        }),
    );
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-choice': HVChoice;
  }
}
