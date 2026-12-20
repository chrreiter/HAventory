import '../components/hv-data-table';
import '../components/hv-detail-sheet';
import '../components/hv-list-row';
import { componentCss, defined } from '../test.utils';

/**
 * One tone for a passed bare date across the table cell, phone row and detail sheet. Kept here because the rule
 * is that the three agree.
 */

/** A component's rules with comments dropped — they quote selectors and commas. */
function rulesOf(tag: string): string {
  return componentCss(tag).replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** The `color` of the rule whose selector list holds `selector`. */
function colorFor(tag: string, selector: string): string | null {
  for (const rule of rulesOf(tag).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const [, selectors, body] = rule;
    if (
      !defined(selectors, 'selector list')
        .split(',')
        .some((s) => s.trim() === selector)
    )
      continue;
    const color = defined(body, 'rule body').match(/(?:^|;)\s*color:\s*([^;]+)/);
    if (color) return defined(color[1], 'color value').trim();
  }
  return null;
}

describe('a date that has passed reads the same on every surface', () => {
  const SURFACES: [tag: string, selector: string, what: string][] = [
    ['hv-data-table', '.cell.due.overdue', 'the table’s Due cell'],
    ['hv-data-table', '.cell.inspection.due', 'the table’s Next inspection cell'],
    ['hv-data-table', '.cell.reminder.due', 'the table’s Reminder cell'],
    // The lead rather than the line: what the row is flagged with is coloured,
    // and the location path beside it keeps the line's own ink.
    ['hv-list-row', '.secondary.overdue > .lead', 'the compact row’s lead'],
    ['hv-detail-sheet', '.fact .value.late', 'the detail sheet’s fact'],
  ];

  for (const [tag, selector, what] of SURFACES) {
    it(`paints ${what} in --hv-error`, () => {
      expect(colorFor(tag, selector), `${tag} ${selector}`).toBe('var(--hv-error)');
    });
  }

  // `--hv-warn-deep` is ink for `--hv-warn-bg`, not for a plain background.
  it('leaves the on-tint amber to the fills that carry it', () => {
    for (const tag of ['hv-list-row', 'hv-detail-sheet']) {
      const dateRules = rulesOf(tag)
        .split('}')
        .filter((r) => /\.overdue|\.late/.test(r.split('{')[0] ?? ''));
      expect(dateRules.length, tag).toBeGreaterThan(0);
      expect(dateRules.join('}'), tag).not.toMatch(/--hv-warn-deep/);
    }
  });

  // A flagged status is the one thing on the phone row that is not a date, so
  // it keeps amber — the plain-surface one, not the on-tint ink.
  it('keeps a flagged status out of the vocabulary', () => {
    expect(colorFor('hv-list-row', '.secondary.flagged > .lead')).toBe('var(--hv-warn)');
  });
});
