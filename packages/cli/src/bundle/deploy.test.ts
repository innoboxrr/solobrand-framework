import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext, DeployBundle } from '../index.js';
import { makeDeployCommand } from '../commands/deploy/index.js';
import { BUILD_DIR, BundleError, apiBase, buildApp, deployApp, parseBundle, readInside, redact } from './index.js';

const FIXTURE = fileURLToPath(new URL('./__fixtures__/app', import.meta.url));
const TOKEN = 'sbd_live_s3cr3t-token-value';
const ENV = { SOLOBRAND_API_URL: 'https://api.solobrand.test', SOLOBRAND_DEPLOY_TOKEN: TOKEN };
const dirs: string[] = [];

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(respond: (call: Call) => Response | Promise<Response>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(input), init: init ?? {} };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  return { fetch: f, calls };
}

const okFetch = () => fakeFetch(() => Response.json({ data: { version: 42, url: 'https://bookings.solobrand.app' } }, { status: 201 }));

async function builtApp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sb-deploy-'));
  dirs.push(dir);
  await cp(FIXTURE, dir, { recursive: true });
  await rm(join(dir, 'database'), { recursive: true });
  await buildApp({ cwd: dir });
  return dir;
}

async function expectKey(p: Promise<unknown>, key: string): Promise<BundleError> {
  const e: unknown = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(BundleError);
  expect((e as BundleError).key).toBe(key);
  return e as BundleError;
}

let app: string;
beforeAll(async () => {
  app = await builtApp();
}, 60_000);
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

describe('sb deploy', () => {
  it('POSTs multipart bundle.json + modules + assets to /api/v1/apps/{app}/bundles with the bearer token', async () => {
    const { fetch, calls } = okFetch();
    const result = await deployApp({ cwd: app, env: ENV, fetch });
    expect(result).toEqual({ mode: 'uploaded', app: 'bookings', version: '42', url: 'https://bookings.solobrand.app' });
    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call?.url).toBe('https://api.solobrand.test/api/v1/apps/bookings/bundles');
    expect(call?.init.method).toBe('POST');
    expect((call?.init.headers as Record<string, string>)['authorization']).toBe(`Bearer ${TOKEN}`);
    expect(call?.init.redirect).toBe('error');
    const form = call?.init.body as FormData;
    const bundle = JSON.parse(await (form.get('bundle.json') as Blob).text()) as DeployBundle;
    expect(bundle.app).toBe('bookings');
    for (const m of bundle.modules) {
      const part = form.get(m.path) as Blob;
      expect(new Uint8Array(await part.arrayBuffer())).toEqual(new Uint8Array(await readFile(join(app, BUILD_DIR, m.path))));
    }
    for (const [path, entry] of Object.entries(bundle.assets?.manifest ?? {})) {
      expect(((form.get(`assets${path}`) as Blob) ?? new Blob()).size).toBe(entry.size);
    }
  });

  it('keeps a base path of the API URL', async () => {
    const { fetch, calls } = okFetch();
    await deployApp({ cwd: app, env: { ...ENV, SOLOBRAND_API_URL: 'https://x.test/solobrand' }, fetch });
    expect(calls[0]?.url).toBe('https://x.test/solobrand/api/v1/apps/bookings/bundles');
  });

  it('refuses without a token or API URL, before any request', async () => {
    const { fetch, calls } = okFetch();
    await expectKey(deployApp({ cwd: app, env: { SOLOBRAND_API_URL: ENV.SOLOBRAND_API_URL }, fetch }), 'cli.deploy.no_token');
    await expectKey(deployApp({ cwd: app, env: { ...ENV, SOLOBRAND_DEPLOY_TOKEN: '   ' }, fetch }), 'cli.deploy.no_token');
    await expectKey(deployApp({ cwd: app, env: { SOLOBRAND_DEPLOY_TOKEN: TOKEN }, fetch }), 'cli.deploy.no_api_url');
    expect(calls).toHaveLength(0);
  });

  it('never sends the token over plain http (except localhost) or to a URL with credentials', () => {
    expect(() => apiBase('http://api.solobrand.test')).toThrow(BundleError);
    expect(() => apiBase('ftp://api.solobrand.test')).toThrow(BundleError);
    expect(() => apiBase('https://user:pw@api.solobrand.test')).toThrow(BundleError);
    expect(() => apiBase('not a url')).toThrow(BundleError);
    expect(() => apiBase('http://localhost.evil.test')).toThrow(BundleError);
    expect(apiBase('http://localhost:8787').host).toBe('localhost:8787');
    expect(apiBase('http://127.0.0.1:8787').hostname).toBe('127.0.0.1');
  });

  it('refuses a stale build: any source change after sb build', async () => {
    const dir = await builtApp();
    await writeFile(join(dir, 'app', 'greet.ts'), 'export const greet = (n: string) => `adiós ${n}`;');
    const { fetch, calls } = okFetch();
    await expectKey(deployApp({ cwd: dir, env: ENV, fetch }), 'cli.deploy.stale_build');
    expect(calls).toHaveLength(0);
  });

  it('refuses when there is no build', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sb-deploy-'));
    dirs.push(dir);
    await expectKey(deployApp({ cwd: dir, env: ENV, fetch: okFetch().fetch }), 'cli.deploy.no_build');
  });

  it('refuses a tampered bundle.json that points outside the build (no file exfiltration)', async () => {
    const dir = await builtApp();
    const file = join(dir, BUILD_DIR, 'bundle.json');
    const original = JSON.parse(await readFile(file, 'utf8')) as DeployBundle;
    const attempts: DeployBundle[] = [
      { ...original, modules: [{ name: 'index.js', path: '../../package.json', type: 'esm' }] },
      { ...original, modules: [{ name: 'index.js', path: '/etc/passwd', type: 'esm' }] },
      { ...original, modules: [{ name: 'index.js', path: 'modules/../../../app.json', type: 'esm' }] },
      { ...original, modules: [{ name: 'index.js', path: 'assets/index.html', type: 'esm' }] },
      { ...original, assets: { dir: 'assets', manifest: { '/../../app.json': { hash: '0'.repeat(32), size: 1 } } } },
      { ...original, assets: { dir: '..', manifest: { '/app.json': { hash: '0'.repeat(32), size: 1 } } } },
    ];
    const { fetch, calls } = okFetch();
    for (const bad of attempts) {
      await writeFile(file, JSON.stringify(bad));
      await expectKey(deployApp({ cwd: dir, env: ENV, fetch }), 'cli.deploy.unsafe_path');
    }
    expect(calls).toHaveLength(0);
  });

  it('never follows a symlink planted in the build, even when bundle.json itself is untouched', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'sb-outside-'));
    dirs.push(outside);
    await writeFile(join(outside, 'secret.txt'), 'TOP SECRET');
    const { fetch, calls } = okFetch();

    // a module file replaced by a symlink to a file outside the build
    const a = await builtApp();
    const mod = join(a, BUILD_DIR, 'modules', 'index.js');
    await rm(mod);
    await symlink(join(outside, 'secret.txt'), mod);
    await expectKey(deployApp({ cwd: a, env: ENV, fetch }), 'cli.deploy.unsafe_path');

    // the whole assets dir replaced by a symlink to a directory outside the build
    const b = await builtApp();
    const bundle = JSON.parse(await readFile(join(b, BUILD_DIR, 'bundle.json'), 'utf8')) as DeployBundle;
    await cp(join(b, BUILD_DIR, 'assets'), join(outside, 'assets'), { recursive: true });
    await rm(join(b, BUILD_DIR, 'assets'), { recursive: true });
    await symlink(join(outside, 'assets'), join(b, BUILD_DIR, 'assets'), 'dir');
    expect(bundle.assets).not.toBeNull();
    await expectKey(deployApp({ cwd: b, env: ENV, fetch }), 'cli.deploy.unsafe_path');
    await expectKey(deployApp({ cwd: b, env: {} }), 'cli.deploy.unsafe_path');
    expect(calls).toHaveLength(0);
  });

  it('readInside: a missing file is bad_bundle, a directory or an escape is unsafe_path', async () => {
    const dir = join(app, BUILD_DIR);
    await expectKey(readInside(dir, 'modules/nope.js'), 'cli.deploy.bad_bundle');
    await expectKey(readInside(dir, 'modules'), 'cli.deploy.unsafe_path');
    await expectKey(readInside(dir, '../package.json'), 'cli.deploy.unsafe_path');
    await expect(readInside(dir, 'modules/index.js')).resolves.toBeInstanceOf(Uint8Array);
  });

  it('validates the bundle shape (app slug goes in the URL)', () => {
    expect(() => parseBundle('nope')).toThrow(BundleError);
    expect(() => parseBundle(JSON.stringify({ app: '../admin', framework: 'x', main: 'index.js', modules: [{ name: 'index.js', path: 'modules/index.js', type: 'esm' }], assets: null, migrations: [] }))).toThrow(BundleError);
    expect(() => parseBundle(JSON.stringify({ app: 'ok', framework: 'x', main: 'other.js', modules: [{ name: 'index.js', path: 'modules/index.js', type: 'esm' }], assets: null, migrations: [] }))).toThrow(BundleError);
    expect(parseBundle(JSON.stringify({ app: 'ok', framework: 'x', main: 'index.js', modules: [{ name: 'index.js', path: 'modules/index.js', type: 'esm' }], assets: null, migrations: [] })).app).toBe('ok');
  });

  it('a rejection carries the API message, never the token', async () => {
    const { fetch } = fakeFetch(() => Response.json({ error: { message: `bad token ${TOKEN}` } }, { status: 401 }));
    const e = await expectKey(deployApp({ cwd: app, env: ENV, fetch }), 'cli.deploy.rejected');
    expect(e.params['status']).toBe(401);
    expect(e.translated('en')).not.toContain(TOKEN);
  });

  it('network errors and unreadable answers are clear errors without the token', async () => {
    const boom = fakeFetch(() => {
      throw new Error(`connect failed with ${TOKEN}`);
    });
    const e = await expectKey(deployApp({ cwd: app, env: ENV, fetch: boom.fetch }), 'cli.deploy.network');
    expect(e.translated('en')).not.toContain(TOKEN);
    await expectKey(deployApp({ cwd: app, env: ENV, fetch: fakeFetch(() => new Response('<html>')).fetch }), 'cli.deploy.bad_response');
    await expectKey(deployApp({ cwd: app, env: ENV, fetch: fakeFetch(() => Response.json({ data: { url: 1 } })).fetch }), 'cli.deploy.bad_response');
  });

  it('without any SoloBrand key (the app holds none) it only validates the build and sends nothing', async () => {
    const { fetch, calls } = okFetch();
    expect(await deployApp({ cwd: app, env: {}, fetch })).toEqual({ mode: 'validated', app: 'bookings', dir: BUILD_DIR });
    expect(await deployApp({ cwd: app, env: ENV, fetch, dryRun: true })).toEqual({ mode: 'validated', app: 'bookings', dir: BUILD_DIR });
    expect(calls).toHaveLength(0);
  });

  it('validation still refuses a stale build or an asset changed after the build', async () => {
    const dir = await builtApp();
    const bundle = JSON.parse(await readFile(join(dir, BUILD_DIR, 'bundle.json'), 'utf8')) as DeployBundle;
    const first = Object.keys(bundle.assets?.manifest ?? {})[0] ?? '';
    await writeFile(join(dir, BUILD_DIR, 'assets', first.slice(1)), 'tampered');
    await expectKey(deployApp({ cwd: dir, env: {} }), 'cli.deploy.bad_bundle');
    await writeFile(join(dir, 'app', 'greet.ts'), '// changed');
    await expectKey(deployApp({ cwd: dir, env: {} }), 'cli.deploy.stale_build');
  });

  it('the shape check refuses unknown keys, bad hashes, bad migrations and bad assetsConfig', () => {
    const good = { app: 'ok', framework: 'x', main: 'index.js', modules: [{ name: 'index.js', path: 'modules/index.js', type: 'esm' }], assets: null, migrations: [] };
    const variants: unknown[] = [
      { ...good, extra: 1 },
      { ...good, assets: { dir: 'assets', manifest: { '/a': { hash: 'XYZ', size: 1 } } } },
      { ...good, assets: { dir: 'assets', manifest: { a: { hash: '0'.repeat(32), size: 1 } } } },
      { ...good, assets: { dir: 'assets', manifest: { '/a': { hash: '0'.repeat(32), size: -1 } } } },
      { ...good, migrations: [{ name: 'm', sql: [1] }] },
      { ...good, assetsConfig: { not_found_handling: 'redirect' } },
      { ...good, modules: [...good.modules, ...good.modules] },
    ];
    for (const v of variants) expect(() => parseBundle(JSON.stringify(v))).toThrow(BundleError);
  });

  it('redact masks every occurrence', () => {
    expect(redact(`a ${TOKEN} b ${TOKEN}`, TOKEN)).toBe('a *** b ***');
    expect(redact('a', '')).toBe('a');
  });
});

describe('sb deploy command', () => {
  function ctx(cwd: string): { ctx: CommandContext; lines: string[] } {
    const lines: string[] = [];
    const push = (p: string) => (msg: string) => lines.push(`${p}:${msg}`);
    return { lines, ctx: { cwd, args: [], flags: {}, out: { info: push('info'), warn: push('warn'), error: push('error'), success: push('success') } } };
  }

  it('prints the version and URL', async () => {
    const { ctx: c, lines } = ctx(app);
    expect(await makeDeployCommand({ env: { ...ENV, LANG: 'en_US.UTF-8' }, fetch: okFetch().fetch }).run(c)).toBe(0);
    expect(lines.at(-1)).toMatch(/^success:.*42.*https:\/\/bookings\.solobrand\.app/);
  });

  it('--dry-run validates and says it did not upload', async () => {
    const { ctx: c, lines } = ctx(app);
    const { fetch, calls } = okFetch();
    expect(await makeDeployCommand({ env: { ...ENV, SB_LOCALE: 'en' }, fetch }).run({ ...c, flags: { 'dry-run': true } })).toBe(0);
    expect(calls).toHaveLength(0);
    expect(lines.at(-1)).toMatch(/^success:.*not uploaded/);
  });

  it('exits 1 and never prints the token', async () => {
    const { ctx: c, lines } = ctx(app);
    const { fetch } = fakeFetch(() => new Response(`denied for ${TOKEN}`, { status: 403 }));
    expect(await makeDeployCommand({ env: ENV, fetch }).run(c)).toBe(1);
    expect(lines.join('\n')).not.toContain(TOKEN);
    expect(lines.at(-1)).toMatch(/^error:/);
  });
});
