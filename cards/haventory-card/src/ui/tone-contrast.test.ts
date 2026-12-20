import { describe, expect, it } from 'vitest';
import '../components/hv-full-app-bar';
import { tokens } from './tokens';
import { STATUS_COLORS, hexToneStyle, inkOn } from './status';
import { componentCss, defined } from '../test.utils';

/**
 * Every status tone meets WCAG AA (4.5:1 for 12px labels) in both themes, compositing translucent tints onto
 * their surface first. Checked against token text, since jsdom resolves no colours.
 */

const source = tokens.cssText;

/** The page under a chip: the card's own surface, per --hv-surface. */
const SURFACE = { light: [255, 255, 255], dark: [28, 28, 28] } as const;

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

function declarations(): Map<string, string> {
  const out = new Map<string, string>();
  // Strip comments first: they quote token names and hex values freely.
  for (const m of source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    out.set(defined(m[1], 'token name'), defined(m[2], 'token value').trim());
  }
  return out;
}

function parseColor(text: string): Rgba {
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const digits = defined(hex[1], 'hex digits');
    const h = digits.length === 3 ? [...digits].map((c) => c + c).join('') : digits;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  const rgba = text.match(/^rgba?\(([^)]+)\)$/i);
  if (rgba) {
    const n = defined(rgba[1], 'rgba arguments')
      .split(',')
      .map((p) => Number(p.trim()));
    return [defined(n[0], 'red'), defined(n[1], 'green'), defined(n[2], 'blue'), n[3] ?? 1];
  }
  throw new Error(`cannot parse colour: ${text}`);
}

/** Resolve one token to a colour, following var()/light-dark() for one theme. */
function resolve(name: string, theme: 'light' | 'dark', decls: Map<string, string>, seen = 0): Rgba {
  if (seen > 12) throw new Error(`token cycle at ${name}`);
  const value = decls.get(name);
  if (value === undefined) throw new Error(`undeclared token ${name}`);
  return resolveValue(value, theme, decls, seen);
}

function resolveValue(value: string, theme: 'light' | 'dark', decls: Map<string, string>, seen = 0): Rgba {
  const text = value.trim();

  const lightDark = text.match(/^light-dark\(([\s\S]+)\)$/);
  if (lightDark) {
    const [light, dark] = splitTop(defined(lightDark[1], 'light-dark arguments'));
    return resolveValue(defined(theme === 'light' ? light : dark, 'theme value'), theme, decls, seen + 1);
  }

  const variable = text.match(/^var\(\s*(--[\w-]+)\s*(?:,([\s\S]+))?\)$/);
  if (variable) {
    // The fallback is what ships: an HA theme may or may not set the outer one,
    // and the fallback is the value this card guarantees.
    if (variable[2] !== undefined) return resolveValue(variable[2], theme, decls, seen + 1);
    return resolve(defined(variable[1], 'variable name'), theme, decls, seen + 1);
  }

  return parseColor(text);
}

/** Split a comma list at depth zero, so nested functions stay intact. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') depth--;
    else if (text[i] === ',' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim());
}

const over = (fg: Rgba, bg: Rgb): Rgb => {
  if (fg[3] >= 1) return [fg[0], fg[1], fg[2]];
  const mix = (f: number, b: number) => Math.round(f * fg[3] + b * (1 - fg[3]));
  return [mix(fg[0], bg[0]), mix(fg[1], bg[1]), mix(fg[2], bg[2])];
};

const channel = (v: number) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** CIE L*a*b* (D65), where distance approximates perceived colour difference. */
const WHITE_D65 = [0.95047, 1.0, 1.08883] as const;

function lab([r, g, b]: Rgb): [number, number, number] {
  const [lr, lg, lb] = [channel(r), channel(g), channel(b)];
  const f = (v: number, white: number) => {
    const t = v / white;
    return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  };
  const fx = f(0.4124 * lr + 0.3576 * lg + 0.1805 * lb, WHITE_D65[0]);
  const fy = f(0.2126 * lr + 0.7152 * lg + 0.0722 * lb, WHITE_D65[1]);
  const fz = f(0.0193 * lr + 0.1192 * lg + 0.9505 * lb, WHITE_D65[2]);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** ΔE*76 — straight-line distance in Lab. ~2.3 is the just-noticeable step. */
function deltaE(a: Rgb, b: Rgb): number {
  const [la, aa, ba] = lab(a);
  const [lb, ab, bb] = lab(b);
  return Math.hypot(la - lb, aa - ab, ba - bb);
}
const luminance = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a: Rgb, b: Rgb) => {
  const [la, lb] = [luminance(a), luminance(b)];
  const [hi, lo] = [Math.max(la, lb), Math.min(la, lb)];
  return (hi + 0.05) / (lo + 0.05);
};

describe('status tone contrast', () => {
  const decls = declarations();

  it('declares a background and a foreground for every colour the backend accepts', () => {
    for (const color of STATUS_COLORS) {
      const base = `--hv-tone-${color.replace(/_/g, '-')}`;
      expect(decls.has(`${base}-bg`), `${base}-bg is missing`).toBe(true);
      expect(decls.has(`${base}-fg`), `${base}-fg is missing`).toBe(true);
    }
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const color of STATUS_COLORS) {
      it(`${color} clears WCAG AA in the ${theme} theme`, () => {
        const base = `--hv-tone-${color.replace(/_/g, '-')}`;
        const surface = SURFACE[theme] as unknown as Rgb;
        const fill = over(resolve(`${base}-bg`, theme, decls), surface);
        const ink = over(resolve(`${base}-fg`, theme, decls), fill);
        const ratio = contrast(fill, ink);
        expect(
          ratio,
          `${color} (${theme}) is ${ratio.toFixed(2)}:1 — chip text is 12px, so AA asks 4.5:1`,
        ).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  // Household tones must be distinguishable from the card's fixed marks: a ΔE floor of 8, not just unequal hex.
  const MIN_SEPARATION = 8;
  const PAIRS: [string, string][] = [
    ['--hv-tone-blue-bg', '--hv-primary-tint'],
    ['--hv-tone-blue-strong-bg', '--hv-primary-darker'],
    ['--hv-tone-blue-strong-bg', '--hv-primary-strong'],
    ['--hv-tone-blue-strong-bg', '--hv-primary'],
  ];

  for (const theme of ['light', 'dark'] as const) {
    for (const [tone, fixed] of PAIRS) {
      it(`keeps ${tone} clear of ${fixed} in the ${theme} theme`, () => {
        const surface = SURFACE[theme] as unknown as Rgb;
        // Composited first: the dark tints are translucent, so the declared
        // value is not what the two are compared as on screen.
        const distance = deltaE(
          over(resolve(tone, theme, decls), surface),
          over(resolve(fixed, theme, decls), surface),
        );
        expect(
          distance,
          `${tone} vs ${fixed} (${theme}) is ΔE ${distance.toFixed(1)} — a status must not wear one of the card's own blues`,
        ).toBeGreaterThanOrEqual(MIN_SEPARATION);
      });
    }
  }

  it('resolves a translucent tint against the surface rather than reading it as opaque', () => {
    // Guards the harness itself: amber's dark tint is 14% over the dark surface,
    // so a reader that ignored alpha would measure a completely different colour.
    const fill = over(resolve('--hv-tone-amber-bg', 'dark', decls), SURFACE.dark as unknown as Rgb);
    expect(fill).toEqual([60, 47, 29]);
  });
});

/** The fixed fills in `ui/chip.ts`, held to the same AA bar as the tones. */
describe('chip variant contrast', () => {
  const decls = declarations();

  /** bg `null` = no fill of its own: the chip is read against the page. */
  const VARIANTS: { variant: string; bg: string | null; fg: string }[] = [
    { variant: 'state', bg: '--hv-primary-tint', fg: '--hv-on-primary-tint' },
    { variant: 'warning', bg: '--hv-warn-bg', fg: '--hv-warn-deep' },
    { variant: 'error', bg: '--hv-error-bg', fg: '--hv-error-deep' },
    { variant: 'neutral', bg: '--hv-chip-bg', fg: '--hv-chip-text' },
    { variant: 'quiet', bg: null, fg: '--hv-text-secondary' },
  ];

  for (const theme of ['light', 'dark'] as const) {
    for (const { variant, bg, fg } of VARIANTS) {
      it(`.hv-chip.${variant} clears WCAG AA in the ${theme} theme`, () => {
        const surface = SURFACE[theme] as unknown as Rgb;
        const fill = bg === null ? surface : over(resolve(bg, theme, decls), surface);
        const ink = over(resolve(fg, theme, decls), fill);
        const ratio = contrast(fill, ink);
        expect(
          ratio,
          `.hv-chip.${variant} (${theme}) is ${ratio.toFixed(2)}:1 — chip text is 12px, so AA asks 4.5:1`,
        ).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

/** Counts, hints and placeholders: 11 to 13px text on the card, the sidebar and a raised row. */
describe('quiet text contrast', () => {
  const decls = declarations();

  it.each(['light', 'dark'] as const)('clears WCAG AA on every surface in the %s theme', (theme) => {
    const card = SURFACE[theme] as unknown as Rgb;
    const ink = over(resolve('--hv-text-tertiary', theme, decls), card);
    for (const under of [card, over(resolve('--hv-surface-raised', theme, decls), card)]) {
      expect(contrast(ink, under), `on rgb(${under.join(', ')})`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

/** The search box and the checked-out pill, on the primary colour Home Assistant ships. */
it('keeps white text readable on the app bar washes', () => {
  const css = componentCss('hv-full-app-bar');
  const bar: Rgb = [0, 154, 199];
  for (const selector of ['\\.appbar \\.search', '\\.appbar \\.hv-chip']) {
    const wash = css.match(new RegExp(`${selector} \\{[^}]*background: ([^;]+);`))?.[1];
    const fill = over(parseColor(defined(wash, selector)), bar);
    expect(contrast(fill, [255, 255, 255]), selector).toBeGreaterThanOrEqual(4.5);
  }
});

/** The app bar's selection fill (white text) and the Add pill's ink (on white), both from one token. */
describe('primary-strong contrast', () => {
  const decls = declarations();
  const WHITE: Rgb = [255, 255, 255];

  for (const theme of ['light', 'dark'] as const) {
    it(`carries white ink in the ${theme} theme`, () => {
      const fill = over(resolve('--hv-primary-strong', theme, decls), WHITE);
      const ratio = contrast(fill, WHITE);
      expect(ratio, `white on --hv-primary-strong (${theme}) is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
        4.5,
      );
    });

    it(`reads as ink on a white fill in the ${theme} theme`, () => {
      const ink = over(resolve('--hv-primary-strong', theme, decls), WHITE);
      const ratio = contrast(WHITE, ink);
      expect(ratio, `--hv-primary-strong on white (${theme}) is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
        4.5,
      );
    });
  }
});

/**
 * The selection bar's subcount and "Load all" button, read from the component's rules: white on the fill leaves
 * little margin over 4.5:1.
 */
describe('selection bar text contrast', () => {
  const decls = declarations();
  const WHITE: Rgb = [255, 255, 255];
  const stylesheet = componentCss('hv-full-app-bar').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const rules = [...stylesheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: defined(m[1], 'selector list').trim(),
    body: defined(m[2], 'rule body'),
  }));
  const declared = (body: string, property: string): string | undefined =>
    body.match(new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+)`))?.[1]?.trim();
  /** Every rule whose selector names `needle`, the state variants (:hover, :focus-visible) included. */
  const rulesNaming = (needle: string) => rules.filter((r) => r.selectors.includes(needle));

  for (const theme of ['light', 'dark'] as const) {
    const bar = over(resolve('--hv-primary-strong', theme, decls), WHITE);

    it(`keeps white readable on every fill the ghost buttons take in the ${theme} theme`, () => {
      const fills = rulesNaming('.appbar .ghost').filter((r) => declared(r.body, 'background') !== undefined);
      expect(fills.length, 'no .ghost rule declares a background').toBeGreaterThan(0);
      for (const { selectors, body } of fills) {
        const value = defined(declared(body, 'background'), 'background');
        const wash: Rgba =
          value === 'none' || value === 'transparent' ? [0, 0, 0, 0] : resolveValue(value, theme, decls);
        const ratio = contrast(over(wash, bar), WHITE);
        expect(
          ratio,
          `${selectors} lays ${value} on the selection bar (${theme}): white is ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`keeps the subcount at full strength in the ${theme} theme`, () => {
      const rule = rulesNaming('.appbar .subcount').find((r) => declared(r.body, 'font-size') !== undefined);
      const opacity = Number(declared(defined(rule, 'the .subcount rule').body, 'opacity') ?? 1);
      const ratio = contrast(over([255, 255, 255, opacity], bar), bar);
      expect(
        ratio,
        `the subcount at opacity ${opacity} on the selection bar (${theme}) is ${ratio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(4.5);
    });
  }
});

/**
 * `inkOn` must give a readable ink for any `#rrggbb` a picker can return, since the backend accepts all of
 * them.
 */
describe('derived ink for a literal colour', () => {
  const ink = (hex: string): Rgb => parseColor(inkOn(hex)).slice(0, 3) as Rgb;
  const fill = (hex: string): Rgb => parseColor(hex).slice(0, 3) as Rgb;

  it('clears WCAG AA everywhere in the colour cube', () => {
    let worst = { hex: '', ratio: Number.POSITIVE_INFINITY };
    for (let r = 0; r < 256; r += 15) {
      for (let g = 0; g < 256; g += 15) {
        for (let b = 0; b < 256; b += 15) {
          const hex = `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
          const ratio = contrast(fill(hex), ink(hex));
          if (ratio < worst.ratio) worst = { hex, ratio };
        }
      }
    }
    // The floor is the fill where black and white are equally readable — 4.58:1,
    // which is why no colour has to be refused.
    expect(
      worst.ratio,
      `${worst.hex} is the worst fill in the sweep at ${worst.ratio.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('lays black on a pale fill and white on a deep one', () => {
    expect(inkOn('#ffffff')).toBe('#000000');
    expect(inkOn('#ffe082')).toBe('#000000');
    expect(inkOn('#000000')).toBe('#ffffff');
    expect(inkOn('#4a148c')).toBe('#ffffff');
  });

  it('reads the fill per channel rather than by brightness alone', () => {
    // Green carries most of the luminance and blue almost none, so two fills
    // with the same channel sum can want opposite ink.
    expect(inkOn('#00ff00')).toBe('#000000');
    expect(inkOn('#0000ff')).toBe('#ffffff');
  });

  it('composes the declaration the chip reads, fill and ink together', () => {
    expect(hexToneStyle('#ffe082')).toBe('--hv-status-bg:#ffe082;--hv-status-fg:#000000');
  });
});
