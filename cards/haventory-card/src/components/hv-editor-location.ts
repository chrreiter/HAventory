import { t } from '../i18n';
import { LitElement, css, html } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { emitter } from '../events';
import type { HvEvent } from '../events';
import { tokens, base } from '../ui/tokens';
import { editorFields } from '../ui/editor-fields';
import { pickerChrome } from '../ui/picker';
import { chip } from '../ui/chip';
import { areaMarkName, locationPathParts, pathTitle, renderAreaChip } from '../ui/location-path';
import { areaNameById } from '../ui/area';
import { icon, ICON_SIZE } from '../ui/icons';
import { createLocationInline, LocationPicker } from '../ui/location-picker';
import { containerPick } from '../ui/item-form';
import { isOrInside } from '../ui/relations';
import type { ContainerPick } from '../ui/item-form';
import type { AreaItemCount, AreaRef, CreateLocation, Item, Location, LocationTreeNode } from '../store/types';
import './hv-item-search';
import type { ItemSearch } from './hv-item-search';
import type { HVLocationTree } from './hv-location-tree';

/** The location tree's holder, named so `aria-controls` can point at it while closed. */
const LOCATION_TREE_ID = 'editor-location-tree-holder';

/** `nodes` with `child` appended under `parentId`, copying only the nodes on the way down. */
function withChild(nodes: LocationTreeNode[], parentId: string, child: LocationTreeNode): LocationTreeNode[] {
  return nodes.map((n) => {
    if (n.id === parentId) return { ...n, children: [...(n.children ?? []), child] };
    const children = n.children ?? [];
    return children.length ? { ...n, children: withChild(children, parentId, child) } : n;
  });
}

/**
 * The editor's location field: opens the tree inside the form, so there is no stacked modal. Owns the picker
 * and create; the value comes back as `.value` after `change`.
 */
@customElement('hv-editor-location')
export class HVEditorLocation extends LitElement {
  static override styles = [
    tokens,
    base,
    editorFields,
    pickerChrome,
    chip,
    css`
      .inside-search {
        padding: 8px 8px 10px;
        border-bottom: 1px solid var(--hv-row-divider);
      }
      .muted {
        color: var(--hv-text-secondary);
      }
    `,
  ];

  /** The chosen location's id, as the editor's form model has it. */
  @property({ type: String }) value: string | null = null;
  /** The area the item stands in directly, when `value` is null. */
  @property({ type: String }) areaValue: string | null = null;
  /** The item this one sits inside, when `value` and `areaValue` are null. */
  @property({ attribute: false }) containerValue: ContainerPick | null = null;
  /** Finds items to put this one inside; null offers no container. */
  @property({ attribute: false }) searchItems: ItemSearch | null = null;
  /** The item being edited, which can go inside neither itself nor what it holds; null for a new one. */
  @property({ type: String }) itemId: string | null = null;
  /** Items placed directly in each area, so an area with no location is pickable while it holds one. */
  @property({ attribute: false }) areaItemCounts: AreaItemCount[] = [];
  @property({ attribute: false }) locations: Location[] | null = null;
  @property({ attribute: false }) locationTree: LocationTreeNode[] = [];
  /** HA areas, so the picker files its roots under the right one. */
  @property({ attribute: false }) areas: AreaRef[] = [];
  /** Creates a location from inside the picker, where the picker put it; null offers no create. */
  @property({ attribute: false }) createLocation: CreateLocation | null = null;
  @property({ type: Boolean, reflect: true }) mobile = false;

  /** Why creating a location from the picker failed. */
  @state() private _locationError: string | null = null;
  /** Locations this field created, until the `locations` prop carries them. */
  @state() private _createdLocations: Location[] = [];

  /** One location, so a pick finishes the job. */
  private readonly _location = new LocationPicker(this);
  private readonly _emit = emitter<'hv-editor-location'>(this);

  @query(`button[aria-controls="${LOCATION_TREE_ID}"]`) private _trigger!: HTMLElement | null;
  @query('hv-location-tree') private _tree!: HVLocationTree | null;

  /** Whether the tree is showing, for the editor deciding what Escape takes back. */
  get open(): boolean {
    return this._location.open;
  }

  /** Shut the picker, drop its error and put focus back on the control that opened it. */
  close(): void {
    this._location.close();
    this._locationError = null;
    this._trigger?.focus();
  }

  /** The host's flat list, plus anything this field created that it still lacks. */
  private get _knownLocations(): Location[] {
    const known = this.locations ?? [];
    if (!this._createdLocations.length) return known;
    const extra = this._createdLocations.filter((c) => !known.some((l) => l.id === c.id));
    return extra.length ? [...known, ...extra] : known;
  }

  /** The host's tree plus local additions, under their parents or as roots if the parent is missing. */
  private get _knownLocationTree(): LocationTreeNode[] {
    const known = this.locationTree ?? [];
    if (!this._createdLocations.length) return known;
    const seen = new Set<string>();
    const mark = (nodes: LocationTreeNode[]) => {
      for (const n of nodes) {
        seen.add(n.id);
        mark(n.children ?? []);
      }
    };
    mark(known);
    // In creation order, so a location made inside one made earlier finds its parent.
    let tree = known;
    for (const c of this._createdLocations) {
      if (seen.has(c.id)) continue;
      const node: LocationTreeNode = {
        id: c.id,
        name: c.name,
        parent_id: c.parent_id,
        area_id: c.area_id,
        path: c.path,
        direct_item_count: 0,
        subtree_item_count: 0,
        children: [],
      };
      tree = c.parent_id && seen.has(c.parent_id) ? withChild(tree, c.parent_id, node) : [...tree, node];
      seen.add(c.id);
    }
    return tree;
  }

  /** Make a location from the picker and file the item in it. The tree stays open for a location inside it. */
  private async _createLocation(name: string, parentId: string | null, areaId: string | null) {
    const create = this.createLocation;
    if (!create) return;
    this._locationError = null;
    const { created, error } = await createLocationInline(() => create(name, parentId, areaId));
    if (error !== null) {
      this._locationError = error;
      return;
    }
    if (!created) return;
    this._createdLocations = [...this._createdLocations, created];
    this._emit('change', { locationId: created.id, areaId: null, container: null });
    this._tree?.focusRow(created.id);
  }

  /** An item cannot go inside itself, or inside anything it holds. */
  private _holdsOrIs = (candidate: Item): boolean => this.itemId !== null && isOrInside(candidate, this.itemId);

  /** The trigger's text for an item inside another: the container named, then where it is. */
  private _renderContainerTrigger(box: ContainerPick) {
    return html`${icon('box', 15)}<span class="value" data-testid="editor-location-container"
        >${t('hv.relations.insideValue', { name: box.name })}${
          box.path ? html`<span class="muted"> · ${box.path}</span>` : null
        }</span
      >${icon('chevronDown', ICON_SIZE.chevron)}`;
  }

  /** Below the tree: items to put this one inside, found by name. */
  private _renderInsideSearch() {
    if (!this.searchItems) return null;
    return html`<div class="inside-search" data-testid="editor-location-inside">
      <span class="hv-label">${t('hv.relations.insideItem')}</span>
      <hv-item-search
        .search=${this.searchItems}
        .excludeWhere=${this._holdsOrIs}
        .exclude=${new Set(this.containerValue ? [this.containerValue.id] : [])}
        .areas=${this.areas}
        ?mobile=${this.mobile}
        placeholder=${t('hv.relations.insideSearch')}
        @pick=${(e: HvEvent<'hv-item-search', 'pick'>) => {
          e.stopPropagation();
          this._emit('change', { locationId: null, areaId: null, container: containerPick(e.detail.item) });
          this._locationError = null;
          this.close();
        }}
      ></hv-item-search>
    </div>`;
  }

  override render() {
    const locations = this._knownLocations;
    const loc = locations.find((l) => l.id === this.value);
    const box = this.value || this.areaValue ? null : this.containerValue;
    // An item in an area alone has the area's name and no path.
    const parts = box
      ? { areaName: null, path: t('hv.relations.insideValue', { name: box.name }) }
      : loc || !this.areaValue
        ? locationPathParts(loc, locations, this.areas, t('hv.term.noLocation'))
        : { areaName: areaNameById(this.areas, this.areaValue), path: '' };
    return html`
      <span class="hv-label">${t('hv.field.location')}</span>
      ${this._location.render(
        {
          triggerClass: `hv-field ${this.value || this.areaValue || box ? '' : 'empty'}`,
          testid: 'editor-location',
          title: box ? [parts.path, box.path].filter(Boolean).join(' · ') : pathTitle(parts),
          holderId: LOCATION_TREE_ID,
          trigger: box
            ? this._renderContainerTrigger(box)
            : html`${icon('mapMarker', 15)}${renderAreaChip(
                areaMarkName(parts.areaName, parts.path),
              )}<span class="value">${parts.path}</span>${icon('chevronDown', ICON_SIZE.chevron)}`,
        },
        () => html`${this._renderInsideSearch()}<hv-location-tree
          data-testid="editor-location-tree"
          .nodes=${this._knownLocationTree}
          .areas=${this.areas}
          .selectedId=${this.value}
          .selectedAreaId=${this.areaValue}
          ?placedInItem=${box !== null}
          .areaItemCounts=${this.areaItemCounts}
          .keepAreaId=${this.areaValue}
          areaSelectable
          showAll
          allLabel=${t('hv.term.noLocation')}
          allIcon="close"
          ?allowCreate=${this.createLocation !== null}
          ?mobile=${this.mobile}
          @select=${(e: HvEvent<'hv-location-tree', 'select'>) => {
            this._emit('change', { locationId: e.detail.locationId, areaId: null, container: null });
            this._locationError = null;
          }}
          @select-area=${(e: HvEvent<'hv-location-tree', 'select-area'>) => {
            this._emit('change', { locationId: null, areaId: e.detail.areaId, container: null });
            this._locationError = null;
          }}
          @create-location=${(e: HvEvent<'hv-location-tree', 'create-location'>) => {
            e.stopPropagation();
            void this._createLocation(e.detail.name, e.detail.parentId, e.detail.areaId);
          }}
        ></hv-location-tree>`,
      )}
      ${
        this._locationError
          ? html`<span class="field-error" data-testid="editor-location-error">${this._locationError}</span>`
          : null
      }
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-editor-location': HVEditorLocation;
  }
}
