import { AREAS_NOT_LOADED, areaChangePreview, areaNameById, effectiveAreaIdForLocation } from './area';
import type { Location } from '../store/types';

function loc(id: string, parentId: string | null, areaId: string | null): Location {
  return {
    id,
    parent_id: parentId,
    name: id,
    area_id: areaId,
    path: { id_path: [], name_path: [id], display_path: id, sort_key: id },
  };
}

const AREAS = [
  { id: 'area-kitchen', name: 'Kitchen' },
  { id: 'area-garage', name: 'Garage' },
];

describe('areaNameById', () => {
  it('resolves a known area to its name', () => {
    expect(areaNameById(AREAS, 'area-kitchen')).toBe('Kitchen');
  });

  it('has no name to give when there is no area', () => {
    expect(areaNameById(AREAS, null)).toBe(null);
    expect(areaNameById(AREAS, undefined)).toBe(null);
    expect(areaNameById(AREAS, '')).toBe(null);
  });

  it('names an area the registry no longer lists as removed, id included', () => {
    // HA can drop an area from its registry while locations and items still
    // reference it; the id keeps them findable together.
    expect(areaNameById(AREAS, 'area-removed')).toBe('Removed area (area-removed)');
    expect(areaNameById([], 'area-kitchen')).toBe('Removed area (area-kitchen)');
  });

  it('shows the raw id until the registry has been read', () => {
    expect(areaNameById(AREAS_NOT_LOADED, 'area-kitchen')).toBe('area-kitchen');
  });
});

describe('effectiveAreaIdForLocation', () => {
  it('takes the area off the location itself when it has one', () => {
    const locations = [loc('garage', null, 'area-garage')];
    expect(effectiveAreaIdForLocation(locations, 'garage')).toBe('area-garage');
  });

  it('inherits from the root, where the backend keeps a tree its area', () => {
    const locations = [
      loc('garage', null, 'area-garage'),
      loc('shelf', 'garage', null),
      loc('bin', 'shelf', null),
    ];
    expect(effectiveAreaIdForLocation(locations, 'bin')).toBe('area-garage');
  });

  it('stops at the nearest ancestor that names an area', () => {
    const locations = [
      loc('house', null, 'area-garage'),
      loc('kitchen', 'house', 'area-kitchen'),
      loc('drawer', 'kitchen', null),
    ];
    expect(effectiveAreaIdForLocation(locations, 'drawer')).toBe('area-kitchen');
  });

  it('resolves to nothing when no ancestor names an area', () => {
    const locations = [loc('garage', null, null), loc('shelf', 'garage', null)];
    expect(effectiveAreaIdForLocation(locations, 'shelf')).toBe(null);
  });

  it('resolves to nothing for no location at all', () => {
    expect(effectiveAreaIdForLocation([loc('garage', null, 'area-garage')], null)).toBe(null);
  });

  it('resolves to nothing for an id the location cache does not hold', () => {
    expect(effectiveAreaIdForLocation([loc('garage', null, 'area-garage')], 'ghost')).toBe(null);
  });

  it('gives up rather than looping when a parent chain cycles', () => {
    const locations = [loc('a', 'b', null), loc('b', 'a', null)];
    expect(effectiveAreaIdForLocation(locations, 'a')).toBe(null);
  });

  it('gives up when the chain leaves the cache part way up', () => {
    const locations = [loc('shelf', 'missing-parent', null)];
    expect(effectiveAreaIdForLocation(locations, 'shelf')).toBe(null);
  });
});

describe('areaChangePreview', () => {
  // Garage is the root and the only node storing an area; Shelf and Bin inherit it.
  const TREE = [
    loc('garage', null, 'area-garage'),
    loc('shelf', 'garage', null),
    loc('bin', 'shelf', null),
    loc('attic', null, null),
  ];

  it('assigns to the tree root when an area is picked on a nested location', () => {
    const preview = areaChangePreview(TREE, { id: 'bin', parentId: 'shelf' }, 'area-kitchen');
    expect(preview.kind).toBe('assign-root');
    expect(preview.rootId).toBe('garage');
    expect(preview.rootName).toBe('garage');
    expect(preview.treeSize).toBe(3);
    expect(preview.editsRoot).toBe(false);
    expect(preview.effectiveAreaId).toBe('area-kitchen');
  });

  it('knows the edited location is itself the root the area lands on', () => {
    const preview = areaChangePreview(TREE, { id: 'garage', parentId: null }, 'area-kitchen');
    expect(preview.kind).toBe('assign-root');
    expect(preview.editsRoot).toBe(true);
    expect(preview.treeSize).toBe(3);
  });

  it('clears the whole tree when the root gives its area up', () => {
    const preview = areaChangePreview(TREE, { id: 'garage', parentId: null }, null);
    expect(preview.kind).toBe('clear-tree');
    expect(preview.rootId).toBe('garage');
    expect(preview.treeSize).toBe(3);
    expect(preview.effectiveAreaId).toBe(null);
  });

  it('changes nothing when a nested location picks the inherit option', () => {
    // The backend compares against the location's own stored area, which is null
    // all the way down a tree, so this save is a no-op rather than a tree-wide clear.
    const preview = areaChangePreview(TREE, { id: 'bin', parentId: 'shelf' }, null);
    expect(preview.kind).toBe('none');
    expect(preview.effectiveAreaId).toBe('area-garage');
  });

  it('changes nothing when the selection is the area already stored', () => {
    const preview = areaChangePreview(TREE, { id: 'garage', parentId: null }, 'area-garage');
    expect(preview.kind).toBe('none');
    expect(preview.effectiveAreaId).toBe('area-garage');
  });

  it('reports a one-location tree as one location', () => {
    const preview = areaChangePreview(TREE, { id: 'attic', parentId: null }, 'area-kitchen');
    expect(preview.kind).toBe('assign-root');
    expect(preview.rootId).toBe('attic');
    expect(preview.treeSize).toBe(1);
    expect(preview.editsRoot).toBe(true);
  });

  it('has a root placed under another location leave its area for that tree', () => {
    const preview = areaChangePreview(TREE, { id: 'attic', parentId: 'bin' }, null);
    // Attic holds no area, so it has none to leave: nothing to say beyond inheriting.
    expect(preview.kind).toBe('none');

    const withArea = [...TREE.slice(0, 3), loc('attic', null, 'area-attic')];
    const joining = areaChangePreview(withArea, { id: 'attic', parentId: 'bin' }, null);
    expect(joining.kind).toBe('join-tree');
    expect(joining.leftAreaId).toBe('area-attic');
    expect(joining.rootId).toBe('garage');
    expect(joining.treeSize).toBe(4);
    expect(joining.effectiveAreaId).toBe('area-garage');
  });

  it('assigns to the tree it joins when a joining root keeps an area picked', () => {
    const withArea = [...TREE.slice(0, 3), loc('attic', null, 'area-attic')];
    const preview = areaChangePreview(withArea, { id: 'attic', parentId: 'bin' }, 'area-attic');
    expect(preview.kind).toBe('assign-root');
    expect(preview.rootId).toBe('garage');
    expect(preview.leftAreaId).toBe(null);
  });

  it('leaves its area for a tree that has none', () => {
    const trees = [loc('garage', null, 'area-garage'), loc('attic', null, null), loc('rafter', 'attic', null)];
    const preview = areaChangePreview(trees, { id: 'garage', parentId: 'rafter' }, null);
    expect(preview.kind).toBe('join-tree');
    expect(preview.effectiveAreaId).toBe(null);
    expect(preview.rootName).toBe('attic');
  });

  it('counts the location being created into the tree it joins', () => {
    const preview = areaChangePreview(TREE, { id: null, parentId: 'shelf' }, 'area-kitchen');
    expect(preview.kind).toBe('assign-root');
    expect(preview.rootId).toBe('garage');
    expect(preview.treeSize).toBe(4);
    expect(preview.editsRoot).toBe(false);
  });

  it('treats a location created at the top level as a tree of its own', () => {
    const preview = areaChangePreview(TREE, { id: null, parentId: null }, 'area-kitchen');
    expect(preview.kind).toBe('assign-root');
    expect(preview.rootId).toBe(null);
    expect(preview.treeSize).toBe(1);
  });

  it('creating without an area changes nothing and inherits from the new parent', () => {
    const preview = areaChangePreview(TREE, { id: null, parentId: 'shelf' }, null);
    expect(preview.kind).toBe('none');
    expect(preview.effectiveAreaId).toBe('area-garage');
  });

  it('follows the parent the editor is about to save, not the one on record', () => {
    // Both halves of the edit go out in one `location/update`, and the backend
    // propagates the area after the move — so the preview belongs to the new tree.
    const preview = areaChangePreview(TREE, { id: 'shelf', parentId: 'attic' }, 'area-kitchen');
    expect(preview.rootId).toBe('attic');
    // Shelf brings Bin with it, and Attic was alone.
    expect(preview.treeSize).toBe(3);
  });

  it('gives up rather than looping when a parent chain cycles', () => {
    const cyclic = [loc('a', 'b', null), loc('b', 'a', null)];
    const preview = areaChangePreview(cyclic, { id: 'a', parentId: 'b' }, 'area-kitchen');
    expect(preview.rootId).toBe(null);
    expect(preview.rootName).toBe(null);
    expect(preview.treeSize).toBe(1);
  });

  it('gives up when the edited location is not in the cache at all', () => {
    const preview = areaChangePreview(TREE, { id: 'ghost', parentId: 'nowhere' }, 'area-kitchen');
    expect(preview.kind).toBe('assign-root');
    expect(preview.rootId).toBe(null);
    expect(preview.treeSize).toBe(1);
  });
});
