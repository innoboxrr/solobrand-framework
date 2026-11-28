/**
 * AUD-42: what a hueco body must not do. Code inside a hueco is the app's code
 * and is trusted — it runs with the request's full power — but a hueco must
 * stay a hueco: it must not close the method it lives in and open another one
 * (unbalanced braces), and it must not reach the class from inside
 * (`prototype`, `__proto__`, `setPrototypeOf`, a `static { … }` block), which
 * is how `authorize()` was redefined with `sb guard` green. The real boundary
 * stays the generated owner tests (`sb test`); this lint catches the obvious
 * escapes before they get that far.
 */
import type { Hueco } from '../engine/huecos.js';
import { finding, type CheckFinding } from './support.js';

/** Files whose huecos hold JavaScript / TypeScript. */
export const LINTED_FILE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;

/** Comments and string / template literals, removed before braces are counted. */
const NOT_CODE = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[\s\S]|[^`\\])*`/g;

const REACHES_THE_CLASS: readonly RegExp[] = [/\bprototype\b/, /\b__proto__\b/, /\bsetPrototypeOf\b/, /\bstatic\s*\{/];

/** The body with comments and literals blanked: what the braces and the patterns are checked on. */
export function codeOf(body: string): string {
  return body.replace(NOT_CODE, ' ');
}

/** Braces that close before they open, or that stay open, at the end of the body. */
export function unbalancedBraces(body: string): boolean {
  let depth = 0;
  for (const ch of codeOf(body)) {
    if (ch === '{') depth++;
    else if (ch === '}' && --depth < 0) return true;
  }
  return depth !== 0;
}

/** The findings for one file's huecos (none for files that are not JS/TS). */
export function lintHuecos(path: string, huecos: readonly Hueco[]): CheckFinding[] {
  if (!LINTED_FILE.test(path)) return [];
  const out: CheckFinding[] = [];
  for (const h of huecos) {
    if (unbalancedBraces(h.body)) out.push(finding('edited_outside_hueco', path, 'generator.finding.hueco_unbalanced', { name: h.name }, h.line));
    const code = codeOf(h.body);
    if (REACHES_THE_CLASS.some((re) => re.test(code))) out.push(finding('edited_outside_hueco', path, 'generator.finding.hueco_reaches_class', { name: h.name }, h.line));
  }
  return out;
}
