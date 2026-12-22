import { describe, expect, it } from 'vitest';
import { browseRow } from './browse-row';

import '../components/hv-editor-category';
import '../components/hv-filter-panel';
import '../components/hv-full-sidebar';
import '../components/hv-location-tree';
import '../components/hv-organize-values';
import { sheetsOf } from '../test.utils';

/** Every shadow root that draws a browse row lists one style fragment, so their metrics cannot drift apart. */
const BROWSERS = [
  'hv-full-sidebar',
  'hv-location-tree',
  'hv-filter-panel',
  'hv-editor-category',
  'hv-organize-values',
];

describe('ui/browse-row: one row in every shadow root', () => {
  it('reaches every root that draws one', () => {
    for (const tag of BROWSERS) expect(sheetsOf(tag), tag).toContain(browseRow);
  });

  it('gives a row a finger-sized height on a phone', () => {
    expect(browseRow.cssText).toMatch(/\.hv-browse-row \{[^}]*min-height: var\(--hv-tap-min, auto\)/);
  });
});
