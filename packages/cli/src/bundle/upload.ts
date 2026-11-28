import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, normalize, sep } from 'node:path';
import type { DeployBundle } from '../index.js';
import { BUILD_DIR, BUILD_INFO, type BuildInfo } from './build.js';
import { sourceFingerprint } from './fingerprint.js';
import { assetHash } from './manifest.js';
import { BundleError } from './messages.js';

export interface DeployOptions {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch?: typeof fetch;
  /** Validate the build only; send nothing. */
  readonly dryRun?: boolean;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The API base: https, or http only on localhost (the token must never travel in clear text). */
export function apiBase(raw: string | undefined): URL {
  if (!raw) throw new BundleError('cli.deploy.no_api_url');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BundleError('cli.deploy.insecure_url');
  }
  const local = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  if ((url.protocol !== 'https:' && !local) || url.username !== '' || url.password !== '') throw new BundleError('cli.deploy.insecure_url');
  return url;
}

/** A path inside the build dir: relative, no `..`, no backslashes, no absolute. */
function safeRelative(path: string): string {
  const norm = normalize(path).split(sep).join('/');
  if (path === '' || isAbsolute(path) || path.includes('\\') || path.includes('\u0000') || norm.startsWith('../') || norm === '..' || norm.split('/').includes('..')) {
    throw new BundleError('cli.deploy.unsafe_path', { path });
  }
  return norm;
}

/**
 * Reads `rel` inside the build dir without ever leaving it: every segment is
 * lstat'ed (a symlink anywhere on the way is refused, never followed), the
 * target must be a regular file, and its real path must sit under the real
 * build dir. A missing file is `bad_bundle`; anything that escapes is `unsafe_path`.
 */
export async function readInside(dir: string, rel: string): Promise<Uint8Array> {
  const safe = safeRelative(rel);
  const parts = safe.split('/');
  let current = dir;
  for (const [i, part] of parts.entries()) {
    current = join(current, part);
    const st = await lstat(current).catch(() => null);
    if (st === null) throw new BundleError('cli.deploy.bad_bundle', { detail: rel });
    if (st.isSymbolicLink()) throw new BundleError('cli.deploy.unsafe_path', { path: rel });
    const last = i === parts.length - 1;
    if (last ? !st.isFile() : !st.isDirectory()) throw new BundleError('cli.deploy.unsafe_path', { path: rel });
  }
  const [realDir, realFile] = await Promise.all([realpath(dir), realpath(current)]);
  if (!realFile.startsWith(realDir + sep)) throw new BundleError('cli.deploy.unsafe_path', { path: rel });
  return readFile(current);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const MODULE_TYPES: readonly string[] = ['esm', 'wasm', 'text', 'data'];
const NOT_FOUND: readonly string[] = ['single-page-application', '404-page', 'none'];
const ALLOWED_KEYS: readonly string[] = ['framework', 'app', 'main', 'modules', 'assets', 'migrations', 'assetsConfig'];

/**
 * Checks a bundle.json against the frozen DeployBundle shape, field by field
 * (it is re-read from disk, so trust nothing). Unknown top-level keys are refused.
 */
export function parseBundle(raw: string): DeployBundle {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch (e) {
    throw new BundleError('cli.deploy.bad_bundle', { detail: e instanceof Error ? e.message : 'JSON' });
  }
  const bad = (detail: string): never => {
    throw new BundleError('cli.deploy.bad_bundle', { detail });
  };
  if (!isRecord(v)) return bad('object');
  for (const k of Object.keys(v)) if (!ALLOWED_KEYS.includes(k)) bad(k);
  if (typeof v['app'] !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(v['app'])) bad('app');
  if (typeof v['framework'] !== 'string' || v['framework'] === '') bad('framework');
  if (typeof v['main'] !== 'string') bad('main');
  const modules = v['modules'];
  if (!Array.isArray(modules) || modules.length === 0) return bad('modules');
  const names = new Set<string>();
  for (const m of modules as unknown[]) {
    if (!isRecord(m) || typeof m['name'] !== 'string' || typeof m['path'] !== 'string' || !MODULE_TYPES.includes(String(m['type']))) return bad('modules');
    if (names.has(m['name'])) bad('modules');
    names.add(m['name']);
  }
  if (!names.has(String(v['main']))) bad('main');
  const assets = v['assets'];
  if (assets !== null) {
    if (!isRecord(assets) || typeof assets['dir'] !== 'string' || !isRecord(assets['manifest'])) return bad('assets');
    for (const [path, entry] of Object.entries(assets['manifest'])) {
      if (!path.startsWith('/') || !isRecord(entry) || typeof entry['hash'] !== 'string' || !/^[0-9a-f]{32}$/.test(entry['hash'])) bad('assets');
      const size = isRecord(entry) ? entry['size'] : undefined;
      if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) bad('assets');
    }
  }
  const migrations = v['migrations'];
  if (!Array.isArray(migrations)) return bad('migrations');
  for (const m of migrations as unknown[]) {
    if (!isRecord(m) || typeof m['name'] !== 'string' || !Array.isArray(m['sql']) || !(m['sql'] as unknown[]).every((x) => typeof x === 'string')) bad('migrations');
  }
  const config = v['assetsConfig'];
  if (config !== undefined) {
    if (!isRecord(config)) return bad('assetsConfig');
    const nf = config['not_found_handling'];
    if (nf !== undefined && !NOT_FOUND.includes(String(nf))) bad('assetsConfig');
    const rwf = config['run_worker_first'];
    if (rwf !== undefined && (!Array.isArray(rwf) || !(rwf as unknown[]).every((x) => typeof x === 'string'))) bad('assetsConfig');
  }
  return v as unknown as DeployBundle;
}

/** Builds the multipart body: `bundle.json` plus every module and asset under its path in the build. */
export async function bundleForm(dir: string, bundle: DeployBundle, raw: string): Promise<FormData> {
  const form = new FormData();
  form.append('bundle.json', new Blob([raw], { type: 'application/json' }), 'bundle.json');
  for (const m of bundle.modules) {
    const rel = safeRelative(m.path);
    if (!rel.startsWith('modules/')) throw new BundleError('cli.deploy.unsafe_path', { path: m.path });
    const type = m.type === 'esm' ? 'application/javascript+module' : m.type === 'wasm' ? 'application/wasm' : m.type === 'text' ? 'text/plain' : 'application/octet-stream';
    form.append(rel, new Blob([await readInside(dir, rel)], { type }), m.name);
  }
  if (bundle.assets) {
    const assetsDir = safeRelative(bundle.assets.dir);
    for (const path of Object.keys(bundle.assets.manifest)) {
      const rel = safeRelative(`${assetsDir}/${path.replace(/^\/+/, '')}`);
      if (!rel.startsWith(`${assetsDir}/`)) throw new BundleError('cli.deploy.unsafe_path', { path });
      form.append(rel, new Blob([await readInside(dir, rel)]), path);
    }
  }
  return form;
}

/** Strips the token from anything that may be printed. */
export function redact(text: string, token: string): string {
  return token === '' ? text : text.split(token).join('***');
}

export interface VerifiedBuild {
  readonly dir: string;
  readonly raw: string;
  readonly bundle: DeployBundle;
}

/**
 * The build as `sb deploy` will send it: present, fresh (sources unchanged since
 * `sb build`), a valid DeployBundle, every module inside `modules/`, and every
 * asset still matching its manifest hash and size.
 */
export async function verifyBuild(cwd: string): Promise<VerifiedBuild> {
  const dir = join(cwd, BUILD_DIR);
  let raw: string;
  let info: unknown;
  try {
    raw = await readFile(join(dir, 'bundle.json'), 'utf8');
    info = JSON.parse(await readFile(join(dir, BUILD_INFO), 'utf8'));
  } catch {
    throw new BundleError('cli.deploy.no_build', { dir: BUILD_DIR });
  }
  const fingerprint = isRecord(info) ? (info as Partial<BuildInfo>).fingerprint : undefined;
  if (typeof fingerprint !== 'string' || fingerprint !== (await sourceFingerprint(cwd))) throw new BundleError('cli.deploy.stale_build');
  const bundle = parseBundle(raw);
  for (const m of bundle.modules) {
    const rel = safeRelative(m.path);
    if (!rel.startsWith('modules/')) throw new BundleError('cli.deploy.unsafe_path', { path: m.path });
    await readInside(dir, rel);
  }
  if (bundle.assets) {
    const assetsDir = safeRelative(bundle.assets.dir);
    for (const [path, entry] of Object.entries(bundle.assets.manifest)) {
      const rel = safeRelative(`${assetsDir}/${path.replace(/^\/+/, '')}`);
      if (!rel.startsWith(`${assetsDir}/`)) throw new BundleError('cli.deploy.unsafe_path', { path });
      const bytes = await readInside(dir, rel);
      if (bytes.byteLength !== entry.size || assetHash(bytes) !== entry.hash) throw new BundleError('cli.deploy.bad_bundle', { detail: path });
    }
  }
  return { dir, raw, bundle };
}

export interface UploadResult {
  readonly mode: 'uploaded';
  readonly app: string;
  readonly version: string;
  readonly url: string;
}
export interface ValidatedResult {
  readonly mode: 'validated';
  readonly app: string;
  readonly dir: string;
}
export type DeployResult = UploadResult | ValidatedResult;

/**
 * `sb deploy`: POST the build to `${SOLOBRAND_API_URL}/api/v1/apps/{app}/bundles`.
 * Refuses without a token, over plain http (except localhost), or with a stale build.
 * With neither SOLOBRAND_API_URL nor SOLOBRAND_DEPLOY_TOKEN (the app holds no SoloBrand
 * keys), or with `dryRun`, it only validates the build and sends nothing.
 */
export async function deployApp(options: DeployOptions): Promise<DeployResult> {
  const token = options.env['SOLOBRAND_DEPLOY_TOKEN'] ?? '';
  const rawUrl = options.env['SOLOBRAND_API_URL'] ?? '';
  const validateOnly = options.dryRun === true || (token === '' && rawUrl === '');
  if (validateOnly) {
    const { bundle } = await verifyBuild(options.cwd);
    return { mode: 'validated', app: bundle.app, dir: BUILD_DIR };
  }
  if (token.trim() === '') throw new BundleError('cli.deploy.no_token');
  const base = apiBase(rawUrl);
  const { dir, raw, bundle } = await verifyBuild(options.cwd);
  const form = await bundleForm(dir, bundle, raw);

  const endpoint = new URL(`api/v1/apps/${encodeURIComponent(bundle.app)}/bundles`, base.href.endsWith('/') ? base.href : `${base.href}/`);
  const doFetch = options.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      body: form,
      redirect: 'error', // never replay the token to another host
    });
  } catch (e) {
    throw new BundleError('cli.deploy.network', { detail: redact(e instanceof Error ? e.message : String(e), token) });
  }
  const text = await res.text();
  if (!res.ok) {
    let detail = text.slice(0, 500);
    try {
      const body: unknown = JSON.parse(text);
      if (isRecord(body) && isRecord(body['error']) && typeof body['error']['message'] === 'string') detail = body['error']['message'];
    } catch {
      /* not json */
    }
    throw new BundleError('cli.deploy.rejected', { status: res.status, detail: redact(detail, token) });
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new BundleError('cli.deploy.bad_response');
  }
  const data = isRecord(body) && isRecord(body['data']) ? body['data'] : body;
  if (!isRecord(data)) throw new BundleError('cli.deploy.bad_response');
  const version = data['version'];
  const url = data['url'];
  if ((typeof version !== 'string' && typeof version !== 'number') || typeof url !== 'string') throw new BundleError('cli.deploy.bad_response');
  return { mode: 'uploaded', app: bundle.app, version: String(version), url };
}
