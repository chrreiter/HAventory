import { html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { icon, ICON_SIZE } from './icons';

/**
 * The chevron `.hv-select` draws, placed after the select so the disabled rule reaches it as the next sibling.
 *
 * `overlay` is for a chevron that is also a button (e.g. the category toggle).
 */
export const selectChevron = (overlay: TemplateResult | typeof nothing = nothing) =>
  html`<span class="chevron">${icon('chevronDown', ICON_SIZE.chevron)}${overlay}</span>`;
