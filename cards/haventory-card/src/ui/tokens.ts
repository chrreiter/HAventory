import { css } from 'lit';
import { hostTokens } from './host-tokens';

/**
 * Design tokens. Each binds the HA theme variable first, with a fallback; those
 * with no HA equivalent carry a `light-dark()` pair, resolved by the
 * `color-scheme` the host publishes (`ui/theme.ts`), not by the OS preference.
 * The surface, text, divider, primary, the ink on it, card radius and font are
 * `hostTokens`.
 *
 * Usage: `static styles = [tokens, css\`...\`]`; it only declares `:host` properties.
 */
export const tokens = css`
  ${hostTokens}
  :host {
    /* Surfaces */
    --hv-surface-raised: light-dark(#f5f5f5, #232323);
    --hv-page: var(--primary-background-color, light-dark(#fafafa, #111));
    --hv-scrim: rgba(0, 0, 0, 0.5);

    /* Text */
    --hv-text-secondary: var(--secondary-text-color, light-dark(#727272, #9b9b9b));
    --hv-text-tertiary: light-dark(#9e9e9e, #7d7d7d);

    /*
     * Lines. --hv-divider outlines a control and marks where one surface ends
     * and another begins; --hv-row-divider is every line inside one surface,
     * between rows and between a sheet's header, body and footer.
     */
    --hv-row-divider: light-dark(#ededed, #2e2e2e);

    /* Primary / accent */
    --hv-primary-dark: light-dark(#0288d1, #4fc3f7);
    --hv-primary-darker: light-dark(#0277bd, #4fc3f7);
    /* The same in both themes, because it carries white ink: the app bar is primary-coloured in both. */
    --hv-primary-strong: #0277bd;
    --hv-on-primary-strong: #fff;
    --hv-primary-tint: light-dark(#e3f4fd, rgba(3, 169, 244, 0.16));
    /* Ink on --hv-primary-tint: --hv-primary-darker reaches only 4.26:1 there. */
    --hv-on-primary-tint: light-dark(#01579b, #4fc3f7);
    --hv-primary-tint-border: light-dark(#a8d8f0, rgba(3, 169, 244, 0.5));
    --hv-row-hover: light-dark(#f5f9fd, rgba(255, 255, 255, 0.04));

    /* Warning / low stock */
    --hv-warn: light-dark(#b26b00, #ffb74d);
    --hv-warn-bg: light-dark(#fff4e0, rgba(255, 167, 38, 0.14));
    --hv-warn-deep: light-dark(#7a4d00, #ffb74d);
    --hv-amber: #ffa726;
    /* Ink on --hv-amber, one hue in both themes, so the ink is fixed too. */
    --hv-on-amber: #3b2600;

    /* Error */
    --hv-error: var(--error-color, light-dark(#c62828, #ef5350));
    --hv-error-bg: light-dark(#fdecea, rgba(198, 40, 40, 0.14));
    --hv-error-deep: light-dark(#8b1f1a, #ef9a9a);
    --hv-error-soft: light-dark(#c62828, #ef9a9a);

    /* Success */
    --hv-success: light-dark(#2e7d32, #81c784);

    /*
     * Status tones: five hues, light (tint with deep ink) and strong (a fixed
     * fill with fixed ink), all clearing 4.5:1. The blue is an indigo held off
     * --hv-primary and --hv-primary-tint, so a household's choice never reads
     * as one of chip.ts's fixed meanings; tone-contrast.test.ts pins the gap.
     */
    --hv-tone-neutral-bg: var(--hv-chip-bg);
    --hv-tone-neutral-fg: var(--hv-chip-text);
    --hv-tone-green-bg: light-dark(#e6f4ea, rgba(129, 199, 132, 0.16));
    --hv-tone-green-fg: light-dark(#1b5e20, #a5d6a7);
    --hv-tone-blue-bg: light-dark(#dde0f7, rgba(121, 134, 203, 0.26));
    --hv-tone-blue-fg: light-dark(#1a237e, #9fa8da);
    --hv-tone-amber-bg: var(--hv-warn-bg);
    --hv-tone-amber-fg: var(--hv-warn-deep);
    --hv-tone-red-bg: var(--hv-error-bg);
    --hv-tone-red-fg: var(--hv-error-deep);

    --hv-tone-neutral-strong-bg: #5f6b7a;
    --hv-tone-neutral-strong-fg: #fff;
    --hv-tone-green-strong-bg: #2e7d32;
    --hv-tone-green-strong-fg: #fff;
    --hv-tone-blue-strong-bg: #303f9f;
    --hv-tone-blue-strong-fg: #fff;
    --hv-tone-amber-strong-bg: var(--hv-amber);
    --hv-tone-amber-strong-fg: var(--hv-on-amber);
    --hv-tone-red-strong-bg: #c62828;
    --hv-tone-red-strong-fg: #fff;

    /*
     * The bulk bar's band: a dark strip in both themes, a mode rather than a
     * surface, so its ink is fixed. Its washes are mixed from the ink.
     */
    --hv-selection-bar: light-dark(#263238, #1b2429);
    --hv-on-selection-bar: #fff;
    /* Delete on the band, where --hv-error's deep half disappears. */
    --hv-on-selection-bar-danger: #ef9a9a;

    /* Inputs */
    --hv-input-bg: var(--input-fill-color, light-dark(#f5f5f5, #2b2b2b));
    --hv-input-border: light-dark(#cfd8dc, #4a4a4a);
    --hv-chip-bg: light-dark(#e7e7e7, #2b2b2b);
    --hv-chip-text: light-dark(#4a4a4a, #bdbdbd);

    /* Interaction */
    --hv-hover-overlay: light-dark(rgba(0, 0, 0, 0.06), rgba(255, 255, 255, 0.08));

    /*
     * Spacing. A sheet, dialog, popover or panel insets its content by
     * --hv-gutter, so what opens from one view lines up with what opened
     * before it; the full view's page and table, which fill a window, take
     * --hv-gutter-page.
     */
    --hv-gutter: 16px;
    --hv-gutter-page: 20px;

    /*
     * Type: six sizes. Caption for section labels, tallies and hints; meta for
     * secondary lines; body for content; body-lg for a phone's primary lines
     * and prominent values; title for a sheet's or dialog's heading; heading
     * for the card's and an item's name.
     */
    --hv-font-caption: 11px;
    --hv-font-meta: 12.5px;
    --hv-font-body: 13.5px;
    --hv-font-body-lg: 14.5px;
    --hv-font-title: 17px;
    --hv-font-heading: 20px;

    /* Shape */
    --hv-radius-panel: 12px;
    --hv-radius-dialog: 14px;
    --hv-radius-input: 8px;
    /* A box inset in a sheet or panel: a grouped list, a menu, a hint. */
    --hv-radius-box: 10px;
    --hv-radius-chip: 999px;
    --hv-chip-font-size: 11.5px;
    --hv-chip-padding: 2px 8px;
    --hv-radius-sheet: 20px;
    /* Roughly HA's own more-info dialog. */
    --hv-sheet-max-width: 640px;
    /*
     * What a surface on the viewport's bottom edge keeps clear: the home
     * indicator or the navigation bar. HA's own variable first, because its
     * Android app reports the bar through it while the WebView's env() says 0.
     */
    --hv-safe-bottom: var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px));

    /* Elevation */
    --hv-shadow-menu: 0 8px 28px rgba(0, 0, 0, 0.22);
    --hv-shadow-dialog: 0 12px 40px rgba(0, 0, 0, 0.28);
    --hv-shadow-overlay: 0 8px 32px rgba(0, 0, 0, 0.18);
    --hv-shadow-sheet: light-dark(0 -8px 32px rgba(0, 0, 0, 0.3), 0 -8px 32px rgba(0, 0, 0, 0.5));

    /* Motion — collapses to 0 under prefers-reduced-motion (see below). */
    --hv-motion-fast: 120ms;
    --hv-motion-panel: 180ms;
    --hv-motion-sheet: 240ms;
    --hv-ease-out: cubic-bezier(0.25, 0.8, 0.25, 1);
  }

  @media (prefers-reduced-motion: reduce) {
    :host {
      --hv-motion-fast: 0ms;
      --hv-motion-panel: 0ms;
      --hv-motion-sheet: 0ms;
    }
  }
`;

/**
 * Shared primitives: one definition per control role, each with a small fixed
 * set of sizes. A component adds placement (margins, flex) and nothing that
 * changes how the control looks, so a role reads the same on every screen.
 *
 * | role         | class                    | sizes                                    |
 * | ------------ | ------------------------ | ---------------------------------------- |
 * | filled       | .hv-pill                 | default 32, .large 48                    |
 * | outlined     | .hv-pill.outline         | default 32, .large 48                    |
 * | dashed add   | .hv-dashed               | default 32                               |
 * | text link    | .hv-text-button          | default 36, .large 48, .inline, .compact |
 * | icon button  | .hv-icon-button          | .sm 28 (fixed), default 36, .lg 44       |
 * | field        | .hv-input, .hv-field     | default 36, 48 on a phone                |
 *
 * Every size is a desktop floor: where a host declares `--hv-tap-min` (44px on
 * a phone) a control grows to it, so unifying never shrinks a touch target.
 * `--hv-tap-min` and `--hv-input-font` are deliberately not in `tokens`, whose
 * per-`:host` redeclaration would stop one value on the card host inheriting
 * into every nested component.
 */
export const base = css`
  :host {
    font-family: var(--hv-font);
    color: var(--hv-text);
  }

  button {
    font-family: inherit;
    cursor: pointer;
  }

  /* -1px draws the ring on the control's own edge, so it is never clipped by a
     scroller and never overlaps a neighbour. */
  button:focus-visible,
  input:focus-visible,
  select:focus-visible,
  textarea:focus-visible,
  [tabindex]:focus-visible {
    outline: 2px solid var(--hv-primary);
    outline-offset: -1px;
  }

  /* Filled: the one committing action of a surface. */
  .hv-pill {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: max(32px, var(--hv-tap-min, 0px));
    border-radius: var(--hv-radius-chip);
    border: 1px solid transparent;
    padding: 0 14px;
    font: 500 13px var(--hv-font);
    white-space: nowrap;
    background: var(--hv-primary);
    color: var(--hv-text-on-primary);
  }
  .hv-pill:hover {
    opacity: 0.9;
  }
  .hv-pill[disabled] {
    opacity: 0.5;
    cursor: default;
  }
  /* A leading icon sits closer to the pill's rounded end than text does. */
  .hv-pill.lead {
    padding-left: 10px;
  }

  /* Outlined: a secondary action beside a filled one, or on its own. */
  .hv-pill.outline {
    background: transparent;
    color: var(--hv-text);
    border-color: var(--hv-input-border);
  }
  .hv-pill.outline:hover {
    background: var(--hv-hover-overlay);
    opacity: 1;
  }
  /* An outlined toggle while it is on. */
  .hv-pill.outline.on {
    border-color: var(--hv-primary);
    background: var(--hv-primary-tint);
    color: var(--hv-on-primary-tint);
  }

  .hv-pill.danger {
    background: var(--hv-error);
  }
  /* Filled on a primary-coloured bar: the ink and the fill trade places. */
  .hv-pill.inverse {
    background: var(--hv-text-on-primary);
    color: var(--hv-primary-strong);
  }
  /* The filled action with its words dropped (a phone's header): a circle. */
  .hv-pill.round {
    width: max(36px, var(--hv-tap-min, 0px));
    height: max(36px, var(--hv-tap-min, 0px));
    padding: 0;
    border-radius: 50%;
  }

  /* A phone's committing action: a thumb target. */
  .hv-pill.large {
    min-height: 48px;
    padding: 0 20px;
    font-size: 14.5px;
  }

  /* Dashed: adds something optional that is not there yet. */
  .hv-dashed {
    box-sizing: border-box;
    justify-self: start;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: max(32px, var(--hv-tap-min, 0px));
    border: 1px dashed var(--hv-primary-tint-border);
    background: none;
    color: var(--hv-primary-dark);
    border-radius: var(--hv-radius-input);
    padding: 0 12px;
    font: 500 12.5px var(--hv-font);
  }
  .hv-dashed:hover {
    background: var(--hv-hover-overlay);
  }

  /* Text link: an action that reads as a word. */
  .hv-text-button {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: max(36px, var(--hv-tap-min, 0px));
    background: none;
    border: none;
    color: var(--hv-primary-dark);
    font: 500 13.5px var(--hv-font);
    padding: 0 12px;
    border-radius: var(--hv-radius-input);
    white-space: nowrap;
  }
  .hv-text-button:hover {
    background: var(--hv-hover-overlay);
  }
  .hv-text-button[disabled] {
    color: var(--hv-text-tertiary);
    cursor: default;
  }
  .hv-text-button.danger {
    color: var(--hv-error-soft);
  }
  /* Stacked under .hv-pill.large on a phone sheet, at its height. */
  .hv-text-button.large {
    min-height: 48px;
    font-size: 14.5px;
  }
  /* In line with text or a field's edge: the padding moves into the gutter, so
     the words align with what is above and below. */
  .hv-text-button.inline {
    padding: 0 8px;
    margin-inline: -8px;
  }
  /* Inside a line of small text (a footer): no tap height of its own. */
  .hv-text-button.compact {
    min-height: 0;
    padding: 0;
    gap: 4px;
    font-size: 12.5px;
  }
  .hv-text-button.compact:hover {
    background: none;
    text-decoration: underline;
  }

  /* Icon button: a glyph with no words. */
  .hv-icon-button {
    box-sizing: border-box;
    display: inline-grid;
    place-items: center;
    width: max(36px, var(--hv-tap-min, 0px));
    height: max(36px, var(--hv-tap-min, 0px));
    border-radius: 50%;
    border: none;
    background: transparent;
    color: var(--hv-text-secondary);
    padding: 0;
    flex: none;
  }
  /* A row's own actions, which must not make the row taller: fixed, so a
     touch layout that wants a finger target opts in with --hv-tap-min itself. */
  .hv-icon-button.sm {
    width: 28px;
    height: 28px;
  }
  /* A bar's close or back, sized to the bar. */
  .hv-icon-button.lg {
    width: 44px;
    height: 44px;
  }
  .hv-icon-button:hover {
    background: var(--hv-hover-overlay);
  }
  .hv-icon-button[disabled] {
    opacity: 0.4;
    cursor: default;
  }
  /* Outlined beside an outlined pill, so it does not read as decoration. */
  .hv-icon-button.outline {
    border: 1px solid var(--hv-input-border);
  }
  .hv-icon-button.outline:hover {
    border-color: var(--hv-primary);
    color: var(--hv-primary-dark);
  }
  /* An outlined toggle while it is on, as .hv-pill.outline.on. */
  .hv-icon-button.outline.on {
    border-color: var(--hv-primary);
    background: var(--hv-primary-tint);
    color: var(--hv-on-primary-tint);
  }

  /* Segmented: two or three mutually exclusive options, such as Any/All. */
  .hv-segmented {
    display: inline-flex;
    flex: none;
    border: 1px solid var(--hv-divider);
    border-radius: var(--hv-radius-chip);
    overflow: hidden;
  }
  .hv-segmented button {
    border: none;
    background: none;
    color: var(--hv-chip-text);
    padding: 4px 12px;
    font: 400 11.5px var(--hv-font);
    min-height: var(--hv-tap-min, auto);
  }
  .hv-segmented button.on {
    background: var(--hv-primary);
    color: var(--hv-text-on-primary);
    font-weight: 500;
  }

  /* Section label: the one uppercase group heading. */
  .hv-label {
    font-size: var(--hv-font-caption);
    font-weight: 500;
    letter-spacing: 0.5px;
    text-transform: uppercase;
    color: var(--hv-text-secondary);
  }

  /* Sheet header: the title row of a sheet, dialog, popover or panel. */
  .hv-sheet-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 14px var(--hv-gutter) 10px;
  }
  /* A title with a line of explanation under it. */
  .hv-sheet-head.stack {
    flex-direction: column;
    align-items: stretch;
    gap: 3px;
  }
  /* Led by a back or close button: the button's own box is the inset. */
  .hv-sheet-head.bar {
    padding: 6px 8px 6px 4px;
  }
  .hv-sheet-title {
    margin: 0;
    min-width: 0;
    font: 500 var(--hv-font-title) var(--hv-font);
    color: var(--hv-text);
  }

  /* Field: a text input or select (.hv-input), or a box that holds one beside
     other content, such as chips or a drawn chevron (.hv-field). Both are 36px
     at the desk and 48px on a phone. */
  .hv-input,
  .hv-field {
    box-sizing: border-box;
    min-width: 0;
    min-height: 36px;
    background: var(--hv-surface);
    color: var(--hv-text);
    border: 1px solid var(--hv-input-border);
    border-radius: var(--hv-radius-input);
    padding: 7px 11px;
    font: 400 var(--hv-input-font, 13.5px) var(--hv-font);
  }
  .hv-input {
    width: 100%;
  }
  .hv-field {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  :host([mobile]) .hv-input,
  :host([mobile]) .hv-field {
    min-height: 48px;
  }
  .hv-input:focus,
  .hv-field:focus-within {
    border-color: var(--hv-primary);
    outline: none;
  }
  /* The input inside a .hv-field: the box draws the border and takes the height. */
  .hv-field input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: none;
    padding: 0;
    font: inherit;
    color: inherit;
  }

  /* A facet's count, dimmed by opacity so it keeps the ink around it, a status tone included. */
  .hv-tally {
    flex: none;
    font-size: 11.5px;
    opacity: 0.65;
  }

  /* A path segment that is an item: the box sits on the text's baseline and
     never parts from the name it marks. */
  .hv-path-item {
    white-space: nowrap;
  }
  .hv-path-item > .hv-icon {
    vertical-align: -2px;
    margin-right: 2px;
  }

  .hv-sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
`;
