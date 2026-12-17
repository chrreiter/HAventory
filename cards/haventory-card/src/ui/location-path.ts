import { html } from 'lit';
import type { TemplateResult } from 'lit';
import { t } from '../i18n';
import { icon } from './icons';
import { areaNameById, effectiveAreaIdForLocation } from './area';
import type { AreaRef, Item, Location } from '../store/types';

/** The backend stores `display_path` slash-separated; every surface shows it with "›". */
export const PATH_SEPARATOR = ' › ';

export function prettyPath(path: string): string {
  return path.replace(/\s*\/\s*/g, PATH_SEPARATOR);
}

/** A location's full path for display, or `fallback` when there is no location. */
export function locationLabel(loc: Location | null | undefined, fallback: string): string {
  if (!loc) return fallback;
  return prettyPath(loc.path?.display_path ?? loc.name);
}

/** Where something is: the HA area (drawn as a chip) and the path. */
export interface PathParts {
  /** Resolved area name, or null when the location belongs to no area. */
  areaName: string | null;
  path: string;
}

/**
 * One name in an item's path. `item` marks a container, which is another
 * item rather than a location, so a surface can draw the two apart.
 */
export interface PathSegment {
  name: string;
  item: boolean;
}

/** An item's path, as text and as the segments that drew it. */
export interface ItemPathParts extends PathParts {
  segments: PathSegment[];
}

/**
 * An item's area (resolved per item by the backend) and path, empty when filed
 * nowhere. An item inside others ends its path with them, nearest last, which
 * `elideSegments` keeps when it drops the middle.
 */
export function itemPathParts(item: Item, areas: readonly AreaRef[]): ItemPathParts {
  const located = prettyPath(item.location_path?.display_path ?? '');
  // Taken as names, not through `prettyPath`: a "/" in an item's name is not a separator.
  const segments: PathSegment[] = [
    ...(located ? located.split(PATH_SEPARATOR) : []).map((name) => ({ name, item: false })),
    ...(item.container_path ?? []).map((c) => ({ name: c.name, item: true })),
  ];
  return {
    areaName: areaNameById(areas, item.effective_area_id),
    path: segments.map((s) => s.name).join(PATH_SEPARATOR),
    segments,
  };
}

/** A location's area, walked up its ancestors, and path. */
export function locationPathParts(
  loc: Location | null | undefined,
  locations: readonly Location[],
  areas: readonly AreaRef[],
  fallback: string,
): PathParts {
  return {
    areaName: loc ? areaNameById(areas, effectiveAreaIdForLocation(locations, loc.id)) : null,
    path: locationLabel(loc, fallback),
  };
}

/** Both parts as one string for a `title`, which never elides the area. */
export function pathTitle(parts: PathParts): string {
  return [parts.areaName ? t('hv.area.prefix', { name: parts.areaName }) : '', parts.path]
    .filter(Boolean)
    .join(' · ');
}

/** Both parts as a visible label, dropping an area the path already names (see `areaMarkName`). */
export function pathLabel(parts: PathParts): string {
  return pathTitle({ ...parts, areaName: areaMarkName(parts.areaName, parts.path) });
}

/**
 * A segment's name, led by a box when it is an item, so a container does not
 * read as a location. The box carries the word for a screen reader.
 */
function renderSegmentName(segment: PathSegment): TemplateResult | string {
  if (!segment.item) return segment.name;
  return html`<span class="hv-path-item">${icon('box', 13, t('hv.path.item'))}${segment.name}</span>`;
}

/**
 * A path as one element per segment, so a surface can break it between names
 * rather than mid-word. The separator rides inside the segment ahead of it, so
 * no line opens with a lone "›"; `.hv-path-sep` must protect its spaces.
 */
export function renderPathSegments(segments: readonly PathSegment[]): TemplateResult[] {
  return segments.map(
    (segment, i) =>
      html`<span class="hv-path-seg"
        >${renderSegmentName(segment)}${
          i < segments.length - 1 ? html`<span class="hv-path-sep">${PATH_SEPARATOR}</span>` : null
        }</span
      >`,
  );
}

/** A path on one line, for a surface that clips rather than wraps. */
export function renderPathLine(segments: readonly PathSegment[]): TemplateResult {
  return html`${segments.map(
    (segment, i) => html`${i > 0 ? PATH_SEPARATOR : ''}${renderSegmentName(segment)}`,
  )}`;
}

const ELLIPSIS: PathSegment = { name: '…', item: false };

/**
 * Drop the middle of a long path so the root and the leaf survive one phone
 * line (about 200px, which three segments already overrun).
 */
export function elideSegments(segments: readonly PathSegment[], maxSegments = 2): PathSegment[] {
  if (segments.length <= maxSegments) return [...segments];
  return [segments[0]!, ELLIPSIS, segments[segments.length - 1]!];
}

/**
 * A one-line location with the area elided as its leading segment, then taken
 * back off for the caller to mark rather than punctuate.
 */
export function elideMobileSegments(
  areaName: string | null,
  segments: readonly PathSegment[],
): { area: string | null; rest: PathSegment[] } {
  if (!areaName) return { area: null, rest: elideSegments(segments) };
  const elided = elideSegments([{ name: areaName, item: false }, ...segments]);
  return { area: areaName, rest: elided.slice(1) };
}

/** The area worth marking beside a path, or null when the path's root already names it. */
export function areaMarkName(areaName: string | null, path: string): string | null {
  if (!areaName) return null;
  return (path.split(PATH_SEPARATOR)[0] ?? '').trim() === areaName.trim() ? null : areaName;
}

/**
 * The area beside a path, marked so it is not read as a segment; nothing when
 * there is no area. The name has its own element so `ui/chip` can elide it.
 */
export function renderAreaChip(areaName: string | null): TemplateResult | null {
  if (!areaName) return null;
  return html`<span class="hv-area-chip" data-testid="area-chip"
    >${icon('home', 12)}<span class="hv-sr-only">${t('hv.area.srPrefix')}</span
    ><span class="hv-chip-text">${areaName}</span></span
  >`;
}
