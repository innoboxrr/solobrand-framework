/**
 * P24-325, the way a person meets it: a `sb new` app and plugins like sb-app-9's, which name `cart`,
 * `public-form` and `discount-code`, limits only that store's kernel has. The generator and
 * `sb verify --plugins` refuse them; were one to get through, the app serves and only it is off;
 * and with their own `limits` they work with nothing added to the app.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { generatorCommands, runVerifyPlugins } from '../generator/index.js';
import { makeNewCommand } from '../new/index.js';
import { makeCtx, writeFiles } from '../support/ctx.test-helper.js';

// A plugin with `limits` asks for the release that knows them: until this repo is on it, say it is.
vi.mock('../../../../generator/dist/manifest/version.js', async (original) => {
  const { GENERATOR_VERSION } = await original<{ GENERATOR_VERSION: string }>();
  return { GENERATOR_VERSION: GENERATOR_VERSION === '0.2.17' ? '0.2.18' : GENERATOR_VERSION };
});

const repo = resolve(import.meta.dirname, '../../../../..');
// Inside the repo, so that the app's imports resolve to its packages.
const home = join(repo, 'node_modules', '.cache', `sb-middleware-e2e-${process.pid}`);
const text = (id: string) => ({ es: id, en: id });
/** Name → the limit sb-app-9's kernel gives it (its first window cut to 2, to reach it here). */
const NAMES = ['cart', 'public-form', 'discount-code'] as const;
const idOf = (name: string): string => `acme.shop.${name}`;

function plugins(own: boolean): Record<string, string> {
  return Object.fromEntries(
    NAMES.flatMap((name) => {
      const id = idOf(name);
      const used = own ? `limit:${name}` : name;
      return [
        [`plugins/${id}/plugin.json`, JSON.stringify({ id, version: '1.0.0', name: text(id), description: text(id), publisher: 'acme', targets: { '*': '*' }, framework: '^0.2.18', ...(own ? { limits: { [name]: [{ max: 2, perSeconds: 3600 }] } } : {}) })],
        [`plugins/${id}/app/index.ts`, `import { respond } from '@solobrand/http';\nimport { defineAppPlugin } from '@solobrand/plugins';\n\nexport default defineAppPlugin({\n  routes: (router) => {\n    router.group({ prefix: '/api/public/${name}', middleware: ['${used}'] }, (r) => {\n      r.get('/', () => respond({ ok: true }));\n    });\n  },\n  scheduled: [{ name: 'tick', every: 'every_5_minutes', run: () => undefined }],\n});\n`],
      ] as [string, string][];
    }),
  );
}

/** The app as it is served: its own kernel, and every plugin's switch on. `expected`: what three calls answer. */
const served = (expected: string): string => `import { expect, it } from 'vitest';
import { runPluginTasks } from '@solobrand/plugins';
import { plugins } from '../app/plugins.generated.js';
import { createApp } from '../bootstrap/app.js';
import { makeApp, registerAndLogin } from './support.js';

it('the app serves', async () => {
  const t = await makeApp({ APP_MANAGERS: 'boss@example.com', APP_KEY: 'k'.repeat(48) });
  for (const id of ${JSON.stringify(NAMES.map(idOf))}) await t.db.execute("insert into _plugin_states (plugin_id, version, active, settings) values (?, '1.0.0', 1, '{}')", [id]);
  expect((await t.request('/api/health')).status).toBe(200);
  for (const name of ${JSON.stringify(NAMES)}) {
    const got: number[] = [];
    for (let i = 0; i < 3; i++) got.push((await t.request('/api/public/' + name)).status);
    expect([name, got]).toEqual([name, ${expected}]);
  }
  // The cron, as src/worker.ts runs it: an app of its own.
  const cron = await runPluginTasks(createApp(t.app.env), plugins, { cron: '*/5 * * * *', scheduledTime: 0 });
  expect([cron.ran.length, cron.inactive.length, cron.failed.length]).toEqual(${expected.includes('404') ? '[0, 3, 0]' : '[3, 0, 0]'});
  await registerAndLogin(t, 'boss@example.com');
  await t.db.execute("update users set email_verified_at = '2026-01-01T00:00:00.000Z'");
  const turned = await t.request('/api/plugins/${idOf('cart')}/activate', { method: 'POST', json: {} });
  expect(turned.status).toBe(${expected.includes('404') ? 409 : 200});
});
`;

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST') && k !== 'NODE_ENV'));
async function tool(bin: string, args: string[], cwd: string): Promise<{ ok: boolean; out: string }> {
  try {
    const r = await promisify(execFile)(process.execPath, [join(repo, 'node_modules', bin), ...args], { cwd, env: { ...env, NO_COLOR: '1' }, maxBuffer: 32 * 1024 * 1024 });
    return { ok: true, out: r.stdout + r.stderr };
  } catch (e) {
    const r = e as { stdout?: string; stderr?: string };
    return { ok: false, out: `${r.stdout ?? ''}\n${r.stderr ?? String(e)}` };
  }
}
async function newApp(name: string, files: Record<string, string>): Promise<string> {
  mkdirSync(home, { recursive: true });
  expect(await makeNewCommand().run(makeCtx(home, [name]))).toBe(0);
  const cwd = join(home, name);
  writeFiles(cwd, files);
  return cwd;
}
const generate = generatorCommands.find((c) => c.name === 'generate');
async function compose(cwd: string): Promise<void> {
  const ctx = makeCtx(cwd, [], { plugins: true });
  expect(await generate?.run(ctx), ctx.text()).toBe(0);
}
const verifyPlugins = (cwd: string): { code: number; out: string } => {
  const ctx = makeCtx(cwd, [], { plugins: true });
  return { code: runVerifyPlugins(ctx, '0.2.18'), out: ctx.text() };
};

afterAll(() => rmSync(home, { recursive: true, force: true }));

describe('plugins that need a limit, in a new app', { timeout: 240_000 }, () => {
  it('asking the app for it: refused by the generator and the verifier; if it gets through, only they are off', async () => {
    const cwd = await newApp('lacks', { ...plugins(false), 'tests/served.test.ts': served('[404, 404, 404]') });
    const composition = join(cwd, 'app/plugins.generated.ts');
    const before = readFileSync(composition, 'utf8');
    const refused = await generate?.run(makeCtx(cwd, [], { plugins: true })).then(() => '', (e: Error) => e.message);
    const verified = verifyPlugins(cwd);
    expect(verified.code).toBe(1);
    for (const name of NAMES) {
      expect(refused).toMatch(new RegExp(`plugins/${idOf(name)}/app/index\\.ts:6 .*middleware ${name},`));
      expect(verified.out).toMatch(new RegExp(`${idOf(name)} \\[middleware\\] .*index\\.ts:6 .*${name}`));
    }
    expect(readFileSync(composition, 'utf8')).toBe(before);

    // They are installed in an app that has the three, as sb-app-9 does; then it loses them.
    const kernel = join(cwd, 'app/kernel.ts');
    const own = readFileSync(kernel, 'utf8');
    const has = own.replace('    ...appMiddleware,\n', `    ...appMiddleware,\n${NAMES.map((n) => `    '${n}': async (_ctx, next) => next(),\n`).join('')}`);
    expect(has).not.toBe(own);
    writeFileSync(kernel, has);
    expect(verifyPlugins(cwd).code).toBe(0);
    await compose(cwd);
    expect(readFileSync(composition, 'utf8')).toContain("import('./kernel.js')");
    const types = await tool('typescript/bin/tsc', ['-p', cwd, '--noEmit'], cwd);
    expect(types.out.trim()).toBe('');
    writeFileSync(kernel, own);
    const ran = await tool('vitest/vitest.mjs', ['run', '--root', cwd, 'tests/served.test.ts'], cwd);
    expect(ran.ok, ran.out).toBe(true);
    expect(ran.out).toContain('plugins.not_started');
  });

  it('bringing it: it installs, compiles and limits, with nothing added to the app', async () => {
    const cwd = await newApp('brings', { ...plugins(true), 'tests/served.test.ts': served('[200, 200, 429]') });
    await compose(cwd);
    // It asks the app for nothing: its composition does not carry the kernel.
    expect(readFileSync(join(cwd, 'app/plugins.generated.ts'), 'utf8')).not.toContain('kernel');
    const verified = verifyPlugins(cwd);
    expect(verified.code, verified.out).toBe(0);
    const [types, ran] = await Promise.all([tool('typescript/bin/tsc', ['-p', cwd, '--noEmit'], cwd), tool('vitest/vitest.mjs', ['run', '--root', cwd, 'tests/served.test.ts', 'tests/actions.contract.test.ts'], cwd)]);
    expect(types.out.trim()).toBe('');
    expect(ran.ok, ran.out).toBe(true);
  });
});
