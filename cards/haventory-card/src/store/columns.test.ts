import { describe, it, expect, beforeEach } from 'vitest';
import { setLanguage } from '../i18n';
import { defined } from '../test.utils';
import {
  COLUMN_DEFS,
  columnLabel,
  COLUMN_PREFS_STORAGE_KEY,
  DEFAULT_COLUMNS,
  SELECT_COLUMN_WIDTH,
  canonicalOrder,
  loadColumnPrefs,
  moveColumn,
  normalizeColumns,
  saveColumnPrefs,
  tableTemplateFor,
} from './columns';
import type { ColumnKey } from './columns';
import { ROW_THUMB_SIZE } from '../ui/media';

describe('columns model', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  // The order is the user's: the picker moves a column and stores where it
  // landed, so normalizing can only validate and dedupe, never re-sort.
  it('keeps the given order, dedupes, and drops unknown keys', () => {
    expect(normalizeColumns(['location', 'quantity', 'quantity', 'bogus', 'tags'])).toEqual([
      'location',
      'quantity',
      'tags',
    ]);
    expect(normalizeColumns('nope')).toEqual([]);
    expect(normalizeColumns(undefined)).toEqual([]);
  });

  it('restores the canonical order on request, keeping only the chosen columns', () => {
    expect(canonicalOrder(['tags', 'quantity', 'location'])).toEqual(['location', 'quantity', 'tags']);
    expect(canonicalOrder(['tags', 'bogus' as ColumnKey])).toEqual(['tags']);
  });

  describe('moveColumn', () => {
    it('swaps a column with its neighbour', () => {
      expect(moveColumn(['quantity', 'status', 'tags'], 'status', -1)).toEqual(['status', 'quantity', 'tags']);
      expect(moveColumn(['quantity', 'status', 'tags'], 'status', 1)).toEqual(['quantity', 'tags', 'status']);
    });

    it('refuses to move past either end, or to move a column that is off', () => {
      expect(moveColumn(['quantity', 'status'], 'quantity', -1)).toEqual(['quantity', 'status']);
      expect(moveColumn(['quantity', 'status'], 'status', 1)).toEqual(['quantity', 'status']);
      expect(moveColumn(['quantity', 'status'], 'tags', -1)).toEqual(['quantity', 'status']);
    });
  });

  it('returns defaults when nothing is stored', () => {
    expect(loadColumnPrefs()).toEqual(DEFAULT_COLUMNS);
  });

  // Every column defaults on except Reminder, which the 1920px panel grid has no room for.
  it('defaults to every column but Reminder', () => {
    expect(DEFAULT_COLUMNS).toEqual(COLUMN_DEFS.map((c) => c.key).filter((key) => key !== 'reminder_date'));
    expect(DEFAULT_COLUMNS).not.toContain('reminder_date');
  });

  // Off by default is not absent: the picker still offers it, or there would be
  // no way to switch it on.
  it('still offers Reminder as a column that can be chosen', () => {
    expect(COLUMN_DEFS.map((c) => c.key)).toContain('reminder_date');
  });

  it('round-trips a saved order', () => {
    saveColumnPrefs(['tags', 'due_date', 'quantity']);
    expect(loadColumnPrefs()).toEqual(['tags', 'due_date', 'quantity']);
  });

  // Selections written before ordering existed were already canonical, so they
  // load as the same table they described.
  it('reads a selection stored before ordering existed unchanged', () => {
    localStorage.setItem(
      COLUMN_PREFS_STORAGE_KEY,
      JSON.stringify({ expanded: ['quantity', 'category', 'updated_at'] }),
    );
    expect(loadColumnPrefs()).toEqual(['quantity', 'category', 'updated_at']);
  });

  it('falls back to defaults on corrupt stored JSON', () => {
    localStorage.setItem(COLUMN_PREFS_STORAGE_KEY, '{not valid json');
    expect(loadColumnPrefs()).toEqual(DEFAULT_COLUMNS);
  });

  it('sanitizes unknown keys out of a stored selection', () => {
    localStorage.setItem(COLUMN_PREFS_STORAGE_KEY, JSON.stringify({ expanded: ['bogus', 'tags'] }));
    expect(loadColumnPrefs()).toEqual(['tags']);
  });

  // An older stored `standard` set is ignored, not migrated; the surviving selection is intact.
  it('reads a selection stored alongside the retired standard set', () => {
    localStorage.setItem(
      COLUMN_PREFS_STORAGE_KEY,
      JSON.stringify({ standard: ['quantity'], expanded: ['category', 'updated_at'] }),
    );
    expect(loadColumnPrefs()).toEqual(['category', 'updated_at']);
  });

  it('falls back when the stored object names no selection at all', () => {
    localStorage.setItem(COLUMN_PREFS_STORAGE_KEY, JSON.stringify({ standard: ['quantity'] }));
    expect(loadColumnPrefs()).toEqual(DEFAULT_COLUMNS);
  });

  // The API cannot order by status, so the header must stay inert rather than
  // look clickable — the same reason category and tags have none.
  it('offers the status column without a sort field', () => {
    const col = COLUMN_DEFS.find((c) => c.key === 'status');
    expect(columnLabel('status')).toBe('Status');
    expect(col?.sortField).toBeUndefined();
    expect(normalizeColumns(['status'])).toEqual(['status']);
  });

  // The backend orders on the item's own denormalized location path, so this is
  // the one of the three that can carry a sort control.
  it('gives the location column the sort field the backend answers to', () => {
    const col = COLUMN_DEFS.find((c) => c.key === 'location');
    expect(columnLabel('location')).toBe('Location');
    expect(col?.sortField).toBe('location');
    // Category and tags still have none: nothing on the item sorts them.
    for (const key of ['category', 'tags'] as const) {
      expect(COLUMN_DEFS.find((c) => c.key === key)?.sortField).toBeUndefined();
    }
  });

  // "Inspected" read as the date of the last inspection; the field holds the
  // next one due, which is what every other surface now says.
  it('labels the inspection column for the date it holds', () => {
    const col = COLUMN_DEFS.find((c) => c.key === 'inspection_date');
    expect(columnLabel('inspection_date')).toBe('Next inspection');
    expect(col?.sortField).toBe('inspection_date');
  });

  // The label is the one thing about a column that is not the same in every
  // language, which is why it is a lookup rather than a field on the record.
  it('names every column in the language in force', () => {
    setLanguage('de');
    expect(COLUMN_DEFS.map((c) => columnLabel(c.key))).toEqual([
      'Ort',
      'Menge',
      'Status',
      'Kategorie',
      'Labels',
      'Rückgabe',
      'Nächste Prüfung',
      'Erinnerung',
      'Geändert',
    ]);
  });
});

/** The template's minimum width: each `minmax()` floor or fixed track. Below it the table scrolls sideways. */
function minWidthOf(template: string): number {
  return template
    .split(/\s+(?![^(]*\))/)
    .map((track) => Number(/^minmax\((\d+)px,/.exec(track)?.[1] ?? /^(\d+)px$/.exec(track)?.[1] ?? 0))
    .reduce((a, b) => a + b, 0);
}

/**
 * The track widths a grid gives inside `contentWidth`, so distribution is asserted in pixels.
 *
 * Mirrors the algorithm: leftover space is shared by flex factor, and a track whose share falls under its floor
 * is frozen there and the rest re-shared. Below the minimum, the floors are returned.
 */
function resolveTracks(template: string, contentWidth: number, gap = 8): number[] {
  const tracks = template.split(/\s+(?![^(]*\))/).map((t) => {
    const flexible = /^minmax\((\d+)px,\s*([\d.]+)fr\)$/.exec(t);
    return flexible
      ? { min: Number(flexible[1]), flex: Number(flexible[2]) }
      : { min: Number(/^(\d+)px$/.exec(t)![1]), flex: 0 };
  });
  const space = contentWidth - gap * (tracks.length - 1);
  const frozen = tracks.map((t) => t.flex === 0);
  for (;;) {
    const taken = tracks.reduce((sum, t, i) => sum + (frozen[i] ? t.min : 0), 0);
    const flexSum = tracks.reduce((sum, t, i) => sum + (frozen[i] ? 0 : t.flex), 0);
    if (flexSum === 0) return tracks.map((t) => t.min);
    const fr = (space - taken) / flexSum;
    const starved = tracks.findIndex((t, i) => !frozen[i] && t.min > t.flex * fr);
    if (starved < 0) return tracks.map((t, i) => (frozen[i] ? t.min : t.flex * fr));
    frozen[starved] = true;
  }
}

/** The resolved width of one column of the default table. */
function widthOf(contentWidth: number, key: ColumnKey): number {
  const columns = [...DEFAULT_COLUMNS];
  const widths = resolveTracks(tableTemplateFor(columns, { selectable: false }), contentWidth);
  // 0 is the name; the chosen columns follow it in order, then the gutter.
  return defined(widths[1 + columns.indexOf(key)], 'column width');
}

/** The resolved width of the name column of the default table. */
function nameWidthOf(contentWidth: number): number {
  return defined(
    resolveTracks(tableTemplateFor([...DEFAULT_COLUMNS], { selectable: false }), contentWidth)[0],
    'name width',
  );
}

/**
 * The table's content box in the 1920px panel: minus HA's 256px sidebar, the 264px rail and 20px row padding
 * either side.
 */
const PANEL_GRID_AT_1920 = 1360;

/** An ordinary ~35-character name in pixels, at ~7px per character in the row's 13.5px/500 text. */
const ORDINARY_NAME_WIDTH = 245;

describe('table column widths', () => {
  // Pinned as a number so that adding a column, or widening one, shows up here
  // as a deliberate change rather than as another phone-width overflow.
  it('cannot lay the default table out narrower than a phone', () => {
    expect(minWidthOf(tableTemplateFor([...DEFAULT_COLUMNS], { selectable: false }))).toBe(1254);
    expect(minWidthOf(tableTemplateFor([...DEFAULT_COLUMNS], { selectable: true }))).toBe(1294);
  });

  // With every column on, the name keeps room beside the tags (it also carries the inline chips).
  it('floors the name column above every flexible column beside it', () => {
    const template = tableTemplateFor([...DEFAULT_COLUMNS], { selectable: false });
    const tracks = template.split(/\s+(?![^(]*\))/);
    const nameMin = Number(
      defined(/^minmax\((\d+)px,/.exec(defined(tracks[0], 'name track'))?.[1], 'name minimum'),
    );
    const flexible = tracks
      .slice(1)
      .map((t) => Number(/^minmax\((\d+)px,/.exec(t)?.[1] ?? 0))
      .filter((min) => min > 0);

    expect(flexible.length).toBe(3);
    for (const min of flexible) expect(nameMin).toBeGreaterThan(min);
  });

  // At 1920 with all columns, Location and Tags get the surplus rather than the name.
  it('hands a wide table its surplus width to wrap paths and tags with', () => {
    // The sidebar panel at 1920, give or take the HA sidebar's own width.
    expect(widthOf(1560, 'location')).toBeGreaterThan(230);
    expect(widthOf(1560, 'tags')).toBeGreaterThan(230);
    // A five-segment path and a six-chip tag set have a use for every one of
    // those pixels; a name that is already whole does not.
    expect(widthOf(1560, 'location')).toBeGreaterThan(widthOf(1560, 'category'));
    expect(widthOf(1560, 'tags')).toBeGreaterThan(widthOf(1560, 'category'));
  });

  // In the panel the name's floor decides whether a name elides, since every flexible track sits on its floor.
  it('renders an ordinary name whole at the width the sidebar panel gets', () => {
    expect(nameWidthOf(PANEL_GRID_AT_1920)).toBeGreaterThanOrEqual(ORDINARY_NAME_WIDTH);
  });

  // The default set fits the panel with room over, but less than a thumbnail, so the picture comes out of the
  // name's floor (see NAME_COLUMN_SIZE).
  it('fits the whole default set inside the box the sidebar panel gives it', () => {
    const template = tableTemplateFor([...DEFAULT_COLUMNS], { selectable: false });
    const gaps = 8 * (template.split(/\s+(?![^(]*\))/).length - 1);
    const slack = PANEL_GRID_AT_1920 - (minWidthOf(template) + gaps);
    expect(slack).toBeGreaterThan(0);
    expect(slack).toBeLessThan(ROW_THUMB_SIZE + 8);
  });

  // The name is fed from Category, so Location and Tags stay above their floors.
  it('leaves Location and Tags growing while the name takes its floor', () => {
    expect(widthOf(PANEL_GRID_AT_1920, 'location')).toBeGreaterThan(150);
    expect(widthOf(PANEL_GRID_AT_1920, 'tags')).toBeGreaterThan(150);
    expect(widthOf(PANEL_GRID_AT_1920, 'category')).toBeLessThan(widthOf(PANEL_GRID_AT_1920, 'location'));
  });

  // Without a wrapping column the name stops at a length, so Qty and Status stay near.
  it('caps the name only when neither Location nor Tags can use the surplus', () => {
    const nameTrack = (columns: ColumnKey[]) =>
      tableTemplateFor(columns, { selectable: false }).split(/\s+(?![^(]*\))/)[0];
    expect(nameTrack(['quantity', 'status'])).toBe('minmax(250px, 360px)');
    expect(nameTrack(['quantity', 'status', 'category'])).toBe('minmax(250px, 360px)');
    expect(nameTrack(['quantity', 'location'])).toBe('minmax(250px, 2fr)');
    expect(nameTrack(['tags'])).toBe('minmax(250px, 2fr)');
  });

  // A tablet with Home Assistant's sidebar open gives the table 504px, 10px of padding at either side of a row.
  it('fits the name, the location and the quantity on a tablet', () => {
    const shown = resolveTracks(tableTemplateFor([...DEFAULT_COLUMNS], { selectable: false }), 484).slice(0, 3);
    expect(DEFAULT_COLUMNS.slice(0, 2)).toEqual(['location', 'quantity']);
    expect(shown.reduce((sum, width) => sum + width, 0) + 2 * 8).toBeLessThanOrEqual(484);
  });

  // Between the two the name is still served before either of them grows: it
  // reaches its floor while they are still on theirs.
  it('serves the name to its floor before the surplus moves on', () => {
    const tracks = resolveTracks(tableTemplateFor([...DEFAULT_COLUMNS], { selectable: false }), 1400);
    expect(tracks[0]).toBeGreaterThanOrEqual(220);
    expect(widthOf(1400, 'location')).toBeGreaterThan(170);
    expect(widthOf(1400, 'tags')).toBeGreaterThan(170);
  });

  // Below the template minimum every track sits on its floor and the table scrolls sideways.
  it('puts every track on its floor once the table is scrolling', () => {
    const template = tableTemplateFor([...DEFAULT_COLUMNS], { selectable: false });
    const tracks = resolveTracks(template, 1016);
    expect(tracks).toEqual([250, 140, 70, 112, 92, 130, 100, 124, 96, 140]);
    expect(tracks.reduce((a, b) => a + b, 0)).toBe(minWidthOf(template));
  });

  // The pinned name cell's offset matches the checkbox track.
  it('leads a selectable table with the track the sticky offset is built from', () => {
    expect(tableTemplateFor([], { selectable: true }).startsWith(`${SELECT_COLUMN_WIDTH} `)).toBe(true);
    expect(tableTemplateFor([], { selectable: false }).startsWith('minmax(')).toBe(true);
  });
});
