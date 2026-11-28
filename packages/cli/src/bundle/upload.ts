import { readFile } from 'node:fs/promises';
import { isAbsolute, join, normalize, sep } from 'node:path';
import type { DeployBundle } from '../index.js';
import { BUILD_DIR, BUILD_INFO, type BuildInfo } from './build.js';
import { sourceFingerprint } from './fingerprint.js';
import { BundleError } from './messages.js';

export interface DeployOptions {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch?: typeof fetch;
}

export interface DeployResult {
  readonly app: string;
  readonly version: string;
  readonly url: string;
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

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Reads and checks bundle.json against the DeployBundle shape (it is re-read from disk, so trust nothing). */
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
  if (typeof v['app'] !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(v['app'])) bad('app');
  if (typeof v['framework'] !== 'string') bad('framework');
  if (typeof v['main'] !== 'string') bad('main');
  const modules = v['modules'];
  if (!Array.isArray(modules) || modules.length === 0) return bad('modules');
  for (const m of modules) {
    if (!isRecord(m) || typeof m['name'] !== 'string' || typeof m['path'] !== 'string' || !['esm', 'wasm', 'text', 'data'].includes(String(m['type']))) bad('modules');
  }
  if (!modules.some((m: Record<string, unknown>) => m['name'] === v['main'])) bad('main');
  const assets = v['assets'];
  if (assets !== null) {
    if (!isRecord(assets) || typeof assets['dir'] !== 'string' || !isRecord(assets['manifest'])) bad('assets');
  }
  if (!Array.isArray(v['migrations'])) bad('migrations');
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
    form.append(rel, new Blob([await readFile(join(dir, rel))], { type }), m.name);
  }
  if (bundle.assets) {
    const assetsDir = safeRelative(bundle.assets.dir);
    for (const path of Object.keys(bundle.assets.manifest)) {
      const rel = safeRelative(`${assetsDir}/${path.replace(/^\/+/, '')}`);
      if (!rel.startsWith(`${assetsDir}/`)) throw new BundleError('cli.deploy.unsafe_path', { path });
      form.append(rel, new Blob([await readFile(join(dir, rel))]), path);
    }
  }
  return form;
}

/** Strips the token from anything that may be printed. */
export function redact(text: string, token: string): string {
  return token === '' ? text : text.split(token).join('***');
}

/**
 * `sb deploy`: POST the build to `${SOLOBRAND_API_URL}/api/v1/apps/{app}/bundles`.
 * Refuses without a token, over plain http (except localhost), or with a stale build.
 */
export async function deployApp(options: DeployOptions): Promise<DeployResult> {
  const token = options.env['SOLOBRAND_DEPLOY_TOKEN'] ?? '';
  if (token.trim() === '') throw new BundleError('cli.deploy.no_token');
  const base = apiBase(options.env['SOLOBRAND_API_URL']);

  const dir = join(options.cwd, BUILD_DIR);
  let raw: string;
  let info: BuildInfo;
  try {
    raw = await readFile(join(dir, 'bundle.json'), 'utf8');
    info = JSON.parse(await readFile(join(dir, BUILD_INFO), 'utf8')) as BuildInfo;
  } catch {
    throw new BundleError('cli.deploy.no_build', { dir: BUILD_DIR });
  }
  if (typeof info.fingerprint !== 'string' || info.fingerprint !== (await sourceFingerprint(options.cwd))) {
    throw new BundleError('cli.deploy.stale_build');
  }
  const bundle = parseBundle(raw);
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
  return { app: bundle.app, version: String(version), url };
}
