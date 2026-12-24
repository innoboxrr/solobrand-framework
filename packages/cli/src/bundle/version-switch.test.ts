/**
 * P24-310, reproduced: two versions of one app built by `sb build` and served by Cloudflare's own
 * runtime (Miniflare: the router, the assets worker, the app's worker). While a version is being
 * published, a page of one asks the other for its files. Before this, the answer was `index.html`
 * with a 200 and the page stayed blank.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { staticHeaders, staticHeadersFile } from '@solobrand/http';
import { buildApp, type DeployBundle } from './index.js';

const repo = resolve(import.meta.dirname, '../../../..');
// Inside the repo, so that the app's imports resolve to its packages.
const home = join(repo, 'node_modules', '.cache', `sb-switch-${process.pid}`);
/** sb-app-9's list: every page goes to the Worker, and the built files were left out of it. */
const APP9 = ['/*', '!/assets/*', '!/favicon.svg', '!/auth/reset-password', '!/auth/verify-email'];

interface Version {
  readonly dir: string;
  readonly bundle: DeployBundle;
  /** The page's own script and its stylesheet, from its HTML. */
  readonly files: readonly string[];
  readonly html: string;
}
async function version(name: string, text: string, rules: readonly string[] | null): Promise<Version> {
  const cwd = join(home, name);
  const put = (path: string, body: string): void => {
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    writeFileSync(join(cwd, path), body);
  };
  put('app.json', '{"app":"switch"}');
  put('package.json', '{"name":"switch","version":"1.0.0","type":"module"}');
  if (rules !== null) put('wrangler.jsonc', JSON.stringify({ assets: { directory: 'web/dist', run_worker_first: rules } }));
  put('src/worker.ts', `import { createApplication } from '@solobrand/core';
import { createKernel, respond } from '@solobrand/http';
export default {
  async fetch(request: Request, env: Record<string, unknown>, ctx: ExecutionContext) {
    const app = createApplication({ env });
    const assets = env['ASSETS'] as { fetch(r: Request): Promise<Response> };
    const res = await createKernel({ app, routes: (r) => { r.get('/api/version', () => respond('${text}')); r.get('/:page', (c) => assets.fetch(c.request)); } }).fetch(request, env, ctx);
    const marked = new Response(res.body, res);
    marked.headers.set('x-worker', '1');
    return marked;
  },
};
`);
  put('web/index.html', '<!doctype html><html lang="es"><head><meta charset="UTF-8" /><title>x</title></head><body><div id="root"></div><script type="module" src="/main.ts"></script></body></html>');
  put('web/main.ts', `import './main.css';\n(document.getElementById('root') as HTMLElement).innerHTML = '<main>${text}</main>';\n`);
  put('web/main.css', `main { color: ${text === 'uno' ? 'red' : 'blue'} }\n`);
  put('web/public/_headers', staticHeadersFile());
  put('web/public/assets/logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
  put('web/public/assets/help.html', '<p>help</p>');
  const { dir, bundle } = await buildApp({ cwd });
  const html = readFileSync(join(dir, 'assets/index.html'), 'utf8');
  return { dir, bundle, html, files: [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1] ?? '').filter((f) => !f.endsWith('sb-recover.js')) };
}

const running: Miniflare[] = [];
/** A version as Cloudflare serves it; `rules`: another list than the bundle's. */
function serve(v: Version, rules: readonly string[] = v.bundle.assetsConfig?.run_worker_first ?? []): Miniflare {
  const mf = new Miniflare({
    modules: v.bundle.modules.map((m) => ({ type: 'ESModule' as const, path: join(v.dir, m.path) })).sort((a) => (a.path.endsWith(v.bundle.main) ? -1 : 1)),
    modulesRoot: join(v.dir, 'modules'),
    compatibilityDate: '2026-03-01',
    assets: {
      directory: join(v.dir, 'assets'),
      binding: 'ASSETS',
      routerConfig: { has_user_worker: true, static_routing: { user_worker: rules.filter((r) => !r.startsWith('!')), asset_worker: rules.filter((r) => r.startsWith('!')).map((r) => r.slice(1)) } },
      assetConfig: { not_found_handling: v.bundle.assetsConfig?.not_found_handling ?? 'none', headers: { version: 2, rules: { '/*': { set: Object.fromEntries(staticHeaders()) } } }, compatibility_date: '2026-03-01' },
    },
  });
  running.push(mf);
  return mf;
}
const ask = async (mf: Miniflare, path: string, headers: Record<string, string> = { 'Sec-Fetch-Mode': 'cors' }): Promise<[number, string]> => {
  const r = await mf.dispatchFetch(`https://app.test${path}`, { headers });
  await r.arrayBuffer();
  return [r.status, (r.headers.get('Content-Type') ?? '').split(';')[0] ?? ''];
};

const throughWorker = async (mf: Miniflare, path: string): Promise<boolean> => {
  const r = await mf.dispatchFetch(`https://app.test${path}`, { headers: { 'Sec-Fetch-Mode': 'cors' } });
  await r.arrayBuffer();
  return r.headers.has('x-worker');
};

describe('from one version to the next', { timeout: 120_000 }, () => {
  let one: Version;
  let two: Version;
  beforeAll(async () => {
    [one, two] = await Promise.all([version('one', 'uno', APP9), version('two', 'dos', APP9)]);
  }, 120_000);
  afterAll(async () => {
    await Promise.all(running.map((mf) => mf.dispose()));
    rmSync(home, { recursive: true, force: true });
  });

  it('the cause: served as before, a file of the other version is the page itself, with a 200', async () => {
    expect(one.files).toHaveLength(2);
    expect(two.files).not.toEqual(one.files);
    const before = serve(two, APP9);
    for (const file of one.files) expect(await ask(before, file)).toEqual([200, 'text/html']);
  });

  it('now it is a 404, whichever of the two is asked, and each serves its own files', async () => {
    const [a, b] = [serve(one), serve(two)];
    for (const [mf, own, other] of [[a, one, two], [b, two, one]] as const) {
      for (const file of other.files) expect((await ask(mf, file))[0], file).toBe(404);
      expect(await Promise.all(own.files.map((f) => ask(mf, f)))).toEqual(own.files.map((f) => [200, f.endsWith('.css') ? 'text/css' : 'text/javascript']));
      // The pages are still pages, and the API the API.
      expect(await ask(mf, '/nosotros')).toEqual([200, 'text/html']);
      expect(await ask(mf, '/auth/reset-password')).toEqual([200, 'text/html']);
      expect((await ask(mf, '/api/version'))[0]).toBe(200);
    }
  });

  it('an app that never wrote a list: the same', async () => {
    const plain = await version('plain', 'tres', null);
    const mf = serve(plain);
    // A browser that says what it is loading, and one that does not.
    for (const headers of [{ 'Sec-Fetch-Mode': 'cors' }, { 'Sec-Fetch-Mode': 'no-cors' }, {}]) expect((await ask(mf, one.files[0] ?? '', headers))[0]).toBe(404);
    for (const file of plain.files) expect(await throughWorker(mf, file), file).toBe(false);
  });

  it('a file that is there costs no call to the Worker', async () => {
    const mf = serve(one);
    for (const file of [...one.files, '/assets/sb-recover.js', '/assets/logo.svg']) expect(await throughWorker(mf, file), file).toBe(false);
    expect(await throughWorker(mf, two.files[0] ?? '')).toBe(true);
  });

  it('through the Worker or not, a file has the same headers', async () => {
    const all = Object.keys(one.bundle.assets?.manifest ?? {}).filter((f) => f.startsWith('/assets/'));
    for (const ext of ['js', 'css', 'svg', 'html']) expect(all.some((f) => f.endsWith(`.${ext}`)), ext).toBe(true);
    const [direct, worker] = [serve(one, APP9), serve(one, ['/*'])];
    const headersOf = async (mf: Miniflare, file: string, etag?: string): Promise<Record<string, string>> => {
      const r = await mf.dispatchFetch(`https://app.test${file}`, { redirect: 'manual', headers: { 'Sec-Fetch-Mode': 'cors', ...(etag === undefined ? {} : { 'If-None-Match': etag }) } });
      await r.arrayBuffer();
      return { status: String(r.status), ...Object.fromEntries([...r.headers].filter(([k]) => !['x-worker', 'date', 'transfer-encoding', 'content-length', 'cf-ray'].includes(k))) };
    };
    for (const file of all) {
      const plain = await headersOf(direct, file);
      expect(plain['content-security-policy'], file).toBeDefined();
      expect(await headersOf(worker, file), file).toEqual(plain);
      if (plain['etag'] !== undefined) expect(await headersOf(worker, file, plain['etag']), `${file} 304`).toEqual(await headersOf(direct, file, plain['etag']));
      expect(await throughWorker(worker, file)).toBe(true);
    }
  });

  it('both pages start with the script that loads them again, a file both versions have', async () => {
    for (const v of [one, two]) {
      expect(/<(script|link)[^>]*>/.exec(v.html)?.[0]).toBe('<script src="/assets/sb-recover.js">');
      expect(v.bundle.assets?.manifest['/assets/sb-recover.js']).toBeDefined();
      expect(await ask(serve(v), '/assets/sb-recover.js')).toEqual([200, 'text/javascript']);
    }
  });
});
