import { t } from '../i18n';
import './hv-editor-category';
import { all, componentCss, mountComponent, pressAway, q } from '../test.utils';
import type { HVEditorCategory } from './hv-editor-category';

/** The field as the editor holds it: each `change` is written back as `.value`. */
async function mount(props: Partial<HVEditorCategory> = {}) {
  const { el } = await mountComponent<HVEditorCategory>('hv-editor-category', {
    suggestions: ['Hardware', 'Tools'],
    ...props,
  });
  const changes: string[] = [];
  el.addEventListener('change', (e) => {
    const value = (e as CustomEvent<{ category: string }>).detail.category;
    changes.push(value);
    el.value = value;
  });
  return { el, changes };
}

const input = (el: HVEditorCategory) => q(el, '[data-testid="editor-category"]') as HTMLInputElement;

const options = (el: HVEditorCategory) =>
  all(el, '[data-testid="editor-category-option"]').map((o) => o.dataset.value);

const newRow = (el: HVEditorCategory) => q<HTMLButtonElement>(el, '[data-testid="editor-category-new"]');

async function type(el: HVEditorCategory, value: string) {
  input(el).value = value;
  input(el).dispatchEvent(new Event('input'));
  await el.updateComplete;
}

async function focusCategory(el: HVEditorCategory) {
  input(el).focus();
  await el.updateComplete;
  return input(el);
}

const key = async (el: HVEditorCategory, k: string) => {
  const event = new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true });
  input(el).dispatchEvent(event);
  await el.updateComplete;
  return event;
};

/** The listbox the combobox names stays in the DOM, hidden and empty when shut. */
function expectListShut(el: HVEditorCategory) {
  const list = q<HTMLElement>(el, '[data-testid="editor-category-list"]');
  expect(list).toBeTruthy();
  expect(list?.hidden).toBe(true);
  expect(list?.children).toHaveLength(0);
}

describe('hv-editor-category', () => {
  // A listbox is announced by its name when focus moves into it, and it has
  // no text of its own to fall back on.
  it('names the listbox and its combobox after the field label', async () => {
    const { el } = await mount();
    const label = el.shadowRoot?.querySelector('label[for="editor-category"]');
    const labelId = label?.id ?? '';

    expect(labelId).not.toBe('');
    expect(label?.textContent?.trim()).toBe(t('hv.field.category'));
    expect(q(el, '[data-testid="editor-category-list"]')?.getAttribute('aria-labelledby')).toBe(labelId);
    expect(input(el).getAttribute('aria-labelledby')).toBe(labelId);
  });

  it('shows every existing category on focus, before a single keystroke', async () => {
    const { el } = await mount();
    expectListShut(el);

    await focusCategory(el);
    expect(options(el)).toEqual(['Hardware', 'Tools']);
    expect(el.open).toBe(true);
  });

  it('names a listbox that is there whether or not it is showing', async () => {
    const { el } = await mount();
    const id = 'editor-category-list';

    expect(input(el).getAttribute('aria-controls')).toBe(id);
    expect(input(el).getAttribute('aria-expanded')).toBe('false');
    expect(el.shadowRoot?.getElementById(id), 'listbox shut').toBeTruthy();
    expectListShut(el);

    await focusCategory(el);

    expect(input(el).getAttribute('aria-expanded')).toBe('true');
    expect(input(el).getAttribute('aria-controls')).toBe(id);
    const open = el.shadowRoot?.getElementById(id);
    expect(open?.getAttribute('role'), 'the popup itself, not a wrapper').toBe('listbox');
    expect(open?.hidden).toBe(false);
    expect(options(el)).toEqual(['Hardware', 'Tools']);
  });

  it('narrows the list while typing, and reports each keystroke', async () => {
    const { el, changes } = await mount();
    await focusCategory(el);

    await type(el, 'too');
    expect(options(el)).toEqual(['Tools']);
    expect(changes).toEqual(['too']);
  });

  it('reopens the full list from the arrow, whatever is typed', async () => {
    const { el } = await mount();
    await type(el, 'too');
    expect(options(el)).toEqual(['Tools']);

    (q(el, '[data-testid="editor-category-toggle"]') as HTMLButtonElement).click();
    await el.updateComplete;
    expect(options(el)).toEqual(['Hardware', 'Tools']);

    // The same button closes it again.
    (q(el, '[data-testid="editor-category-toggle"]') as HTMLButtonElement).click();
    await el.updateComplete;
    expectListShut(el);
  });

  it('sends a picked option and shuts the list', async () => {
    const { el, changes } = await mount();
    await focusCategory(el);

    (all(el, '[data-testid="editor-category-option"]')[1] as HTMLButtonElement).click();
    await el.updateComplete;

    expect(changes).toEqual(['Tools']);
    expect(input(el).value).toBe('Tools');
    expectListShut(el);
  });

  it('picks with the arrows and Enter, and Escape shuts the list and stops there', async () => {
    const { el, changes } = await mount();
    await focusCategory(el);

    await key(el, 'ArrowDown');
    await key(el, 'ArrowDown');
    expect(input(el).getAttribute('aria-activedescendant')).toBe('editor-category-option-1');
    const enter = await key(el, 'Enter');
    expect(enter.defaultPrevented).toBe(true);
    expect(changes).toEqual(['Tools']);

    (q(el, '[data-testid="editor-category-toggle"]') as HTMLButtonElement).click();
    await el.updateComplete;
    let heard = 0;
    el.addEventListener('keydown', () => {
      heard += 1;
    });
    await key(el, 'Escape');
    expectListShut(el);
    // Stopped inside, so the form's own Escape does not discard the edit.
    expect(heard).toBe(0);
  });

  // Shut, Escape belongs to the form: it must not be swallowed here.
  it('lets Escape through while the list is shut', async () => {
    const { el } = await mount();
    let heard = 0;
    el.addEventListener('keydown', () => {
      heard += 1;
    });
    const event = await key(el, 'Escape');
    expect(event.defaultPrevented).toBe(false);
    expect(heard).toBe(1);
  });

  // Shut at mouse-down, the list lets everything below it jump up, and the press on it is no click.
  it('stays open under a press on something else until the button is let go', async () => {
    const { el } = await mount();
    await focusCategory(el);
    pressAway(input(el));
    await el.updateComplete;
    expect(el.open).toBe(true);
    window.dispatchEvent(new MouseEvent('mouseup'));
    await el.updateComplete;
    expectListShut(el);
  });

  it('opens on the arrow key from a shut list, with the first option active', async () => {
    const { el } = await mount();
    await key(el, 'ArrowDown');
    expect(el.open).toBe(true);
    expect(input(el).getAttribute('aria-activedescendant')).toBe('editor-category-option-0');
  });

  it('shuts on Tab and on blur, and when the editor asks', async () => {
    const { el } = await mount();
    await focusCategory(el);
    await key(el, 'Tab');
    expectListShut(el);

    await focusCategory(el);
    input(el).blur();
    await el.updateComplete;
    expectListShut(el);

    (q(el, '[data-testid="editor-category-toggle"]') as HTMLButtonElement).click();
    await el.updateComplete;
    expect(el.open).toBe(true);
    el.close();
    await el.updateComplete;
    expectListShut(el);
  });

  it('offers a typed name no category has as a new one, also beside partial matches', async () => {
    const { el, changes } = await mount();
    await focusCategory(el);
    expect(newRow(el)).toBe(null);
    expect(q(el, '[data-testid="editor-category-hint"]')).toBeTruthy();

    await type(el, ' Tool ');
    expect(options(el)).toEqual(['Tools']);
    expect(newRow(el)?.textContent).toContain(t('hv.editor.newCategory', { name: 'Tool' }));

    newRow(el)?.click();
    await el.updateComplete;
    expect(changes.at(-1)).toBe('Tool');
    expectListShut(el);
  });

  it('does not offer an existing category as new in another spelling', async () => {
    const { el } = await mount();
    await type(el, 'tools');
    expect(options(el)).toEqual(['Tools']);
    expect(newRow(el)).toBe(null);
  });

  it('reaches the new category with the arrows, after the matches', async () => {
    const { el, changes } = await mount();
    await type(el, 'Tool');
    await key(el, 'ArrowDown');
    await key(el, 'ArrowDown');
    expect(input(el).getAttribute('aria-activedescendant')).toBe(newRow(el)?.id);
    await key(el, 'Enter');
    expect(changes.at(-1)).toBe('Tool');
    expectListShut(el);
  });

  // jsdom has no layout or `scrollIntoView`, so the call is what is pinned.
  it('scrolls the row the arrows reach into view', async () => {
    const proto = Element.prototype as { scrollIntoView?: unknown };
    const scrolled: (string | undefined)[] = [];
    proto.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.dataset.value);
    };
    try {
      const { el } = await mount();
      await focusCategory(el);
      expect(scrolled).toEqual([]);
      await key(el, 'ArrowDown');
      await key(el, 'ArrowDown');
      expect(scrolled).toEqual(['Hardware', 'Tools']);
    } finally {
      delete proto.scrollIntoView;
    }
  });

  it('says how to add the first category, and drops the arrow while there is none', async () => {
    const { el } = await mount({ suggestions: [] });
    expect(q(el, '[data-testid="editor-category-toggle"]')).toBe(null);
    expect(q(el, '.chevron')).toBe(null);
    await key(el, 'ArrowDown');
    expect(q(el, '[data-testid="editor-category-hint"]')).toBeTruthy();
    expect(input(el).getAttribute('aria-activedescendant')).toBe('');

    await type(el, 'Camping');
    expect(newRow(el)?.dataset.value).toBe('Camping');
  });

  // The toggle sits in the shared `.hv-select` chevron, matching the other selects.
  it('draws the toggle in the chevron the editor selects draw', async () => {
    const { el } = await mount();
    const toggle = q(el, '[data-testid="editor-category-toggle"]');
    const chevron = toggle?.parentElement;

    expect(chevron?.classList.contains('chevron')).toBe(true);
    expect(chevron?.parentElement?.classList.contains('hv-select')).toBe(true);
    expect(chevron?.parentElement).toBe(input(el).parentElement);
    expect(chevron?.querySelector(':scope > svg[data-icon="chevronDown"]')).toBeTruthy();
  });

  it('gives the arrow a finger-sized target on a phone', async () => {
    await mount({ mobile: true });
    expect(componentCss('hv-editor-category')).toMatch(
      /:host\(\[mobile\]\) \.combo-arrow \{[^}]*width: var\(--hv-tap-min, 32px\)/,
    );
  });
});
