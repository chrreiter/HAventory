import { vi } from 'vitest';
// The entry module registers both hosts: the Lovelace card and the sidebar panel.
import './index';
import { loadRuntime } from './runtime-loader';
import { makeItem, makeMockHass, mountComponent, settle } from './test.utils';
import type { MockHass } from './test.utils';
import type { Store } from './store/store';

// A host draws only its placeholder until the lazy runtime is in; `host-placeholder.test.ts` covers the wait.
await loadRuntime();

/** Both hosts, seen from a test: Home Assistant's property and Lit's promise. */
type Host = HTMLElement & { hass?: unknown; updateComplete: Promise<unknown> };

const AREA_EVENT = 'area_registry_updated';
/** Topic subscriptions one live store holds: items, stats, locations, statuses. */
const TOPICS_PER_STORE = 4;

/** `store` is protected on the shared base, and the test is about its identity. */
const storeOf = (el: HTMLElement): Store | undefined => (el as unknown as { store?: Store }).store;

/** Go to another address, as Home Assistant does before it takes the old page's elements away. */
function goTo(path: string) {
  history.pushState(null, '', path);
  window.dispatchEvent(new CustomEvent('location-changed'));
}

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  goTo('/elsewhere');
  goTo('/');
});

// HA unmounts and recreates hosts on every navigation while the connection survives, so the element must
// release its subscriptions.
describe.each(['haventory-card', 'haventory-panel'])('%s: the store lifecycle', (tag) => {
  async function mountHost(hass: MockHass): Promise<Host> {
    const { el } = await mountComponent<Host>(tag);
    el.hass = hass;
    await settle(el);
    return el;
  }

  it('opens one round of subscriptions once hass arrives', async () => {
    const hass = makeMockHass();
    const { el } = await mountComponent<Host>(tag);
    expect(storeOf(el)).toBeUndefined();
    expect(hass.__topicSubscriberCount()).toBe(0);

    el.hass = hass;
    await settle(el);

    expect(storeOf(el)).toBeTruthy();
    expect(hass.__topicSubscriberCount()).toBe(TOPICS_PER_STORE);
    expect(hass.__haEventSubscriberCount(AREA_EVENT)).toBe(1);
  });

  it('builds one store when hass is set before the element is in the DOM', async () => {
    const hass = makeMockHass();
    const { el } = await mountComponent<Host>(tag, { hass });
    await settle(el);

    expect(storeOf(el)).toBeTruthy();
    expect(hass.__topicSubscriberCount()).toBe(TOPICS_PER_STORE);
    expect(hass.__haEventSubscriberCount(AREA_EVENT)).toBe(1);
  });

  it('releases the store, and everything it holds on the socket, when it leaves the page', async () => {
    const hass = makeMockHass({ items: [makeItem({ id: '1', quantity: 5 })] });
    const el = await mountHost(hass);
    const gone = storeOf(el)!;

    goTo('/calendar');
    el.remove();
    await el.updateComplete;

    expect(storeOf(el)).toBeUndefined();
    expect(hass.__topicSubscriberCount()).toBe(0);
    expect(hass.__haEventSubscriberCount(AREA_EVENT)).toBe(0);

    // Nothing the backend broadcasts afterwards has anywhere to land.
    hass.__emit('items', 'updated', { item: makeItem({ id: '1', quantity: 42, version: 2 }) });
    expect(gone.state.value.items[0]?.quantity).toBe(5);
  });

  it('comes back live when Home Assistant re-attaches it', async () => {
    const hass = makeMockHass({ items: [makeItem({ id: '1', name: 'Hammer' })] });
    const el = await mountHost(hass);
    const first = storeOf(el);

    goTo('/calendar');
    el.remove();
    await el.updateComplete;
    goTo('/');
    document.body.appendChild(el);
    await settle(el);

    const live = storeOf(el);
    expect(live).toBeTruthy();
    expect(live).not.toBe(first);
    expect(hass.__topicSubscriberCount()).toBe(TOPICS_PER_STORE);
    expect(hass.__haEventSubscriberCount(AREA_EVENT)).toBe(1);

    const redrawn = vi.spyOn(el as unknown as { requestUpdate: () => void }, 'requestUpdate');
    hass.__emit('items', 'created', { item: makeItem({ id: '2', name: 'Wrench' }) });
    await settle(el);

    expect(live!.state.value.items.some((i) => i.id === '2')).toBe(true);
    expect(redrawn).toHaveBeenCalled();
  });

  // The count on the wire is what the leak looked like: one event delivered to
  // as many item subscriptions as the page had been visited times.
  it('leaves one round open after three navigations away and back', async () => {
    const hass = makeMockHass();
    const el = await mountHost(hass);

    for (let visit = 0; visit < 3; visit++) {
      goTo('/calendar');
      el.remove();
      await el.updateComplete;
      goTo('/');
      document.body.appendChild(el);
      await settle(el);
    }

    expect(hass.__topicSubscriberCount('items')).toBe(1);
    expect(hass.__topicSubscriberCount()).toBe(TOPICS_PER_STORE);
    expect(hass.__haEventSubscriberCount(AREA_EVENT)).toBe(1);
  });
});

// HA puts a new element in the old one's place while the user stays on the page: a dashboard card after every
// reconnect, the sidebar page after five minutes in the background. An open form must not lose its typing.
describe.each(['haventory-card', 'haventory-panel'])('%s: replaced while its page stays open', (tag) => {
  const deep = (root: ParentNode, sel: string): HTMLElement | null => {
    for (const node of root.querySelectorAll<HTMLElement>('*')) {
      if (node.matches(sel)) return node;
      const inside = node.shadowRoot && deep(node.shadowRoot, sel);
      if (inside) return inside;
    }
    return null;
  };
  const nameField = () => deep(document, '[data-testid="editor-name"]') as HTMLInputElement | null;

  /** A host with the create form open and a name typed into it. */
  async function typing(hass: MockHass, name: string): Promise<Host> {
    const { el } = await mountComponent<Host>(tag, { hass });
    await settle(el);
    deep(document, '[data-testid="add-item"], [data-testid="full-add-item"]')!.click();
    await settle(el);
    const field = nameField()!;
    field.value = name;
    field.dispatchEvent(new Event('input'));
    await settle(el);
    return el;
  }

  it('keeps the open form and what is typed in it', async () => {
    const hass = makeMockHass({ items: [makeItem({ id: '1' })] });
    const old = await typing(hass, 'Tent pegs');
    const store = storeOf(old);

    old.remove();
    const { el } = await mountComponent<Host>(tag, { hass });
    await settle(el);

    expect(nameField()?.value).toBe('Tent pegs');
    expect(storeOf(el)).toBe(store);
    expect(hass.__topicSubscriberCount()).toBe(TOPICS_PER_STORE);
    // The new element draws from here on.
    hass.__emit('items', 'created', { item: makeItem({ id: '2', name: 'Wrench' }) });
    expect(storeOf(el)!.state.value.items.some((i) => i.id === '2')).toBe(true);
  });

  it('keeps it when the same element is put back', async () => {
    const hass = makeMockHass();
    const el = await typing(hass, 'Tent pegs');

    el.remove();
    await settle(el);
    document.body.appendChild(el);
    await settle(el);

    expect(nameField()?.value).toBe('Tent pegs');
    expect(hass.__topicSubscriberCount()).toBe(TOPICS_PER_STORE);
  });

  it('starts afresh after the user went to another page', async () => {
    const hass = makeMockHass();
    const old = await typing(hass, 'Tent pegs');

    old.remove();
    expect(hass.__topicSubscriberCount()).toBe(TOPICS_PER_STORE);
    goTo('/calendar');
    expect(hass.__topicSubscriberCount()).toBe(0);
    goTo('/');
    const { el } = await mountComponent<Host>(tag, { hass });
    await settle(el);

    expect(nameField()).toBeNull();
  });

  // Home Assistant puts the element of a page it has shown before back when the user returns to it.
  it('starts afresh when the same element is put back after another page', async () => {
    const hass = makeMockHass();
    const el = await typing(hass, 'Tent pegs');

    goTo('/calendar');
    el.remove();
    goTo('/');
    document.body.appendChild(el);
    await settle(el);

    expect(nameField()).toBeNull();
    expect(hass.__topicSubscriberCount()).toBe(TOPICS_PER_STORE);
  });

  it('takes nothing over from another connection', async () => {
    const old = await typing(makeMockHass(), 'Tent pegs');

    old.remove();
    const { el } = await mountComponent<Host>(tag, { hass: makeMockHass() });
    await settle(el);

    expect(nameField()).toBeNull();
  });
});

// HA assigns a new `hass` on every state change; only a theme change earns a style read.
describe.each(['haventory-card', 'haventory-panel'])('%s: style work per hass assignment', (tag) => {
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));

  it('reads no style when the theme did not change', async () => {
    const themes = { theme: 'default', darkMode: false };
    const hass = Object.assign(makeMockHass(), { themes });
    const { el } = await mountComponent<Host>(tag);
    el.hass = hass;
    await settle(el);
    await nextFrame();

    const reads = vi.spyOn(window, 'getComputedStyle');
    for (let i = 0; i < 5; i++) el.hass = { ...hass, themes };
    await settle(el);
    await nextFrame();

    expect(reads).not.toHaveBeenCalled();
    reads.mockRestore();
  });

  it('publishes the new scheme once, a frame after the theme changes', async () => {
    const hass = Object.assign(makeMockHass(), { themes: { darkMode: false } });
    const { el } = await mountComponent<Host>(tag);
    el.hass = hass;
    await settle(el);
    await nextFrame();

    const reads = vi.spyOn(window, 'getComputedStyle');
    // HA applies the theme's variables after it has handed the new hass down.
    el.hass = { ...hass, themes: { darkMode: true } };
    el.style.setProperty('--primary-background-color', '#111111');
    el.hass = { ...hass, themes: { darkMode: true } };
    expect(reads).not.toHaveBeenCalled();
    await nextFrame();

    expect(reads).toHaveBeenCalledTimes(1);
    expect(el.style.colorScheme).toBe('dark');
    reads.mockRestore();
  });
});
