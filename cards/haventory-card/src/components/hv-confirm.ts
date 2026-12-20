import { t } from '../i18n';
import { LitElement, css, html } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { emitter } from '../events';
import { tokens, base } from '../ui/tokens';
import { Modal, modalChrome, modalSheet } from '../ui/modal';
import { icon } from '../ui/icons';
import './hv-banner';

/**
 * In-app confirmation dialog, which unlike a browser confirm can carry a
 * warning strip. The caller supplies the copy and listens for `confirm` /
 * `cancel`. Focus lands on the accepting button and returns to the opener.
 */
/** One way a confirm dialog can carry its action out. */
export interface ConfirmChoice {
  value: string;
  label: string;
}

@customElement('hv-confirm')
export class HVConfirm extends LitElement {
  static override styles = [
    tokens,
    base,
    modalChrome,
    css`
      h2 {
        padding: 14px var(--hv-gutter) 8px;
      }
      .message {
        padding: 0 var(--hv-gutter) 14px;
        font-size: var(--hv-font-body);
        line-height: 1.5;
        color: var(--hv-text-secondary);
      }
      .warning {
        padding: 0 var(--hv-gutter) 14px;
      }
      fieldset {
        border: none;
        margin: 0;
        padding: 0 var(--hv-gutter) 14px;
        display: grid;
        gap: 2px;
      }
      fieldset label {
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 40px;
        font-size: var(--hv-font-body);
      }
      .actions {
        display: flex;
        justify-content: flex-end;
        align-items: center;
        gap: 8px;
        padding: 0 var(--hv-gutter) 14px;
      }
    `,
    modalSheet,
  ];

  @property({ type: Boolean, reflect: true }) open = false;
  /** Phone viewport: rise from the bottom edge instead of centring. */
  @property({ type: Boolean, reflect: true }) mobile = false;
  @property({ type: String }) heading = t('hv.confirm.heading');
  @property({ type: String }) message = '';
  /** Optional warning strip rendered above the actions. */
  @property({ type: String }) warning: string | null = null;
  @property({ type: String }) confirmLabel = t('hv.action.confirm');
  @property({ type: Boolean }) destructive = false;
  /** Ways to carry the action out, one picked; the first is picked when the dialog opens. */
  @property({ attribute: false }) choices: readonly ConfirmChoice[] | null = null;

  @state() private _choice: string | null = null;

  protected override willUpdate(changed: Map<string, unknown>): void {
    if (changed.has('open') || changed.has('choices')) this._choice = this.choices?.[0]?.value ?? null;
  }
  /** Where focus goes when the opener is gone and it would otherwise land on `<body>`. */
  @property({ attribute: false }) onOpenerGone: (() => void) | null = null;

  private readonly _emit = emitter<'hv-confirm'>(this);

  @query('#accept') private _accept?: HTMLButtonElement | null;

  private _modal = new Modal(this, {
    open: () => this.open,
    // Land focus on the confirm action so Enter completes and Escape aborts.
    initialFocus: () => this._accept,
    onOpenerGone: () => this.onOpenerGone?.(),
  });

  private _cancel = () => {
    this._emit('cancel');
  };

  private _confirm = () => {
    this._emit('confirm', { choice: this._choice });
  };

  override render() {
    if (!this.open) return null;
    return this._modal.render(
      {
        label: this.heading,
        testid: 'confirm-dialog',
        role: 'alertdialog',
        onClose: this._cancel,
      },
      html`
        <h2 class="hv-sheet-title">${this.heading}</h2>
        ${this.message ? html`<div class="message" data-testid="confirm-message">${this.message}</div>` : null}
        ${
          this.warning
            ? html`<div class="warning">
              <hv-banner kind="error" .message=${this.warning} data-testid="confirm-warning"></hv-banner>
            </div>`
            : null
        }
        ${
          this.choices?.length
            ? html`<fieldset data-testid="confirm-choices">
              <legend class="hv-sr-only">${this.heading}</legend>
              ${this.choices.map(
                (c) => html`<label>
                  <input
                    type="radio"
                    name="confirm-choice"
                    data-testid="confirm-choice"
                    .value=${c.value}
                    .checked=${this._choice === c.value}
                    @change=${() => {
                      this._choice = c.value;
                    }}
                  />${c.label}
                </label>`,
              )}
            </fieldset>`
            : null
        }
        <div class="actions">
          <button class="hv-text-button" data-testid="confirm-cancel" @click=${this._cancel}>
            ${t('hv.action.cancel')}
          </button>
          <button
            id="accept"
            class="hv-pill ${this.destructive ? 'danger' : ''}"
            data-testid="confirm-accept"
            @click=${this._confirm}
          >
            ${this.destructive ? icon('del', 15) : null}${this.confirmLabel}
          </button>
        </div>
      `,
    );
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-confirm': HVConfirm;
  }
}
