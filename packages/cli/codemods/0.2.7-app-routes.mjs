/**
 * 0.2.7 (P26-22, found by 7.19 in sb-app-1): the action lock did not see the routes a business
 * module registers (looped over by app/routes/api.ts), nor door A/B: the generated contract test
 * mounted app/routes/index.ts alone. Now the kernel mounts one exported function, `appRoutes`, and
 * the contract test mounts that same function. This moves the body of the kernel's
 * `routes: (router) => { … }` (or `routes: someFunction`) into `export function appRoutes(router: Router)`
 * and mounts it, without changing what is mounted or in what order. Any other shape is left alone
 * and told: `sb verify --strict` refuses it until it is done by hand.
 */
import { baselineInFreshProcess, pluginActionIdsOf } from './0.2.0-actions.mjs';

export const description = 'the kernel mounts an exported appRoutes(router), the same function the contract test mounts, so every route the app mounts is locked';

const FILE = 'app/kernel.ts';
const BASELINE = '.solobrand/actions-baseline.json';
const DOC = [
  '/**',
  ' * Every route the app mounts itself: the kernel mounts exactly this, and so does the generated',
  ' * contract test (tests/actions.contract.test.ts), which checks that each route that writes is an',
  ' * action, exempt in app.json, or in the baseline. A route registered anywhere else is not checked:',
  " * `sb verify --strict` fails unless the kernel's `routes` is this function.",
  ' */',
];

/** The index of the `}` that closes the `{` at `open`, skipping strings, templates and comments; -1 if none. */
function closing(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') {
      i = text.indexOf('\n', i);
      if (i === -1) return -1;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2);
      if (i === -1) return -1;
      i++;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

/** `type Router` added to the import from @solobrand/http (or a new import), unless Router is already bound. */
function importRouter(text) {
  const imp = /import \{([^}]*)\} from '@solobrand\/http';/.exec(text);
  if (imp !== null) {
    const names = imp[1].split(',').map((s) => s.trim()).filter(Boolean);
    if (names.some((n) => /(^|\s)Router$/.test(n) || /\bas Router$/.test(n))) return text;
    return text.replace(imp[0], `import { ${[...names, 'type Router'].join(', ')} } from '@solobrand/http';`);
  }
  if (/import type \{[^}]*\bRouter\b[^}]*\} from '@solobrand\/http';/.test(text)) return text;
  const lastImport = [...text.matchAll(/^import [^;]*;$/gm)].pop();
  if (lastImport === undefined) return null;
  const at = (lastImport.index ?? 0) + lastImport[0].length;
  return `${text.slice(0, at)}\nimport type { Router } from '@solobrand/http';${text.slice(at)}`;
}

/** kernel.ts with `appRoutes` exported and mounted, or null (already there, or a shape this cannot move). */
export function mountAppRoutes(source) {
  if (/export (function|const) appRoutes\b/.test(source)) return null;
  const at = source.indexOf('export function kernel(');
  if (at === -1) return null;
  let body;
  let start;
  let end;
  const arrow = /^([ \t]*)routes: \((\w+)(?:: Router)?\) => \{\n/m.exec(source);
  const named = /^([ \t]*)routes: (\w+),\n/m.exec(source);
  if (arrow !== null && source.split(/^[ \t]*routes: /m).length === 2) {
    const open = (arrow.index ?? 0) + arrow[0].length - 2;
    const close = closing(source, open);
    if (close === -1 || source.slice(close, close + 2) !== '},') return null;
    const indent = arrow[1];
    const param = arrow[2];
    const inner = source.slice(open + 2, close).replace(/\n[ \t]*$/, '');
    // Its lines one level in from `routes:`; the function's body sits two spaces in.
    const lines = inner.split('\n').map((l) => (l.startsWith(`${indent}  `) ? `  ${l.slice(indent.length + 2)}` : l.trim() === '' ? '' : l));
    body = lines.join('\n');
    start = arrow.index ?? 0;
    end = close + 2;
    const fn = [...DOC, `export function appRoutes(${param}: Router): void {`, body, '}', ''].join('\n');
    if (start < at) return null;
    let out = `${source.slice(0, start)}${indent}routes: appRoutes,${source.slice(end)}`;
    out = `${out.slice(0, at)}${fn}\n${out.slice(at)}`;
    return importRouter(out);
  }
  if (named !== null && named[2] !== 'appRoutes' && source.split(/^[ \t]*routes: /m).length === 2) {
    start = named.index ?? 0;
    if (start < at) return null;
    const fn = [...DOC, 'export function appRoutes(router: Router): void {', `  ${named[2]}(router);`, '}', ''].join('\n');
    let out = `${source.slice(0, start)}${named[1]}routes: appRoutes,\n${source.slice(start + named[0].length)}`;
    out = `${out.slice(0, at)}${fn}\n${out.slice(at)}`;
    return importRouter(out);
  }
  return null;
}

async function readOrNull(api, path) {
  try {
    return await api.read(path);
  } catch {
    return null;
  }
}

/**
 * The write routes the lock could not see before 0.2.7 (a business module's, a provider's
 * `registry.routes`, the kernel's own) join the baseline, as 0.2.0 did for app/routes: they exist
 * today, unlocked; from now on they are listed and the list only shrinks. Only those: a route of
 * app/routes or of a plugin was already locked, and is never added here. A route the check cannot
 * name is not baselined: it is logged, and verify --strict refuses it until it is fixed by hand.
 */
async function baselineNewlySeen(api) {
  const baselineText = await readOrNull(api, BASELINE);
  let current = [];
  if (baselineText !== null) {
    try {
      const parsed = JSON.parse(baselineText);
      if (parsed?.version !== 1 || !Array.isArray(parsed.routes)) throw new Error('shape');
      current = parsed.routes.filter((r) => typeof r === 'string');
    } catch {
      api.log(`${BASELINE}: not a baseline this can read; left alone (fix it, then run sb upgrade again)`);
      return;
    }
  }
  const files = {};
  // TypeScript and JavaScript alike (0.2.8): a route in a .js file inside app/ is never unseen.
  for (const path of await api.files((p) => /^app\/.+\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/.test(p) && !p.startsWith('app/routes/') && !/\.test\.[a-z]+$/.test(p))) files[path] = await api.read(path);
  const result = baselineInFreshProcess({ spec: await readOrNull(api, 'app.json'), manifest: await readOrNull(api, '.solobrand/manifest.json'), files, pluginActions: await pluginActionIdsOf(api) });
  if (!result.ok) {
    // This step does not run again (sb upgrade runs the codemods of the packages it moves): say so.
    api.log('app.json: missing or invalid, so the write routes of modules were NOT added to the baseline, and this step does not run again. sb verify --strict lists each of them: make it an action, or exempt it in app.json with its reason');
    return;
  }
  const have = new Set(current);
  const added = result.routes.filter((r) => !have.has(r));
  for (const f of result.dynamic) api.log(`${f.path}:${f.line ?? '?'}: ${f.message} (not baselined: fix it by hand)`);
  if (added.length === 0) return;
  await api.write(BASELINE, `${JSON.stringify({ version: 1, routes: [...current, ...added].sort() }, null, 2)}\n`);
  api.log(`${BASELINE}: ${added.length} write route(s) of modules or providers that are not actions yet, now listed: ${added.join(', ')}`);
}

export default async function (api) {
  const source = await readOrNull(api, FILE);
  if (source === null) {
    api.log(`${FILE}: not found; the kernel must export appRoutes(router) and mount it (createKernel({ routes: appRoutes })), or sb verify --strict refuses the app`);
    return;
  }
  const text = source.replace(/\r\n/g, '\n');
  if (!/export (function|const) appRoutes\b/.test(text)) {
    const patched = mountAppRoutes(text);
    if (patched !== null) {
      await api.write(FILE, patched);
      api.log(`${FILE}: its routes are now export function appRoutes(router), mounted by the kernel and by the contract test (same routes, same order)`);
    } else {
      api.log(`${FILE}: not a shape this can move; put the body of the kernel's routes in export function appRoutes(router: Router) and mount it with createKernel({ routes: appRoutes, … }), or sb verify --strict refuses the app`);
    }
  }
  await baselineNewlySeen(api);
}
