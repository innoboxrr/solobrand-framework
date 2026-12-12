/**
 * `sb build --preview` (P24-212): the Studio's preview build. Two things, and ONLY in that build:
 *
 *   1. every native DOM element written in the app's own JSX (a lowercase tag, in a .jsx/.tsx file
 *      of the app, never node_modules nor the framework) gets
 *      `data-sb-src="<path from the app's root>:<line>:<column>"` (1-based, where its `<` is);
 *   2. a small runtime: Alt+click (capture) on such an element, inside a frame, posts
 *      `{ type: 'solobrand:studio:reveal', path, line, column, tag }` to the parent, at the origin
 *      of `document.referrer` only. No referrer or no parent: nothing is sent.
 *
 * A build without --preview has neither (a test holds that). JSX is read with the app's own
 * `typescript` (every app has it); a preview build without it stops with a clear error.
 */
import { relative, sep } from 'node:path';
import type { Plugin } from 'vite';
import type ts from 'typescript';
import { BundleError } from './messages.js';

type Ts = typeof ts;

/** The attribute the Studio reads. */
export const PREVIEW_ATTRIBUTE = 'data-sb-src';
/** The message the Studio listens for. */
export const PREVIEW_MESSAGE = 'solobrand:studio:reveal';

/** The app's own `typescript`, or a BundleError: a preview build cannot read JSX without it. */
export async function loadTypeScript(): Promise<Ts> {
  try {
    const mod = (await import('typescript')) as unknown as { default?: Ts } & Ts;
    return mod.default ?? mod;
  } catch {
    throw new BundleError('cli.build.preview_no_typescript');
  }
}

/** True for a JSX tag that is a native DOM element (`div`, `my-element`), not a component. */
function intrinsic(t: Ts, tag: ts.JsxTagNameExpression): boolean {
  return t.isIdentifier(tag) && /^[a-z]/.test(tag.text);
}

/**
 * `code` with `data-sb-src` on each native element that does not already carry one, or null when
 * there is none. `path` is what the attribute names (POSIX, from the app's root).
 */
export function annotateJsx(t: Ts, code: string, path: string, fileName: string): string | null {
  const kind = /\.tsx$/i.test(fileName) ? t.ScriptKind.TSX : t.ScriptKind.JSX;
  const source = t.createSourceFile(fileName, code, t.ScriptTarget.Latest, true, kind);
  const edits: { at: number; text: string }[] = [];
  const visit = (node: ts.Node): void => {
    if ((t.isJsxOpeningElement(node) || t.isJsxSelfClosingElement(node)) && intrinsic(t, node.tagName)) {
      const has = node.attributes.properties.some((p) => t.isJsxAttribute(p) && p.name.getText(source) === PREVIEW_ATTRIBUTE);
      if (!has) {
        const where = source.getLineAndCharacterOfPosition(node.getStart(source));
        // A JS string expression: any character of the path stays inert.
        edits.push({ at: node.tagName.getEnd(), text: ` ${PREVIEW_ATTRIBUTE}={${JSON.stringify(`${path}:${where.line + 1}:${where.character + 1}`)}}` });
      }
    }
    t.forEachChild(node, visit);
  };
  visit(source);
  if (edits.length === 0) return null;
  let out = code;
  for (const e of edits.sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.text + out.slice(e.at);
  return out;
}

/** The Alt+click runtime (plain ES2017, no imports). */
export const PREVIEW_RUNTIME = `(function () {
  if (typeof window === 'undefined' || window.parent === window) return;
  var origin;
  try { origin = new URL(document.referrer).origin; } catch (e) { return; }
  if (!origin || origin === 'null') return;
  document.addEventListener('click', function (event) {
    if (!event.altKey) return;
    var target = event.target instanceof Element ? event.target.closest('[${PREVIEW_ATTRIBUTE}]') : null;
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    var m = /^(.*):(\\d+):(\\d+)$/.exec(target.getAttribute('${PREVIEW_ATTRIBUTE}') || '');
    if (!m) return;
    window.parent.postMessage({ type: '${PREVIEW_MESSAGE}', path: m[1], line: Number(m[2]), column: Number(m[3]), tag: target.tagName.toLowerCase() }, origin);
  }, true);
})();
`;

const RUNTIME_ID = '\0solobrand-preview-runtime';
const RUNTIME_URL = '/@solobrand/preview-runtime.js';

/**
 * The Vite plugin of a preview build. `appRoot`: the app's root as its REAL path (paths in the
 * attribute are relative to it): Vite names modules by real path, and on Windows a root spelled
 * with an 8.3 short name (`C:\\Users\\RUNNER~1\\…`) would put every file "outside" the app.
 */
export function previewPlugin(t: Ts, appRoot: string): Plugin {
  return {
    name: 'solobrand:preview',
    enforce: 'pre',
    resolveId(id) {
      return id === RUNTIME_URL ? RUNTIME_ID : null;
    },
    load(id) {
      return id === RUNTIME_ID ? PREVIEW_RUNTIME : null;
    },
    // A module script, so Vite bundles it into the build (an inline one would also meet the page's CSP).
    transformIndexHtml: {
      order: 'pre',
      handler: () => [{ tag: 'script', attrs: { type: 'module', src: RUNTIME_URL }, injectTo: 'body' }],
    },
    transform(code, id) {
      if (id.startsWith('\0')) return null;
      const file = id.split('?')[0] ?? id;
      if (!/\.[jt]sx$/i.test(file) || /[\\/]node_modules[\\/]/.test(file)) return null;
      const rel = relative(appRoot, file).split(sep).join('/');
      if (rel === '' || rel.startsWith('../') || rel === '..') return null;
      const out = annotateJsx(t, code, rel, file);
      return out === null ? null : { code: out, map: null };
    },
  };
}
