import { html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { icon, ICON_SIZE } from './icons';

/** The chevron `.hv-select` draws over a combobox; `overlay` is the button on top of it. */
export const selectChevron = (overlay: TemplateResult | typeof nothing = nothing) =>
  html`<span class="chevron">${icon('chevronDown', ICON_SIZE.chevron)}${overlay}</span>`;
