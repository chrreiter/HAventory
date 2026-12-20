import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { icon, ICON_SIZE } from './icons';

/**
 * The chevron `.hv-select` draws, placed after the select so the disabled rule reaches it as the next sibling.
 *
 * `overlay` is for a chevron that is also a button (e.g. the category toggle).
 */
export const selectChevron = (overlay: TemplateResult | typeof nothing = nothing) =>
  html`<span class="chevron">${icon('chevronDown', ICON_SIZE.chevron)}${overlay}</span>`;

/**
 * Field chrome shared by the item editor and its children: picker triggers, disabled and invalid states, error
 * lines, disclosure holders and the select wrapper. Each shadow root lists it beside `tokens` and `base`.
 *
 * `:host([mobile])` rules need a reflected `mobile` attribute.
 */
export const editorFields = css`
  label.hv-label {
    display: block;
  }
  .hv-label.muted {
    color: var(--hv-text-tertiary);
  }
  /* A picker's trigger, drawn as a .hv-input. */
  .field-button {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    min-height: 36px;
    background: var(--hv-surface);
    border: 1px solid var(--hv-input-border);
    border-radius: var(--hv-radius-input);
    padding: 7px 11px;
    font: 400 var(--hv-input-font, 13.5px) var(--hv-font);
    color: var(--hv-text);
    display: flex;
    align-items: center;
    gap: 8px;
    text-align: left;
  }
  :host([mobile]) .hv-input,
  :host([mobile]) .field-button {
    min-height: 48px;
    font-size: var(--hv-input-font, 14.5px);
  }
  /* The browser's disabled colour is indistinguishable on a dark HA theme. */
  .hv-input:disabled {
    background: var(--hv-input-bg);
    border-color: var(--hv-divider);
    color: var(--hv-text-tertiary);
    -webkit-text-fill-color: var(--hv-text-tertiary);
    cursor: not-allowed;
  }
  /* The wrapper is the grid or flex item, so placement goes on it. Also used by a text input whose chevron is a
     toggle. */
  .hv-select {
    position: relative;
    display: block;
    min-width: 0;
  }
  .hv-select select.hv-input,
  .hv-select input.hv-input {
    display: block;
    appearance: none;
    /* The chevron sits in this padding, so a long label ends before it: the
       trigger's 11px padding, the 18px icon and its 8px gap to the label. */
    padding-right: 37px;
    text-overflow: ellipsis;
  }
  /* Its right edge is a .field-button's: the 1px border plus the 11px padding,
     so the chevrons of neighbouring fields stand in one column. */
  .hv-select .chevron {
    position: absolute;
    right: 12px;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    color: var(--hv-text-secondary);
    pointer-events: none;
  }
  .hv-select select:disabled + .chevron {
    color: var(--hv-text-tertiary);
  }
  .field-button .value {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .field-button.empty .value {
    color: var(--hv-text-tertiary);
  }
  .invalid .hv-input,
  .invalid .field-button {
    border-color: var(--hv-error);
  }
  .field-error {
    font-size: var(--hv-editor-note);
    color: var(--hv-error);
  }
  /* In flow rather than overlaid, so a scroll cannot move them off their field. */
  .tree-holder,
  .list-holder {
    margin-top: 6px;
    border: 1px solid var(--hv-divider);
    border-radius: var(--hv-radius-input);
    background: var(--hv-surface);
    max-height: 220px;
    overflow: auto;
    padding: 4px 0;
  }
`;
