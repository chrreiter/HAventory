import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Copy written into a template instead of read through `t()`, which no catalog test sees. Accessible names are
 * the easiest to miss.
 */

const SRC = join(__dirname, '..');

/** Every source the card ships. A test file may write whatever it asserts on. */
function sourceFiles(dir: string = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) return [];
    if (entry.name.startsWith('test.')) return [];
    return [path];
  });
}

const relative = (path: string) => path.slice(SRC.length + 1).replace(/\\/g, '/');
const sources = sourceFiles().map((path) => [relative(path), readFileSync(path, 'utf8')] as const);

/** Where each match is, and the text that gives it away. */
function offenders(pattern: RegExp): string[] {
  return sources.flatMap(([name, source]) =>
    [...source.matchAll(pattern)].map((match) => `${name}: ${(match[1] ?? match[0]).trim()}`),
  );
}

describe('the card says nothing in English by hand', () => {
  it('builds no accessible name out of a sentence', () => {
    // A template literal opening with a capital letter is copy; `t(...)`, a
    // property and an interpolated value all open with something else.
    expect(offenders(/aria-label=\$\{`[A-Z][^`]*`/g)).toEqual([]);
  });

  it('draws no label on a control that is only a word', () => {
    // A template line holding one capitalised word between two tags is literal copy.
    expect(offenders(/>\s*\n\s*([A-Z][A-Za-z]*)\s*\n\s*</g)).toEqual([]);
  });
});
