import { render } from 'lit';
import {
  areaMarkName,
  elideMobileSegments,
  elideSegments,
  itemPathParts,
  locationLabel,
  locationPathParts,
  pathLabel,
  pathTitle,
  prettyPath,
  renderAreaChip,
  renderPathLine,
  renderPathSegments,
} from './location-path';
import type { PathSegment } from './location-path';
import { makeItem } from '../test.utils';
import type { Location } from '../store/types';

const AREAS = [
  { id: 'area-kitchen', name: 'Kitchen' },
  { id: 'area-garage', name: 'Garage' },
];

function loc(id: string, parentId: string | null, areaId: string | null, displayPath = id): Location {
  return {
    id,
    parent_id: parentId,
    name: id,
    area_id: areaId,
    path: { id_path: [], name_path: [], display_path: displayPath, sort_key: displayPath.toLowerCase() },
  };
}

describe('prettyPath / locationLabel', () => {
  it('renders the stored separator the way every surface writes it', () => {
    expect(prettyPath('Garage / Shelf A')).toBe('Garage › Shelf A');
  });

  it('names a location by its full path, and falls back when there is none', () => {
    expect(locationLabel(loc('shelf', 'garage', null, 'Garage / Shelf A'), 'Any location')).toBe(
      'Garage › Shelf A',
    );
    expect(locationLabel(null, 'Any location')).toBe('Any location');
  });
});

describe('itemPathParts', () => {
  it('reads the area the backend already resolved for the item', () => {
    const parts = itemPathParts(
      makeItem({
        effective_area_id: 'area-kitchen',
        location_path: { id_path: [], name_path: [], display_path: 'Fridge / Top Shelf', sort_key: '' },
      }),
      AREAS,
    );
    expect(parts).toMatchObject({ areaName: 'Kitchen', path: 'Fridge › Top Shelf' });
  });

  it('has no area for an item whose tree names none', () => {
    expect(itemPathParts(makeItem({ effective_area_id: null }), AREAS).areaName).toBe(null);
  });

  it('has no area when the payload omits the field entirely', () => {
    expect(itemPathParts(makeItem({}), AREAS).areaName).toBe(null);
  });

  it('gives an item standing in an area the area name and no path', () => {
    const item = makeItem({ area_id: 'area-kitchen', effective_area_id: 'area-kitchen' });
    const parts = itemPathParts(item, AREAS);
    expect(parts).toMatchObject({ areaName: AREAS.find((a) => a.id === 'area-kitchen')?.name, path: '' });
    expect(pathLabel(parts)).toBe(`Area: ${parts.areaName}`);
  });

  it('names an area the registry dropped as removed rather than dropping it', () => {
    expect(itemPathParts(makeItem({ effective_area_id: 'area-gone' }), AREAS).areaName).toBe(
      'Removed area (area-gone)',
    );
  });

  it('ends the path of an item inside another with its containers, outermost first', () => {
    const item = makeItem({
      container_id: 'box',
      container_path: [
        { id: 'crate', name: 'Crate' },
        { id: 'box', name: 'Toolbox' },
      ],
      location_path: { id_path: [], name_path: [], display_path: 'Garage / Shelf', sort_key: '' },
    });
    const parts = itemPathParts(item, AREAS);
    expect(parts.path).toBe('Garage › Shelf › Crate › Toolbox');
    // The containers are items, which a surface marks apart from the locations.
    expect(parts.segments).toEqual([
      { name: 'Garage', item: false },
      { name: 'Shelf', item: false },
      { name: 'Crate', item: true },
      { name: 'Toolbox', item: true },
    ]);
  });

  it('leaves the path empty for an item filed nowhere, so callers keep their own wording', () => {
    const parts = itemPathParts(makeItem({ location_id: null }), AREAS);
    expect(parts).toEqual({ areaName: null, path: '', segments: [] });
  });
});

describe('locationPathParts', () => {
  const locations = [
    loc('garage', null, 'area-garage', 'Garage'),
    loc('shelf', 'garage', null, 'Garage / Shelf A'),
  ];

  it('walks up to the area the location inherits', () => {
    expect(locationPathParts(locations[1], locations, AREAS, 'Any location')).toEqual({
      areaName: 'Garage',
      path: 'Garage › Shelf A',
    });
  });

  it('falls back like a bare label when no location is selected', () => {
    expect(locationPathParts(null, locations, AREAS, 'Any location')).toEqual({
      areaName: null,
      path: 'Any location',
    });
  });

  it('has no area when nothing in the tree names one', () => {
    const arealess = [loc('office', null, null, 'Office')];
    expect(locationPathParts(arealess[0], arealess, AREAS, 'Any location').areaName).toBe(null);
  });
});

describe('pathTitle', () => {
  it.each([
    ['names the area ahead of the path', 'Kitchen', 'Fridge › Top Shelf', 'Area: Kitchen · Fridge › Top Shelf'],
    ['is just the path when there is no area', null, 'Fridge › Top Shelf', 'Fridge › Top Shelf'],
    ['is just the area when there is no path', 'Kitchen', '', 'Area: Kitchen'],
    ['is empty when there is neither', null, '', ''],
  ])('%s', (_name, areaName, path, title) => {
    expect(pathTitle({ areaName, path })).toBe(title);
  });
});

// The pair a surface picks between: the title keeps the pairing whole because
// it is the fallback for everything the label elides, and the label drops the
// area once the path has opened with it.
describe('pathLabel', () => {
  it('drops an area the path opens with, where the title keeps it', () => {
    const parts = { areaName: 'Kitchen', path: 'Kitchen › Pantry' };
    expect(pathLabel(parts)).toBe('Kitchen › Pantry');
    expect(pathTitle(parts)).toBe('Area: Kitchen · Kitchen › Pantry');
  });

  it('reads exactly as the title when the two names differ', () => {
    const parts = { areaName: 'Kitchen', path: 'Fridge › Top Shelf' };
    expect(pathLabel(parts)).toBe(pathTitle(parts));
  });

  it('is just the path when there is no area', () => {
    expect(pathLabel({ areaName: null, path: 'Fridge' })).toBe('Fridge');
  });
});

/** Segments from a written path; a name in brackets is an item. */
function segs(path: string): PathSegment[] {
  if (!path) return [];
  return path
    .split(' › ')
    .map((name) => (name.startsWith('[') ? { name: name.slice(1, -1), item: true } : { name, item: false }));
}

function names(segments: readonly PathSegment[]): string {
  return segments.map((s) => (s.item ? `[${s.name}]` : s.name)).join(' › ');
}

describe('elideSegments', () => {
  it('leaves a path that already fits alone', () => {
    expect(names(elideSegments(segs('Garage')))).toBe('Garage');
    expect(names(elideSegments(segs('Garage › Shelf A')))).toBe('Garage › Shelf A');
  });

  // The leaf is the whole point: it is the segment that says where the item
  // actually is, and right-clipping was dropping exactly that. A phone row has
  // ~200px for this line, and three real segments plus a category needs well
  // over that, so three has to elide as well.
  it.each([
    [
      'drops the middle rather than the leaf',
      'Workshop › Parts Cabinet › Drawer A › Small Bin',
      'Workshop › … › Small Bin',
    ],
    [
      'elides at three segments, not just at four',
      'Workshop › Parts Cabinet › Drawer A',
      'Workshop › … › Drawer A',
    ],
    [
      'keeps an item at the leaf marked as one',
      'Garage › Shelf › [Crate] › [Toolbox]',
      'Garage › … › [Toolbox]',
    ],
  ])('%s', (_name, path, elided) => {
    expect(names(elideSegments(segs(path)))).toBe(elided);
  });

  it('keeps both ends however deep the tree gets', () => {
    expect(names(elideSegments(segs('A › B › C › D › E › F')))).toBe('A › … › F');
  });

  it('handles an item with no location at all', () => {
    expect(elideSegments([])).toEqual([]);
  });
});

describe('elideMobileSegments', () => {
  // The area still has to travel through the elision as the leading segment, or
  // a deep path would drop it; what comes back is the same line with the area
  // separated out for the row to mark instead of punctuate.
  it('keeps the room and the bin, and hands the room back on its own', () => {
    const result = elideMobileSegments('Garage', segs('Workshop › Parts Cabinet › Drawer A › Small Bin'));
    expect(result.area).toBe('Garage');
    expect(names(result.rest)).toBe('… › Small Bin');
  });

  it('leaves a path that fits alone, area and all', () => {
    const result = elideMobileSegments('Garage', segs('Shelf A'));
    expect(result.area).toBe('Garage');
    expect(names(result.rest)).toBe('Shelf A');
  });

  it('gives back exactly what elideSegments does when there is no area', () => {
    const path = segs('Workshop › Parts Cabinet › Drawer A › Small Bin');
    expect(elideMobileSegments(null, path)).toEqual({ area: null, rest: elideSegments(path) });
  });

  // The area is one segment however it is spelled, so a separator in its name
  // cannot split it.
  it('marks an area whose name carries the separator', () => {
    const result = elideMobileSegments('Kitchen › Pantry', segs('Shelf A › Box 2'));
    expect(result.area).toBe('Kitchen › Pantry');
    expect(names(result.rest)).toBe('… › Box 2');
  });

  it('marks an area that has no path under it', () => {
    expect(elideMobileSegments('Garage', [])).toEqual({ area: 'Garage', rest: [] });
  });
});

// A container is another item, and read as a location it sent the household
// looking for a "Toolbox" in the location tree.
describe('renderPathSegments / renderPathLine', () => {
  it.each([
    ['renderPathSegments', renderPathSegments],
    ['renderPathLine', renderPathLine],
  ])('%s puts a box before an item and nothing before a location', (_name, draw) => {
    const host = document.createElement('div');
    render(draw(segs('Garage › [Toolbox]')), host);
    expect(host.textContent?.replace(/\s+/g, ' ').trim()).toBe('Garage › Toolbox');
    const marked = host.querySelectorAll('.hv-path-item');
    expect(marked).toHaveLength(1);
    expect(marked[0]?.textContent).toContain('Toolbox');
    expect(marked[0]?.querySelector('[data-icon="box"]')?.getAttribute('aria-label')).toBe('Item');
  });
});

describe('areaMarkName', () => {
  it('keeps an area the path does not already name', () => {
    expect(areaMarkName('Garage', 'Workshop › Drawer A')).toBe('Garage');
  });

  it('drops an area the path opens with', () => {
    expect(areaMarkName('Küche', 'Küche')).toBe(null);
    expect(areaMarkName('Küche', 'Küche › Oberstes Fach')).toBe(null);
  });

  // Only the first segment counts: a deeper segment of the same name is a
  // different place inside the area, and the mark still says which area.
  it('only compares the first segment', () => {
    expect(areaMarkName('Küche', 'Keller › Küche')).toBe('Küche');
  });

  it('has nothing to drop when there is no area', () => {
    expect(areaMarkName(null, 'Küche')).toBe(null);
  });

  // The rule reads the path as the surfaces write it, so it has to split on the
  // separator `prettyPath` produces rather than on the stored one.
  it('compares against the path as it is written for display', () => {
    expect(areaMarkName('Küche', prettyPath('Küche / Oberstes Fach'))).toBe(null);
  });
});

describe('renderAreaChip', () => {
  function chipOf(areaName: string | null) {
    const host = document.createElement('div');
    render(renderAreaChip(areaName), host);
    return host.querySelector('.hv-area-chip');
  }

  it('marks the area with the shared chip treatment and the home glyph', () => {
    const chip = chipOf('Kitchen');
    expect(chip).not.toBe(null);
    expect(chip?.querySelector('svg')?.getAttribute('data-icon')).toBe('home');
    expect(chip?.textContent).toContain('Kitchen');
  });

  it('says "Area" to a screen reader, which cannot see the glyph', () => {
    expect(chipOf('Kitchen')?.querySelector('.hv-sr-only')?.textContent).toContain('Area');
  });

  // A household names its areas in Home Assistant, so the name can outrun the
  // box the chip lands in. The wrapper is what the shared rule in ui/chip.ts
  // elides — without it text-overflow has nothing to act on inside an
  // inline-flex chip, and the name paints over whatever sits to its right.
  it('wraps the name so it can elide inside a narrow box', () => {
    const label = chipOf('Ground Floor Utility Room')?.querySelector('.hv-chip-text');
    expect(label?.textContent).toBe('Ground Floor Utility Room');
    // The glyph and the screen-reader word stay outside it: eliding those
    // would drop the half of the chip that costs nothing to keep.
    expect(label?.querySelector('svg')).toBe(null);
    expect(label?.querySelector('.hv-sr-only')).toBe(null);
  });

  it('renders nothing when the location resolves to no area', () => {
    expect(chipOf(null)).toBe(null);
  });
});
