/** Reading the app's package.json and the installed @solobrand/* packages. */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const SCOPE = '@solobrand/';

export type Json = Readonly<Record<string, unknown>>;

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export async function readJson(path: string): Promise<Json | null> {
  try {
    const v: unknown = JSON.parse(await readFile(path, 'utf8'));
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

export interface Declared {
  readonly name: string;
  readonly range: string;
  readonly dev: boolean;
}

/**
 * The @solobrand/* packages the app's package.json asks for from the registry. A local link
 * (`"@solobrand/host": "file:./host"`, the app's side of the host contract) is the app's own code,
 * not a framework package: it is never checked, upgraded nor pinned.
 */
export function declaredPackages(pkg: Json): Declared[] {
  const out: Declared[] = [];
  for (const [field, dev] of [['dependencies', false], ['devDependencies', true]] as const) {
    const deps = pkg[field];
    if (!isRecord(deps)) continue;
    for (const [name, range] of Object.entries(deps)) if (name.startsWith(SCOPE) && typeof range === 'string' && !/^(file|link|workspace):/.test(range)) out.push({ name, range, dev });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Directory of an installed package, looking up node_modules from cwd (workspaces hoist). */
export async function installedDir(cwd: string, name: string): Promise<string | null> {
  let dir = cwd;
  for (;;) {
    const p = join(dir, 'node_modules', name);
    if ((await readJson(join(p, 'package.json'))) !== null) return p;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

export async function installedPackage(cwd: string, name: string): Promise<{ dir: string; json: Json } | null> {
  const dir = await installedDir(cwd, name);
  if (dir === null) return null;
  const json = await readJson(join(dir, 'package.json'));
  return json === null ? null : { dir, json };
}

export async function installedVersion(cwd: string, name: string): Promise<string | null> {
  const p = await installedPackage(cwd, name);
  const v = p?.json['version'];
  return typeof v === 'string' ? v : null;
}

/** A package's `solobrand` block from its package.json. */
export function solobrandField(json: Json): Json {
  const v = json['solobrand'];
  return isRecord(v) ? v : {};
}

/** `@solobrand/<x>` short names: lowercase, digits and dashes. */
export function packageName(input: string): string | null {
  const short = input.startsWith(SCOPE) ? input.slice(SCOPE.length) : input;
  return /^[a-z][a-z0-9-]{0,63}$/.test(short) ? `${SCOPE}${short}` : null;
}
