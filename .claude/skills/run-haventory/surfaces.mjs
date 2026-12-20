// The visual pass's surfaces: click recipes against `data-testid`s, one table per layout branch. Kept as data
// so `card_views.test.mjs` can check them.

// --- surface recipes ------------------------------------------------------
// `open` steps run in order against the pass's root element:
//   ["click", <sel>]  ["hover", <sel>]  ["fill", <sel>, <text>]  ["key", <key>]  ["wait", <ms>]
// `expect` lists selectors that must be visible afterwards; `hidden` those that must not be.
//
// Each recipe starts from a fresh page so one failure cannot cascade. Files are prefixed d-/m-/p-/pm-. The
// desktop pass runs on a panel-mode view, since the card's layout follows its own width. Each pass names the
// root element it waits for.
export const CARD = "haventory-card";
export const PANEL = "haventory-panel";
const OVERFLOW = `${CARD} [data-testid="card-overflow"] button`;
const menu = (id) => `${CARD} [data-testid="overflow-item"][data-id="${id}"]`;

// Opening the full view is a shared prefix, not a surface the later ones inherit.
const OPEN_FULL = [
  ["click", `${CARD} [data-testid="expand-toggle"]`],
  ["wait", 1500],
];

export const DESKTOP_SURFACES = [
  { id: "01-list", open: [], expect: `${CARD} [data-testid="card-list"]` },
  {
    id: "02-filter-panel",
    open: [["click", `${CARD} [data-testid="filter-toggle"]`]],
    expect: `${CARD} [data-testid="filter-panel"]`,
    // The sheet's Apply button exists only on the narrow branch, so its absence proves the desktop panel.
    hidden: `${CARD} [data-testid="sheet-apply"]`,
  },
  {
    id: "03-search",
    open: [
      ["fill", `${CARD} [data-testid="search-input"]`, "box"],
      ["wait", 1500],
    ],
    expect: `${CARD} [data-testid="card-list"]`,
  },
  {
    id: "04-add-editor",
    open: [["click", `${CARD} [data-testid="add-item"]`]],
    expect: `${CARD} [data-testid="item-editor"]`,
  },
  {
    id: "05-row-editor",
    // The row's edit button lives in `.hover-actions` and is transparent until
    // the row is hovered, so it has to be revealed before it can be clicked.
    open: [
      ["hover", `${CARD} [data-testid="list-row"]`],
      ["click", `${CARD} [data-testid="list-row"] [data-testid="row-edit"]`],
    ],
    expect: `${CARD} [data-testid="item-editor"]`,
  },
  {
    id: "06-overflow",
    open: [["click", OVERFLOW]],
    expect: `${CARD} [data-testid="overflow-menu"]`,
  },
  {
    id: "07-organize",
    open: [
      ["click", OVERFLOW],
      ["click", menu("organize")],
      ["wait", 800],
    ],
    expect: `${CARD} [data-testid="organize-dialog"]`,
  },
  {
    id: "08-diagnostics",
    open: [
      ["click", OVERFLOW],
      ["click", menu("diagnostics")],
      ["wait", 800],
    ],
    // The panel host is a zero-size wrapper; its status line is what proves the
    // panel is actually open.
    expect: `${CARD} [data-testid="diagnostics-status"]`,
  },
  {
    id: "09-import",
    open: [
      ["click", OVERFLOW],
      ["click", menu("import")],
    ],
    expect: `${CARD} [data-testid="import-text"]`,
  },
  {
    id: "10-selection",
    // Selection mode is entered from the menu; the per-row checkboxes do not
    // exist until it is on.
    open: [
      ["click", OVERFLOW],
      ["click", menu("select-items")],
      ["wait", 700],
    ],
    expect: `${CARD} [data-testid="selection-bar"], ${CARD} [data-testid="bulk-bar"]`,
  },
  {
    id: "11-full-view",
    // `expand-toggle` is the app-bar control and exists at every width;
    // `open-full-view` is a footer link the narrow branch does not render.
    open: OPEN_FULL,
    // The full view opens on either branch; the shell's footer link (desktop only) is the discriminator.
    expect: [
      `${CARD} [data-testid="full-view"]`,
      `${CARD} [data-testid="full-sidebar"]`,
      `${CARD} [data-testid="open-full-view"]`,
    ],
  },
  {
    id: "12-full-filters",
    open: [...OPEN_FULL, ["click", `${CARD} [data-testid="full-filters-toggle"]`], ["wait", 500]],
    expect: `${CARD} [data-testid="full-filter-panel"]`,
  },
  {
    id: "13-full-editor",
    open: [...OPEN_FULL, ["click", `${CARD} [data-testid="full-add-item"]`], ["wait", 600]],
    expect: `${CARD} [data-testid="item-editor"]`,
  },
  {
    id: "14-full-columns",
    open: [...OPEN_FULL, ["click", `${CARD} [data-testid="columns-expanded"]`], ["wait", 600]],
    expect: `${CARD} [data-testid="column-options"]`,
  },
];

// The narrow layout is a different component tree (sheets instead of panels), so it has its own recipes.
export const MOBILE_SURFACES = [
  { id: "01-list", open: [], expect: `${CARD} [data-testid="card-list"]` },
  {
    id: "02-filter-sheet",
    open: [
      ["click", `${CARD} [data-testid="filter-toggle"]`],
      ["wait", 600],
    ],
    // `filter-sheet` has no box of its own, so its footer buttons prove it opened.
    expect: [`${CARD} [data-testid="sheet-cancel"]`, `${CARD} [data-testid="sheet-apply"]`],
    // A modal sheet is not dismissed by pressing its opener again — leaving it
    // up would put a scrim over every surface that follows.
  },
  {
    id: "03-detail-sheet",
    open: [
      ["click", `${CARD} [data-testid="list-row"] [data-testid="row-name"]`],
      ["wait", 700],
    ],
    expect: `${CARD} [data-testid="sheet-name"]`,
  },
  {
    id: "04-add-sheet",
    open: [
      ["click", `${CARD} [data-testid="add-item"]`],
      ["wait", 700],
    ],
    expect: `${CARD} [data-testid="item-editor"]`,
  },
  {
    id: "05-overflow",
    open: [["click", OVERFLOW]],
    expect: `${CARD} [data-testid="overflow-menu"]`,
  },
  {
    id: "06-organize",
    open: [
      ["click", OVERFLOW],
      ["click", menu("organize")],
      ["wait", 900],
    ],
    expect: `${CARD} [data-testid="organize-dialog"]`,
  },
  {
    id: "07-diagnostics",
    open: [
      ["click", OVERFLOW],
      ["click", menu("diagnostics")],
      ["wait", 800],
    ],
    expect: `${CARD} [data-testid="diagnostics-status"]`,
  },
  {
    id: "08-full-view",
    open: [
      ["click", `${CARD} [data-testid="expand-toggle"]`],
      ["wait", 1500],
    ],
    expect: `${CARD} [data-testid="full-view"]`,
  },
];

// The panel embeds the full view, so inner testids match; the host and its overflow differ.
const PANEL_OVERFLOW = `${PANEL} [data-testid="full-overflow"] [data-testid="overflow-trigger"]`;
const panelMenu = (id) => `${PANEL} [data-testid="overflow-item"][data-id="${id}"]`;

export const PANEL_SURFACES = [
  { id: "01-page", open: [], expect: `${PANEL} [data-testid="full-table"]` },
  {
    id: "02-filters",
    open: [["click", `${PANEL} [data-testid="full-filters-toggle"]`], ["wait", 500]],
    expect: `${PANEL} [data-testid="full-filter-panel"]`,
  },
  {
    id: "03-search",
    open: [
      ["fill", `${PANEL} [data-testid="full-search"]`, "box"],
      ["wait", 1500],
    ],
    expect: `${PANEL} [data-testid="full-table"]`,
  },
  {
    id: "04-add-editor",
    open: [["click", `${PANEL} [data-testid="full-add-item"]`], ["wait", 600]],
    expect: `${PANEL} [data-testid="item-editor"]`,
  },
  {
    id: "05-row-editor",
    // The table's row actions are `visibility: hidden` until the row is
    // hovered, so the edit button has to be revealed before it can be clicked.
    open: [
      ["hover", `${PANEL} [data-testid="table-row"]`],
      ["click", `${PANEL} [data-testid="table-edit"]`],
      ["wait", 600],
    ],
    expect: `${PANEL} [data-testid="item-editor"]`,
  },
  {
    id: "06-overflow",
    open: [["click", PANEL_OVERFLOW]],
    expect: `${PANEL} [data-testid="overflow-menu"]`,
  },
  {
    id: "07-organize",
    open: [
      ["click", PANEL_OVERFLOW],
      ["click", panelMenu("organize")],
      ["wait", 800],
    ],
    expect: `${PANEL} [data-testid="organize-dialog"]`,
  },
  {
    id: "08-columns",
    open: [["click", `${PANEL} [data-testid="columns-expanded"]`], ["wait", 600]],
    expect: `${PANEL} [data-testid="column-options"]`,
  },
  {
    id: "09-diagnostics",
    open: [
      ["click", PANEL_OVERFLOW],
      ["click", panelMenu("diagnostics")],
      ["wait", 800],
    ],
    expect: `${PANEL} [data-testid="diagnostics-status"]`,
  },
  {
    id: "10-import",
    open: [
      ["click", PANEL_OVERFLOW],
      ["click", panelMenu("import")],
    ],
    expect: `${PANEL} [data-testid="import-text"]`,
  },
];

// The panel at phone width: `hv-full-view` switches at 700px, adding three checks (no sidebar, staged filter
// footer, the drawer button).
export const PANEL_MOBILE_SURFACES = [
  {
    id: "01-page",
    open: [],
    expect: [`${PANEL} [data-testid="full-table"]`, `${PANEL} [data-testid="panel-menu"]`],
    hidden: `${PANEL} [data-testid="full-sidebar"]`,
  },
  {
    id: "02-filters",
    open: [["click", `${PANEL} [data-testid="full-filters-toggle"]`], ["wait", 500]],
    // The footer is the narrow branch's own: the wide panel applies each change
    // as it is made, this one stages them behind Apply.
    expect: [`${PANEL} [data-testid="full-filter-panel"]`, `${PANEL} [data-testid="full-panel-foot"]`],
  },
  {
    id: "03-search",
    open: [
      ["fill", `${PANEL} [data-testid="full-search"]`, "box"],
      ["wait", 1500],
    ],
    expect: `${PANEL} [data-testid="full-table"]`,
  },
  {
    id: "04-add-editor",
    open: [["click", `${PANEL} [data-testid="full-add-item"]`], ["wait", 600]],
    expect: `${PANEL} [data-testid="item-editor"]`,
  },
  {
    id: "05-row-editor",
    // At this width a row opens the detail sheet, and the pencil does the same.
    open: [
      ["hover", `${PANEL} [data-testid="table-row"]`],
      ["click", `${PANEL} [data-testid="table-edit"]`],
      ["wait", 800],
      ["click", `${PANEL} [data-testid="sheet-edit-details"]`],
      ["wait", 600],
    ],
    // The sheet's own back arrow, not its host element: `hv-bottom-sheet` draws
    // its panel in its shadow root and the host itself has no box to wait for.
    expect: [`${PANEL} [data-testid="sheet-back"]`, `${PANEL} [data-testid="item-editor"]`],
  },
  {
    id: "06-overflow",
    open: [["click", PANEL_OVERFLOW]],
    expect: `${PANEL} [data-testid="overflow-menu"]`,
  },
  {
    id: "07-organize",
    open: [
      ["click", PANEL_OVERFLOW],
      ["click", panelMenu("organize")],
      ["wait", 800],
    ],
    expect: `${PANEL} [data-testid="organize-dialog"]`,
  },
  {
    id: "08-columns",
    // Through the overflow menu: under 700px the context bar renders no
    // columns button, and the menu's Columns entry is the one route there.
    open: [["click", PANEL_OVERFLOW], ["click", panelMenu("columns")], ["wait", 600]],
    expect: `${PANEL} [data-testid="column-options"]`,
  },
];
