import { css } from 'lit';

/**
 * Field states shared by the item editor and its children: disabled, invalid and their error lines. Each shadow
 * root lists it beside `tokens` and `base`, which draw the fields.
 */
export const editorFields = css`
  label.hv-label {
    display: block;
  }
  .hv-label.muted {
    color: var(--hv-text-tertiary);
  }
  /* The browser's disabled colour is indistinguishable on a dark HA theme. */
  .hv-input:disabled {
    background: var(--hv-input-bg);
    border-color: var(--hv-divider);
    color: var(--hv-text-tertiary);
    -webkit-text-fill-color: var(--hv-text-tertiary);
    cursor: not-allowed;
  }
  /* A note takes any text, so it is never the field at fault. */
  .invalid .hv-input:not(.note),
  .invalid .hv-field {
    border-color: var(--hv-error);
  }
  .field-error {
    font-size: var(--hv-editor-note);
    color: var(--hv-error);
  }
`;
