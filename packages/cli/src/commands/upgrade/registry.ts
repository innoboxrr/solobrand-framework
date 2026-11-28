/** The npm registry, read-only: dist-tags and versions of a package (abbreviated metadata). */
import { isRecord } from '../support/packages.js';

export interface RegistryInfo {
  readonly latest: string | null;
  readonly versions: readonly string[];
}

export type FetchLike = (url: string, init: { headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** npm_config_registry, else the public registry. Only https (http only for localhost). */
export function registryBase(env: Readonly<Record<string, string | undefined>>): string | null {
  const raw = env['npm_config_registry'] ?? env['NPM_CONFIG_REGISTRY'] ?? 'https://registry.npmjs.org/';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
  return url.href.endsWith('/') ? url.href : `${url.href}/`;
}

export async function fetchPackage(fetchFn: FetchLike, base: string, name: string): Promise<RegistryInfo> {
  const res = await fetchFn(`${base}${name.replace('/', '%2f')}`, { headers: { accept: 'application/vnd.npm.install-v1+json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (!isRecord(body)) throw new Error('bad response');
  const tags = body['dist-tags'];
  const versions = body['versions'];
  const latest = isRecord(tags) && typeof tags['latest'] === 'string' ? tags['latest'] : null;
  return { latest, versions: isRecord(versions) ? Object.keys(versions) : [] };
}
