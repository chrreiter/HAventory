import { css, html } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import { icon } from './icons';

/**
 * A browse row: a location in `hv-location-tree`, a facet in the full-view sidebar or a choice in a picker's
 * list. The 20px leading slot is always reserved so names align, and it sets the row height.
 *
 * Usage: `static styles = [tokens, base, browseRow, css\`...\`]` with `hv-browse-row`, `hv-browse-row-lead`,
 * `hv-browse-row-label` and `hv-browse-row-empty`.
 */
export const browseRow = css`
  .hv-browse-row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    box-sizing: border-box;
    min-height: var(--hv-tap-min, auto);
    border: none;
    background: none;
    text-align: left;
    font: 400 var(--hv-font-body) var(--hv-font);
    color: var(--hv-text);
    /* Only the organize dialog declares this, to match its other tabs' rows. */
    padding: var(--hv-organize-row-pad, 7px) 12px;
    border-radius: var(--hv-radius-input);
  }
  .hv-browse-row:hover {
    background: var(--hv-hover-overlay);
  }
  /* The rail still reads when a user theme repaints the tint. */
  .hv-browse-row.selected {
    background: var(--hv-primary-tint);
    color: var(--hv-on-primary-tint);
    font-weight: 500;
    box-shadow: inset -3px 0 0 0 var(--hv-primary);
  }
  .hv-browse-row-lead {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 20px;
    height: 20px;
  }
  .hv-browse-row-lead.placeholder {
    visibility: hidden;
  }
  /* One line each, elided, so the column reads as a run of rows. */
  .hv-browse-row-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The chip is the row's label here, so it is not set smaller than its neighbours. */
  .hv-browse-row .hv-area-chip {
    font-size: inherit;
  }
  /* Stands where the rows would when there are none. */
  .hv-browse-row-empty {
    padding: 8px 12px;
    font-size: var(--hv-font-meta);
    color: var(--hv-text-tertiary);
  }
`;

/** The leading slot of a row that is picked or not: a check, or its width held empty. */
export const renderCheckLead = (on: boolean) =>
  html`<span class="hv-browse-row-lead ${on ? '' : 'placeholder'}">${icon('check', 15)}</span>`;

/** A row's count: "4 / 37" while a filter is on, plain "37" otherwise. */
export const renderTally = (total: number, matching: number | null | undefined, testid?: string) =>
  html`<span class="hv-tally" data-testid=${ifDefined(testid)}
    >${(matching ?? null) === null ? total : `${matching} / ${total}`}</span
  >`;
