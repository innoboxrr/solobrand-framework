/**
 * P24-331, the way a person meets it: `sb new`, a plugin whose public action spends credits copied in,
 * `sb generate --plugins` — and the app compiles, passes the contract test it ships, and its owner turns
 * the spending on. The app's own tools run on it: tsc and vitest.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { generatorCommands } from '../generator/index.js';
import { makeNewCommand } from '../new/index.js';
import { makeCtx, writeFiles } from '../support/ctx.test-helper.js';

// A plugin with `public_credits` asks for the release that knows it: until this repo is on it, say it is.
vi.mock('../../../../generator/dist/manifest/version.js', async (original) => {
  const { GENERATOR_VERSION } = await original<{ GENERATOR_VERSION: string }>();
  return { GENERATOR_VERSION: GENERATOR_VERSION === '0.2.18' ? '0.2.19' : GENERATOR_VERSION };
});

const repo = resolve(import.meta.dirname, '../../../../..');
// Inside the repo, so that the app's imports resolve to its packages.
const home = join(repo, 'node_modules', '.cache', `sb-credits-e2e-${process.pid}`);
const ID = 'acme.commerce.finder';
const text = (id: string) => ({ es: id, en: id });

const ACTION = {
  label: { es: 'Buscar', en: 'Find' }, kind: 'read', risk: 'safe', undone_by: 'nothing', who: { public: true }, surfaces: ['ui'],
  route: 'POST /api/public/finder', middleware: ['limit:find'], input: { q: 'string|max:80' }, output: { ids: 'string|nullable', why: 'string' },
  credits: 'metered', services: ['ai.search'], public_credits: { daily: 50, per_run: 5 },
};
const PLUGIN = {
  [`plugins/${ID}/plugin.json`]: JSON.stringify({ id: ID, version: '1.0.0', name: text(ID), description: text(ID), publisher: 'acme', targets: { '*': '*' }, framework: '^0.2.19', services: ['ai.search'], limits: { find: [{ max: 10, perSeconds: 60 }] }, actions: { 'finder.find_things': ACTION } }),
  [`plugins/${ID}/app/index.ts`]: `import { defineAppPlugin, pluginAction } from '@solobrand/plugins';
import { pluginServices } from '@solobrand/plugins/services';

export default defineAppPlugin({
  actions: {
    'finder.find_things': pluginAction({
      paid: async (call, input) => {
        const r = await pluginServices(call.context.container, '${ID}').call<{ ids: string }>('ai.search', { query: input['q'] });
        return r.ok ? { ids: r.value.ids } : null;
      },
      handle: (call) => ({ ids: (call.paid?.data as { ids: string } | null)?.ids ?? null, why: call.paid?.status ?? '' }),
    }),
  },
});
`,
  // The app as it is served: its own kernel, with no SoloBrand behind it.
  'tests/finder.test.ts': `import { expect, it } from 'vitest';
import { makeApp, registerAndLogin } from './support.js';

it('off, on by whoever administers plugins, and never an error for the visitor', async () => {
  const t = await makeApp({ APP_MANAGERS: 'boss@example.com', APP_KEY: 'k'.repeat(48) });
  const find = async () => {
    const res = await t.anotherClient().request('/api/public/finder', { method: 'POST', json: { q: 'candles' } });
    return [res.status, ((await res.json()) as { data: { why: string } | null }).data?.why];
  };
  const spending = '/api/plugins/${ID}/public-credits';
  expect((await find())[0]).toBe(404);
  await registerAndLogin(t, 'boss@example.com');
  await t.db.execute("update users set email_verified_at = '2026-01-01T00:00:00.000Z'");
  expect((await t.request('/api/plugins/${ID}/activate', { method: 'POST', json: {} })).status).toBe(200);
  expect(await find()).toEqual([200, 'off']);
  expect((await t.anotherClient().request(spending)).status).toBe(401);
  expect((await t.request(spending + '/finder.find_things', { method: 'PUT', json: { active: true, daily: 51 } })).status).toBe(422);
  expect((await t.request(spending + '/finder.find_things', { method: 'PUT', json: { active: true, daily: 20 } })).status).toBe(200);
  expect(await find()).toEqual([200, 'unavailable']);
  expect(((await (await t.request(spending)).json()) as { data: unknown[] }).data).toMatchObject([{ active: true, daily: 20, spentToday: 0 }]);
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

describe('a plugin whose public action spends credits, in a new app', { timeout: 120_000 }, () => {
  it('compiles, passes the contract test it ships, and its owner turns it on', async () => {
    const cwd = await install('shop', PLUGIN);
    const [types, tests] = await Promise.all([tool('typescript/bin/tsc', ['--noEmit', '-p', cwd], cwd), contract(cwd, 'tests/finder.test.ts')]);
    expect(types.ok, types.out).toBe(true);
    expect(tests.ok, tests.out).toBe(true);
  });
});
