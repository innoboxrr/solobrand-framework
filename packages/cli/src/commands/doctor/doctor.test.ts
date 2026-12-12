import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generatorCommands } from '../generator/index.js';
import { makeCtx, tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { ignores, makeDoctorCommand, runChecks, wranglerVars } from './index.js';

const spec = readFileSync(join(import.meta.dirname, '../../../../../golden/bookings.app.json'), 'utf8');
const deps = { nodeVersion: '22.1.0', env: { SOLOBRAND_DEPLOY_TOKEN: 't' }, resolve: () => '/bin/wrangler' };

function app(extra: Readonly<Record<string, string>> = {}): string {
  const cwd = tempDir();
  writeFiles(cwd, {
    'package.json': JSON.stringify({ dependencies: { '@solobrand/core': '1.0.0', '@solobrand/db': '1.0.0' } }),
    'node_modules/@solobrand/core/package.json': '{"version":"1.0.0"}',
    'node_modules/@solobrand/db/package.json': '{"version":"1.0.0"}',
    'wrangler.jsonc': '{ "vars": { "APP_URL": "http://localhost" } }',
    '.gitignore': 'node_modules/\n.dev.vars\n',
    '.dev.vars': 'APP_KEY=x',
    ...extra,
  });
  return cwd;
}

const status = async (cwd: string, d = deps) => Object.fromEntries((await runChecks(makeCtx(cwd), d)).map((c) => [c.id, c.status]));

describe('sb doctor', () => {
  it('a healthy app: exit 0', async () => {
    const cwd = app({ 'app.json': spec });
    await generatorCommands[0]?.run(makeCtx(cwd));
    const ctx = makeCtx(cwd);
    expect(await makeDoctorCommand(deps).run(ctx)).toBe(0);
    expect((ctx.out.collected['checks'] as { status: string }[]).every((c) => c.status === 'ok')).toBe(true);
  });

  it('old node, mixed versions, uninstalled packages fail', async () => {
    expect((await status(app(), { ...deps, nodeVersion: '18.19.0' }))['node']).toBe('fail');
    expect((await status(app(), { ...deps, nodeVersion: '20.19.0' }))['node']).toBe('fail');
    expect((await status(app({ 'node_modules/@solobrand/db/package.json': '{"version":"0.9.0"}' })))['versions']).toBe('fail');
    expect((await status(app({ 'node_modules/@solobrand/db/package.json': '{}' })))['versions']).toBe('fail');
    const none = tempDir();
    writeFiles(none, { 'package.json': '{}' });
    expect((await status(none))['versions']).toBe('warn');
  });

  it('security: .dev.vars not git-ignored fails; a secret-looking var in wrangler.jsonc fails', async () => {
    expect((await status(app({ '.gitignore': 'node_modules/\n' })))['secrets.dev_vars']).toBe('fail');
    expect((await status(app({ '.gitignore': '' })))['secrets.dev_vars']).toBe('fail');
    const leaked = app({ 'wrangler.jsonc': '{ /* c */ "vars": { "APP_URL": "x", // a comment\n "STRIPE_SECRET": "sk_live", "APP_KEY": "k" } }' });
    const ctx = makeCtx(leaked);
    expect(await makeDoctorCommand(deps).run(ctx)).toBe(1);
    expect(ctx.text()).toContain('STRIPE_SECRET, APP_KEY');
    expect(ctx.text()).not.toContain('sk_live');
  });

  it('app.json and manifest: invalid spec, no manifest, stale manifest', async () => {
    expect((await status(app({ 'app.json': '{}' })))['app.json']).toBe('fail');
    expect((await status(app({ 'app.json': spec })))['manifest']).toBe('fail');
    const cwd = app({ 'app.json': spec });
    await generatorCommands[0]?.run(makeCtx(cwd));
    const changed = JSON.parse(spec) as { models: Record<string, unknown> };
    changed.models['Note'] = { fields: { text: 'string|max:200' } };
    writeFiles(cwd, { 'app.json': JSON.stringify(changed) });
    const s = await status(cwd);
    expect(s['app.json']).toBe('ok');
    expect(s['manifest']).toBe('fail');
  });

  it('warnings do not fail: no wrangler, no app.json (no token is not even a warning, P24-177)', async () => {
    const cwd = app();
    const ctx = makeCtx(cwd);
    expect(await makeDoctorCommand({ nodeVersion: '22.0.0', env: {}, resolve: () => null }).run(ctx)).toBe(0);
    expect(ctx.out.messages.filter((m) => m.level === 'warn')).toHaveLength(2);
  });

  it('no package.json: one failing check', async () => {
    const ctx = makeCtx(tempDir());
    expect(await makeDoctorCommand(deps).run(ctx)).toBe(1);
  });

  it('helpers', () => {
    expect(wranglerVars('{}')).toEqual([]);
    expect(wranglerVars('{"vars":{"A":"1","B":"https://x"}}')).toEqual(['A', 'B']);
    expect(ignores('/.dev.vars\n', '.dev.vars')).toBe(true);
    expect(ignores('.dev.vars*\n', '.dev.vars')).toBe(true);
    expect(ignores('.dev\n', '.dev.vars')).toBe(false);
  });
});

describe('sb doctor: the deploy token (P24-177)', () => {
  it('says nothing when SOLOBRAND_DEPLOY_TOKEN is not set: a SoloBrand app deploys with a push', async () => {
    expect((await status(app(), { ...deps, env: {} }))['deploy_token']).toBeUndefined();
    expect((await status(app()))['deploy_token']).toBe('ok');
  });
});
