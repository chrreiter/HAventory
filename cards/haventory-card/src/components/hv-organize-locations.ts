import { t } from '../i18n';
import type { TranslationKey } from '../i18n';
import { LitElement, css, html } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { keyed } from 'lit/directives/keyed.js';
import { ref } from 'lit/directives/ref.js';
import { emitter } from '../events';
import type { HvEvent } from '../events';
import { tokens, base } from '../ui/tokens';
import { selectChevron } from '../ui/select';
import { pickerChrome } from '../ui/picker';
import { chip } from '../ui/chip';
import { searchBox } from '../ui/filter-chrome';
import { LocationPicker } from '../ui/location-picker';
import { icon, ICON_SIZE } from '../ui/icons';
import { onEnter } from '../ui/keyboard';
import { counted } from '../ui/plural';
import { AREAS_NOT_LOADED, areaChangePreview, areaNameById } from '../ui/area';
import type { AreaChangePreview } from '../ui/area';
import { renderAreaChip } from '../ui/location-path';
import { countLocations } from '../store/location-tree';
import { CopyFlash, idRow } from '../ui/clipboard';
import {
  errorText,
  formEscape,
  organizeTab,
  renderActionSheet,
  renderFailure,
  renderFooter,
  renderRewrite,
  renderToolbar,
  reveal,
  rewriteState,
} from '../ui/organize-tab';
import { SingleFlight } from '../ui/single-flight';
import { SliceWatch } from '../ui/slice-watch';
import type { RewriteState } from '../ui/organize-tab';
import { makeBulkOp } from '../store/store';
import type { Store } from '../store/store';
import type { AreaRef, Item, Location, LocationTreeNode, StoreState } from '../store/types';
import type { HVLocationTree } from './hv-location-tree';

/** Picker holders, named so `aria-controls` can point at them while closed. */
const LOC_PARENT_TREE_ID = 'location-parent-tree-holder';
const MERGE_TARGET_TREE_ID = 'merge-target-tree-holder';

/** Where a merge sends the contents: another location, or an area the items then stand in directly. */
type MergeTarget = { kind: 'location'; id: string } | { kind: 'area'; id: string };

/**
 * The Locations tab: tree with counts, in-place edit (name, area, parent, id), batch merge with progress, and a
 * guarded delete. Talks to the store and sends `browse` when a location or count is picked.
 */
@customElement('hv-organize-locations')
export class HVOrganizeLocations extends LitElement {
  static override styles = [
    tokens,
    base,
    chip,
    idRow,
    searchBox,
    organizeTab,
    pickerChrome,
    css`
      .grid2 {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 12px;
      }
      :host([mobile]) .grid2 {
        grid-template-columns: 1fr;
      }
      .cell {
        display: grid;
        gap: 4px;
        min-width: 0;
        /* The area cell's preview line makes it taller; keep fields aligned. */
        align-content: start;
      }
      .cell.wide {
        grid-column: span 2;
      }
      :host([mobile]) .cell.wide {
        grid-column: span 1;
      }
    `,
  ];

  @property({ attribute: false }) store!: Store;
  @property({ type: Boolean, reflect: true }) mobile = false;
  /** True during the update that shows the dialog, when its Modal owns focus. */
  @property({ attribute: false }) opening: () => boolean = () => false;

  private readonly _view = new SliceWatch(this, ['locations']);
  private readonly _emit = emitter<'hv-organize-locations'>(this);

  /** The parent picker and the merge target: one location each, so a pick ends it. */
  private readonly _parentPicker = new LocationPicker(this);
  private readonly _mergePicker = new LocationPicker(this);
  /** The "Copied" label on the open location editor's id row. */
  private readonly _copyFlash = new CopyFlash(this);

  @state() private _filter = '';
  /** Location being edited, `'new'` for the create row, or null. */
  @state() private _editingLocation: string | 'new' | null = null;
  /** The row whose + opened the create form, which then stands under it; null for the toolbar's. */
  @state() private _newUnder: string | null = null;
  @state() private _locName = '';
  @state() private _locArea: string | null = null;
  /** The area the location ends up in if the area field is left alone. */
  private _locAreaUntouched: string | null = null;
  /** Whether the area was chosen in the field or the parent tree, not just left as it was. */
  private _locAreaPicked = false;
  @state() private _locParent: string | null = null;
  @state() private _locError: string | null = null;
  @state() private _guard: { locationId: string; message: string } | null = null;
  /** Location being merged away, with the location or area it is merging into. */
  @state() private _mergingLocation: string | null = null;
  @state() private _mergeTarget: MergeTarget | null = null;
  /** Location whose actions are open in the touch sheet. */
  @state() private _sheetLocation: string | null = null;
  @state() private _rewrite: RewriteState | null = null;

  @query('#org-loc-area') private _areaSelect?: HTMLSelectElement | null;
  @query('[data-testid="organize-tree"]') private _tree!: HVLocationTree | null;

  private get st(): StoreState | null {
    return this._view.state;
  }

  private _reveal = (el?: Element) => reveal(el, this.opening());

  protected override updated() {
    // A touched native select stops following its options' `selected`, so an
    // area chosen in the parent tree is written to the live element.
    const areaSelect = this._areaSelect;
    if (areaSelect) areaSelect.value = this._locArea ?? '';
  }

  private _findNode(nodes: LocationTreeNode[], id: string): LocationTreeNode | null {
    for (const node of nodes) {
      if (node.id === id) return node;
      const deeper = this._findNode(node.children ?? [], id);
      if (deeper) return deeper;
    }
    return null;
  }

  private _startLocationEdit(id: string | 'new', newUnder: string | null = null) {
    const node = id === 'new' ? null : this._findNode(this.st?.locationTreeCache ?? [], id);
    this._mergingLocation = null;
    this._sheetLocation = null;
    this._editingLocation = id;
    this._newUnder = newUnder;
    this._locName = node?.name ?? '';
    this._locArea = node?.area_id ?? null;
    this._locAreaUntouched = this._locArea;
    this._locAreaPicked = false;
    this._locParent = node?.parent_id ?? newUnder;
    this._parentPicker.close();
    this._locError = null;
    this._guard = null;
    this._copyFlash.reset();
  }

  /**
   * Only a root holds an area: a top-level location keeps its own, a nested one takes its tree's. A user choice
   * stands.
   */
  private _pickParent(node: LocationTreeNode | null, parentId: string | null) {
    this._locParent = parentId;
    this._locAreaUntouched = parentId === null && node?.parent_id === null ? (node.area_id ?? null) : null;
    if (!this._locAreaPicked) this._locArea = this._locAreaUntouched;
  }

  private readonly _saves = new SingleFlight();

  private _saveLocation = () => this._saves.run(() => this._writeLocation());

  private async _writeLocation() {
    const name = this._locName.trim();
    if (!name) {
      this._locError = t('hv.organize.locationNeedsName');
      return;
    }
    this._locError = null;
    let created: Location | undefined;
    try {
      if (this._editingLocation === 'new') {
        created = await this.store?.reference.createLocation(name, this._locParent, this._locArea);
      } else if (this._editingLocation) {
        const node = this._findNode(this.st?.locationTreeCache ?? [], this._editingLocation);
        await this.store?.reference.updateLocation(this._editingLocation, {
          name,
          // Send the area only when it changes: the backend refuses a removed area, and clearing it clears the
          // whole tree.
          ...(node && this._locAreaUntouched === this._locArea ? {} : { areaId: this._locArea }),
          // Re-parenting moves the whole subtree; sending it with the rename
          // keeps the edit to a single round trip.
          ...(node && (node.parent_id ?? null) !== this._locParent ? { parentId: this._locParent } : {}),
        });
      }
      this._editingLocation = null;
    } catch (err) {
      this._locError = errorText(err, 'hv.organize.locationSaveFailed');
    }
    if (!created) return;
    // The form holds the focus until it is gone.
    await this.updateComplete;
    this._tree?.focusRow(created.id);
  }

  private async _deleteLocation(node: LocationTreeNode) {
    const children = node.children?.length ?? 0;
    const items = node.subtree_item_count ?? 0;
    if (children > 0 || items > 0) {
      // The backend refuses a non-empty location; say why before asking it.
      const parts: string[] = [];
      if (items) parts.push(counted(items, 'item'));
      if (children) parts.push(counted(children, 'subLocation'));
      this._guard = {
        locationId: node.id,
        message: t('hv.organize.locationStillHolds', {
          name: node.name,
          contents: parts.join(t('hv.import.and')),
        }),
      };
      return;
    }
    this._guard = null;
    try {
      await this.store?.reference.deleteLocation(node.id);
    } catch (err) {
      this._guard = {
        locationId: node.id,
        message: errorText(err, 'hv.organize.locationDeleteFailed'),
      };
    }
  }

  private _startLocationMerge(id: string) {
    this._editingLocation = null;
    this._sheetLocation = null;
    this._guard = null;
    this._rewrite = null;
    this._mergingLocation = id;
    this._mergeTarget = null;
    this._mergePicker.close();
  }

  /**
   * Merge a location into another or into an area, then delete it: re-file direct items in one batch, re-parent
   * each child, delete. The delete is skipped if anything failed.
   */
  private async _runLocationMerge(source: LocationTreeNode, target: MergeTarget) {
    this._mergingLocation = null;
    this._rewrite = rewriteState('merge', 0, 0);

    let items: Item[];
    try {
      items =
        (await this.store?.list.listAllMatching({ location_id: source.id, include_subtree: false })) ?? [];
    } catch (err) {
      this._rewrite = rewriteState('merge', 0, 0, true, [], errorText(err, 'hv.organize.locationReadFailed'));
      return;
    }

    // Only outermost items get a row; contents travel with their box.
    const ops = items
      .filter((i) => i.container_id === null)
      .map((i) =>
        makeBulkOp('item_move', {
          item_id: i.id,
          ...(target.kind === 'location' ? { location_id: target.id } : { area_id: target.id }),
          expected_version: i.version,
        }),
      );
    this._rewrite = rewriteState('merge', 0, ops.length);
    const outcome = ops.length
      ? await this.store?.bulkExecute(ops, {
          onProgress: (done, total) => {
            this._rewrite = rewriteState('merge', done, total);
          },
        })
      : undefined;
    const failed = outcome?.failed ?? [];

    let error: string | null = null;
    if (!failed.length) {
      try {
        for (const child of source.children ?? []) {
          if (target.kind === 'location') await this.store?.moveLocationSubtree(child.id, target.id);
          else await this.store?.reference.updateLocation(child.id, { parentId: null, areaId: target.id });
        }
        await this.store?.reference.deleteLocation(source.id);
      } catch (err) {
        error = errorText(err, 'hv.organize.mergeMovedNotRemoved', { name: source.name });
      }
    } else {
      error = t('hv.organize.mergeKeptSource', {
        name: source.name,
        items: counted(failed.length, 'item'),
      });
    }

    this._rewrite = rewriteState('merge', ops.length, ops.length, true, failed, error);
  }

  private _showLocation(locationId: string | null) {
    if (!locationId) return;
    this.store?.setFilters({ locationIds: [locationId], orphansOnly: false });
    this._emit('browse');
  }

  /** Narrow the list to the location, as Show items does, and ask for a new item filed there. */
  private _addItemAt(locationId: string) {
    this.store?.setFilters({ locationIds: [locationId], orphansOnly: false });
    this._emit('add-item');
  }

  /** The area change's consequence, shown before Save: it reaches the whole tree. */
  private _renderAreaPreview(preview: AreaChangePreview) {
    const areas = this.st?.areasCache ?? AREAS_NOT_LOADED;
    const chip = renderAreaChip(areaNameById(areas, preview.effectiveAreaId));
    const wholeTree = preview.treeSize > 1 && preview.rootName !== null;
    const size = counted(preview.treeSize, 'location');
    // The chip is an element, so the sentence is split at its placeholder.
    const around = (key: TranslationKey, params?: Record<string, string | number>) => {
      const [before, after] = t(key, { ...params, chip: '\u0000' }).split('\u0000');
      return html`${before}${chip}${after}`;
    };

    let line;
    if (preview.kind === 'assign-root') {
      line = wholeTree
        ? html`${around('hv.organize.areaAssignTree', {
            root: preview.rootName ?? '',
            size,
          })}${preview.editsRoot ? '' : t('hv.organize.areaStoredOnRoot', { root: preview.rootName ?? '' })}`
        : around('hv.organize.areaAssignOne');
    } else if (preview.kind === 'join-tree') {
      const params = { left: areaNameById(areas, preview.leftAreaId) ?? '', root: preview.rootName ?? '' };
      line =
        preview.effectiveAreaId !== null
          ? around('hv.organize.areaJoinTree', params)
          : html`${t('hv.organize.areaJoinTreeNone', params)}`;
    } else if (preview.kind === 'clear-tree') {
      line = wholeTree
        ? html`${t('hv.organize.areaClearTree', { root: preview.rootName ?? '', size })}`
        : html`${t('hv.organize.areaClearOne')}`;
    } else if (this._locArea === null && preview.effectiveAreaId !== null) {
      // No change, but name the area the empty option inherits.
      line = around('hv.organize.areaInherited');
    } else {
      return null;
    }

    return html`<span class="note" data-testid="location-area-preview">${line}</span>`;
  }

  /** What the parent button reads; a top-level one names its area, which the picker also sets. */
  private _parentLabel(parent: LocationTreeNode | null, areas: readonly AreaRef[]): string {
    if (parent) return parent.name;
    const areaName = areaNameById(areas, this._locArea);
    return areaName ? t('hv.organize.topLevelIn', { area: areaName }) : t('hv.organize.topLevel');
  }

  private _cancelLocationEdit = () => {
    this._editingLocation = null;
  };

  private _cancelLocationMerge = () => {
    this._mergingLocation = null;
  };

  /**
   * What a row opened, in the tree's slot under that row. A `select` inside it, a picker tree's or a text
   * field's native one, stops here: the tree around it listens for its own.
   */
  private _underRow(id: string, disclosure: unknown) {
    return html`<div slot=${`after-${id}`} @select=${(e: Event) => e.stopPropagation()}>${disclosure}</div>`;
  }

  private _renderLocationEditor(nodeId: string | 'new') {
    const tree = this.st?.locationTreeCache ?? [];
    const node = nodeId === 'new' ? null : this._findNode(tree, nodeId);
    const parent = this._locParent ? this._findNode(tree, this._locParent) : null;
    const areas = this.st?.areasCache ?? AREAS_NOT_LOADED;
    // A nested location inherits from its tree's root; a top-level one has no area.
    const areaDefaultLabel = parent ? t('hv.organize.areaInherit') : t('hv.term.noArea');
    const preview = areaChangePreview(
      this.st?.locationsFlatCache ?? [],
      { id: nodeId === 'new' ? null : nodeId, parentId: this._locParent },
      this._locArea,
    );

    return keyed(
      nodeId === 'new' ? `new-under-${this._newUnder}` : nodeId,
      html`<div
        class="expander"
        data-testid="location-editor"
        data-field="#org-loc-name"
        ${ref(this._reveal)}
        @keydown=${formEscape(this._cancelLocationEdit, this._parentPicker)}
      >
        <div class="grid2">
          <div class="cell ${areas.length ? '' : 'wide'}">
            <label class="hv-label" for="org-loc-name">${t('hv.field.name')}</label>
            <input
              id="org-loc-name"
              class="hv-input"
              data-testid="location-name"
              .value=${this._locName}
              @input=${(e: Event) => {
                this._locName = (e.target as HTMLInputElement).value;
              }}
              @keydown=${onEnter(() => void this._saveLocation())}
            />
          </div>
          ${
            areas.length
              ? html`<div class="cell">
                  <label class="hv-label" for="org-loc-area">${t('hv.organize.locationArea')}</label>
                  <span class="hv-select">
                    <select
                      id="org-loc-area"
                      class="hv-input"
                      data-testid="location-area"
                      @change=${(e: Event) => {
                        this._locArea = (e.target as HTMLSelectElement).value || null;
                        this._locAreaPicked = true;
                      }}
                    >
                      <option value="" ?selected=${!this._locArea}>${areaDefaultLabel}</option>
                      ${areas.map(
                        (a) =>
                          html`<option value=${a.id} ?selected=${this._locArea === a.id}>${a.name}</option>`,
                      )}
                      ${
                        // An area Home Assistant no longer has is still this location's;
                        // without its own option the select would read the first one.
                        this._locArea && !areas.some((a) => a.id === this._locArea)
                          ? html`<option value=${this._locArea} selected>
                              ${areaNameById(areas, this._locArea)}
                            </option>`
                          : null
                      }
                    </select>
                    ${selectChevron()}
                  </span>
                  ${this._renderAreaPreview(preview)}
                </div>`
              : null
          }
          <div class="cell wide">
            <span class="hv-label">
              ${t('hv.organize.parentLocation')}
              <span style="text-transform:none;letter-spacing:0;font-weight:400;color:var(--hv-text-tertiary)">
                ${t('hv.organize.parentLocationNote')}
              </span>
            </span>
            ${this._parentPicker.render(
              {
                triggerClass: 'hv-field',
                testid: 'location-parent',
                holderId: LOC_PARENT_TREE_ID,
                trigger: html`${icon('mapMarker', 15)}<span class="value"
                    >${this._parentLabel(parent, areas)}</span
                  >${icon('chevronDown', ICON_SIZE.chevron)}`,
              },
              () => html`<hv-location-tree
                data-testid="location-parent-tree"
                .nodes=${tree}
                .areas=${areas}
                .selectedId=${this._locParent}
                .selectedAreaId=${this._locParent === null ? this._locArea : null}
                .excludeSubtreeOf=${node?.id ?? null}
                showAll
                allLabel=${t('hv.organize.topLevel')}
                areaSelectable
                showEmptyAreas
                @select=${(e: HvEvent<'hv-location-tree', 'select'>) => {
                  this._pickParent(node, e.detail.locationId);
                }}
                @select-area=${(e: HvEvent<'hv-location-tree', 'select-area'>) => {
                  // Picking an area moves the location to the top level, in it.
                  this._pickParent(node, null);
                  this._locArea = e.detail.areaId;
                  this._locAreaPicked = true;
                }}
              ></hv-location-tree>`,
            )}
          </div>
          ${
            // The id automations pass as location_id / parent_id; unsaved has none.
            nodeId === 'new'
              ? null
              : html`<div class="cell wide">
                  <span class="hv-label">${t('hv.term.id')}</span>
                  <div class="id-row">
                    <code data-testid="location-id">${nodeId}</code>
                    <button
                      class="hv-text-button"
                      data-testid="location-copy-id"
                      @click=${() => void this._copyFlash.copy(nodeId)}
                    >
                      ${this._copyFlash.copied ? t('hv.action.copied') : t('hv.action.copy')}
                    </button>
                  </div>
                </div>`
          }
        </div>
        ${renderFailure('location-error', this._locError)}
        ${renderFooter({
          lead: node
            ? html`<button
                class="hv-text-button danger"
                data-testid="location-delete"
                @click=${() => void this._deleteLocation(node)}
              >
                ${t('hv.action.delete')}
              </button>`
            : null,
          cancelTestid: 'location-cancel',
          onCancel: this._cancelLocationEdit,
          testid: 'location-save',
          label: t('hv.action.save'),
          onCommit: () => void this._saveLocation(),
        })}
      </div>`,
    );
  }

  /** The form for a row: the location's own, or one for a new location inside it. */
  private _renderEditorUnderRow() {
    const id = this._editingLocation;
    const row = id === 'new' ? this._newUnder : id;
    return id && row ? this._underRow(row, this._renderLocationEditor(id)) : null;
  }

  private _renderLocationSheet(node: LocationTreeNode) {
    const count = node.subtree_item_count ?? 0;
    return renderActionSheet(
      'location-sheet',
      node.id,
      [
        {
          testid: 'location-sheet-show',
          glyph: 'magnify',
          label: t('hv.organize.showItems', { items: counted(count, 'item') }),
          onPick: () => this._showLocation(node.id),
        },
        {
          testid: 'location-sheet-add',
          glyph: 'plus',
          label: t('hv.organize.addItemHere'),
          onPick: () => this._addItemAt(node.id),
        },
        {
          testid: 'location-sheet-new',
          glyph: 'mapMarker',
          label: t('hv.tree.newLocationIn', { name: node.name }),
          onPick: () => this._startLocationEdit('new', node.id),
        },
        {
          testid: 'location-sheet-edit',
          glyph: 'pencil',
          label: t('hv.organize.editEllipsis'),
          onPick: () => this._startLocationEdit(node.id),
        },
        {
          testid: 'location-sheet-merge',
          glyph: 'callMerge',
          label: t('hv.organize.mergeIntoEllipsis'),
          onPick: () => this._startLocationMerge(node.id),
        },
        {
          testid: 'location-sheet-delete',
          glyph: 'del',
          label: t('hv.action.delete'),
          danger: true,
          onPick: () => {
            this._sheetLocation = null;
            void this._deleteLocation(node);
          },
        },
      ],
      this._reveal,
    );
  }

  /** The merge step: pick where this location's contents should end up. */
  private _renderLocationMerge(source: LocationTreeNode) {
    const tree = this.st?.locationTreeCache ?? [];
    const areas = this.st?.areasCache ?? AREAS_NOT_LOADED;
    const picked = this._mergeTarget;
    const targetName =
      picked?.kind === 'location'
        ? (this._findNode(tree, picked.id)?.name ?? null)
        : picked?.kind === 'area'
          ? areaNameById(areas, picked.id)
          : null;
    const items = source.direct_item_count ?? 0;
    const children = source.children?.length ?? 0;
    const parts = [counted(items, 'item')];
    if (children) parts.push(counted(children, 'subLocation'));

    return keyed(
      source.id,
      html`<div
        class="expander"
        data-testid="location-merge"
        data-field="button[aria-controls]"
        ${ref(this._reveal)}
        @keydown=${formEscape(this._cancelLocationMerge, this._mergePicker)}
      >
        <div style="display:flex;align-items:center;gap:11px;flex-wrap:wrap">
          <span class="hv-chip" style="text-decoration: line-through">${source.name}</span>
          ${icon('arrowRight', 18)}
          ${this._mergePicker.renderTrigger({
            triggerClass: 'hv-field grow',
            testid: 'merge-target',
            holderId: MERGE_TARGET_TREE_ID,
            trigger: html`${icon(picked?.kind === 'area' ? 'home' : 'mapMarker', 15)}<span class="value"
                >${targetName ?? t('hv.organize.mergeIntoPlaceholder')}</span
              >${icon('chevronDown', ICON_SIZE.chevron)}`,
          })}
        </div>
        ${this._mergePicker.renderHolder(
          { holderId: MERGE_TARGET_TREE_ID },
          () => html`<hv-location-tree
            data-testid="merge-target-tree"
            .nodes=${tree}
            .areas=${areas}
            .selectedId=${picked?.kind === 'location' ? picked.id : null}
            .selectedAreaId=${picked?.kind === 'area' ? picked.id : null}
            .excludeSubtreeOf=${source.id}
            areaSelectable
            showEmptyAreas
            @select=${(e: HvEvent<'hv-location-tree', 'select'>) => {
              const id = e.detail.locationId;
              this._mergeTarget = id ? { kind: 'location', id } : null;
            }}
            @select-area=${(e: HvEvent<'hv-location-tree', 'select-area'>) => {
              this._mergeTarget = { kind: 'area', id: e.detail.areaId };
            }}
          ></hv-location-tree>`,
        )}
        <span class="note" data-testid="merge-effect">
          ${
            targetName !== null
              ? t('hv.organize.mergeEffect', {
                  contents: parts.join(t('hv.import.and')),
                  target: targetName,
                  source: source.name,
                })
              : t('hv.organize.mergePickTarget')
          }
        </span>
        ${renderFooter({
          cancelTestid: 'merge-cancel',
          onCancel: this._cancelLocationMerge,
          testid: 'merge-apply',
          label: t('hv.action.merge'),
          disabled: !picked,
          onCommit: () => {
            if (picked) void this._runLocationMerge(source, picked);
          },
        })}
      </div>`,
    );
  }

  override render() {
    const tree = this.st?.locationTreeCache ?? [];
    const merging = this._mergingLocation ? this._findNode(tree, this._mergingLocation) : null;
    const sheeted = this._sheetLocation ? this._findNode(tree, this._sheetLocation) : null;
    const count = countLocations(tree, this._filter);
    return html`
      ${renderToolbar({
        search: {
          label: t('hv.organize.filterLocations'),
          placeholder: t('hv.organize.filterLocationsPlaceholder'),
          value: this._filter,
          onInput: (v) => {
            this._filter = v;
          },
        },
        count: counted(count, 'location'),
        countTestid: 'organize-location-count',
        newTestid: 'organize-new-location',
        newLabel: t('hv.fullView.newLocation'),
        onNew: () => this._startLocationEdit('new'),
      })}
      <div class="body">
        ${this._editingLocation === 'new' && !this._newUnder ? this._renderLocationEditor('new') : null}
        ${
          this._rewrite
            ? renderRewrite(this._rewrite, () => {
                this._rewrite = null;
              })
            : null
        }
        <hv-location-tree
          data-testid="organize-tree"
          manage
          showCounts
          .areaItemCounts=${this.st?.areaItemCountsCache ?? []}
          ?mobile=${this.mobile}
          .nodes=${tree}
          .areas=${this.st?.areasCache ?? AREAS_NOT_LOADED}
          .filterText=${this._filter}
          @select=${(e: HvEvent<'hv-location-tree', 'select'>) => this._showLocation(e.detail.locationId)}
          @add-location=${(e: HvEvent<'hv-location-tree', 'add-location'>) =>
            this._startLocationEdit('new', e.detail.locationId)}
          @edit-location=${(e: HvEvent<'hv-location-tree', 'edit-location'>) =>
            this._startLocationEdit(e.detail.locationId)}
          @merge-location=${(e: HvEvent<'hv-location-tree', 'merge-location'>) =>
            this._startLocationMerge(e.detail.locationId)}
          @more-location=${(e: HvEvent<'hv-location-tree', 'more-location'>) => {
            const { locationId } = e.detail;
            this._sheetLocation = this._sheetLocation === locationId ? null : locationId;
            this._editingLocation = null;
            this._mergingLocation = null;
          }}
          @delete-location=${(e: HvEvent<'hv-location-tree', 'delete-location'>) => {
            void this._deleteLocation(e.detail.node);
          }}
        >
          ${sheeted ? this._underRow(sheeted.id, this._renderLocationSheet(sheeted)) : null}
          ${merging ? this._underRow(merging.id, this._renderLocationMerge(merging)) : null}
          ${this._renderEditorUnderRow()}
          ${
            this._guard
              ? this._underRow(
                  this._guard.locationId,
                  keyed(
                    this._guard.locationId,
                    html`<div class="guard" role="alert" data-testid="location-guard" ${ref(this._reveal)}>
                  <span class="guard-mark">${icon('alert', 17)}</span>
                  <span>${this._guard.message}</span>
                </div>`,
                  ),
                )
              : null
          }
        </hv-location-tree>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-organize-locations': HVOrganizeLocations;
  }
}
