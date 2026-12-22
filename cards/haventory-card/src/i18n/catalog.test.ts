import { DICTIONARIES } from './index';
import { en } from './en';
import { defined } from '../test.utils';

const enKeys = new Set<string>(Object.keys(en));
const PLACEHOLDER = /\{(\w+)\}/g;

/** Every category `Intl.PluralRules` can name, which is what a key may end in. */
const CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];

/** The counted keys, by base: everything English writes an `.other` for. */
const PLURAL_BASES = new Set(
  [...enKeys].filter((key) => key.endsWith('.other')).map((key) => key.slice(0, -'.other'.length)),
);

/** A key's base and category, or null when it is not a counted form at all. */
function pluralForm(key: string): { base: string; category: string } | null {
  const cut = key.lastIndexOf('.');
  const base = key.slice(0, cut);
  const category = key.slice(cut + 1);
  if (!CATEGORIES.includes(category) || !PLURAL_BASES.has(base)) return null;
  return { base, category };
}

/** The English a dictionary value stands in for; a category English lacks (Polish `few`) maps to `.other`. */
function englishFor(key: string): string | undefined {
  if (enKeys.has(key)) return en[key as keyof typeof en];
  const form = pluralForm(key);
  return form ? en[`${form.base}.other` as keyof typeof en] : undefined;
}

function placeholders(value: string): Set<string> {
  return new Set([...value.matchAll(PLACEHOLDER)].map((m) => defined(m[1], 'placeholder name')));
}

/** Languages claiming to answer every key. Others may be partial and are still held to the general checks. */
const COMPLETE = ['de'];

/** Per language, values deliberately identical to the English. */
const IDENTICAL_TO_ENGLISH: Readonly<Record<string, readonly string[]>> = {
  de: [
    // Loan words and international terms German uses unchanged.
    'hv.bottomSheet.label',
    'hv.status.ok',
    'hv.editor.type.string',
    'hv.surfaces.badge.offline',
    'hv.field.name',
    'hv.field.status',
    'hv.term.id',
    'hv.organize.glyph.hand',
    // Nothing but placeholders and punctuation — there is no word to move.
    'hv.editor.upload.progress',
    'hv.sheet.updatedValue',
    'hv.chips.status',
    'hv.chips.dated',
    'hv.diagnostics.noIssuesDetail',
  ],
};

describe('the key universe', () => {
  it('answers every counted key with `.other`', () => {
    // Every counted base needs an English `.other`, the final fallback.
    for (const key of enKeys) {
      const cut = key.lastIndexOf('.');
      if (!CATEGORIES.includes(key.slice(cut + 1))) continue;
      expect([key, enKeys.has(`${key.slice(0, cut)}.other`)]).toEqual([key, true]);
    }
  });
});

describe.each(Object.entries(DICTIONARIES).filter(([tag]) => tag !== 'en'))(
  'the %s dictionary',
  (tag, dictionary) => {
    it('carries no key English has dropped', () => {
      // No dictionary keeps a key English dropped; extra plural categories are allowed.
      const orphans = Object.keys(dictionary).filter((key) => !enKeys.has(key) && !pluralForm(key));
      expect(orphans).toEqual([]);
    });

    it('repeats the placeholders of the English it replaces', () => {
      // A typo'd placeholder renders literally in the middle of a sentence,
      // and a dropped one silently loses the number the sentence is about.
      for (const [key, value] of Object.entries(dictionary)) {
        expect([key, [...placeholders(value)].sort()]).toEqual([
          key,
          [...placeholders(englishFor(key) ?? '')].sort(),
        ]);
      }
    });

    it('translates every string rather than copying the English', () => {
      const untranslated = Object.entries(dictionary)
        .filter(([key, value]) => value === englishFor(key))
        .map(([key]) => key);
      expect(untranslated.sort()).toEqual([...(IDENTICAL_TO_ENGLISH[tag] ?? [])].sort());
    });
  },
);

describe.each(COMPLETE)('the %s dictionary', (tag) => {
  it('is complete', () => {
    // A complete dictionary carries every key, and every counted key's `.other`.
    const dictionary = defined(DICTIONARIES[tag], 'dictionary');
    const missing = [...enKeys].filter((key) => {
      if (key in dictionary) return false;
      const form = pluralForm(key);
      return !form || form.category === 'other';
    });
    expect(missing).toEqual([]);
  });
});

/** Whether a language spaces its ellipsis, as HA's catalog does ("Wird geladen …" vs "Loading…"). */
const ELLIPSIS_SPACED: Readonly<Record<string, boolean>> = { en: false, de: true };

describe.each(Object.entries(DICTIONARIES))('the %s ellipsis', (tag, dictionary) => {
  it('ends no placeholder', () => {
    // A placeholder that is cut on a narrow screen ends in the browser's
    // ellipsis; a typed one would give the same field two different endings.
    const offending = Object.entries(dictionary)
      .filter(([key, value]) => /placeholder/i.test(key) && value.includes('…'))
      .map(([key]) => key);
    expect(offending).toEqual([]);
  });

  it('is spaced the way Home Assistant spaces it in this language', () => {
    expect([tag, tag in ELLIPSIS_SPACED]).toEqual([tag, true]);
    const wrong = ELLIPSIS_SPACED[tag] ? /[^\s„]…/ : /\s…/;
    const offending = Object.entries(dictionary)
      .filter(([, value]) => wrong.test(value) || value.includes('...'))
      .map(([key]) => key);
    expect(offending).toEqual([]);
  });
});
