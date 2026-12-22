import { describe, expect, it } from 'vitest';
import { minifyTemplates } from '../minify-templates';

/** What the build ships in place of the authored template text. */
describe('minifyTemplates', () => {
  it.each([
    [
      'drops comments and indentation',
      "css`\n  /* why; { it's } */\n  .a,\n  .b {\n    color: red;\n  }\n`",
      'css` .a,.b{color: red;}`',
    ],
    [
      'keeps blanks that mean something',
      'css`.a :hover{width: calc(1px +  2px)}`',
      'css`.a :hover{width: calc(1px + 2px)}`',
    ],
    ['keeps a comment from joining two names', 'css`.a/* x */.b{}`', 'css`.a .b{}`'],
    ['leaves strings alone', "css`.a{content: 'x  /* y */ ; z'}`", "css`.a{content: 'x  /* y */ ; z'}`"],
    ['leaves escapes alone', 'css`.a{content: "\\\\201C  \\""}`', 'css`.a{content: "\\\\201C  \\""}`'],
    [
      'keeps the blank beside an expression, and the expression',
      'css`.a{margin: ${x  +  1}px\n    ${y};}`',
      'css`.a{margin: ${x  +  1}px ${y};}`',
    ],
    [
      'reaches nested html and keeps its line breaks',
      'html`<b>a</b>\n    <i>${c ? html`<u>\n      x</u>` : d}</i>`',
      'html`<b>a</b>\n<i>${c ? html`<u>\nx</u>` : d}</i>`',
    ],
    ['leaves every other string alone', 'const s = `a\n    b`;', 'const s = `a\n    b`;'],
  ])('%s', (_name, source, expected) => {
    expect(minifyTemplates(source)).toBe(expected);
  });

  it('refuses a css comment it cannot remove whole', () => {
    expect(() => minifyTemplates('css`/* ${x} */ .a{}`')).toThrow(/comment/);
  });
});
