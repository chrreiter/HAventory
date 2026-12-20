import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { HA_THEME_VARS, SURFACE_VARS, registerCustomCard } from './ha-contract';
import { defined } from './test.utils';

/**
 * Sweeps that keep `ha-contract.ts` true: enumerate what may name a thing and fail on anything else, as
 * `tests/test_min_ha_version.py` does for the HA floor.
 */

const SRC = join(__dirname);

function sourceFiles(dir: string = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (!entry.name.endsWith('.ts')) return [];
    if (entry.name.endsWith('.test.ts')) return [];
    if (entry.name.startsWith('test.')) return [];
    return [path];
  });
}

const read = (path: string) => readFileSync(path, 'utf8');
const relative = (path: string) => path.slice(SRC.length + 1).replace(/\\/g, '/');

/**
 * Comments are stripped first, since they render nothing (`ui/icons` names `<ha-icon>` to explain the rule).
 * The `[^:]` guard keeps `https://` in a string from swallowing its line.
 */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

describe('the Home Assistant contact surface', () => {
  // No `ha-*` element is rendered: they are lazily registered, unpublished, unversioned and absent from jsdom,
  // so one would break only after an upgrade.
  it('renders no ha-* element anywhere in the card', () => {
    const offenders: string[] = [];
    for (const path of sourceFiles()) {
      const source = code(read(path));
      // A tag being opened, not a word: `<ha-form`, `</ha-dialog>`,
      // `document.createElement('ha-selector')`.
      const matches = [
        ...source.matchAll(/<\/?ha-[a-z0-9-]+/g),
        ...source.matchAll(/createElement\(\s*['"`]ha-[a-z0-9-]+/g),
      ];
      for (const match of matches) offenders.push(`${relative(path)}: ${match[0]}`);
    }
    expect(offenders).toEqual([]);
  });

  // Every HA variable is read with a fallback and recorded in the contract; this sweeps every source file.
  it('binds no Home Assistant theme variable the contract does not name', () => {
    const bound = new Set<string>();
    for (const path of sourceFiles()) {
      for (const match of code(read(path)).matchAll(/var\((--[a-z0-9_-]+)/gi)) {
        // The card's own tokens are not Home Assistant's.
        const name = defined(match[1], 'var name');
        if (!name.startsWith('--hv-')) bound.add(name);
      }
    }
    expect([...bound].sort()).toEqual([...HA_THEME_VARS].sort());
  });

  it('probes the surface with variables the contract names', () => {
    for (const name of SURFACE_VARS) expect(HA_THEME_VARS).toContain(name);
  });

  // `callWS` and `subscribeMessage` have one call site each, behind the wrappers.
  it('reaches Home Assistant through the contract and nowhere else', () => {
    const offenders: string[] = [];
    for (const path of sourceFiles()) {
      if (relative(path) === 'ha-contract.ts') continue;
      const source = code(read(path));
      for (const match of source.matchAll(/\.callWS\b|\.connection\.subscribeMessage\b|window\.customCards/g)) {
        offenders.push(`${relative(path)}: ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('registerCustomCard', () => {
  beforeEach(() => {
    delete window.customCards;
  });

  it("adds the entry Home Assistant's picker reads", () => {
    registerCustomCard({ type: 'haventory-card', name: 'HAventory', description: 'x' });
    expect(window.customCards).toEqual([{ type: 'haventory-card', name: 'HAventory', description: 'x' }]);
  });

  // The bundle can be evaluated twice on a page, so the picker entry is added once.
  it('does not add the same card twice', () => {
    registerCustomCard({ type: 'haventory-card', name: 'HAventory', description: 'x' });
    registerCustomCard({ type: 'haventory-card', name: 'HAventory', description: 'x' });
    expect(window.customCards).toHaveLength(1);
  });

  // The list belongs to the instance, not to this card.
  it("leaves another card's entry alone", () => {
    const other = { type: 'other-card', name: 'Other', description: 'y' };
    window.customCards = [other];
    registerCustomCard({ type: 'haventory-card', name: 'HAventory', description: 'x' });
    expect(window.customCards[0]).toBe(other);
    expect(window.customCards).toHaveLength(2);
  });
});
