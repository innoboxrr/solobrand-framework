/** Reading the app's `wrangler.jsonc`: what `sb build` and `sb dev` take from it. */
import { readdir, readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { BundleError } from './messages.js';

/** The routes the Worker must always see first; an app may add to them, never drop one. */
export const REQUIRED_RUN_WORKER_FIRST = ['/api/*', '/auth/*', '!/auth/reset-password', '!/auth/verify-email'] as const;

/**
 * The built files, always through the Worker (P24-310): served straight, one that this version does
 * not have is `index.html` with a 200, and the page that asked for it stays blank. The kernel answers
 * a 404 (`builtFile`, @solobrand/http). An app's list needs not name it: the build does.
 */
export const BUILT_FILES_RULE = '/assets/*';

/** `rules` with the built files in: what covers them stays, what takes them out goes. */
function withBuiltFiles(rules: readonly string[]): string[] {
  const kept = rules.filter((r) => !(r.startsWith('!') && covers(BUILT_FILES_RULE, r.slice(1))));
  return kept.some((r) => !r.startsWith('!') && covers(r, BUILT_FILES_RULE)) ? kept : [...kept, BUILT_FILES_RULE];
}

/**
 * Whether Cloudflare hands a request for `pathname` to the Worker before the static assets, under
 * a `run_worker_first` list: it matches some route, and no `!` route (exclusions win). `*` matches
 * any run of characters, `/` included. Anything else goes to the assets, where a POST is a 405:
 * an API route on a path this answers false for never reaches the Worker once deployed.
 */
export function reachesWorker(pathname: string, rules: readonly string[]): boolean {
  const matches = (pattern: string): boolean => {
    const source = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return new RegExp(`^${source}$`).test(pathname);
  };
  const excluded = rules.some((r) => r.startsWith('!') && matches(r.slice(1)));
  return !excluded && rules.some((r) => !r.startsWith('!') && matches(r));
}

/**
 * Whether the route pattern `wide` matches every path `narrow` matches (`/*` covers `/api/*`).
 * `narrow` is read literally: its `*` can only be matched by a `*` of `wide`, and a `*` of `wide`
 * that takes it in matches whatever it stands for, so a match is a proof of coverage.
 */
export function covers(wide: string, narrow: string): boolean {
  const source = wide.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${source}$`).test(narrow);
}

/** JSONC to JSON: drops line and block comments outside strings, then trailing commas. */
export function parseJsonc(text: string): unknown {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') out += text[++i] ?? '';
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The parsed `wrangler.jsonc` of the app; null when there is none. A broken file is an error. */
export async function readWranglerConfig(cwd: string): Promise<Record<string, unknown> | null> {
  let text: string;
  try {
    text = await readFile(join(cwd, 'wrangler.jsonc'), 'utf8');
  } catch {
    return null;
  }
  let value: unknown;
  try {
    value = parseJsonc(text);
  } catch (e) {
    throw new BundleError('cli.build.wrangler_invalid', { detail: e instanceof Error ? e.message : String(e) });
  }
  if (!isRecord(value)) throw new BundleError('cli.build.wrangler_invalid', { detail: 'not an object' });
  return value;
}

function assets(config: Record<string, unknown> | null): Record<string, unknown> | null {
  const a = config?.['assets'];
  return isRecord(a) ? a : null;
}

/**
 * `assets.run_worker_first` for the deploy bundle. Absent: the framework's list. Present: a list
 * of route patterns that covers every required entry (it may add routes, e.g. `/sitemap.xml`, or
 * widen one, e.g. `/*`; routes another one covers are dropped, as wrangler rejects them);
 * anything else stops the build instead of deploying something else than `sb dev` serves. The built
 * files are always in it (`BUILT_FILES_RULE`).
 */
export function runWorkerFirst(config: Record<string, unknown> | null): readonly string[] {
  const a = assets(config);
  if (a === null || a['run_worker_first'] === undefined) return withBuiltFiles(REQUIRED_RUN_WORKER_FIRST);
  const list = a['run_worker_first'];
  if (!Array.isArray(list) || !list.every((x): x is string => typeof x === 'string' && x !== '' && x.length <= 256)) {
    throw new BundleError('cli.build.run_worker_first_invalid', { detail: JSON.stringify(list) });
  }
  const unique = [...new Set(list)];
  const routes = unique.filter((r) => !r.startsWith('!'));
  // A required route counts when some route covers it ("/*" covers "/api/*"); exclusions must be there as they are.
  const missing = REQUIRED_RUN_WORKER_FIRST.filter((r) => (r.startsWith('!') ? !unique.includes(r) : !routes.some((x) => covers(x, r))));
  if (missing.length > 0) throw new BundleError('cli.build.run_worker_first_missing', { missing: missing.join(', ') });
  // Wrangler 4.169+ rejects a route another one already covers (P24-162): keep only the widest.
  // Of two routes that cover each other ("/a*" and "/a**"), the first stays.
  const redundant = (r: string, i: number): boolean => routes.some((x, j) => j !== i && covers(x, r) && (j < i || !covers(r, x)));
  return withBuiltFiles(unique.filter((r) => r.startsWith('!') || !redundant(r, routes.indexOf(r))));
}

/** Where `wrangler dev` serves the frontend from (`assets.directory`), absolute; null without assets. */
export function assetsDirectory(cwd: string, config: Record<string, unknown> | null): string | null {
  const dir = assets(config)?.['directory'];
  return typeof dir === 'string' && dir !== '' ? resolve(cwd, dir) : null;
}

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

/**
 * Whether `sb dev` may (re)build the frontend into `outDir`: Vite empties it first, so it must
 * be inside the app, never the app, `web/` or a folder holding `web/`, and when it already has
 * files they must look like a previous build (an `index.html` at its root).
 */
export async function safeDevOutDir(cwd: string, webDir: string, outDir: string): Promise<boolean> {
  const root = resolve(cwd);
  const out = resolve(outDir);
  if (!inside(root, out)) return false;
  const web = resolve(webDir);
  if (out === web || inside(out, web)) return false;
  let entries: string[];
  try {
    entries = await readdir(out);
  } catch {
    return true; // not there yet
  }
  return entries.length === 0 || entries.includes('index.html');
}
