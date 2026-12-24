import './hv-choice';
import { all, choose, mountComponent, pressAway, q } from '../test.utils';
import { deepActiveElement } from '../ui/dialog-focus';
import type { HVChoice } from './hv-choice';

async function mount(props: Partial<HVChoice> = {}) {
  const { el } = await mountComponent<HVChoice>('hv-choice', {
    testid: 'size',
    label: 'Size',
    value: 'm',
    options: [
      { value: 's', label: 'Small' },
      { value: 'm', label: 'Medium' },
      { value: 'l', label: 'Large' },
    ],
    ...props,
  });
  const picks: string[] = [];
  el.addEventListener('pick', (e) => picks.push((e as CustomEvent<{ value: string }>).detail.value));
  return { el, picks };
}

const trigger = (el: HVChoice) => q(el, '[data-testid="size"]') as HTMLButtonElement;
const rows = (el: HVChoice) => all(el, '[data-testid="size-option"]');
const focusedValue = () => deepActiveElement()?.dataset.value;

async function open(el: HVChoice) {
  trigger(el).click();
  await el.updateComplete;
}

/** Press a key where the focus is; returns whether a form around the field heard it. */
async function press(el: HVChoice, key: string) {
  let heard = false;
  const listen = () => (heard = true);
  document.addEventListener('keydown', listen);
  deepActiveElement()?.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true }),
  );
  document.removeEventListener('keydown', listen);
  await el.updateComplete;
  return heard;
}

describe('hv-choice', () => {
  it('names the field and its value, and marks the picked row', async () => {
    const { el } = await mount();
    expect(trigger(el).textContent?.replace(/\s+/g, ' ')).toContain('Size');
    expect(trigger(el).querySelector('.value')?.textContent).toBe('Medium');

    await open(el);
    expect(rows(el).map((row) => row.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    expect(focusedValue()).toBe('m');
  });

  it('sends the pick, shuts the list and returns to the field', async () => {
    const { el, picks } = await mount();
    await choose(el, 'l');
    expect(picks).toEqual(['l']);
    expect(rows(el)).toHaveLength(0);
    expect(deepActiveElement()).toBe(trigger(el));
  });

  it('is worked by the arrow keys, as a native select is', async () => {
    const { el } = await mount();
    el.focus();
    expect(await press(el, 'ArrowDown')).toBe(false);
    expect(focusedValue()).toBe('m');
    await press(el, 'ArrowDown');
    expect(focusedValue()).toBe('l');
    await press(el, 'Home');
    expect(focusedValue()).toBe('s');
  });

  it('keeps Escape to itself only while the list is open', async () => {
    const { el, picks } = await mount();
    await open(el);
    expect(await press(el, 'Escape')).toBe(false);
    expect(rows(el)).toHaveLength(0);
    expect(deepActiveElement()).toBe(trigger(el));
    expect(await press(el, 'Escape')).toBe(true);
    expect(picks).toEqual([]);
  });

  it('shuts when Tab or a press elsewhere leaves it', async () => {
    const { el } = await mount();
    await open(el);
    await press(el, 'Tab');
    expect(rows(el)).toHaveLength(0);

    await open(el);
    const other = document.body.appendChild(document.createElement('input'));
    pressAway(deepActiveElement() as HTMLElement);
    other.focus();
    window.dispatchEvent(new MouseEvent('mouseup'));
    await el.updateComplete;
    expect(rows(el)).toHaveLength(0);
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it('opens nothing while disabled', async () => {
    const { el } = await mount({ disabled: true });
    await open(el);
    expect(rows(el)).toHaveLength(0);
  });

  it('shows a value its options do not have, rather than another one', async () => {
    const { el } = await mount({ value: 'xl' });
    expect(trigger(el).querySelector('.value')?.textContent).toBe('xl');
  });
});
