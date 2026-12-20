import { css, html } from 'lit';
import type { TemplateResult } from 'lit';
import { loaderText } from '../i18n/loader-copy';

/**
 * The placeholder body after the runtime fails to load: a line and a reload button (which reunites entry and
 * chunks after an upgrade). Not focused, so a dashboard's focus stays put.
 *
 * Draws `.hv-pill`'s primary shape itself, since `base` is in the runtime.
 */
export const loadFailureStyles = css`
  .load-failed {
    box-sizing: border-box;
    display: grid;
    justify-items: center;
    align-content: center;
    gap: 12px;
    height: 100%;
    padding: 16px;
    text-align: center;
  }
  .load-failed-headline {
    font-size: var(--hv-font-body-lg);
    font-weight: 500;
  }
  .load-failed-reload {
    min-height: 36px;
    padding: 7px 14px;
    border: none;
    border-radius: var(--hv-radius-chip);
    background: var(--hv-primary);
    color: var(--hv-text-on-primary);
    font: inherit;
    font-size: var(--hv-font-body);
    font-weight: 500;
    cursor: pointer;
  }
  .load-failed-reload:hover {
    opacity: 0.9;
  }
  .load-failed-reload:focus-visible {
    outline: 2px solid var(--hv-primary);
    outline-offset: -1px;
  }
`;

/** The failure's line and its reload button, in the language `language` resolves to. */
export function renderLoadFailure(language: string | undefined, onReload: () => void): TemplateResult {
  return html`<div class="load-failed" role="alert">
    <span class="load-failed-headline" data-testid="placeholder-load-failed">
      ${loaderText('hv.loader.failed', language)}
    </span>
    <button type="button" class="load-failed-reload" data-testid="placeholder-reload" @click=${onReload}>
      ${loaderText('hv.loader.reload', language)}
    </button>
  </div>`;
}
