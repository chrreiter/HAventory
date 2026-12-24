import { render } from 'lit';
import type { CSSResult } from 'lit';
import { vi } from 'vitest';

import { checkoutsOf, inspectionsOf, quantityLeft, remindersOf, withCheckouts } from './store/item-functions';
import type { HVChoice } from './components/hv-choice';
import { Store, type StoreOptions } from './store/store';
import type { ConfirmDiscard } from './ui/discard';
import { toIsoDate } from './ui/relative-time';
import type {
  AnyEventPayload,
  AreaRef,
  Attachment,
  AttachmentKind,
  Checkout,
  CheckoutWrite,
  ExportDocument,
  HassLike,
  ImportPreview,
  ImportSummary,
  Inspection,
  InspectionWrite,
  Item,
  Location,
  Reminder,
  ReminderInterval,
  ReminderWrite,
  StatsCounts,
  StatusDefinition,
} from './store/types';

// Mirror real Home Assistant: `subscribeMessage` hands the callback the *inner*
// event payload, not the `{id, type:'event', event}` envelope.
type SubCb = (event: AnyEventPayload) => void;

export interface MockConfig {
  items?: Item[];
  locations?: Location[];
  conflictOnUpdate?: boolean;
  /** What `haventory/config` reports as the configured card heading. */
  cardTitle?: string;
  /**
   * The integration-wide pill choice `haventory/config` reports. Omitted means the key is absent (older
   * backend); `null` means no opinion.
   */
  quickFilters?: string[] | null;
  /** What `haventory/area/list` reports — the HA area registry, read-only. */
  areas?: AreaRef[];
  /** The status vocabulary; defaults to the built-in three the backend seeds. */
  statuses?: StatusDefinition[];
}

export interface MockHass extends HassLike {
  __emit(topic: AnyEventPayload['topic'], action: string, payload: Record<string, unknown>): void;
  /** Another client's delete: the item leaves the backend, then its last body is announced. */
  __deleteElsewhere(itemId: string): void;
  __setConflict(on: boolean): void;
  __setItems(items: Item[]): void;
  __setLocations(locations: Location[]): void;
  /** Reject the next `n` commands with an arbitrary error (transport by default). */
  __failNext(n: number, err?: unknown): void;
  /** Make every subsequent `haventory/subscribe` reject with `err`. */
  __failSubscribe(err: unknown | null): void;
  /** Reject the next `n` `haventory/subscribe` calls with `err`, then behave normally. */
  __failSubscribeNext(n: number, err: unknown): void;
  /** Every callWS `type` seen so far, in order. */
  __calls: string[];
  /** Every command message in full, for assertions about what went on the wire. */
  __messages: Record<string, unknown>[];
  /** Every subscribed topic seen so far, in order — refused attempts included. */
  __subscribeCalls: string[];
  /** Every `haventory/subscribe` message in full, for assertions about its filters. */
  __subscribeMessages: Record<string, unknown>[];
  /** Deliver a Home Assistant core event to whoever subscribed to it. */
  __emitHaEvent(eventType: string, data?: Record<string, unknown>): void;
  /** Open core-event subscriptions for `eventType` — 0 once a store disposes. */
  __haEventSubscriberCount(eventType: string): number;
  /**
   * Open `haventory/subscribe` subscriptions for one topic, or all. A leaking host shows the count climbing
   * with each navigation.
   */
  __topicSubscriberCount(topic?: AnyEventPayload['topic']): number;
  /** Replace what `haventory/area/list` reports, as an HA area edit would. */
  __setAreas(areas: AreaRef[]): void;
  /**
   * Drop the socket and bring it back as HA does: subscriptions are re-issued before `ready`, nothing is
   * replayed.
   */
  __reconnect(): void;
  /** Close the socket and leave it closed, the way a stopped server does. */
  __disconnect(): void;
  /** Report the socket back up, with the watches already re-issued. */
  __connectionReady(): void;
}

export function makeMockHass(initial?: MockConfig): MockHass {
  let items: Item[] = initial?.items ? [...initial.items] : [];
  let locations: Location[] = initial?.locations ? [...initial.locations] : [];
  let conflictOnUpdate = !!initial?.conflictOnUpdate;
  const cardTitle = initial?.cardTitle ?? 'HAventory';
  const quickFilters = initial?.quickFilters;
  let areas: AreaRef[] = initial?.areas ? [...initial.areas] : [];
  // The three the backend seeds, so a test that says nothing about statuses
  // still sees what a real install carries.
  const statuses: StatusDefinition[] = initial?.statuses
    ? initial.statuses.map((d) => ({ ...d }))
    : [
        { slug: 'ok', label: 'OK', order: 0, color: 'green', icon: 'check' },
        { slug: 'missing', label: 'Missing', order: 1, color: 'amber', icon: 'alert' },
        { slug: 'needs_repair', label: 'Needs repair', order: 2, color: 'amber', icon: 'wrench' },
      ];
  let failRemaining = 0;
  let failError: unknown = new Error('connection lost');
  let subscribeError: unknown | null = null;
  let subscribeFailRemaining = 0;
  const subs: Record<string, SubCb[]> = {};
  const lifecycleListeners: Record<string, (() => void)[]> = {};
  const haEventSubs: Record<string, SubCb[]> = {};
  const calls: string[] = [];
  const messages: Record<string, unknown>[] = [];
  const subscribeCalls: string[] = [];
  const subscribeMessages: Record<string, unknown>[] = [];
  // What `/api/file_upload` holds; a command that names a `file_id` consumes it.
  const uploads = new Map<string, Blob>();
  let uploadCount = 0;
  const consumeUpload = async (msg: Record<string, unknown>): Promise<unknown> => {
    const fileId = String((msg as any).file_id);
    const file = uploads.get(fileId);
    if (!file) throw { code: 'not_found', message: 'uploaded file not found; upload it again' };
    uploads.delete(fileId);
    return JSON.parse(await file.text());
  };

  const findItem = (msg: Record<string, unknown>): Item => {
    const itemId = String((msg as any).item_id);
    const it = items.find((i) => i.id === itemId);
    if (!it) throw { code: 'not_found', message: 'not found' };
    return it;
  };
  const replaceItem = (next: Item): Item => {
    const idx = items.findIndex((i) => i.id === next.id);
    const stamped = { ...next, updated_at: new Date().toISOString(), version: next.version + 1 };
    if (idx >= 0) items[idx] = stamped;
    return stamped;
  };

  const hass: MockHass = {
    __calls: calls,
    __messages: messages,
    __subscribeCalls: subscribeCalls,
    __subscribeMessages: subscribeMessages,
    async callWS<T>(msg: Record<string, unknown>): Promise<T> {
      const type = typeof msg.type === 'string' ? msg.type : '';
      calls.push(type);
      messages.push({ ...msg });
      if (failRemaining > 0) {
        failRemaining -= 1;
        throw failError;
      }
      switch (type) {
        // ---- statuses ----
        case 'haventory/status/list': {
          return [...statuses].sort(
            (a, b) => a.order - b.order || a.slug.localeCompare(b.slug),
          ) as unknown as T;
        }
        case 'haventory/status/create': {
          const slug = String(msg.slug);
          if (statuses.some((d) => d.slug === slug))
            throw { code: 'validation_error', message: 'status already exists' };
          const created: StatusDefinition = {
            slug,
            label: String(msg.label),
            order: typeof msg.order === 'number' ? msg.order : statuses.length,
            color: (msg.color as StatusDefinition['color']) ?? 'neutral',
            icon: (msg.icon as string) ?? 'check',
          };
          statuses.push(created);
          return created as unknown as T;
        }
        case 'haventory/status/update': {
          const found = statuses.find((d) => d.slug === msg.slug);
          if (!found) throw { code: 'not_found', message: 'status not found' };
          if (typeof msg.label === 'string') found.label = msg.label;
          if (typeof msg.color === 'string') found.color = msg.color;
          if (typeof msg.icon === 'string') found.icon = msg.icon;
          return { ...found } as unknown as T;
        }
        case 'haventory/status/reorder': {
          const slugs = (msg.slugs as string[]) ?? [];
          const live = statuses.map((d) => d.slug);
          if ([...slugs].sort().join() !== [...live].sort().join()) {
            throw { code: 'validation_error', message: 'reorder must name every status exactly once' };
          }
          slugs.forEach((slug, index) => {
            const found = statuses.find((d) => d.slug === slug);
            if (found) found.order = index;
          });
          return statuses.map((d) => ({ ...d })) as unknown as T;
        }
        case 'haventory/status/delete': {
          const slug = String(msg.slug);
          if (slug === 'ok')
            throw { code: 'validation_error', message: 'the default status cannot be deleted' };
          const index = statuses.findIndex((d) => d.slug === slug);
          if (index < 0) throw { code: 'not_found', message: 'status not found' };
          const carrying = items.filter((i) => i.status === slug);
          const target = msg.reassign_to as string | undefined;
          if (carrying.length > 0 && !target) {
            throw { code: 'validation_error', message: `status '${slug}' is on ${carrying.length} item(s)` };
          }
          if (target) carrying.forEach((i) => (i.status = target));
          const [removed] = statuses.splice(index, 1);
          return { status: removed, reassigned: carrying.length } as unknown as T;
        }
        case 'haventory/stats': {
          const counts: StatsCounts = {
            items_total: items.length,
            reminder_due_count: 0,
            low_stock_count: items.filter(
              (i) => typeof i.low_stock_threshold === 'number' && i.quantity <= i.low_stock_threshold,
            ).length,
            checked_out_count: items.filter((i) => i.checked_out).length,
            overdue_count: items.filter((i) => isMockOverdue(i)).length,
            checked_out_due_count: items.filter((i) => isMockCheckedOutDue(i)).length,
            inspection_overdue_count: items.filter((i) => isMockInspectionOverdue(i)).length,
            inspection_due_count: items.filter((i) => isMockInspectionDue(i)).length,
            status_counts: Object.fromEntries(
              statuses.map((d) => [d.slug, items.filter((i) => i.status === d.slug).length]),
            ),
            locations_total: locations.length,
            no_location_count: items.filter((i) => i.location_id == null && i.area_id == null).length,
          };
          return counts as unknown as T;
        }
        case 'haventory/version': {
          return { integration_version: '0.0.1', schema_version: 5 } as unknown as T;
        }
        case 'haventory/config': {
          return {
            card_title: cardTitle,
            statuses: [...statuses],
            ...(quickFilters === undefined ? {} : { quick_filters: quickFilters }),
          } as unknown as T;
        }
        case 'haventory/area/list': {
          return areas as unknown as T;
        }
        case 'haventory/export': {
          const doc: ExportDocument = {
            haventory_export_version: 1,
            schema_version: 5,
            exported_at: new Date().toISOString(),
            integration_version: '0.0.1',
            items: items.map((i) => ({ ...i })),
            locations: locations.map((l) => ({ ...l })),
          };
          return doc as unknown as T;
        }
        case 'haventory/import/preview': {
          const doc = ((await consumeUpload(msg)) ?? {}) as { items?: Item[]; locations?: Location[] };
          const policy = String((msg as any).policy || 'merge');
          const itemIds = (doc.items ?? []).map((i) => i.id);
          const locIds = (doc.locations ?? []).map((l) => l.id);
          const bucket = (ids: string[]) => ({ add: ids, update: [], conflict: [], unchanged: [] });
          const counts = (ids: string[]) => ({
            total: ids.length,
            add: ids.length,
            update: 0,
            conflict: 0,
            unchanged: 0,
          });
          const report: ImportPreview = {
            valid: true,
            errors: [],
            policy: policy as ImportPreview['policy'],
            document: {
              haventory_export_version: 1,
              schema_version: 5,
              exported_at: null,
              integration_version: null,
            },
            items: bucket(itemIds),
            locations: bucket(locIds),
            counts: { items: counts(itemIds), locations: counts(locIds) },
          };
          return report as unknown as T;
        }
        case 'haventory/import/execute': {
          const doc = ((await consumeUpload(msg)) ?? {}) as { items?: Item[]; locations?: Location[] };
          const policy = String((msg as any).policy || 'merge');
          items = (doc.items ?? []).map((i) => ({ ...i }));
          locations = (doc.locations ?? []).map((l) => ({ ...l }));
          const summary: ImportSummary = {
            applied: true,
            policy: policy as ImportSummary['policy'],
            items: { total: items.length, add: items.length, update: 0, conflict: 0, unchanged: 0 },
            locations: { total: locations.length, add: locations.length, update: 0, conflict: 0, unchanged: 0 },
            totals: makeCounts({ items_total: items.length, locations_total: locations.length }),
          };
          return summary as unknown as T;
        }
        case 'haventory/item/distinct_values': {
          // Mirror the backend's distinct values: case-insensitive categories, tags and carried statuses with
          // counts, sorted; with a filter each gets `matching_count` and none is dropped (statuses priced
          // without their own filter).
          const facetFilter = (msg as any).filter as Record<string, unknown> | undefined;
          const pricedAgainst = (filter: Record<string, unknown> | undefined) => {
            const matchedIds = filter && new Set(applyMockFilter(items, filter).map((i) => i.id));
            return <T extends { count: number }>(entry: T, ids: Set<string>) =>
              matchedIds
                ? { ...entry, matching_count: [...ids].filter((id) => matchedIds.has(id)).length }
                : entry;
          };
          const priced = pricedAgainst(facetFilter);
          const pricedStatus = pricedAgainst(facetFilter && { ...facetFilter, status: undefined });
          const catGroups = new Map<string, { display: string; ids: Set<string> }>();
          for (const it of items) {
            const raw = (it.category ?? '').trim();
            if (!raw) continue;
            const key = raw.toLowerCase();
            const group = catGroups.get(key) ?? { display: raw, ids: new Set<string>() };
            group.ids.add(it.id);
            catGroups.set(key, group);
          }
          const categories = Array.from(catGroups.values())
            .map((g) => priced({ value: g.display, count: g.ids.size }, g.ids))
            .sort((a, b) => a.value.toLowerCase().localeCompare(b.value.toLowerCase()));
          const tagGroups = new Map<string, Set<string>>();
          for (const it of items) {
            for (const tag of it.tags ?? []) {
              const set = tagGroups.get(tag) ?? new Set<string>();
              set.add(it.id);
              tagGroups.set(tag, set);
            }
          }
          const tags = Array.from(tagGroups.entries())
            .map(([value, ids]) => priced({ value, count: ids.size }, ids))
            .sort((a, b) => a.value.toLowerCase().localeCompare(b.value.toLowerCase()));
          const statusGroups = new Map<string, Set<string>>();
          for (const it of items) {
            const slug = it.status ?? 'ok';
            const set = statusGroups.get(slug) ?? new Set<string>();
            set.add(it.id);
            statusGroups.set(slug, set);
          }
          const statuses = Array.from(statusGroups.entries())
            .map(([value, ids]) => pricedStatus({ value, count: ids.size }, ids))
            .sort((a, b) => a.value.toLowerCase().localeCompare(b.value.toLowerCase()));
          const customKeys = new Set<string>();
          for (const it of items) {
            for (const k of Object.keys(it.custom_fields ?? {})) {
              if (k.trim()) customKeys.add(k);
            }
          }
          const custom_field_keys = Array.from(customKeys).sort((a, b) =>
            a.toLowerCase().localeCompare(b.toLowerCase()),
          );
          return { categories, tags, statuses, custom_field_keys } as unknown as T;
        }
        case 'haventory/location/tree': {
          // Mirror the backend: nested nodes carrying direct and subtree counts,
          // plus the matching pair when (and only when) a filter is sent.
          const directCount = (id: string) => items.filter((i) => i.location_id === id).length;
          const treeFilter = (msg as any).filter as unknown;
          const matched = treeFilter ? applyMockFilter(items, treeFilter) : null;
          const matchingDirect = (id: string) => (matched ?? []).filter((i) => i.location_id === id).length;
          // Guard against a fixture that parents a location to itself: the real
          // backend rejects cycles, but a test can hand us one.
          const seen = new Set<string>();
          const build = (parentId: string | null): any[] =>
            locations
              .filter((l) => (l.parent_id ?? null) === parentId && !seen.has(l.id))
              .sort((a, b) => a.id.localeCompare(b.id))
              .map((l) => {
                seen.add(l.id);
                const children = build(l.id);
                const direct = directCount(l.id);
                const node: Record<string, unknown> = {
                  id: l.id,
                  name: l.name,
                  parent_id: l.parent_id ?? null,
                  area_id: l.area_id ?? null,
                  path: l.path,
                  direct_item_count: direct,
                  subtree_item_count:
                    direct + children.reduce((sum, c) => sum + (c.subtree_item_count as number), 0),
                  children,
                };
                if (matched) {
                  const mDirect = matchingDirect(l.id);
                  node.matching_direct_count = mDirect;
                  node.matching_subtree_count =
                    mDirect + children.reduce((sum, c) => sum + ((c.matching_subtree_count as number) ?? 0), 0);
                }
                return node;
              });
          return build(null) as unknown as T;
        }
        case 'haventory/area/item_counts': {
          // One entry per area holding items directly, in area-id order; the
          // matching count rides along only when a filter is sent.
          const countFilter = (msg as any).filter as unknown;
          const matched = countFilter ? applyMockFilter(items, countFilter) : null;
          const areaIds = [...new Set(items.filter((i) => i.area_id).map((i) => i.area_id as string))].sort();
          return areaIds.map((areaId) => ({
            area_id: areaId,
            direct_item_count: items.filter((i) => i.area_id === areaId).length,
            ...(matched ? { matching_direct_count: matched.filter((i) => i.area_id === areaId).length } : {}),
          })) as unknown as T;
        }
        case 'haventory/location/list': {
          return locations as unknown as T;
        }
        case 'haventory/location/update': {
          const locationId = String((msg as any).location_id);
          const loc = locations.find((l) => l.id === locationId);
          if (!loc) throw { code: 'not_found', message: 'location not found' };
          const next: Location = { ...loc };
          if ('name' in msg) next.name = String((msg as any).name);
          if ('area_id' in msg) next.area_id = ((msg as any).area_id ?? null) as string | null;
          if ('parent_id' in msg) {
            const parentId = ((msg as any).parent_id ?? null) as string | null;
            if (parentId === locationId) {
              throw { code: 'validation_error', message: 'a location cannot be its own parent' };
            }
            next.parent_id = parentId;
            next.path = {
              ...next.path,
              id_path: parentId ? [parentId, next.id] : [next.id],
            };
          }
          locations = locations.map((l) => (l.id === locationId ? next : l));
          return next as unknown as T;
        }
        case 'haventory/location/create': {
          const id = `${Date.now()}`;
          const name = String((msg as any).name);
          const parent_id = (msg as any).parent_id ?? null;
          const area_id = (msg as any).area_id ?? null;
          const pathSegment = parent_id ? `${parent_id}/${name}` : name;
          const created: Location = {
            id,
            name,
            parent_id,
            area_id,
            path: {
              id_path: parent_id ? [parent_id, id] : [id],
              name_path: parent_id ? [String(parent_id), name] : [name],
              display_path: parent_id ? `${parent_id}/${name}` : name,
              sort_key: pathSegment.toLowerCase(),
            },
          };
          locations = locations.concat([created]);
          return created as unknown as T;
        }
        case 'haventory/location/delete': {
          const locationId = String((msg as any).location_id);
          const loc = locations.find((l) => l.id === locationId);
          if (!loc) throw { code: 'not_found', message: 'location not found' };
          if (locations.some((l) => l.parent_id === locationId)) {
            throw { code: 'validation_error', message: 'cannot delete a location that has child locations' };
          }
          if (items.some((i) => i.location_id === locationId)) {
            throw { code: 'validation_error', message: 'cannot delete a location that contains items' };
          }
          locations = locations.filter((l) => l.id !== locationId);
          return loc as unknown as T;
        }
        case 'haventory/location/move_subtree': {
          const locationId = String((msg as any).location_id);
          const parentId = (msg as any).parent_id ?? null;
          const loc = locations.find((l) => l.id === locationId);
          if (!loc) throw { code: 'not_found', message: 'location not found' };
          const moved: Location = {
            ...loc,
            parent_id: parentId,
            path: {
              ...loc.path,
              id_path: parentId ? [String(parentId), loc.id] : [loc.id],
            },
          };
          locations = locations.map((l) => (l.id === locationId ? moved : l));
          return moved as unknown as T;
        }
        case 'haventory/item/list': {
          const cursor = (msg.cursor as string | undefined) || undefined;
          // Mirror the backend: filter, then sort, then paginate.
          const listed = applyMockSort(applyMockFilter(items, msg.filter), msg.sort);
          const total = listed.length;
          // No positive `limit` is every match, as the backend answers it.
          const limit = typeof msg.limit === 'number' && msg.limit > 0 ? msg.limit : Math.max(total, 1);
          const page1 = listed.slice(0, limit);
          if (!cursor) {
            const next_cursor = listed.length > limit ? 'cursor-2' : null;
            return { items: page1, next_cursor, total } as unknown as T;
          }
          if (cursor === 'cursor-2') {
            return { items: listed.slice(limit, limit * 2), next_cursor: null, total } as unknown as T;
          }
          return { items: [], next_cursor: null, total } as unknown as T;
        }
        case 'haventory/item/get': {
          const itemId = String((msg as any).item_id);
          const it = items.find((i) => i.id === itemId);
          if (!it) throw { code: 'not_found', message: 'not found' };
          return it as unknown as T;
        }
        case 'haventory/item/create': {
          const id = `${Date.now()}`;
          const now = new Date().toISOString();
          const plain: Item = {
            id,
            name: String((msg as any).name),
            description: null,
            quantity: Number((msg as any).quantity ?? 0),
            checkouts: [],
            inspections: [],
            reminders: [],
            checked_out: false,
            due_date: null,
            inspection_date: null,
            location_id: (msg as any).location_id ?? null,
            area_id: (msg as any).area_id ?? null,
            tags: ((msg as any).tags as string[]) ?? [],
            category: (msg as any).category ?? null,
            low_stock_threshold: (msg as any).low_stock_threshold ?? null,
            custom_fields: {},
            created_at: now,
            updated_at: now,
            version: 1,
            location_path: {
              id_path: (msg as any).location_id ? [String((msg as any).location_id)] : [],
              name_path: [],
              display_path: '',
              sort_key: '',
            },
            status: 'ok',
            reminder_date: null,
            reminder_anchor: null,
            reminder_interval: null,
            checkout_note: null,
            inspection_note: null,
            reminder_note: null,
            effective_area_id: (msg as any).area_id ?? null,
            attachments: [],
            container_id: (msg as any).container_id ?? null,
            related_ids: ((msg as any).related_ids as string[]) ?? [],
            container_path: [],
            content_count: 0,
          };
          const created = writeFunctions(plain, msg);
          items.unshift(created);
          return created as unknown as T;
        }
        case 'haventory/item/update': {
          const itemId = String((msg as any).item_id);
          if (conflictOnUpdate) {
            throw { code: 'conflict', message: 'version conflict', context: { item_id: itemId } };
          }
          const it = items.find((i) => i.id === itemId);
          if (!it) throw { code: 'not_found', message: 'not found' };
          const skipped = ['id', 'type', 'item_id', 'expected_version', ...FUNCTION_KEYS];
          const updated = writeFunctions(
            { ...it, ...Object.fromEntries(Object.entries(msg).filter(([k]) => !skipped.includes(k))) },
            msg,
          );
          // One placement: naming a location or an area non-null clears the other.
          if (typeof (msg as any).area_id === 'string') updated.location_id = null;
          else if (typeof (msg as any).location_id === 'string') updated.area_id = null;
          updated.updated_at = new Date().toISOString();
          const idx = items.findIndex((i) => i.id === itemId);
          items[idx] = updated;
          return updated as unknown as T;
        }
        case 'haventory/item/delete': {
          const itemId = String((msg as any).item_id);
          const removed = items.find((i) => i.id === itemId);
          items = items.filter((i) => i.id !== itemId);
          return (removed ?? null) as unknown as T;
        }
        case 'haventory/item/check_out': {
          const it = findItem(msg);
          const left = quantityLeft(it);
          if (left < 1) throw refusal(it.quantity > 0 ? 'checkout_none_left' : 'checkout_no_stock');
          const quantity = typeof msg.quantity === 'number' ? msg.quantity : left;
          if (quantity > left) throw refusal('checkout_over_stock');
          const added: Checkout = {
            id: newEntryId(),
            quantity,
            due_date: (msg.due_date ?? null) as string | null,
            note: (msg.checkout_note ?? null) as string | null,
          };
          return replaceItem({ ...it, ...withCheckouts([...checkoutsOf(it), added]) }) as unknown as T;
        }
        case 'haventory/item/check_in': {
          const it = findItem(msg);
          const id = msg.checkout_id as string | undefined;
          if (id !== undefined && !checkoutsOf(it).some((c) => c.id === id)) {
            throw refusal('checkout_not_found');
          }
          const kept = id === undefined ? [] : checkoutsOf(it).filter((c) => c.id !== id);
          return replaceItem({ ...it, ...withCheckouts(kept) }) as unknown as T;
        }
        case 'haventory/reminder/bump': {
          const it = findItem(msg);
          const reminders = remindersOf(it);
          const id = msg.reminder_id as string | undefined;
          const target = id === undefined ? reminders[0] : reminders.find((r) => r.id === id);
          if (id !== undefined && !target) throw refusal('reminder_not_found');
          if (!target?.interval) {
            throw {
              code: 'validation_error',
              message: 'a reminder with no interval has no next occurrence; clear it instead',
            };
          }
          // The stand-in only moves the date and keeps the anchor, which is what a caller can observe.
          const days = { days: 1, weeks: 7, months: 30 }[target.interval.unit] ?? 1;
          const next = new Date(`${target.date}T00:00:00Z`);
          next.setUTCDate(next.getUTCDate() + days * target.interval.count);
          const date = next.toISOString().slice(0, 10);
          return replaceItem({
            ...it,
            ...reminderFields(reminders.map((r) => (r === target ? { ...r, date } : r))),
          }) as unknown as T;
        }
        case 'haventory/item/adjust_quantity': {
          const it = findItem(msg);
          const delta = Number((msg as any).delta ?? 0);
          const next = it.quantity + delta;
          if (next < 0) throw { code: 'validation_error', message: 'quantity must be >= 0' };
          return replaceItem({ ...it, quantity: next }) as unknown as T;
        }
        case 'haventory/item/set_quantity': {
          const it = findItem(msg);
          const quantity = Number((msg as any).quantity ?? 0);
          if (quantity < 0) throw { code: 'validation_error', message: 'quantity must be >= 0' };
          return replaceItem({ ...it, quantity }) as unknown as T;
        }
        case 'haventory/item/set_low_stock_threshold': {
          const it = findItem(msg);
          return replaceItem({
            ...it,
            low_stock_threshold: ((msg as any).low_stock_threshold ?? null) as number | null,
          }) as unknown as T;
        }
        case 'haventory/item/add_tags': {
          const it = findItem(msg);
          const incoming = (((msg as any).tags as string[]) ?? []).map((t) => t.trim().toLowerCase());
          return replaceItem({ ...it, tags: [...new Set([...it.tags, ...incoming])] }) as unknown as T;
        }
        case 'haventory/item/remove_tags': {
          const it = findItem(msg);
          const drop = new Set((((msg as any).tags as string[]) ?? []).map((t) => t.trim().toLowerCase()));
          return replaceItem({ ...it, tags: it.tags.filter((t) => !drop.has(t)) }) as unknown as T;
        }
        case 'haventory/item/update_custom_fields': {
          const it = findItem(msg);
          const next = { ...it.custom_fields, ...(((msg as any).set as Record<string, never>) ?? {}) };
          for (const key of ((msg as any).unset as string[]) ?? []) delete next[key];
          return replaceItem({ ...it, custom_fields: next }) as unknown as T;
        }
        case 'haventory/item/move': {
          const it = findItem(msg);
          // A move sets the placement wholesale: whichever of the two is absent is null.
          const locationId = ((msg as any).location_id ?? null) as string | null;
          const areaId = ((msg as any).area_id ?? null) as string | null;
          return replaceItem({ ...it, location_id: locationId, area_id: areaId }) as unknown as T;
        }
        case 'haventory/item/bulk': {
          // Mirror the backend: run each op independently, key results by op_id,
          // never roll back. A row's context is under `data`, as a whole refusal's is.
          const operations =
            ((msg as any).operations as
              { op_id: string; kind: string; payload: Record<string, unknown> }[] | undefined) ?? [];
          const results: Record<string, unknown> = {};
          for (const op of operations) {
            const kind = String(op.kind || '');
            const payload = { ...(op.payload ?? {}) };
            const dispatch: Record<string, string> = {
              item_update: 'haventory/item/update',
              item_delete: 'haventory/item/delete',
              item_move: 'haventory/item/move',
              item_adjust_quantity: 'haventory/item/adjust_quantity',
              item_set_quantity: 'haventory/item/set_quantity',
              item_check_out: 'haventory/item/check_out',
              item_check_in: 'haventory/item/check_in',
              item_add_tags: 'haventory/item/add_tags',
              item_remove_tags: 'haventory/item/remove_tags',
              item_update_custom_fields: 'haventory/item/update_custom_fields',
              item_set_low_stock_threshold: 'haventory/item/set_low_stock_threshold',
            };
            const inner = dispatch[kind];
            if (!inner) {
              results[op.op_id] = {
                success: false,
                error: { code: 'validation_error', message: `unknown kind ${kind}`, data: { kind } },
              };
              continue;
            }
            try {
              const result = await hass.callWS<unknown>({ type: inner, ...payload });
              results[op.op_id] = { success: true, result };
            } catch (err) {
              const anyErr = err as { code?: string; message?: string };
              results[op.op_id] = {
                success: false,
                error: {
                  code: anyErr?.code ?? 'unknown_error',
                  message: anyErr?.message ?? 'failed',
                  data: { op_id: op.op_id, kind },
                },
              };
            }
          }
          return { results } as unknown as T;
        }
      }
      throw new Error(`Unhandled callWS type: ${type}`);
    },
    async fetchWithAuth(path: string, init?: RequestInit): Promise<Response> {
      if (path !== '/api/file_upload') throw new Error(`Unhandled fetch: ${path}`);
      const file = (init?.body as FormData).get('file') as Blob;
      uploadCount += 1;
      const fileId = `upload-${uploadCount}`;
      uploads.set(fileId, file);
      return new Response(JSON.stringify({ file_id: fileId }), { status: 200 });
    },
    connection: {
      subscribeMessage(cb: SubCb, msg: Record<string, unknown>) {
        // Core bus events are not part of a subscribe round, so they stay out of `__subscribeCalls`.
        if ((typeof msg.type === 'string' ? msg.type : '') === 'subscribe_events') {
          const eventType = String((msg as any).event_type || '');
          haEventSubs[eventType] ||= [];
          haEventSubs[eventType].push(cb);
          return () => {
            haEventSubs[eventType] = (haEventSubs[eventType] || []).filter((x) => x !== cb);
          };
        }
        const topic = String((msg as any).topic || '');
        subscribeCalls.push(topic);
        subscribeMessages.push({ ...msg });
        if (subscribeFailRemaining > 0) {
          // Real HA rejects the subscribe promise; the client must not treat the
          // topic as live.
          subscribeFailRemaining -= 1;
          return Promise.reject(subscribeError);
        }
        subs[topic] ||= [];
        subs[topic].push(cb);
        return () => {
          subs[topic] = (subs[topic] || []).filter((x) => x !== cb);
        };
      },
      addEventListener(event: string, cb: () => void) {
        lifecycleListeners[event] ||= [];
        lifecycleListeners[event].push(cb);
      },
      removeEventListener(event: string, cb: () => void) {
        lifecycleListeners[event] = (lifecycleListeners[event] || []).filter((x) => x !== cb);
      },
    },
    __emit(topic: AnyEventPayload['topic'], action: string, payload: Record<string, unknown>) {
      const callbacks = subs[topic] || [];
      // Deliver the inner payload exactly as real Home Assistant does.
      const event = {
        domain: 'haventory',
        topic,
        action,
        ts: new Date().toISOString(),
        ...payload,
      } as AnyEventPayload;
      callbacks.forEach((cb) => cb(event));
    },
    __deleteElsewhere(itemId: string) {
      const gone = items.find((i) => i.id === itemId);
      if (!gone) throw new Error(`no item ${itemId} to delete`);
      items = items.filter((i) => i.id !== itemId);
      hass.__emit('items', 'deleted', { item: gone });
    },
    __emitHaEvent(eventType: string, data: Record<string, unknown> = {}) {
      const event = { event_type: eventType, data } as unknown as AnyEventPayload;
      (haEventSubs[eventType] || []).forEach((cb) => cb(event));
    },
    __haEventSubscriberCount(eventType: string) {
      return (haEventSubs[eventType] || []).length;
    },
    __topicSubscriberCount(topic?: AnyEventPayload['topic']) {
      if (topic) return (subs[topic] || []).length;
      return Object.values(subs).reduce((open, cbs) => open + cbs.length, 0);
    },
    __setAreas(next: AreaRef[]) {
      areas = [...next];
    },
    __reconnect() {
      hass.__disconnect();
      hass.__connectionReady();
    },
    __disconnect() {
      (lifecycleListeners.disconnected || []).forEach((cb) => cb());
    },
    __connectionReady() {
      (lifecycleListeners.ready || []).forEach((cb) => cb());
    },
    __setConflict(on: boolean) {
      conflictOnUpdate = on;
    },
    __setItems(it: Item[]) {
      items = [...it];
    },
    __setLocations(locs: Location[]) {
      locations = [...locs];
    },
    __failNext(n: number, err?: unknown) {
      failRemaining = n;
      if (err !== undefined) failError = err;
    },
    __failSubscribe(err: unknown | null) {
      subscribeError = err;
      subscribeFailRemaining = err === null ? 0 : Number.POSITIVE_INFINITY;
    },
    __failSubscribeNext(n: number, err: unknown) {
      subscribeError = err;
      subscribeFailRemaining = n;
    },
  };

  return hass;
}

/**
 * Today in this machine's zone, via `toIsoDate` as the components use; slicing an ISO string would give the UTC
 * day.
 */
function mockToday(): string {
  return toIsoDate();
}

/** Mirror of the backend's overdue rule: a due date strictly before today. */
function isMockOverdue(item: Item): boolean {
  return !!item.due_date && item.due_date < mockToday();
}

/** The inclusive twin: due back today counts, which is what *due* means. */
function isMockCheckedOutDue(item: Item): boolean {
  return !!item.due_date && item.due_date <= mockToday();
}

/** Same strict rule against `inspection_date`, over every item rather than the out ones. */
function isMockInspectionOverdue(item: Item): boolean {
  return !!item.inspection_date && item.inspection_date < mockToday();
}

/** And its inclusive twin, which is the population the card's pill shows. */
function isMockInspectionDue(item: Item): boolean {
  return !!item.inspection_date && item.inspection_date <= mockToday();
}

/** Faithful-but-small mirror of the backend ItemFilter semantics (AND of all predicates). */
function applyMockFilter(list: Item[], rawFilter: unknown): Item[] {
  const filter: {
    q?: string;
    status?: string;
    checked_out?: boolean;
    orphaned_only?: boolean;
    low_stock_only?: boolean;
    overdue_only?: boolean;
    checked_out_due_only?: boolean;
    inspection_overdue_only?: boolean;
    inspection_due_only?: boolean;
    location_id?: string | null;
    area_id?: string;
    location_ids?: string[];
    include_subtree?: boolean;
    category?: string;
    categories?: string[];
    tags_any?: string[];
    updated_after?: string;
    updated_before?: string;
    created_after?: string;
    created_before?: string;
    container_id?: string | null;
    related_to?: string | null;
  } | null = rawFilter ?? null;
  if (!filter) return list;
  // The scalar and the list are one selection, unioned — an item has one
  // category and one location, so requiring both keys would match nothing.
  const categories = [
    ...(typeof filter.category === 'string' ? [filter.category] : []),
    ...(filter.categories ?? []),
  ]
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean);
  const locationIds = [
    ...(typeof filter.location_id === 'string' ? [filter.location_id] : []),
    ...(filter.location_ids ?? []),
  ].filter(Boolean);
  return list.filter((it) => {
    if (typeof filter.container_id === 'string' && it.container_id !== filter.container_id) return false;
    if (typeof filter.related_to === 'string' && !(it.related_ids ?? []).includes(filter.related_to))
      return false;
    // Category equals + tags_any (case-insensitive), used by the browser views.
    if (categories.length && !categories.includes((it.category ?? '').trim().toLowerCase())) return false;
    if (Array.isArray(filter.tags_any) && filter.tags_any.length) {
      const wanted = filter.tags_any.map((t) => t.toLowerCase());
      if (!(it.tags ?? []).some((t) => wanted.includes(t.toLowerCase()))) return false;
    }
    if (filter.q) {
      const q = String(filter.q).toLowerCase();
      const blob = [
        it.name,
        it.description ?? '',
        it.category ?? '',
        (it.tags ?? []).join(' '),
        it.location_path?.display_path ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!blob.includes(q)) return false;
    }
    if (filter.status && (it.status ?? 'ok') !== filter.status) return false;
    if (typeof filter.checked_out === 'boolean' && it.checked_out !== filter.checked_out) return false;
    if (filter.area_id && it.effective_area_id !== filter.area_id) return false;
    if (filter.orphaned_only && (it.location_id !== null || it.area_id !== null)) return false;
    // Low stock needs a threshold to be below: an item without one is never low,
    // which is also how the stats counts read it.
    if (
      filter.low_stock_only &&
      !(typeof it.low_stock_threshold === 'number' && it.quantity <= it.low_stock_threshold)
    ) {
      return false;
    }
    if (filter.overdue_only && !isMockOverdue(it)) return false;
    if (filter.checked_out_due_only && !isMockCheckedOutDue(it)) return false;
    if (filter.inspection_overdue_only && !isMockInspectionOverdue(it)) return false;
    if (filter.inspection_due_only && !isMockInspectionDue(it)) return false;
    // Canonical 'Z' timestamps compare lexicographically; both bounds are exclusive.
    if (filter.updated_after && !(it.updated_at > filter.updated_after)) return false;
    if (filter.updated_before && !(it.updated_at < filter.updated_before)) return false;
    if (filter.created_after && !(it.created_at > filter.created_after)) return false;
    if (filter.created_before && !(it.created_at < filter.created_before)) return false;
    if (locationIds.length) {
      // One include_subtree flag for the whole selection; contained items sit where their outermost container
      // does.
      const placed = it.container_id !== null ? (it.location_path?.id_path.at(-1) ?? null) : it.location_id;
      const matches = locationIds.some((id) =>
        filter.include_subtree
          ? placed === id || (it.location_path?.id_path ?? []).includes(id)
          : placed === id,
      );
      if (!matches) return false;
    }
    return true;
  });
}

/** Mirror of backend sort_items: supported fields, nullable dates last in both orders, id-asc tie-break. */
function applyMockSort(list: Item[], rawSort: unknown): Item[] {
  const sort: { field?: string; order?: string } | null = rawSort ?? null;
  if (!sort?.field) return list;
  const order = sort.order === 'desc' ? 'desc' : 'asc';
  const dir = order === 'desc' ? -1 : 1;
  const dateKey = (v: string | null) => v ?? (order === 'asc' ? '~' : '');
  // Unlocated items sort last both ways; the highest code point outranks any folded location name.
  const pathKey = (v: string) => v || (order === 'asc' ? '\u{10FFFF}' : '');
  const key = (it: Item): string | number => {
    switch (sort.field) {
      case 'name':
        return it.name.toLowerCase();
      case 'quantity':
        return it.quantity;
      case 'due_date':
        return dateKey(it.due_date);
      case 'inspection_date':
        return dateKey(it.inspection_date);
      case 'reminder_date':
        return dateKey(it.reminder_date);
      case 'location':
        return pathKey(it.location_path?.sort_key ?? '');
      case 'created_at':
        return it.created_at;
      default:
        return it.updated_at;
    }
  };
  return list.slice().sort((a, b) => {
    const ka = key(a),
      kb = key(b);
    if (ka < kb) return -1 * dir;
    if (ka > kb) return 1 * dir;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; // id asc tie-break in both orders
  });
}

/**
 * Fixed fixture stamps, so default-ordered fixtures always tie and the id tie-break decides. The mock backend
 * still stamps its own mutations from the clock.
 */
const FIXTURE_TS = '2026-01-01T00:00:00.000Z';

/** Counter for anonymous fixture ids, zero-padded so lexical order follows creation order. */
let anonymousItems = 0;

/** A full counts payload: every count the backend always sends, all zero. */
export function makeCounts(partial?: Partial<StatsCounts>): StatsCounts {
  return {
    items_total: 0,
    locations_total: 0,
    no_location_count: 0,
    low_stock_count: 0,
    checked_out_count: 0,
    overdue_count: 0,
    checked_out_due_count: 0,
    inspection_overdue_count: 0,
    inspection_due_count: 0,
    reminder_due_count: 0,
    status_counts: {},
    ...partial,
  };
}

const byDate = (a: { date: string }, b: { date: string }): number => a.date.localeCompare(b.date);

function inspectionFields(list: readonly Inspection[]) {
  const inspections = [...list].sort(byDate);
  return {
    inspections,
    inspection_date: inspections[0]?.date ?? null,
    inspection_note: inspections[0]?.note ?? null,
  };
}

function reminderFields(list: readonly Reminder[]) {
  const reminders = [...list].sort(byDate);
  return {
    reminders,
    reminder_date: reminders[0]?.date ?? null,
    reminder_anchor: reminders[0]?.anchor ?? null,
    reminder_interval: reminders[0]?.interval ?? null,
    reminder_note: reminders[0]?.note ?? null,
  };
}

let entrySeq = 0;
const newEntryId = (): string => `entry-${(entrySeq += 1)}`;

/** A refusal as the backend words it: the card reads the translation key. */
const refusal = (key: string) => ({
  code: 'validation_error',
  message: key,
  translation_domain: 'haventory',
  translation_key: key,
});

const FLAT_KEYS = {
  checkouts: ['checked_out', 'due_date', 'checkout_note'],
  inspections: ['inspection_date', 'inspection_note'],
  reminders: ['reminder_date', 'reminder_interval', 'reminder_note'],
} as const;

const FUNCTION_KEYS: string[] = Object.entries(FLAT_KEYS).flatMap(([list, flat]) => [list, ...flat]);

/**
 * `item` after a create or update message: a list replaces the whole function, a flat field writes its only
 * entry and is refused where there are several.
 */
function writeFunctions(item: Item, msg: Record<string, unknown>): Item {
  const sent = (key: string) => key in msg;
  const only = <T>(list: readonly T[], field: string): T | undefined => {
    if (list.length > 1) throw refusal(`function_has_several: ${field}`);
    return list[0];
  };
  const pick = <T>(key: string, stored: T): T => (sent(key) ? (msg[key] as T) : stored);
  const next: Item = { ...item };

  if (sent('checkouts')) {
    const list = (msg.checkouts ?? []) as CheckoutWrite[];
    Object.assign(
      next,
      withCheckouts(
        list.map((c) => ({
          id: c.id ?? newEntryId(),
          quantity: c.quantity ?? 1,
          due_date: c.due_date ?? null,
          note: c.note ?? null,
        })),
      ),
    );
  } else if (FLAT_KEYS.checkouts.some(sent)) {
    if (msg.checked_out === false) Object.assign(next, withCheckouts([]));
    else {
      const current = only(checkoutsOf(item), 'checkouts');
      if (current || msg.checked_out === true) {
        const entry = current ?? {
          id: newEntryId(),
          quantity: Math.max(1, next.quantity),
          due_date: null,
          note: null,
        };
        Object.assign(
          next,
          withCheckouts([
            {
              ...entry,
              due_date: pick('due_date', entry.due_date),
              note: pick('checkout_note', entry.note),
            },
          ]),
        );
      }
    }
  }

  if (sent('inspections')) {
    const list = (msg.inspections ?? []) as InspectionWrite[];
    Object.assign(
      next,
      inspectionFields(list.map((e) => ({ id: e.id ?? newEntryId(), date: e.date, note: e.note ?? null }))),
    );
  } else if (FLAT_KEYS.inspections.some(sent)) {
    const current = only(inspectionsOf(item), 'inspections');
    const date = pick<string | null>('inspection_date', current?.date ?? null);
    const note = pick<string | null>('inspection_note', current?.note ?? null);
    Object.assign(next, inspectionFields(date ? [{ id: current?.id ?? newEntryId(), date, note }] : []));
  }

  if (sent('reminders')) {
    const list = (msg.reminders ?? []) as ReminderWrite[];
    Object.assign(
      next,
      reminderFields(
        list.map((e) => ({
          id: e.id ?? newEntryId(),
          date: e.date,
          anchor: e.date,
          interval: e.interval ?? null,
          note: e.note ?? null,
        })),
      ),
    );
  } else if (FLAT_KEYS.reminders.some(sent)) {
    const current = only(remindersOf(item), 'reminders');
    const date = pick<string | null>('reminder_date', current?.date ?? null);
    const interval = pick<ReminderInterval | null>('reminder_interval', current?.interval ?? null);
    const note = pick<string | null>('reminder_note', current?.note ?? null);
    Object.assign(
      next,
      reminderFields(date ? [{ id: current?.id ?? newEntryId(), date, anchor: date, interval, note }] : []),
    );
  }
  return next;
}

/**
 * The lists and the flat fields of a fixture, kept consistent: lists win, and flat fields alone make one entry
 * carrying the item's id, as a stored row from before the lists reads.
 */
function fixtureFunctions(id: string, partial: Partial<Item>) {
  const checkouts: Checkout[] = partial.checkouts?.length
    ? partial.checkouts
    : partial.checked_out
      ? [
          {
            id,
            quantity: Math.max(1, partial.quantity ?? 0),
            due_date: partial.due_date ?? null,
            note: partial.checkout_note ?? null,
          },
        ]
      : [];
  const inspections: Inspection[] = partial.inspections?.length
    ? partial.inspections
    : partial.inspection_date
      ? [{ id, date: partial.inspection_date, note: partial.inspection_note ?? null }]
      : [];
  const reminders: Reminder[] = partial.reminders?.length
    ? partial.reminders
    : partial.reminder_date
      ? [
          {
            id,
            date: partial.reminder_date,
            anchor: partial.reminder_anchor ?? partial.reminder_date,
            interval: partial.reminder_interval ?? null,
            note: partial.reminder_note ?? null,
          },
        ]
      : [];
  return {
    // A due date or note with nothing out stays as given, for a test that wants that shape.
    ...(checkouts.length
      ? withCheckouts(checkouts)
      : {
          checkouts,
          checked_out: false,
          due_date: partial.due_date ?? null,
          checkout_note: partial.checkout_note ?? null,
        }),
    ...(inspections.length
      ? inspectionFields(inspections)
      : { inspections, inspection_date: null, inspection_note: partial.inspection_note ?? null }),
    ...(reminders.length
      ? reminderFields(reminders)
      : {
          reminders,
          reminder_date: null,
          reminder_anchor: partial.reminder_anchor ?? null,
          reminder_interval: partial.reminder_interval ?? null,
          reminder_note: partial.reminder_note ?? null,
        }),
  };
}

export function makeItem(partial?: Partial<Item>): Item {
  const id = partial?.id ?? `fixture-item-${String((anonymousItems += 1)).padStart(4, '0')}`;
  const now = FIXTURE_TS;
  return {
    id: String(id),
    name: partial?.name ?? 'Item',
    description: partial?.description ?? null,
    quantity: partial?.quantity ?? 0,
    location_id: partial?.location_id ?? null,
    area_id: partial?.area_id ?? null,
    tags: partial?.tags ?? [],
    category: partial?.category ?? null,
    low_stock_threshold: partial?.low_stock_threshold ?? null,
    custom_fields: partial?.custom_fields ?? {},
    container_id: partial?.container_id ?? null,
    related_ids: partial?.related_ids ?? [],
    container_path: partial?.container_path ?? [],
    content_count: partial?.content_count ?? 0,
    created_at: partial?.created_at ?? now,
    updated_at: partial?.updated_at ?? now,
    version: partial?.version ?? 1,
    location_path: partial?.location_path ?? { id_path: [], name_path: [], display_path: '', sort_key: '' },
    effective_area_id: partial?.effective_area_id ?? null,
    status: partial?.status ?? 'ok',
    attachments: partial?.attachments ?? [],
    ...fixtureFunctions(String(id), partial ?? {}),
  };
}

let anonymousAttachments = 0;

/** One picture's metadata, as the backend reports it on an item. */
export function makeAttachment(partial?: Partial<Attachment>): Attachment {
  return {
    id: partial?.id ?? `fixture-att-${String((anonymousAttachments += 1)).padStart(4, '0')}`,
    kind: partial?.kind ?? 'picture',
    filename: partial?.filename ?? 'photo.png',
    mime: partial?.mime ?? 'image/png',
    size: partial?.size ?? 2048,
    uploaded_at: partial?.uploaded_at ?? FIXTURE_TS,
    title: partial?.title ?? '',
    order: partial?.order ?? 0,
  };
}

/** One manual's metadata: the same fixture with the document defaults. */
export function makeManual(partial?: Partial<Attachment>): Attachment {
  return makeAttachment({
    kind: 'manual',
    filename: 'scan_0142.pdf',
    mime: 'application/pdf',
    ...partial,
  });
}

/**
 * A `MediaBindings` with recorded calls and scripted answers. Signing resolves immediately; `uploads`,
 * `removals` and `retitles` can be made to reject.
 */
export function makeMediaBindings(
  options: {
    upload?: (itemId: string, file: File, kind: AttachmentKind) => Promise<Item>;
    remove?: (itemId: string, attachmentId: string) => Promise<Item>;
    retitle?: (itemId: string, attachmentId: string, title: string) => Promise<Item>;
    reorder?: (itemId: string, kind: AttachmentKind, attachmentIds: string[]) => Promise<Item>;
    signFails?: boolean;
  } = {},
) {
  const signed: string[] = [];
  const uploads: { itemId: string; file: File; kind: AttachmentKind }[] = [];
  const removals: { itemId: string; attachmentId: string }[] = [];
  const retitles: { itemId: string; attachmentId: string; title: string }[] = [];
  const reorders: { itemId: string; kind: AttachmentKind; attachmentIds: string[] }[] = [];
  return {
    signed,
    uploads,
    removals,
    retitles,
    reorders,
    sign: async (path: string) => {
      signed.push(path);
      if (options.signFails) throw new Error('signing refused');
      // Core appends to the path's existing query (media URLs carry the name token), so pick the separator
      // accordingly.
      return `${path}${path.includes('?') ? '&' : '?'}authSig=test`;
    },
    upload: async (itemId: string, file: File, kind: AttachmentKind = 'picture') => {
      uploads.push({ itemId, file, kind });
      if (options.upload) return options.upload(itemId, file, kind);
      return makeItem({ id: itemId });
    },
    remove: async (itemId: string, attachmentId: string) => {
      removals.push({ itemId, attachmentId });
      if (options.remove) return options.remove(itemId, attachmentId);
      return makeItem({ id: itemId });
    },
    retitle: async (itemId: string, attachmentId: string, title: string) => {
      retitles.push({ itemId, attachmentId, title });
      if (options.retitle) return options.retitle(itemId, attachmentId, title);
      return makeItem({ id: itemId });
    },
    reorder: async (itemId: string, kind: AttachmentKind, attachmentIds: string[]) => {
      reorders.push({ itemId, kind, attachmentIds });
      if (options.reorder) return options.reorder(itemId, kind, attachmentIds);
      return makeItem({ id: itemId });
    },
  };
}

/** The restore a {@link stubViewport} hands back, and the flip it can announce. */
export type ViewportStub = (() => void) & { announce: (width: number) => void };

/**
 * Give `window.matchMedia` a viewport width for the `max-width` queries, and return the restore (call it in a
 * `finally`). jsdom answers `false` to everything otherwise. `announce` changes the width and notifies the
 * listeners whose answer that flips.
 */
export function stubViewport(width: number): ViewportStub {
  const original = window.matchMedia;
  const listeners: { media: string; fn: (e: MediaQueryListEvent) => void }[] = [];
  let current = width;
  const answer = (media: string, at = current) => at <= Number(/max-width: (\d+)px/.exec(media)?.[1] ?? -1);
  window.matchMedia = ((media: string) => ({
    get matches() {
      return answer(media);
    },
    media,
    onchange: null,
    addEventListener: (_: string, fn: (e: MediaQueryListEvent) => void) => listeners.push({ media, fn }),
    removeEventListener: (_: string, fn: (e: MediaQueryListEvent) => void) => {
      const at = listeners.findIndex((l) => l.fn === fn);
      if (at >= 0) listeners.splice(at, 1);
    },
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  const restore = () => {
    window.matchMedia = original;
  };
  return Object.assign(restore, {
    announce(next: number) {
      const before = current;
      current = next;
      for (const { media, fn } of [...listeners]) {
        const matches = answer(media);
        if (matches !== answer(media, before)) fn({ matches } as MediaQueryListEvent);
      }
    },
  });
}

/**
 * Stub `ResizeObserver` to report one width and return the restore. Answers on observe, inside `hostConnected`,
 * so the first render has the right mode.
 */
export function stubElementWidth(width: number): () => void {
  const original = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(target: Element) {
      const entry = { target, contentRect: { width } } as unknown as ResizeObserverEntry;
      this.callback([entry], this);
    }
    unobserve() {}
    disconnect() {}
  };
  return () => {
    globalThis.ResizeObserver = original;
  };
}

/** The restore a {@link stubClipboard} hands back, and what was copied to it. */
export type ClipboardStub = (() => void) & { writes: string[] };

/**
 * Stub the async clipboard and return the restore. `CopyFlash` calls `copyText` inside its own module, which a
 * module mock cannot replace.
 */
export function stubClipboard(): ClipboardStub {
  const writes: string[] = [];
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      writeText: async (text: string) => {
        writes.push(text);
      },
    },
    configurable: true,
  });
  const restore = () => {
    Reflect.deleteProperty(navigator, 'clipboard');
  };
  return Object.assign(restore, { writes });
}

/** A captured discard question, and the two answers a host can give it. */
export interface DiscardAsker {
  /** Hand this to a `confirmDiscard` property. */
  ask: ConfirmDiscard;
  /** How many times the surface under test has asked. */
  readonly asked: number;
  /** Answer the outstanding question; throws when nothing was asked. */
  answer(which: 'discard' | 'keep'): void;
}

/**
 * The host's discard question, captured instead of drawn. The real prompt is asserted in `hv-card-shell`'s
 * tests.
 */
export function discardAsker(): DiscardAsker {
  const pending: (() => void)[] = [];
  return {
    ask: (onConfirm) => {
      pending.push(onConfirm);
    },
    get asked() {
      return pending.length;
    },
    answer(which) {
      const onConfirm = pending.pop();
      if (!onConfirm) throw new Error('nothing was asked');
      if (which === 'discard') onConfirm();
    },
  };
}

// ---------- Component-test harness ----------

/** What a mounted component hands back: the element and its shadow root. */
export interface Mounted<T extends HTMLElement> {
  el: T;
  sr: ShadowRoot;
}

export interface MountOptions {
  /** Light-DOM markup, set before the element is connected. */
  light?: string;
  /** Render passes to await after connecting: two when the component reads a child Lit element. */
  renders?: number;
}

/** A Lit element seen from a test: the render-settled promise is all we need. */
type Renderable = HTMLElement & { updateComplete?: Promise<unknown> };

/** Create a component, set properties before connecting, await its definition, then its render. */
export async function mountComponent<T extends HTMLElement>(
  tag: string,
  props: Partial<T> = {},
  options: MountOptions = {},
): Promise<Mounted<T>> {
  const el = document.createElement(tag) as T;
  Object.assign(el, props);
  if (options.light) el.innerHTML = options.light;
  document.body.appendChild(el);
  await customElements.whenDefined(tag);
  for (let i = 0; i < (options.renders ?? 1); i++) {
    await (el as Renderable).updateComplete;
  }
  return { el, sr: el.shadowRoot as ShadowRoot };
}

/** A mock hass and an initialised `Store`, forwarding the whole `MockConfig`. */
export async function mountStore(config: MockConfig = {}): Promise<{
  hass: MockHass;
  store: Store;
}> {
  const hass = makeMockHass(config);
  // No retry backoff: a test that provokes a failure would otherwise wait it out.
  const store = new Store(hass, { retryBaseMs: 0 });
  await store.init();
  return { hass, store };
}

/** `mountStore` with store options, for tests needing a real retry delay. */
export async function mountStoreWith(
  config: MockConfig,
  options: StoreOptions,
): Promise<{ hass: MockHass; store: Store }> {
  const hass = makeMockHass(config);
  const store = new Store(hass, options);
  await store.init();
  return { hass, store };
}

/**
 * Mount a host component (`hv-card-shell`, `hv-full-view`, `hv-organize-dialog`) over its own store, returning
 * the store and mock hass too.
 */
export async function mountHost<T extends HTMLElement>(
  tag: string,
  config: MockConfig = {},
  props: Partial<T> = {},
  options: MountOptions = {},
): Promise<Mounted<T> & { store: Store; hass: MockHass }> {
  const { hass, store } = await mountStore(config);
  const { el, sr } = await mountComponent<T>(tag, { ...props, store }, options);
  return { el, store, hass, sr };
}

/** The first match for a selector, from an element's shadow root or from a root itself. */
export function q<T extends Element = HTMLElement>(
  root: Element | DocumentFragment,
  selector: string,
): T | null {
  return queryRoot(root).querySelector<T>(selector);
}

/** Every match for a selector, in document order. */
export function all<T extends Element = HTMLElement>(root: Element | DocumentFragment, selector: string): T[] {
  return [...queryRoot(root).querySelectorAll(selector)] as T[];
}

function queryRoot(root: Element | DocumentFragment): ParentNode {
  return 'shadowRoot' in root && root.shadowRoot ? root.shadowRoot : root;
}

/** Take the focus from a field the way a press on something else does; `mouseup` on the window ends the press. */
export function pressAway(from: HTMLElement): void {
  window.dispatchEvent(new MouseEvent('mousedown'));
  from.blur();
}

/**
 * Wait for everything an action set in motion: a macrotask boundary drains queued renders before awaiting the
 * element. Under fake timers the boundary is advanced, since a real wait would hang.
 */
export async function settle(el: HTMLElement): Promise<void> {
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
  else await new Promise((resolve) => setTimeout(resolve, 0));
  await (el as Renderable).updateComplete;
}

/**
 * Everything a component draws with, whitespace-normalized; jsdom lays nothing out, so layout rules are
 * asserted on the stylesheet.
 */
export function componentCss(tag: string): string {
  return sheetsOf(tag)
    .map((sheet) => String(sheet.cssText))
    .join('\n')
    .replace(/\s+/g, ' ');
}

/** A component's style fragments in order, so a test can assert a shared sheet is one of them. */
export function sheetsOf(tag: string): CSSResult[] {
  const ctor = customElements.get(tag) as { styles?: CSSResult | CSSResult[] } | undefined;
  if (!ctor?.styles) throw new Error(`${tag} has no styles`);
  return Array.isArray(ctor.styles) ? ctor.styles : [ctor.styles];
}

/** A value the test just arranged to exist; a miss throws with `what` so the test fails at the read. */
export function defined<T>(value: T | undefined, what = 'value'): T {
  if (value === undefined) throw new Error(`expected ${what} to be defined`);
  return value;
}

/** Run a body on fake timers and always restore the real ones. */
export function withFakeTimers(body: () => Promise<void>): () => Promise<void> {
  return async () => {
    vi.useFakeTimers();
    try {
      await body();
    } finally {
      vi.useRealTimers();
    }
  };
}

/** How many times the mock hass has been asked for one WebSocket command. */
export function callCount(hass: Pick<MockHass, '__calls'>, type: string): number {
  return hass.__calls.filter((c) => c === type).length;
}

/** What an `hv-choice` offers, as the words on its rows. */
export const choiceLabels = (field: HVChoice): string[] =>
  field.options.map((option) => {
    const box = document.createElement('div');
    render(option.label, box);
    return [...box.querySelectorAll('.hv-sr-only')].reduce(
      (text, hidden) => text.replace(hidden.textContent ?? '', ''),
      box.textContent?.trim() ?? '',
    );
  });

/** Open an `hv-choice` and press the row for `value`. */
export async function choose(field: HVChoice, value: string): Promise<void> {
  const press = (testid: string) =>
    field.shadowRoot?.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`)?.click();
  press(field.testid);
  await field.updateComplete;
  press(`${field.testid}-option"][data-value="${value}`);
  await field.updateComplete;
}
