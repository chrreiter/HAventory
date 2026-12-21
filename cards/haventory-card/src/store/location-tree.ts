import { areaNameById } from '../ui/area';
import type { AreaItemCount, AreaRef, LocationTreeNode } from './types';

/**
 * Sort by name with numeric collation, tie-broken on id (`location/tree` promises no order). Returns a new
 * tree.
 */
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export function sortLocationTree(nodes: readonly LocationTreeNode[]): LocationTreeNode[] {
  return [...nodes]
    .sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.id, b.id))
    .map((n) => (n.children?.length ? { ...n, children: sortLocationTree(n.children) } : n));
}

/**
 * Whether a location's name or path contains the filter text, case-insensitively; shared with `countLocations`.
 */
export function locationMatches(node: LocationTreeNode, filterText: string): boolean {
  const needle = filterText.trim().toLowerCase();
  if (!needle) return true;
  return (
    node.name.toLowerCase().includes(needle) || (node.path?.display_path ?? '').toLowerCase().includes(needle)
  );
}

/** How many locations a tree holds at every depth, matching `filterText` when given. */
export function countLocations(nodes: readonly LocationTreeNode[], filterText = ''): number {
  return nodes.reduce(
    (sum, n) => sum + (locationMatches(n, filterText) ? 1 : 0) + countLocations(n.children ?? [], filterText),
    0,
  );
}

/** Extra area bands: areas holding directly placed items, and `keepAreaId` (an open form's area). */
export function itemAreaIds(counts: readonly AreaItemCount[], keepAreaId: string | null = null): string[] {
  const ids = counts.filter((c) => c.direct_item_count > 0).map((c) => c.area_id);
  if (keepAreaId !== null && !ids.includes(keepAreaId)) ids.push(keepAreaId);
  return ids;
}

/**
 * An area's item tally: every root it covers, filtered out or not, and the items standing in it directly.
 * `matching` is null while no filter is on.
 */
export function areaTally(
  roots: readonly LocationTreeNode[],
  direct: AreaItemCount | undefined,
): { total: number; matching: number | null } {
  const total =
    roots.reduce((sum, r) => sum + (r.subtree_item_count ?? r.direct_item_count ?? 0), 0) +
    (direct?.direct_item_count ?? 0);
  const counted = roots.filter((r) => r.matching_subtree_count !== undefined);
  const matching =
    counted.length || direct?.matching_direct_count !== undefined
      ? counted.reduce((sum, r) => sum + (r.matching_subtree_count ?? 0), 0) +
        (direct?.matching_direct_count ?? 0)
      : null;
  return { total, matching };
}

/** Top-level locations that share one HA area, in the order they should render. */
export interface AreaGroup {
  id: string;
  /** The area's name, or its raw id when the area cache has no entry for it. */
  name: string;
  roots: LocationTreeNode[];
}

export interface GroupedRoots {
  areaGroups: AreaGroup[];
  /** Roots belonging to no area, in their incoming order. */
  ungrouped: LocationTreeNode[];
}

/** Partition roots by area, ordered by area name then id. */
export function groupRootsByArea(
  nodes: readonly LocationTreeNode[],
  areas: readonly AreaRef[],
  opts: { includeEmptyAreas?: boolean; itemAreaIds?: Iterable<string> } = {},
): GroupedRoots {
  const byArea = new Map<string, LocationTreeNode[]>();
  const ungrouped: LocationTreeNode[] = [];

  // A picker must offer areas holding nothing yet; browsing bands only those in use.
  if (opts.includeEmptyAreas) for (const area of areas) byArea.set(area.id, []);
  // An area holding items directly is banded with or without a location, HA-known or not.
  for (const id of opts.itemAreaIds ?? []) if (!byArea.has(id)) byArea.set(id, []);

  for (const node of nodes) {
    const areaId = node.area_id ?? null;
    if (areaId === null) {
      ungrouped.push(node);
      continue;
    }
    const roots = byArea.get(areaId);
    if (roots) roots.push(node);
    else byArea.set(areaId, [node]);
  }

  const areaGroups = [...byArea.entries()]
    .map(([id, roots]) => ({ id, name: areaNameById(areas, id) ?? id, roots }))
    .sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.id, b.id));

  return { areaGroups, ungrouped };
}
