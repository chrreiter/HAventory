import { t } from '../i18n';
import { serverErrorText } from '../store/server-error';
import { LitElement, html } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { emitter } from '../events';
import type { HvEvent } from '../events';
import { tokens, base } from '../ui/tokens';
import { editorFields } from '../ui/editor-fields';
import { chip } from '../ui/chip';
import { areaMarkName, locationPathParts, pathTitle, renderAreaChip } from '../ui/location-path';
import { areaNameById } from '../ui/area';
import { icon } from '../ui/icons';
import { LocationPicker } from '../ui/location-picker';
import type { AreaItemCount, AreaRef, CreateLocation, Location, LocationTreeNode } from '../store/types';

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
 * The item editor's location field: a trigger showing the chosen path that
 * opens the location tree inside the form, so picking one never stacks a
 * second modal. It owns the picker's open state and the create; the
 * value is the editor's, which this element hears back as `.value` after each
 * `change`.
 */
@customElement('hv-editor-location')
export class HVEditorLocation extends LitElement {
  static override styles = [tokens, base, editorFields, chip];

  /** The chosen location's id, as the editor's form model has it. */
  @property({ type: String }) value: string | null = null;
  /** The area the item stands in directly, when `value` is null. */
  @property({ type: String }) areaValue: string | null = null;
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

  /**
   * The host's tree, plus the same additions under their parents, or as roots
   * when the parent is one the tree does not hold.
   */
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

  /** Make a location from the picker and file the item in it in one move. */
  private async _createLocation(name: string, parentId: string | null, areaId: string | null) {
    const create = this.createLocation;
    if (!create) return;
    this._locationError = null;
    try {
      const created = await create(name, parentId, areaId);
      this._createdLocations = [...this._createdLocations, created];
      this._emit('change', { locationId: created.id, areaId: null });
      this._location.close();
    } catch (err) {
      this._locationError = serverErrorText(err, t('hv.editor.locationCreateFailed'));
    }
  }

  override render() {
    const locations = this._knownLocations;
    const loc = locations.find((l) => l.id === this.value);
    // An item in an area alone has the area's name and no path.
    const parts =
      loc || !this.areaValue
        ? locationPathParts(loc, locations, this.areas, t('hv.term.noLocation'))
        : { areaName: areaNameById(this.areas, this.areaValue), path: '' };
    return html`
      <span class="hv-label">${t('hv.field.location')}</span>
      ${this._location.render(
        {
          triggerClass: `field-button ${this.value || this.areaValue ? '' : 'empty'}`,
          testid: 'editor-location',
          title: pathTitle(parts),
          holderId: LOCATION_TREE_ID,
          trigger: html`${icon('mapMarker', 15)}${renderAreaChip(
            areaMarkName(parts.areaName, parts.path),
          )}<span class="value">${parts.path}</span>${icon('chevronDown', 15)}`,
        },
        () => html`<hv-location-tree
          data-testid="editor-location-tree"
          .nodes=${this._knownLocationTree}
          .areas=${this.areas}
          .selectedId=${this.value}
          .selectedAreaId=${this.areaValue}
          .areaItemCounts=${this.areaItemCounts}
          .keepAreaId=${this.areaValue}
          areaSelectable
          showAll
          allLabel=${t('hv.term.noLocation')}
          allIcon="close"
          ?allowCreate=${this.createLocation !== null}
          ?mobile=${this.mobile}
          @select=${(e: HvEvent<'hv-location-tree', 'select'>) => {
            this._emit('change', { locationId: e.detail.locationId, areaId: null });
            this._locationError = null;
          }}
          @select-area=${(e: HvEvent<'hv-location-tree', 'select-area'>) => {
            this._emit('change', { locationId: null, areaId: e.detail.areaId });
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
