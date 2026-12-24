import { css, html } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import type { ReactiveControllerHost, TemplateResult } from 'lit';
import { focusStranded } from './dialog-focus';

/**
 * A trigger, the holder it opens, and the `aria-expanded` / `aria-controls` pair, drawn into the host's
 * template. The holder stays in the DOM so `aria-controls` resolves.
 */

/** The trigger drawn as a field, and the box it opens. Listed after `base` by every host of a `Picker`. */
export const pickerChrome = css`
  /* Picker trigger: a glyph, the picked value and a chevron. */
  button.hv-field {
    display: flex;
    width: 100%;
    text-align: left;
  }
  button.hv-field > .value {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button.hv-field.empty > .value {
    color: var(--hv-text-tertiary);
  }

  button.hv-field > .value + .hv-icon {
    color: var(--hv-text-secondary);
  }
  button.hv-field:disabled {
    background: var(--hv-input-bg);
    border-color: var(--hv-divider);
    cursor: not-allowed;
  }
  button.hv-field:disabled > * {
    color: var(--hv-text-tertiary);
  }

  /* The box a picker opens, in flow so a scroll cannot move it off its field. */
  .hv-holder {
    margin-top: 6px;
    border: 1px solid var(--hv-divider);
    border-radius: var(--hv-radius-input);
    background: var(--hv-surface);
    max-height: var(--hv-holder-height, 220px);
    overflow: auto;
    padding: 4px 0;
  }
  /* A list opened inside another box scrolls with that box. */
  .hv-holder > * {
    --hv-holder-height: none;
    --hv-pinned-height: 0px;
  }
`;

export interface PickerOptions {
  /** Run when the box opens, for a host that lets one of several be open at a time. */
  onOpen?: () => void;
  /** Run when the box shuts, for a host that discards state kept inside it. */
  onClose?: () => void;
}

/** What the trigger is called and dressed in, per render. */
export interface PickerTrigger {
  /** The classes the host's stylesheet dresses the trigger in. */
  triggerClass: string;
  /** What a harness and the host's own queries locate the trigger by. */
  testid: string;
  /** The trigger's tooltip, where the host has more to say than fits on it. */
  title?: string;
  /** There is nothing to pick, so the box would open on an empty list. */
  disabled?: boolean;
  /** The trigger's contents: the host's own icons, chips and label. */
  trigger: unknown;
  /** The id `aria-controls` names, scoped to the host's shadow root. */
  holderId: string;
}

/** What the holder is called, per render. `pickerChrome` draws it as `.hv-holder`. */
export interface PickerHolder {
  /** The same id the trigger points at. */
  holderId: string;
}

export class Picker {
  private readonly _host: ReactiveControllerHost;
  private readonly _pickerOpts: PickerOptions;
  private _open = false;
  private _trigger: HTMLElement | null = null;

  constructor(host: ReactiveControllerHost, opts: PickerOptions = {}) {
    this._host = host;
    this._pickerOpts = opts;
  }

  /** Whether the box is showing, for a host deciding what Escape takes back. */
  get open(): boolean {
    return this._open;
  }

  close(): void {
    this._set(false);
  }

  protected _set(open: boolean) {
    if (this._open === open) return;
    this._open = open;
    if (!open) this._returnFocus();
    if (open) this._pickerOpts.onOpen?.();
    else this._pickerOpts.onClose?.();
    this._host.requestUpdate();
  }

  /** Focus on what was picked goes with the box: back to the trigger, unless the user is elsewhere by now. */
  private _returnFocus() {
    const root = this._trigger?.getRootNode() as Document | ShadowRoot | undefined;
    const holder = root?.getElementById?.(this._trigger?.getAttribute('aria-controls') ?? '');
    if (holder?.contains(root?.activeElement ?? null) || focusStranded()) {
      this._trigger?.focus({ preventScroll: true });
    }
  }

  /** The trigger on its own, for a host that puts the holder somewhere else. */
  renderTrigger(chrome: PickerTrigger): TemplateResult {
    return html`<button
      class=${chrome.triggerClass}
      data-testid=${chrome.testid}
      title=${ifDefined(chrome.title)}
      ?disabled=${chrome.disabled ?? false}
      aria-expanded=${String(this._open)}
      aria-controls=${chrome.holderId}
      @click=${(e: Event) => {
        this._trigger = e.currentTarget as HTMLElement;
        this._set(!this._open);
      }}
    >
      ${chrome.trigger}
    </button>`;
  }

  /** The holder on its own. `body` is a function so a shut picker builds nothing. */
  renderHolder(holder: PickerHolder, body: () => unknown): TemplateResult {
    return html`<div
      class="hv-holder"
      id=${holder.holderId}
      ?hidden=${!this._open}
    >
      ${this._open ? body() : null}
    </div>`;
  }

  /** Trigger and holder as siblings, the usual case. */
  render(chrome: PickerTrigger & PickerHolder, body: () => unknown): TemplateResult {
    return html`${this.renderTrigger(chrome)}${this.renderHolder(chrome, body)}`;
  }
}
