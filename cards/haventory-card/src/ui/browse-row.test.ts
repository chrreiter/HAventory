import { describe, expect, it } from 'vitest';
import { browseRow } from './browse-row';

import '../components/hv-full-sidebar';
import '../components/hv-location-tree';
import { sheetsOf } from '../test.utils';

/** The two browse-row shadow roots share one style fragment, so their metrics cannot drift apart. */
const BROWSERS = ['hv-full-sidebar', 'hv-location-tree'];

describe('ui/browse-row: one row in two shadow roots', () => {
  it('reaches both roots that draw one', () => {
    for (const tag of BROWSERS) expect(sheetsOf(tag), tag).toContain(browseRow);
  });
});
