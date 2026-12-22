import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GENERATOR_VERSION, generatorMessages, type CheckFinding } from '@solobrand/generator';
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../output/messages.js';
import { makeCtx, tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { findingText, generatorCommands, makeCheckCommand, makeGenerateCommand } from './index.js';

const spec = readFileSync(join(import.meta.dirname, '../../../../../golden/bookings.app.json'), 'utf8');
const cmd = (name: string) => {
  const c = generatorCommands.find((x) => x.name === name);
  if (!c) throw new Error(name);
  return c;
};

function app(files: Readonly<Record<string, string>> = { 'app.json': spec }): string {
  const dir = tempDir();
  writeFiles(dir, files);
  return dir;
}

afterEach(() => setLocale(undefined));

// Each test writes the whole golden app (≈120 files) to a temp dir and runs the generator over it a
// few times. Alone that is ~0.5 s a test, but under the full run on Windows (Defender scanning every new
// file, 8 workers) a single test was seen past 30 s. The limit is the disk, not a hang: give it room.
describe('sb generate / verify / guard / audit / fix', { timeout: 120_000 }, () => {
  it('generate writes from app.json, then every check is clean (exit 0)', async () => {
    const cwd = app();
    const ctx = makeCtx(cwd);
    expect(await cmd('generate').run(ctx)).toBe(0);
    expect(ctx.out.collected['written']).toContain('.solobrand/manifest.json');
    expect(readFileSync(join(cwd, 'app/routes/index.ts'), 'utf8')).toContain('@solobrand/generator');
    for (const c of ['verify', 'guard', 'audit', 'fix']) expect(await cmd(c).run(makeCtx(cwd))).toBe(0);
    const again = makeCtx(cwd);
    expect(await cmd('import').run(again)).toBe(0);
    expect(again.out.collected['written']).toEqual([]);
  });

  it('scopes: shows the default scopes and what it leaves alone; --write declares them and the app still generates (P26-22-F2)', async () => {
    const note = JSON.stringify({ app: 'demo', framework: `^${GENERATOR_VERSION}`, locales: ['es', 'en'], naming: 'en', auth: { sessions: true, api_tokens: false }, models: { Note: { fields: { title: 'string' }, policy: { owner: 'user_id' } }, Payment: { fields: { total: 'integer' }, policy: { owner: 'user_id' } } } }, null, 2);
    const cwd = app({ 'app.json': note });
    const look = makeCtx(cwd);
    expect(await cmd('scopes').run(look)).toBe(0);
    expect(look.out.collected).toMatchObject({ written: false });
    expect(look.out.collected['added']).toHaveLength(5);
    expect(look.out.collected['aside']).toHaveLength(5);
    expect(readFileSync(join(cwd, 'app.json'), 'utf8')).toBe(note);
    const write = makeCtx(cwd, [], { write: true });
    expect(await cmd('scopes').run(write)).toBe(0);
    expect((JSON.parse(readFileSync(join(cwd, 'app.json'), 'utf8')) as { auth: unknown }).auth).toEqual({ sessions: true, api_tokens: { scopes: ['notes:read', 'notes:write'] } });
    expect(await cmd('generate').run(makeCtx(cwd))).toBe(0);
    expect(readFileSync(join(cwd, 'app/actions.generated.ts'), 'utf8')).toContain("scope: 'notes:read'");
    const again = makeCtx(cwd, [], { write: true });
    expect(await cmd('scopes').run(again)).toBe(0);
    expect(again.out.collected).toMatchObject({ added: [], written: false });
    writeFileSync(join(cwd, 'app.json'), '{ nope');
    expect(await cmd('scopes').run(makeCtx(cwd))).toBe(1);
  });

  it('a model taken out of app.json: its files stay without a yes; --prune deletes them with a copy in .solobrand/orphans/ (P24-67)', async () => {
    const cwd = app();
    expect(await cmd('generate').run(makeCtx(cwd))).toBe(0);
    const parsed = JSON.parse(spec) as { models: Record<string, unknown> };
    delete parsed.models['Room'];
    (parsed.models['Location'] as { has_many?: string[] }).has_many = [];
    writeFileSync(join(cwd, 'app.json'), JSON.stringify(parsed, null, 2));
    // No terminal and no flag: only a warning, the file is still there.
    const asked: string[] = [];
    const no = makeCtx(cwd);
    expect(await makeGenerateCommand('generate', undefined, () => async (q) => (asked.push(q), false)).run(no)).toBe(0);
    const obsolete = no.out.collected['obsolete'] as string[];
    expect(obsolete.length).toBeGreaterThan(0);
    expect(asked).toHaveLength(1);
    expect(existsSync(join(cwd, obsolete[0] ?? ''))).toBe(true);
    // The «no» is remembered: the manifest no longer lists them, .solobrand/obsolete.json does.
    expect(JSON.parse(readFileSync(join(cwd, '.solobrand/obsolete.json'), 'utf8'))).toEqual(obsolete);
    // --prune: deleted, each copied first.
    const yes = makeCtx(cwd, [], { prune: true });
    expect(await makeGenerateCommand('generate', undefined, () => null).run(yes)).toBe(0);
    const pruned = yes.out.collected['pruned'] as string[];
    expect(pruned).toEqual(obsolete);
    for (const p of pruned) expect(existsSync(join(cwd, p))).toBe(false);
    expect(yes.text()).toContain('.solobrand/orphans/');
    const { readdirSync } = await import('node:fs');
    const runs = readdirSync(join(cwd, '.solobrand/orphans'));
    expect(runs.length).toBeGreaterThan(0);
    // Every deleted file has its copy in this run's folder (the generator keeps its hueco orphans there too).
    for (const p of pruned) expect(runs.some((r) => existsSync(join(cwd, '.solobrand/orphans', r, p)))).toBe(true);
    expect(existsSync(join(cwd, '.solobrand/obsolete.json'))).toBe(false);
    // The app is consistent afterwards.
    expect(await cmd('verify').run(makeCtx(cwd))).toBe(0);
  });

  it('--dry-run writes nothing', async () => {
    const cwd = app();
    const ctx = makeCtx(cwd, [], { 'dry-run': true });
    expect(await cmd('generate').run(ctx)).toBe(0);
    expect((ctx.out.collected['written'] as string[]).length).toBeGreaterThan(0);
    expect(await cmd('verify').run(makeCtx(cwd))).toBe(1);
  });

  it('an invalid app.json: findings with path, exit 1, nothing written', async () => {
    const cwd = app({ 'app.json': '{ "app": "Bad Name", "models": {} }' });
    const ctx = makeCtx(cwd);
    expect(await cmd('generate').run(ctx)).toBe(1);
    expect(ctx.text()).toContain('app.json');
    expect((ctx.out.collected['findings'] as unknown[]).length).toBeGreaterThan(0);
    expect(await cmd('verify').run(makeCtx(cwd))).toBe(1);
  });

  it('an advisory (what the check could not judge) is printed as a warning and never fails the command', async () => {
    const advisory: CheckFinding = { kind: 'schema_unverifiable', path: 'database/migrations/x.ts', line: 7, message: 'm', messageKey: 'generator.finding.schema_unverifiable', params: { count: 3 }, advisory: true };
    const real: CheckFinding = { kind: 'spanish_identifier', path: 'database/migrations/y.ts', message: 'n', messageKey: 'generator.finding.spanish_identifier', params: { table: 't', identifier: 'fecha', word: 'fecha' } };
    const only = makeCtx(app());
    expect(await makeCheckCommand('verify', async () => [advisory]).run(only)).toBe(0);
    expect(only.text()).toContain('! database/migrations/x.ts:7');
    expect(only.out.collected['findings']).toEqual([{ kind: 'schema_unverifiable', path: 'database/migrations/x.ts', line: 7, message: 'm', advisory: true }]);
    const both = makeCtx(app());
    expect(await makeCheckCommand('verify', async () => [advisory, real]).run(both)).toBe(1);
    expect(both.text()).toContain('verify`: 1 finding(s)');
  });

  it('guard: an edit outside a hueco is a finding with path:line (exit 1); fix puts it back keeping the huecos', async () => {
    const cwd = app();
    await cmd('generate').run(makeCtx(cwd));
    const file = join(cwd, 'app/policies/ServicePolicy.ts');
    writeFileSync(file, readFileSync(file, 'utf8').replace('update: (user, row) => owns(user, row)', 'update: () => true'));
    const ctx = makeCtx(cwd);
    expect(await cmd('guard').run(ctx)).toBe(1);
    expect(ctx.text()).toMatch(/app\/policies\/ServicePolicy\.ts:\d+ .*\[edited_outside_hueco\]/);
    expect(ctx.text()).toContain('sb fix');
    const fixCtx = makeCtx(cwd);
    expect(await cmd('fix').run(fixCtx)).toBe(0);
    expect(readFileSync(file, 'utf8')).toContain('update: (user, row) => owns(user, row)');
    expect(await cmd('guard').run(makeCtx(cwd))).toBe(0);
  });

  it('SEC-019: a folder linked outside the app stops generate with a clear message (exit 1), nothing written there', async () => {
    const cwd = app();
    const outside = tempDir();
    mkdirSync(join(cwd, 'app'), { recursive: true });
    symlinkSync(outside, join(cwd, 'app/models'), 'junction');
    const ctx = makeCtx(cwd);
    expect(await cmd('generate').run(ctx)).toBe(1);
    expect(ctx.text()).toContain('outside the app');
    expect(existsSync(join(outside, 'Booking.ts'))).toBe(false);
  });

  it('AUD-41: a skeleton edited by hand stops generate (exit 1, nothing written); --force keeps the whole file in orphans', async () => {
    const cwd = app();
    await cmd('generate').run(makeCtx(cwd));
    const file = join(cwd, 'app/policies/ServicePolicy.ts');
    const edited = readFileSync(file, 'utf8').replace('update: (user, row) => owns(user, row)', 'update: () => true');
    writeFileSync(file, edited);
    const changed = JSON.parse(spec) as { models: Record<string, unknown> };
    changed.models['Note'] = { fields: { text: 'string|max:200' } };
    writeFiles(cwd, { 'app.json': JSON.stringify(changed) });
    const ctx = makeCtx(cwd);
    expect(await cmd('generate').run(ctx)).toBe(1);
    expect(ctx.text()).toMatch(/app\/policies\/ServicePolicy\.ts .*\[edited_outside_hueco\]/);
    expect(ctx.text()).toContain('--force');
    expect(readFileSync(file, 'utf8')).toBe(edited);
    expect(existsSync(join(cwd, 'app/models/Note.ts'))).toBe(false);
    const forced = makeCtx(cwd, [], { force: true });
    expect(await cmd('generate').run(forced)).toBe(0);
    expect(readFileSync(join(cwd, '.solobrand/orphans/app/policies/ServicePolicy.ts/__file__.txt'), 'utf8')).toContain('update: () => true');
    expect(readFileSync(file, 'utf8')).toContain('update: (user, row) => owns(user, row)');
    expect(existsSync(join(cwd, 'app/models/Note.ts'))).toBe(true);
  });

  // AUD-45: the same app reached through a UNC path (`\\localhost\D$\…`, like `\\wsl$\…` or a share).
  // Needs Windows and the drive's admin share, and SMB to localhost takes ~90 s for the golden app, so it
  // runs only with SOLOBRAND_TEST_UNC=1 (it passed on 2026-11-28); the pure path logic is always covered
  // by the generator's engine tests.
  const uncOf = (dir: string): string | null => {
    const m = /^([A-Za-z]):\\(.*)$/.exec(dir);
    if (process.platform !== 'win32' || m === null) return null;
    const unc = `\\\\localhost\\${m[1] ?? ''}$\\${m[2] ?? ''}`;
    return existsSync(unc) ? unc : null;
  };
  it.runIf(process.env['SOLOBRAND_TEST_UNC'] === '1' && uncOf(tempDir()) !== null)('AUD-45: generate, verify, guard and fix work from a UNC working directory', { timeout: 600_000 }, async () => {
    const cwd = uncOf(app()) ?? '';
    expect(await cmd('generate').run(makeCtx(cwd))).toBe(0);
    expect(existsSync(`${cwd}\\app\\models\\Booking.ts`)).toBe(true);
    for (const c of ['verify', 'guard', 'audit', 'fix']) expect(await cmd(c).run(makeCtx(cwd)), c).toBe(0);
  });

  it('fix cannot fix an invalid app.json: exit 1', async () => {
    const cwd = app({ 'app.json': 'not json' });
    expect(await cmd('fix').run(makeCtx(cwd))).toBe(1);
  });

  it('audit: a hand-written route without // @a-mano is a finding; with the mark it is not', async () => {
    const cwd = app();
    await cmd('generate').run(makeCtx(cwd));
    writeFiles(cwd, { 'app/routes/extra.ts': 'export const x = 1;\n' });
    const ctx = makeCtx(cwd);
    expect(await cmd('audit').run(ctx)).toBe(1);
    expect(ctx.text()).toContain('app/routes/extra.ts');
    writeFiles(cwd, { 'app/routes/extra.ts': '// @a-mano\nexport const x = 1;\n' });
    expect(await cmd('audit').run(makeCtx(cwd))).toBe(0);
  });

  it('verify after app.json changed: stale (exit 1)', async () => {
    const cwd = app();
    await cmd('generate').run(makeCtx(cwd));
    const changed = JSON.parse(spec) as { models: Record<string, unknown> };
    changed.models['Note'] = { fields: { text: 'string|max:200' } };
    writeFiles(cwd, { 'app.json': JSON.stringify(changed) });
    const ctx = makeCtx(cwd);
    expect(await cmd('verify').run(ctx)).toBe(1);
    expect(ctx.text()).toContain('sb generate');
  });

  it('findings render in the terminal language', () => {
    const key = Object.keys(generatorMessages.en)[0] as keyof typeof generatorMessages.en;
    const f: CheckFinding = { kind: 'stale', path: 'app.json', message: 'english', messageKey: key, params: { count: 2 } };
    expect(findingText(f)).toBe('app.json  english  [stale]');
    setLocale('es');
    expect(findingText(f)).toContain(generatorMessages.es[key].slice(0, 5));
    expect(findingText({ kind: 'missing_file', path: 'x', line: 3, message: 'm' })).toBe('x:3  m  [missing_file]');
  });

  it('--strict (SoloBrand’s verifier): a check that could not run fails; data carries the framework version', async () => {
    const unchecked: CheckFinding = { kind: 'semantic_unchecked', path: 'app', message: 'no typescript', messageKey: 'generator.finding.semantic_unchecked', params: {}, advisory: true };
    const lax = makeCtx(app());
    expect(await makeCheckCommand('verify', async () => [unchecked]).run(lax)).toBe(0);
    expect(lax.out.collected['framework']).toBe(GENERATOR_VERSION);
    const strict = makeCtx(app(), [], { strict: true });
    expect(await makeCheckCommand('verify', async () => [unchecked]).run(strict)).toBe(1);
  });

  it('sb adopt --edited: guard is clean after; a protected path is refused (exit 1); no argument is a usage error', async () => {
    const cwd = app();
    await cmd('generate').run(makeCtx(cwd));
    const file = join(cwd, 'app/policies/ServicePolicy.ts');
    writeFileSync(file, readFileSync(file, 'utf8').replace('update: (user, row) => owns(user, row)', 'update: (user, row) => owns(user, row) && row.id !== 0'));
    expect(await cmd('guard').run(makeCtx(cwd))).toBe(1);
    const ctx = makeCtx(cwd, [], { edited: true });
    expect(await cmd('adopt').run(ctx)).toBe(0);
    expect(ctx.text()).toContain('app/policies/ServicePolicy.ts');
    expect(existsSync(join(cwd, '.solobrand/base/app/policies/ServicePolicy.ts'))).toBe(true);
    expect(await cmd('guard').run(makeCtx(cwd))).toBe(0);
    expect(await cmd('adopt').run(makeCtx(cwd, ['src/worker.ts']))).toBe(1);
    expect(await cmd('adopt').run(makeCtx(cwd))).toBe(1);
  });

  it('a check with injected findings prints them and reports them in --json data', async () => {
    const c = makeCheckCommand('audit', () => Promise.resolve([{ kind: 'hand_rolled_without_mark', path: 'a.ts', line: 1, message: 'm', messageKey: 'generator.spec_invalid', params: {} }]));
    const ctx = makeCtx(tempDir());
    expect(await c.run(ctx)).toBe(1);
    expect(ctx.out.collected['findings']).toEqual([{ kind: 'hand_rolled_without_mark', path: 'a.ts', line: 1, message: 'm' }]);
  });
});
