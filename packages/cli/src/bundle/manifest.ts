import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { LIMITS, type Limits } from './limits.js';
import { BundleError } from './messages.js';

export type AssetsManifest = Record<string, { hash: string; size: number }>;

/** First 32 hex chars of sha256 over the file bytes: the hash Cloudflare's direct upload is given. */
export function assetHash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 32);
}

/** A path segment we refuse to ship: empty, dot segments, control chars or backslashes. */
function unsafeSegment(segment: string): boolean {
  // eslint-disable-next-line no-control-regex
  return segment === '' || segment === '.' || segment === '..' || /[\u0000-\u001f\\]/.test(segment);
}

/** Every regular file under `dir`, as POSIX paths relative to it, sorted. Symlinks are refused. */
export async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(current: string): Promise<void> {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(current, entry.name);
      const rel = relative(dir, full).split(sep).join('/');
      if (entry.isSymbolicLink() || unsafeSegment(entry.name)) throw new BundleError('cli.build.unsafe_asset', { path: rel });
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) out.push(rel);
      else throw new BundleError('cli.build.unsafe_asset', { path: rel });
    }
  }
  await walk(dir);
  return out.sort();
}

/**
 * The assets manifest exactly as Cloudflare's direct upload wants it:
 * `"/path" → { hash, size }`. Enforces the file-count and per-file limits.
 */
export async function buildAssetsManifest(dir: string, limits: Limits = LIMITS): Promise<AssetsManifest> {
  const files = await listFiles(dir);
  if (files.length > limits.maxAssetFiles) {
    throw new BundleError('cli.build.too_many_assets', { count: files.length, max: limits.maxAssetFiles });
  }
  const manifest: AssetsManifest = {};
  for (const rel of files) {
    const full = join(dir, ...rel.split('/'));
    const { size } = await lstat(full);
    if (size > limits.maxAssetBytes) throw new BundleError('cli.build.asset_too_large', { path: rel, size, max: limits.maxAssetBytes });
    const bytes = await readFile(full);
    manifest[`/${rel}`] = { hash: assetHash(bytes), size: bytes.byteLength };
  }
  return manifest;
}
