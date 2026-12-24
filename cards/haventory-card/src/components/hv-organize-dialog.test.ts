import { setLanguage } from '../i18n';
import './hv-organize-dialog';
import { all, componentCss, makeItem, mountHost, q, settle } from '../test.utils';
import { HVOrganizeDialog } from './hv-organize-dialog';
import type { OrganizeTab } from './hv-organize-dialog';
import type { AreaRef, Item, Location } from '../store/types';

function loc(id: string, name: string, parentId: string | null = null, areaId: string | null = null): Location {
  const display = parentId ? `${parentId} / ${name}` : name;
  return {
    id,
    name,
    parent_id: parentId,
    area_id: areaId,
    path: {
      id_path: parentId ? [parentId, id] : [id],
      name_path: parentId ? [parentId, name] : [name],
      display_path: display,
      sort_key: display.toLowerCase(),
    },
  };
}

/** The registry every area-facing test picks from; empty is its own case. */
const AREAS = [
  { id: 'area-garage', name: 'Garage area' },
  { id: 'area-kitchen', name: 'Kitchen' },
];

async function mount(
  opts: {
    items?: Item[];
    locations?: Location[];
    areas?: AreaRef[];
    tab?: OrganizeTab;
    mobile?: boolean;
  } = {},
) {
  return mountHost<HVOrganizeDialog>(
    'hv-organize-dialog',
    {
      items: opts.items ?? [],
      locations: opts.locations ?? [],
      areas: opts.areas ?? AREAS,
    },
    { tab: opts.tab ?? 'locations', mobile: opts.mobile ?? false, open: true },
    { renders: 2 },
  );
}

// It fills the screen, so nothing else keeps it out from under the phone's status and navigation bars.
it('leaves room for the system bars on a phone', () => {
  expect(componentCss('hv-organize-dialog')).toMatch(
    /:host\(\[mobile\]\) \.panel \{[^}]*padding-block: var\(--hv-safe-top\) var\(--hv-safe-bottom\)/,
  );
});

describe('hv-organize-dialog: shell', () => {
  it('renders nothing when closed', async () => {
    const { el, sr } = await mount();
    el.open = false;
    await el.updateComplete;
    expect(q(sr, '[data-testid="organize-dialog"]')).toBe(null);
  });

  it('replaces four separate browsers with one tabbed dialog', async () => {
    const { sr } = await mount();
    expect(all(sr, '[data-testid="organize-tab"]').map((t) => t.dataset.tab)).toEqual([
      'locations',
      'categories',
      'tags',
      'statuses',
    ]);
  });

  it('switches tabs and resets the filter with them', async () => {
    const { el, sr } = await mount();
    const locations = q(sr, 'hv-organize-locations') as HTMLElement;
    const filter = q(locations.shadowRoot as ShadowRoot, '[data-testid="organize-filter"]') as HTMLInputElement;
    filter.value = 'gar';
    filter.dispatchEvent(new Event('input'));
    await settle(el);

    (q(sr, '[data-tab="tags"]') as HTMLButtonElement).click();
    await settle(el);
    expect(el.tab).toBe('tags');
    const tab = q(sr, 'hv-organize-values') as HTMLElement;
    expect((q(tab.shadowRoot as ShadowRoot, '[data-testid="organize-filter"]') as HTMLInputElement).value).toBe(
      '',
    );
  });

  it.each([
    ['locations', 'hv-organize-locations', null],
    ['categories', 'hv-organize-values', { category: 'Camping' }],
  ] as const)('hands the %s tab’s request for a new item to the host once closed', async (tab, tag, detail) => {
    const { el, sr } = await mount({ tab });
    const added: unknown[] = [];
    el.addEventListener('add-item', (e) => added.push((e as CustomEvent).detail));
    el.addEventListener('cancel', () => {
      expect(added).toEqual([]);
      el.open = false;
    });

    (q(sr, tag) as HTMLElement).dispatchEvent(
      new CustomEvent('add-item', { detail, bubbles: true, composed: true }),
    );
    await settle(el);

    expect(added).toEqual([detail]);
  });

  it('browses to a picked count and closes', async () => {
    const items = [
      makeItem({ id: '1', tags: ['battery', 'aa'] }),
      makeItem({ id: '2', tags: ['batery'] }),
      makeItem({ id: '3', tags: ['batery'] }),
    ];
    const { el, store, sr } = await mount({ items, tab: 'tags' });
    const tab = q(sr, 'hv-organize-values') as HTMLElement;
    expect(all(tab.shadowRoot as ShadowRoot, '[data-testid="value-row"]').map((r) => r.dataset.value)).toEqual([
      'aa',
      'batery',
      'battery',
    ]);
    let dismissed = 0;
    el.addEventListener('cancel', () => {
      dismissed += 1;
    });

    (all(tab.shadowRoot as ShadowRoot, '[data-testid="value-count"]')[1] as HTMLButtonElement).click();
    await settle(el);

    expect(store.state.value.filters.tags).toEqual(['batery']);
    expect(dismissed).toBe(1);
  });

  it('closes from the ✕, the backdrop and Escape', async () => {
    for (const trigger of ['close', 'backdrop', 'escape'] as const) {
      const { el, sr } = await mount();
      let cancels = 0;
      el.addEventListener('cancel', () => {
        cancels += 1;
      });

      if (trigger === 'close') (q(sr, '[data-testid="organize-close"]') as HTMLButtonElement).click();
      else if (trigger === 'backdrop') (q(sr, '.backdrop') as HTMLElement).click();
      else
        (q(sr, '[data-testid="organize-dialog"]') as HTMLElement).dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );

      expect(cancels, trigger).toBe(1);
      el.remove();
    }
  });

  it('is a full-bleed page with a back arrow on mobile', async () => {
    const { sr } = await mount({ mobile: true });
    expect(q(sr, '[data-testid="organize-back"]')).toBeTruthy();
    expect(q(sr, '[data-testid="organize-close"]')).toBe(null);
  });

  // The dialog has one name, matching the menu entry.
  it('calls itself Organize at every width', async () => {
    for (const mobile of [false, true]) {
      const { el, sr } = await mount({ mobile });
      expect(q(sr, 'h2')?.textContent?.trim(), `mobile=${mobile}`).toBe('Organize');
      expect(q(sr, '[data-testid="organize-dialog"]')?.getAttribute('aria-label')).toBe('Organize');
      el.remove();
    }
  });

  // Each opening builds the tabs afresh, so nothing half-done in one outlives it.
  it('drops a failed save off the screen when the dialog is reopened', async () => {
    const locations = [loc('garage', 'Garage', null, 'area-garage'), loc('shelf-a', 'Shelf A', 'garage')];
    const { el, store, sr } = await mount({ locations });
    store.reference.updateLocation = () => Promise.reject(new Error('Location is busy'));

    const tab = () => q(sr, 'hv-organize-locations') as HTMLElement;
    const tabRoot = () => tab().shadowRoot as ShadowRoot;
    const tree = q(tabRoot(), '[data-testid="organize-tree"]') as HTMLElement;
    (
      tree.shadowRoot?.querySelector('[data-testid="tree-edit"][data-id="garage"]') as HTMLButtonElement
    ).click();
    await settle(el);
    (q(tabRoot(), '[data-testid="location-save"]') as HTMLButtonElement).click();
    await settle(el);

    expect(q(tabRoot(), '[data-testid="location-error"]')?.textContent).toContain('Location is busy');
    const before = tab();

    el.open = false;
    await settle(el);
    el.open = true;
    await settle(el);

    expect(tab()).not.toBe(before);
    expect(q(tabRoot(), '[data-testid="location-error"]')).toBe(null);
    expect(q(tabRoot(), '[data-testid="location-editor"]')).toBe(null);
  });
});

// A disclosure opened near the bottom of the scrolling `.body` scrolls into view.
describe('hv-organize-dialog: disclosures come into view', () => {
  const items = [
    makeItem({ id: '1', location_id: 'shelf-a', tags: ['battery'], category: 'Tools' }),
    makeItem({ id: '2', tags: ['aa'], category: 'Consumables', status: 'missing' }),
  ];

  // jsdom has no layout or `scrollIntoView`, so pin the call and its options.
  type Scrollable = { scrollIntoView?: (options?: unknown) => void };
  let scrolls: { el: Element; options: unknown }[] = [];
  beforeEach(() => {
    scrolls = [];
    (Element.prototype as Scrollable).scrollIntoView = function (this: Element, options?: unknown) {
      scrolls.push({ el: this, options });
    };
  });
  afterEach(() => {
    delete (Element.prototype as Scrollable).scrollIntoView;
    document.body.innerHTML = '';
  });

  // A carried-over statuses disclosure scrolls into view on return but does not take focus when the dialog
  // reopens.
  it('moves nothing when the dialog re-opens with a disclosure still expanded', async () => {
    const { el, sr } = await mount({ tab: 'statuses', items });
    const tab = q(sr, 'hv-organize-statuses') as HTMLElement;
    const editor = () => q(tab.shadowRoot as ShadowRoot, '[data-testid="status-editor"]');
    (q(tab.shadowRoot as ShadowRoot, '[data-testid="organize-new-status"]') as HTMLButtonElement).click();
    await settle(tab);
    expect(scrolls).toHaveLength(1);

    for (const name of ['locations', 'statuses']) {
      (q(sr, `[data-tab="${name}"]`) as HTMLButtonElement).click();
      await settle(el);
    }
    expect(q(sr, 'hv-organize-statuses')).toBe(tab);
    expect(editor()).not.toBe(null);
    expect(scrolls).toHaveLength(2);

    el.open = false;
    await settle(el);
    el.open = true;
    await settle(el);

    expect(editor()).not.toBe(null);
    expect(scrolls).toHaveLength(2);
    expect(sr.activeElement).toBe(q(sr, '[data-testid="organize-dialog"]'));
  });
});

describe('hv-organize-dialog: the language in force', () => {
  it('names its four tabs in German', async () => {
    setLanguage('de');
    const { el } = await mount();
    const tabs = all<HTMLElement>(el, '[data-testid="organize-tab"]').map((b) => (b.textContent ?? '').trim());
    expect(tabs).toEqual(['Orte', 'Kategorien', 'Labels', 'Status']);
  });
});

// The 44px buttons space the rows; only the two-line status rows pad them.
it('adds no padding to the rows on a phone, except to the statuses', () => {
  const phonePad = /:host\(\[mobile\]\) \{ --hv-organize-row-pad: (\w+);/;
  expect(componentCss('hv-organize-dialog').match(phonePad)?.[1]).toBe('0px');
  expect(componentCss('hv-organize-statuses').match(phonePad)?.[1]).toBe('8px');
});
