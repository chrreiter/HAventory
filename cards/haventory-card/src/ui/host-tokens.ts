import { css } from 'lit';

/**
 * The tokens a host's placeholder paints with, shared with `tokens` so placeholder and tree bind the same
 * values. Eager on every HA page, so keep it minimal.
 */
export const hostTokens = css`
  :host {
    --hv-surface: var(--card-background-color, var(--ha-card-background, light-dark(#fff, #1c1c1c)));
    --hv-text: var(--primary-text-color, light-dark(#212121, #e1e1e1));
    --hv-divider: var(--divider-color, light-dark(#e0e0e0, #383838));
    --hv-primary: var(--primary-color, #03a9f4);
    --hv-text-on-primary: var(--text-primary-color, #fff);
    --hv-radius-card: var(--ha-card-border-radius, 12px);
    --hv-font: var(--ha-card-font-family, var(--paper-font-body1_-_font-family, Roboto, sans-serif));

    /* Content inset of a sheet, dialog or panel; the full view's page is wider. */
    --hv-gutter: 16px;
    --hv-gutter-page: 20px;

    /* Type scale. */
    --hv-font-caption: 11px;
    --hv-font-meta: 12.5px;
    --hv-font-body: 13.5px;
    --hv-font-body-lg: 14.5px;
    --hv-font-title: 17px;
    --hv-font-heading: 20px;
  }
`;
