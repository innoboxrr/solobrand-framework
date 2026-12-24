/** P24-323: `sb verify` and a plugin's own `actions_exempt`. */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { AppSpec, Manifest } from '../contracts.js';
import { MANIFEST_PATH } from '../contracts.js';
import { memoryFileSystem } from '../engine/fs.js';
import { composeAppPlugins, generate } from '../engine/index.js';
import { parseManifest } from '../manifest/manifest.js';
import { verify } from './checks.js';
import { actionsBaselineFor } from './semantic.js';

// A plugin with `actions_exempt` asks for the release that knows it: until this repo is on it, say it is.
vi.mock('../manifest/version.js', async (original) => {
  const { GENERATOR_VERSION } = await original<typeof import('../manifest/version.js')>();
  return { GENERATOR_VERSION: GENERATOR_VERSION === '0.2.17' ? '0.2.18' : GENERATOR_VERSION };
});

const template = (path: string): string => readFileSync(new URL(`../../../../templates/app/${path}`, import.meta.url), 'utf8');
const spec = JSON.parse(readFileSync(new URL('../../fixtures/bookings.app.json', import.meta.url), 'utf8')) as AppSpec;
const HOOK = 'POST /api/public/payments/webhook/:gateway';
const WHY = 'The gateway calls it, not a person: each one checks its signature.';
const ID = 'acme.commerce.payments';
const manifestOf = (id: string, exempt?: Record<string, string>, limits: readonly string[] = []): string =>
  JSON.stringify({ id, version: '1.0.0', name: { es: id, en: id }, description: { es: id, en: id }, publisher: 'acme', targets: { '*': '*' }, framework: '^0.2.18', ...(exempt === undefined ? {} : { actions_exempt: exempt }), ...(limits.length === 0 ? {} : { limits: Object.fromEntries(limits.map((l) => [l, [{ max: 60, perSeconds: 60 }]])) }) });
const entry = (routes: string): string => `import { defineAppPlugin } from '@solobrand/plugins';\nimport { screenAction } from '@solobrand/actions';\nexport default defineAppPlugin({\n  routes: (router) => {\n    ${routes}\n  },\n});\n`;
const GROUPED = "router.group({ prefix: '/api/public/payments', name: 'public.payments.' }, (r) => {\n      r.post('/webhook/:gateway', webhook).name('webhook').bodyLimit(65536);\n    });";
const FLAT = "router.post('/api/public/payments/webhook/:gateway', webhook);";

async function app(files: Record<string, string>, appSpec: AppSpec = spec) {
  const fs = memoryFileSystem();
  fs.files.set('app.json', JSON.stringify(appSpec));
  fs.files.set('app/kernel.ts', template('app/kernel.ts'));
  fs.files.set('src/worker.ts', template('src/worker.ts'));
  await generate(appSpec, fs, { root: '' });
  for (const [path, text] of Object.entries(files)) fs.files.set(path, text);
  await composeAppPlugins(appSpec, fs, { root: '' });
  const judge = async (strict: boolean) => (await verify(fs, '', { strict })).map((f) => [f.path, f.messageKey.replace('generator.finding.', ''), f.advisory === true ? 'advisory' : 'error']);
  return { fs, judge };
}
const payments = (routes: string, exempt: Record<string, string> | undefined = { [HOOK]: WHY }) => ({ [`plugins/${ID}/plugin.json`]: manifestOf(ID, exempt), [`plugins/${ID}/app/index.ts`]: entry(routes) });
const limited = (routes: string) => ({ ...payments(routes), [`plugins/${ID}/plugin.json`]: manifestOf(ID, { [HOOK]: WHY }, ['hooks']) });
const JSON_PATH = `plugins/${ID}/plugin.json`;
const CODE_PATH = `plugins/${ID}/app/index.ts`;

describe('sb verify and a plugin\'s actions_exempt', () => {
  it('its webhook passes --strict without app.json, and every verify lists it with its reason', async () => {
    const { fs, judge } = await app(payments(GROUPED));
    for (const strict of [true, false]) expect(await judge(strict)).toEqual([[JSON_PATH, 'plugin_exempt', 'advisory']]);
    expect((await verify(fs, '', { strict: true }))[0]?.message).toContain(WHY);
    expect(fs.files.get('app.json')).not.toContain('actions_exempt');
    // `sb upgrade` does not put it in the baseline either.
    expect(await actionsBaselineFor(fs, '', spec, parseManifest(fs.files.get(MANIFEST_PATH) ?? null) as Manifest)).toEqual({ routes: [], dynamic: [] });
    // Without the declaration, the lock holds.
    expect(await (await app({ [JSON_PATH]: manifestOf(ID), [CODE_PATH]: entry(GROUPED) })).judge(true)).toEqual([[CODE_PATH, 'write_route_not_action', 'error']]);
  });

  it('an app that already did the step by hand still passes', async () => {
    expect(await (await app(payments(GROUPED), { ...spec, actions_exempt: { [HOOK]: 'done by hand before' } })).judge(true)).toEqual([[JSON_PATH, 'plugin_exempt', 'advisory']]);
  });

  it.each([
    ['a group that signs in', `router.group({ middleware: ['auth'] }, (r) => {\n      r.post('/api/public/payments/webhook/:gateway', webhook);\n    });`],
    ['a group for buyers', `router.group({ prefix: '/api/public/payments', middleware: ['buyer'] }, (r) => { r.post('/webhook/:gateway', webhook); });`],
    ['its own middleware', `${FLAT.slice(0, -1)}.middleware('auth');`],
    ['middleware added later', `const hook = ${FLAT} hook.middleware('auth');`],
    ['options it cannot read', `router.group(options, (r) => { r.post('/api/public/payments/webhook/:gateway', webhook); });`],
    ['options spread in', `router.group({ ...options }, (r) => { r.post('/api/public/payments/webhook/:gateway', webhook); });`],
    ['a helper mounted elsewhere', `const helper = (r) => { r.post('/api/public/payments/webhook/:gateway', webhook); }; router.group({ middleware: ['auth'] }, helper);`],
    ['a second registration that signs in', `${FLAT} router.group({ middleware: ['auth'] }, (r) => { r.post('/api/public/payments/webhook/:gateway', webhook); });`],
  ])('refuses, with and without --strict, %s', async (_name, routes) => {
    // An app with buyers: `buyer` is there to be asked for.
    const { judge } = await app({ ...payments(routes), 'bootstrap/providers.ts': 'export const providers = [buyersProvider({})];\n' });
    for (const strict of [true, false]) expect(await judge(strict)).toEqual([[JSON_PATH, 'plugin_exempt_guarded', 'error']]);
  });

  it('it may run its own declared limits, on the route or on its group', async () => {
    for (const routes of [`${FLAT.slice(0, -1)}.middleware('limit:hooks');`, `router.group({ prefix: '/api/public/payments', middleware: ['limit:hooks'] }, (r) => { r.post('/webhook/:gateway', webhook); });`]) {
      const { judge } = await app(limited(routes));
      for (const strict of [true, false]) expect(await judge(strict), routes).toEqual([[JSON_PATH, 'plugin_exempt', 'advisory']]);
    }
  });

  it.each([
    ['a session beside its limit', `${FLAT.slice(0, -1)}.middleware('limit:hooks', 'auth');`],
    ['a session in a second call', `${FLAT.slice(0, -1)}.middleware('limit:hooks').middleware('auth:session');`],
    ['a session on the group', `router.group({ middleware: ['limit:hooks', 'auth'] }, (r) => { r.post('/api/public/payments/webhook/:gateway', webhook); });`],
    ['middleware of the app', `${FLAT.slice(0, -1)}.middleware('json-only');`],
    ['a limiter of the app', `${FLAT.slice(0, -1)}.throttle('login');`],
    ['names nobody can read', `${FLAT.slice(0, -1)}.middleware(...names);`],
  ])('with a declared limit, any other middleware is still refused: %s', async (_name, routes) => {
    const { judge } = await app({ ...limited(routes), 'app/http/middleware/index.ts': "export const appMiddleware = { 'json-only': x };\nexport const limiters = { login: y };\n" });
    for (const strict of [true, false]) expect(await judge(strict)).toEqual([[JSON_PATH, 'plugin_exempt_guarded', 'error']]);
  });

  it('a limit it does not declare, or that names another plugin, does not even generate', async () => {
    for (const name of ['limit:other', 'limit:acme.commerce.other/hooks']) await expect(app(limited(`${FLAT.slice(0, -1)}.middleware('${name}');`)), name).rejects.toThrow(/does not declare \(limits\)/);
  });

  it('refuses an exemption with no route, a computed one, and an action\'s', async () => {
    expect(await (await app(payments("router.get('/api/public/payments/methods', methods);"))).judge(false)).toEqual([[JSON_PATH, 'plugin_exempt_stale', 'error']]);
    expect(await (await app(payments('router.post(HOOK, webhook);'))).judge(true)).toEqual([[CODE_PATH, 'write_route_dynamic', 'error'], [JSON_PATH, 'plugin_exempt_stale', 'error']]);
    expect(await (await app(payments("router.post('/api/public/payments/webhook/:gateway', screenAction(webhook));"))).judge(true)).toEqual([[JSON_PATH, 'plugin_exempt_is_action', 'error']]);
  });

  it('exempts nothing outside the plugin: the same route in the app, or in another plugin, stays locked', async () => {
    const other = 'acme.commerce.other';
    const { judge } = await app({
      ...payments(GROUPED),
      [`plugins/${other}/plugin.json`]: manifestOf(other),
      [`plugins/${other}/app/index.ts`]: entry(FLAT),
      'app/hooks/index.ts': `import type { Router } from '@solobrand/http';\nexport function hooks(router: Router): void {\n  ${FLAT}\n}\n`,
    });
    expect(await judge(true)).toEqual([
      ['app/hooks/index.ts', 'write_route_not_action', 'error'],
      [`plugins/${other}/app/index.ts`, 'write_route_not_action', 'error'],
      [JSON_PATH, 'plugin_exempt', 'advisory'],
    ]);
    // Declaring another's route is refused before anything is read or written.
    await expect(app(payments(GROUPED, { 'POST /api/public/other/webhook': WHY }))).rejects.toThrow(/cannot exempt POST \/api\/public\/other\/webhook/);
  });

  it('a plugin that slips a foreign exemption in after generating fails verify', async () => {
    const { fs } = await app(payments(GROUPED));
    fs.files.set(JSON_PATH, manifestOf(ID, { [HOOK]: WHY, 'POST /api/team/members': WHY }));
    await expect(verify(fs, '', { strict: true })).rejects.toThrow(/cannot exempt POST \/api\/team\/members/);
  });
});
