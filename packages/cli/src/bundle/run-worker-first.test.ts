import { readFileSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { BUILD_DIR, DEFAULT_ASSETS_CONFIG, buildApp } from './build.js';
import { BundleError } from './messages.js';
import { parseJsonc, REQUIRED_RUN_WORKER_FIRST, rulesForFiles, runWorkerFirst } from './wrangler.js';

const template = fileURLToPath(new URL('../../../../templates/app/wrangler.jsonc', import.meta.url));

describe('run_worker_first in the deploy bundle', () => {
  it('keeps the SPA pages an e-mail links to out of the Worker (reset password, verify e-mail)', () => {
    expect(DEFAULT_ASSETS_CONFIG.run_worker_first).toContain('!/auth/reset-password');
    expect(DEFAULT_ASSETS_CONFIG.run_worker_first).toContain('!/auth/verify-email');
  });

  it('is the same list the template deploys with locally (wrangler.jsonc)', () => {
    const config = parseJsonc(readFileSync(template, 'utf8')) as { assets?: { run_worker_first?: string[] } };
    expect([...DEFAULT_ASSETS_CONFIG.run_worker_first]).toEqual(config.assets?.run_worker_first);
  });

  it('the template asks for a wrangler that accepts that list (4+; 3.x wants a boolean, FRAMEWORK-ISSUES #12)', () => {
    const pkg = JSON.parse(readFileSync(join(template, '..', 'package.json'), 'utf8')) as { devDependencies: Record<string, string> };
    const range = pkg.devDependencies['wrangler'] ?? '';
    expect(range).toMatch(/^\^(\d+)\./);
    expect(Number(/^\^(\d+)\./.exec(range)?.[1])).toBeGreaterThanOrEqual(4);
  });
});

describe('sb build takes run_worker_first from wrangler.jsonc (FRAMEWORK-ISSUES #11)', () => {
  const FIXTURE = fileURLToPath(new URL('./__fixtures__/app', import.meta.url));
  const dirs: string[] = [];
  afterEach(async () => {
    while (dirs.length > 0) await rm(dirs.pop() ?? '', { recursive: true, force: true });
  });
  async function appWith(wrangler: string | null): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'sb-rwf-'));
    dirs.push(dir);
    await cp(FIXTURE, dir, { recursive: true });
    await rm(join(dir, 'database'), { recursive: true, force: true });
    await rm(join(dir, 'web'), { recursive: true, force: true });
    if (wrangler !== null) await writeFile(join(dir, 'wrangler.jsonc'), wrangler);
    return dir;
  }
  const config = (routes: unknown) => `// app
{ "name": "x", "assets": { "directory": "web/dist", /* extra */ "run_worker_first": ${JSON.stringify(routes)}, }, }`;
  const required = [...DEFAULT_ASSETS_CONFIG.run_worker_first];

  it('an added route reaches bundle.json (and the bundle on disk)', async () => {
    const app = await appWith(config([...required, '/sitemap.xml', '/robots.txt']));
    const { bundle } = await buildApp({ cwd: app, web: async () => {} });
    expect(bundle.assetsConfig?.run_worker_first).toEqual([...required, '/sitemap.xml', '/robots.txt']);
    const onDisk = JSON.parse(await readFile(join(app, BUILD_DIR, 'bundle.json'), 'utf8')) as typeof bundle;
    expect(onDisk.assetsConfig?.run_worker_first).toContain('/sitemap.xml');
  }, 60_000);

  it('no wrangler.jsonc, or no run_worker_first in it: the framework list', async () => {
    expect(runWorkerFirst(null)).toEqual(required);
    expect(runWorkerFirst({ assets: { directory: 'web/dist' } })).toEqual(required);
    const { bundle } = await buildApp({ cwd: await appWith(null), web: async () => {} });
    expect(bundle.assetsConfig?.run_worker_first).toEqual(required);
  }, 60_000);

  it('a list that drops a required route, or is not a list of strings, stops the build', async () => {
    const dropped = await appWith(config(['/api/*', '/sitemap.xml']));
    const e = await buildApp({ cwd: dropped, web: async () => {} }).then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(BundleError);
    expect((e as BundleError).key).toBe('cli.build.run_worker_first_missing');
    expect(String((e as BundleError).params['missing'])).toContain('!/auth/reset-password');
    expect(() => runWorkerFirst({ assets: { run_worker_first: true } })).toThrow(expect.objectContaining({ key: 'cli.build.run_worker_first_invalid' }));
    expect(() => runWorkerFirst({ assets: { run_worker_first: ['/api/*', 3] } })).toThrow(expect.objectContaining({ key: 'cli.build.run_worker_first_invalid' }));
  });
});

describe('a run_worker_first with "/*" (P24-162: wrangler 4.169 rejects "/api/*" next to "/*" as redundant)', () => {
  const wide = ['/*', '!/auth/reset-password', '!/auth/verify-email'];

  it('"/*" covers "/api/*" and "/auth/*": the build accepts it as is', () => {
    expect(runWorkerFirst({ assets: { run_worker_first: wide } })).toEqual(wide);
    expect(runWorkerFirst({ assets: { run_worker_first: ['/a*', '/auth/*', '!/auth/reset-password', '!/auth/verify-email'] } })).toEqual([
      '/a*',
      '!/auth/reset-password',
      '!/auth/verify-email',
    ]);
  });

  it('drops the entries another one already covers, so wrangler and the deploy never see a redundant list', () => {
    expect(runWorkerFirst({ assets: { run_worker_first: ['/*', '/api/*', '/auth/*', '!/auth/reset-password', '!/auth/verify-email', '/sitemap.xml'] } })).toEqual(wide);
  });

  it('a pattern that only partly covers a required route is not enough, and the exclusions stay required', () => {
    expect(() => runWorkerFirst({ assets: { run_worker_first: ['/api/v1/*', '/auth/*', '!/auth/reset-password', '!/auth/verify-email'] } })).toThrow(
      expect.objectContaining({ key: 'cli.build.run_worker_first_missing' }),
    );
    expect(() => runWorkerFirst({ assets: { run_worker_first: ['/*'] } })).toThrow(expect.objectContaining({ key: 'cli.build.run_worker_first_missing' }));
  });

  it('the template has no entry another one covers', () => {
    const list = (parseJsonc(readFileSync(template, 'utf8')) as { assets: { run_worker_first: string[] } }).assets.run_worker_first;
    expect(runWorkerFirst({ assets: { run_worker_first: list } })).toEqual(list);
  });

  it('the files of this build: /assets/* to the Worker, and out of it each one that is there', () => {
    const files = { '/index.html': { size: 9 }, '/assets/a.js': { size: 1 }, '/assets/b.js': { size: 5 }, '/assets/c.css': { size: 3 }, [`/assets/${'x'.repeat(100)}.js`]: { size: 99 } };
    expect(rulesForFiles(REQUIRED_RUN_WORKER_FIRST, files)).toEqual([...REQUIRED_RUN_WORKER_FIRST, '/assets/*', '!/assets/b.js', '!/assets/c.css', '!/assets/a.js']);
    expect(rulesForFiles(['/api/*', '!/assets/*'], {})).toEqual(['/api/*', '/assets/*']);
    expect(rulesForFiles(['/*', '!/assets/*', '!/assets/fonts/*', '!/favicon.svg'], files, ['/assets/a.js'])).toEqual(['/*', '!/favicon.svg', '!/assets/a.js', '!/assets/b.js', '!/assets/c.css']);
    const many = Object.fromEntries(Array.from({ length: 150 }, (_v, n) => [`/assets/f${n}.js`, { size: n }]));
    const list = rulesForFiles(['/*', '!/favicon.svg'], many, ['/assets/f0.js']);
    expect(list).toHaveLength(100);
    expect(list).toContain('!/assets/f0.js');
    expect(list).toContain('!/assets/f149.js');
    expect(list).not.toContain('!/assets/f1.js');
  });
});
