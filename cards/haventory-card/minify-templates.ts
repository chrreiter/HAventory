import ts from 'typescript';
import type { Plugin } from 'vite';

/** A string, a run of blanks and comments, or a comment left open by an expression inside it. */
const CSS_TOKEN = /("(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*')|((?:\s|\/\*[^]*?\*\/)+)|\/\*/g;

/** Blanks go only beside `{ } ; ,`: around `:`, `+` or `(` they can carry meaning. */
function minifyCss(text: string): string {
  return text.replace(
    CSS_TOKEN,
    (token: string, quoted: string | undefined, gap: string | undefined, at: number) => {
      if (quoted !== undefined) return token;
      if (gap === undefined) throw new Error('a css comment holds an expression, so it cannot be removed');
      const before = text[at - 1];
      const after = text[at + token.length];
      const beside = (char: string | undefined) => char !== undefined && '{};,'.includes(char);
      return beside(before) || beside(after) ? '' : ' ';
    },
  );
}

/** Indentation only: the line break stays, since a blank between inline elements is drawn. */
function minifyHtml(text: string): string {
  return text.replace(/\s*\n\s*/g, '\n');
}

const MINIFIERS: Readonly<Record<string, (text: string) => string>> = {
  css: minifyCss,
  html: minifyHtml,
  svg: minifyHtml,
};

/** The source with the text of its `css`, `html` and `svg` templates minified; expressions are left alone. */
export function minifyTemplates(code: string, fileName = 'module.ts'): string {
  const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest);
  const edits: { start: number; end: number; text: string }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag)) {
      const minify = MINIFIERS[node.tag.text];
      const { template } = node;
      const parts = ts.isNoSubstitutionTemplateLiteral(template)
        ? [template]
        : [template.head, ...template.templateSpans.map((span) => span.literal)];
      for (const part of minify ? parts : []) {
        // Between the delimiters: "`" or "}" before, "`" or "${" after.
        const start = part.getStart(source) + 1;
        const closed = ts.isNoSubstitutionTemplateLiteral(part) || ts.isTemplateTail(part);
        const end = part.end - (closed ? 1 : 2);
        const text = minify!(code.slice(start, end));
        edits.push({ start, end, text });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return edits
    .sort((a, b) => b.start - a.start)
    .reduce((out, { start, end, text }) => out.slice(0, start) + text + out.slice(end), code);
}

/** The minifier leaves template text as written, so the build shrinks it first. */
export function minifiedTemplates(): Plugin {
  return {
    name: 'haventory-minified-templates',
    apply: 'build',
    enforce: 'pre',
    transform: {
      filter: { id: /\/src\/.*\.ts$/ },
      handler: (code, id) => ({ code: minifyTemplates(code, id), map: null }),
    },
  };
}
