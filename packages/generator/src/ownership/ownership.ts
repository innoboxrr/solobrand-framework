/**
 * Who owns each file of an app (contract `ownership@1`, P24-180): the framework (a generated file,
 * regenerated with its huecos kept), the app (a `once` file, any file the generator does not
 * write, or a generated file the app ADOPTED by editing it outside its huecos) or nobody the app
 * may touch (a protected path: workflows, secrets, the Worker contract, the manifest).
 *
 * The Studio and its chat read this through `conformance/ownership.json` as a quick warning; the
 * authority is `sb guard` in the app, and SoloBrand's own check of every push before it deploys.
 */
import { MANIFEST_PATH, type ManifestEntry } from '../contracts.js';
import { toLf } from '../engine/huecos.js';
import { sha256, skeletonHash } from '../manifest/manifest.js';

export const OWNERSHIP_CONTRACT = 'ownership@1';

/**
 * The write routes of an app that predates actions (M8). Protected: only `sb upgrade` (M12) writes it
 * and only the framework's tools shrink it — an app that could edit it could add a route to it.
 */
export const ACTIONS_BASELINE = '.solobrand/actions-baseline.json';

/** Where the framework's last text of an adopted file is kept: the base of the next three-way merge. */
export const BASE_DIR = '.solobrand/base';
/** Where a merge the generator could not finish waits for the person, with conflict markers. */
export const MERGES_DIR = '.solobrand/merges';

/**
 * Paths an app never changes (P24-180). A pattern with a `/` is matched against the whole
 * repository-relative POSIX path; one without, against the file's name at any depth. `**` is any
 * number of path segments, `*` any run of characters inside one segment. Case-sensitive.
 */
export const PROTECTED_PATHS: readonly string[] = ['.github/**', MANIFEST_PATH, 'src/worker.ts', '.dev.vars*', '.env*', '*.pem', ACTIONS_BASELINE];

/**
 * File names never protected, whatever pattern they match (ownership@1 `except`, 0.2.10, found by
 * 7.22): the template's `.dev.vars.example` is a public example (no value in it), not a secret.
 */
export const PROTECTED_EXCEPT: readonly string[] = ['.dev.vars.example'];

function patternRegex(pattern: string): RegExp {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i] ?? '';
    if (c === '*' && pattern[i + 1] === '*') {
      const slash = pattern[i + 2] === '/';
      re += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') {
      re += '[^/]*';
    } else {
      re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

const MATCHERS = PROTECTED_PATHS.map((p) => ({ pattern: p, re: patternRegex(p), byName: !p.includes('/') }));

/** The first protected pattern `path` matches, or null. */
export function protectedPattern(path: string): string | null {
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (PROTECTED_EXCEPT.includes(name)) return null;
  for (const m of MATCHERS) if (m.re.test(m.byName ? name : path)) return m.pattern;
  return null;
}

export function isProtectedPath(path: string): boolean {
  return protectedPattern(path) !== null;
}

export function basePath(path: string): string {
  return `${BASE_DIR}/${path}`;
}

export function mergePath(path: string): string {
  return `${MERGES_DIR}/${path}`;
}

/**
 * - `protected`: the app may not change it.
 * - `app`: the app's own (a `once` file, or a file the generator does not write).
 * - `generated`: the framework's, untouched outside its huecos.
 * - `edited`: the framework's, changed outside its huecos and not adopted yet (`sb guard` reports it).
 * - `adopted`: the app's now; `sb upgrade` merges the framework's changes into it.
 * - `merge_pending`: adopted, and a merge waits in `.solobrand/merges/<path>`.
 */
export type OwnershipState = 'protected' | 'app' | 'generated' | 'edited' | 'adopted' | 'merge_pending';

/** The state of `path` given its manifest entry (or none), its text on disk, and whether a merge waits for it. */
export async function ownershipState(path: string, entry: ManifestEntry | undefined, current: string | null, mergePending = false): Promise<OwnershipState> {
  if (isProtectedPath(path)) return 'protected';
  if (entry === undefined || entry.kind === 'once') return 'app';
  if (entry.kind === 'adopted') return mergePending ? 'merge_pending' : 'adopted';
  if (current === null) return 'generated';
  return (await skeletonHash(current)) === entry.hash ? 'generated' : 'edited';
}

/** The `base` of an adopted entry: sha256 of the framework's text (LF). */
export function baseHash(text: string): Promise<string> {
  return sha256(toLf(text));
}
