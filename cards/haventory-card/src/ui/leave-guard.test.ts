import type { ReactiveControllerHost } from 'lit';
import { LeaveGuard } from './leave-guard';

describe('LeaveGuard', () => {
  let dirty = true;
  let answer: (() => void) | null = null;
  /** The clicks Home Assistant would follow. */
  let followed: string[] = [];
  let guard: LeaveGuard;

  const homeAssistant = (e: Event) => {
    if (!e.defaultPrevented) followed.push((e.target as HTMLAnchorElement).getAttribute('href') ?? '');
    e.preventDefault();
  };

  const link = (attributes: Record<string, string>, parent: Element = document.body) => {
    const a = document.createElement('a');
    for (const [name, value] of Object.entries(attributes)) a.setAttribute(name, value);
    parent.append(a);
    return a;
  };

  beforeEach(() => {
    dirty = true;
    answer = null;
    followed = [];
    const host = { addController: () => {} } as unknown as ReactiveControllerHost;
    guard = new LeaveGuard(
      host,
      () => dirty,
      () => (onConfirm) => {
        answer = onConfirm;
      },
    );
    guard.hostConnected();
    document.body.addEventListener('click', homeAssistant);
  });

  afterEach(() => {
    guard.hostDisconnected();
    document.body.removeEventListener('click', homeAssistant);
    document.body.replaceChildren();
    history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('holds a click on the sidebar until the question is answered, then goes there', () => {
    const moved = vi.fn();
    window.addEventListener('location-changed', moved, { once: true });

    link({ href: '/history?back=1' }).click();
    expect(followed).toEqual([]);
    expect(location.pathname).toBe('/');

    answer?.();
    expect(location.pathname + location.search).toBe('/history?back=1');
    expect(moved).toHaveBeenCalledOnce();
  });

  it.each([
    [true, ['/history']],
    [false, []],
  ])('asks through the browser where a dialog covers the card: %s', (yes, expected) => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(yes);
    const drawer = document.createElement('dialog');
    document.body.append(drawer);

    link({ href: '/history' }, drawer).click();

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Discard your changes?'));
    expect(followed).toEqual(expected);
    expect(answer).toBe(null);
  });

  it('stays out of the way with nothing typed, and of a link that leaves the page standing', () => {
    link({ href: '/manual.pdf', target: '_blank' }).click();
    link({ href: '/export.json', download: '' }).click();
    link({ href: 'https://example.com/' }).click();
    link({ href: '#top' }).click();
    dirty = false;
    link({ href: '/history' }).click();

    expect(answer).toBe(null);
    expect(followed).toHaveLength(5);
  });

  it('has the browser ask about a reload only while something is typed', () => {
    const reload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(reload()).toBe(false);
    dirty = false;
    expect(reload()).toBe(true);
    dirty = true;
    guard.hostDisconnected();
    expect(reload()).toBe(true);
  });
});
