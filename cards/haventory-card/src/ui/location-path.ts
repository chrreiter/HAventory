import { html } from 'lit';
import type { TemplateResult } from 'lit';
import { t } from '../i18n';
import { icon } from './icons';
import { areaNameById, effectiveAreaIdForLocation } from './area';
import type { AreaRef, Item, Location } from '../store/types';
import type { ChoiceOption } from '../components/hv-choice';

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

/** One path name; `item` marks a container so it can be drawn apart from a location. */
export interface PathSegment {
  name: string;
  item: boolean;
}

/** An item's path, as text and as the segments that drew it. */
export interface ItemPathParts extends PathParts {
  segments: PathSegment[];
}

/**
 * An item's area and path, empty when unplaced. Containers end the path, nearest last, which `elideSegments`
 * keeps.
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

/** A segment name, led by a box glyph for an item (with a screen-reader word). */
function renderSegmentName(segment: PathSegment): TemplateResult | string {
  if (!segment.item) return segment.name;
  return html`<span class="hv-path-item">${icon('box', 13, t('hv.path.item'))}${segment.name}</span>`;
}

/**
 * A path as one element per segment, so it breaks between names. Each separator rides inside the preceding
 * segment; `.hv-path-sep` keeps its spaces.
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

/** Drop the middle of a long path so root and leaf fit one phone line (~200px). */
export function elideSegments(segments: readonly PathSegment[], maxSegments = 2): PathSegment[] {
  if (segments.length <= maxSegments) return [...segments];
  return [segments[0]!, ELLIPSIS, segments[segments.length - 1]!];
}

/** A one-line location with the area as the leading segment, then removed for the caller to mark. */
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

/** The area beside a path, marked as not a segment; the name element lets `ui/chip` elide it. */
export function renderAreaChip(areaName: string | null): TemplateResult | null {
  if (!areaName) return null;
  return html`<span class="hv-area-chip" data-testid="area-chip"
    >${icon('home', 12)}<span class="hv-sr-only">${t('hv.area.srPrefix')}</span
    ><span class="hv-chip-text">${areaName}</span></span
  >`;
}

/** The areas as a `hv-choice` offers them, under `none`; `picked` is listed even if Home Assistant dropped it. */
export function areaOptions(
  areas: readonly AreaRef[],
  none: string,
  picked: string | null = null,
): ChoiceOption[] {
  const ids = areas.map((area) => area.id);
  if (picked !== null && !ids.includes(picked)) ids.push(picked);
  return [
    { value: '', label: none },
    ...ids.map((id) => ({ value: id, label: renderAreaChip(areaNameById(areas, id)) })),
  ];
}
