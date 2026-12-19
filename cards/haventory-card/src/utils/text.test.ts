import { describe, expect, it } from 'vitest';
import { sameList } from './text';

describe('sameList', () => {
  // A tag may hold a space, so splitting one tag in two is an edit even
  // though the two lists read the same once joined with spaces.
  it('tells one tag with a space from the two tags it splits into', () => {
    expect(sameList(['power tools'], ['power', 'tools'])).toBe(false);
    expect(sameList(['power', 'tools'], ['power', 'tools'])).toBe(true);
  });
});
