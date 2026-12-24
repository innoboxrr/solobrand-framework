/**
 * P24-323, the way a person meets it: `sb new`, a plugin like Payments copied in, `sb generate
 * --plugins` (what SoloBrand's marketplace runs) — and the app compiles, verifies and passes the
 * contract test it ships, with app.json untouched. The app's own tools run on it: tsc and vitest.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { generatorCommands, runVerifyPlugins } from '../generator/index.js';
import { makeNewCommand } from '../new/index.js';
import { makeCtx, writeFiles } from '../support/ctx.test-helper.js';

// A plugin with `actions_exempt` asks for the release that knows it: until this repo is on it, say it is.
vi.mock('../../../../generator/dist/manifest/version.js', async (original) => {
  const { GENERATOR_VERSION } = await original<{ GENERATOR_VERSION: string }>();
  return { GENERATOR_VERSION: GENERATOR_VERSION === '0.2.17' ? '0.2.18' : GENERATOR_VERSION };
});

const repo = resolve(import.meta.dirname, '../../../../..');
// Inside the repo, so that the app's imports resolve to its packages.
const home = join(repo, 'node_modules', '.cache', `sb-exempt-e2e-${process.pid}`);
const ID = 'acme.commerce.payments';
const HOOK = 'POST /api/public/payments/webhook/:gateway';
const text = (id: string) => ({ es: id, en: id });

const PLUGIN = {
  [`plugins/${ID}/plugin.json`]: JSON.stringify({ id: ID, version: '1.0.0', name: text(ID), description: text(ID), publisher: 'acme', targets: { '*': '*' }, framework: '^0.2.18', limits: { hooks: [{ max: 3, perSeconds: 3600 }] }, actions_exempt: { [HOOK]: 'The gateway calls it, not a person: an unsigned call is a 401.' } }),
  [`plugins/${ID}/app/index.ts`]: `import { AppError } from '@solobrand/core';
import { respond, type HttpContext } from '@solobrand/http';
import { defineAppPlugin } from '@solobrand/plugins';

async function webhook(ctx: HttpContext): Promise<Response> {
  if (ctx.request.headers.get('x-signature') !== 'good') throw new AppError('unauthenticated');
  return respond({ received: true });
}

export default defineAppPlugin({
  routes: (router) => {
    router.group({ prefix: '/api/public/payments', name: 'public.payments.' }, (r) => {
      r.post('/webhook/:gateway', webhook).name('webhook').middleware('limit:hooks');
    });
  },
});
`,
  // The app as it is served: its own kernel, and the plugin turned on from its administration.
  'tests/webhook.test.ts': `import { expect, it } from 'vitest';
import { makeApp, registerAndLogin } from './support.js';

it('the webhook: a 404 while the plugin is off, a 401 unsigned, a 200 signed, a 429 past its own limit', async () => {
  const t = await makeApp({ APP_MANAGERS: 'boss@example.com', APP_KEY: 'k'.repeat(48) });
  const call = async (headers: Record<string, string> = {}) => (await t.anotherClient().request('/api/public/payments/webhook/stripe', { method: 'POST', json: {}, headers })).status;
  const off = await call({ 'x-signature': 'good' });
  await registerAndLogin(t, 'boss@example.com');
  await t.db.execute("update users set email_verified_at = '2026-01-01T00:00:00.000Z'");
  expect((await t.request('/api/plugins/${ID}/activate', { method: 'POST', json: {} })).status).toBe(200);
  const good = { 'x-signature': 'good' };
  expect([off, await call(), await call(good), await call(good), await call(good)]).toEqual([404, 401, 200, 200, 429]);
});
`,
};

const sb = (name: string) => {
  const c = generatorCommands.find((x) => x.name === name);
  if (c === undefined) throw new Error(name);
  return c;
};
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST') && k !== 'NODE_ENV'));
async function tool(bin: string, args: string[], cwd: string): Promise<{ ok: boolean; out: string }> {
  try {
    const r = await promisify(execFile)(process.execPath, [join(repo, 'node_modules', bin), ...args], { cwd, env: { ...env, NO_COLOR: '1' }, maxBuffer: 32 * 1024 * 1024 });
    return { ok: true, out: r.stdout };
  } catch (e) {
    const r = e as { stdout?: string; stderr?: string };
    return { ok: false, out: `${r.stdout ?? ''}\n${r.stderr ?? String(e)}` };
  }
}
async function install(name: string, files: Record<string, string>): Promise<string> {
  mkdirSync(home, { recursive: true });
  expect(await makeNewCommand().run(makeCtx(home, [name]))).toBe(0);
  const cwd = join(home, name);
  writeFiles(cwd, files);
  const ctx = makeCtx(cwd, [], { plugins: true });
  expect(await sb('generate').run(ctx), ctx.text()).toBe(0);
  return cwd;
}
const contract = (cwd: string, ...more: string[]) => tool('vitest/vitest.mjs', ['run', '--root', cwd, 'tests/actions.contract.test.ts', ...more], cwd);

afterAll(() => rmSync(home, { recursive: true, force: true }));

describe('installing a plugin that brings its own webhook', { timeout: 240_000 }, () => {
  it('a new app compiles, verifies and serves it with app.json untouched', async () => {
    const cwd = await install('shop', PLUGIN);
    const appJson = readFileSync(join(cwd, 'app.json'), 'utf8');
    expect(appJson).not.toContain('webhook');
    expect(runVerifyPlugins(makeCtx(cwd, [], { plugins: true }), '0.2.18')).toBe(0);
    const [types, tests] = await Promise.all([tool('typescript/bin/tsc', ['-p', cwd, '--noEmit'], cwd), contract(cwd, 'tests/webhook.test.ts')]);
    expect(types.out.trim()).toBe('');
    expect(tests.ok, tests.out).toBe(true);
    expect(tests.out).toMatch(/Test Files\s+2 passed/);
    expect(readFileSync(join(cwd, 'app.json'), 'utf8')).toBe(appJson);

    // With its first model (`sb verify` judges an app that has one): the generated contract test, and --strict.
    const spec = JSON.parse(appJson) as { models: Record<string, unknown> };
    spec.models = { Note: { fields: { title: 'string' }, policy: { owner: 'user_id' } } };
    writeFileSync(join(cwd, 'app.json'), JSON.stringify(spec, null, 2));
    expect(await sb('generate').run(makeCtx(cwd))).toBe(0);
    const verified = makeCtx(cwd, [], { strict: true });
    expect(await sb('verify').run(verified), verified.text()).toBe(0);
    expect(verified.text()).toContain(HOOK);
    expect(await sb('guard').run(makeCtx(cwd, [], { strict: true }))).toBe(0);
    const again = await contract(cwd);
    expect(again.ok, again.out).toBe(true);
  });

  it('the contract test refuses the same webhook undeclared, and one that signs in', async () => {
    const manifest = JSON.parse(PLUGIN[`plugins/${ID}/plugin.json`] ?? '') as Record<string, unknown>;
    delete manifest['actions_exempt'];
    const undeclared = await contract(await install('undeclared', { ...PLUGIN, [`plugins/${ID}/plugin.json`]: JSON.stringify(manifest) }));
    expect(undeclared.ok).toBe(false);
    expect(undeclared.out).toContain(HOOK);
    const code = PLUGIN[`plugins/${ID}/app/index.ts`] ?? '';
    const signedIn = await contract(await install('signed-in', { ...PLUGIN, [`plugins/${ID}/app/index.ts`]: code.replace("name: 'public.payments.' }", "name: 'public.payments.', middleware: ['auth'] }") }));
    expect(signedIn.ok).toBe(false);
    expect(signedIn.out).toContain(HOOK);
  });
});
