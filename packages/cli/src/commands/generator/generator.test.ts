import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generatorMessages, type CheckFinding } from '@solobrand/generator';
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../output/messages.js';
import { makeCtx, tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { findingText, generatorCommands, makeCheckCommand } from './index.js';

const spec = readFileSync(join(import.meta.dirname, '../../../../../golden/reservas.app.json'), 'utf8');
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

describe('sb generate / verify / guard / audit / fix', () => {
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

  it('guard: an edit outside a hueco is a finding with path:line (exit 1); fix puts it back keeping the huecos', async () => {
    const cwd = app();
    await cmd('generate').run(makeCtx(cwd));
    const file = join(cwd, 'app/policies/ServicioPolicy.ts');
    writeFileSync(file, readFileSync(file, 'utf8').replace('update: (user, row) => owns(user, row)', 'update: () => true'));
    const ctx = makeCtx(cwd);
    expect(await cmd('guard').run(ctx)).toBe(1);
    expect(ctx.text()).toMatch(/app\/policies\/ServicioPolicy\.ts:\d+ .*\[edited_outside_hueco\]/);
    expect(ctx.text()).toContain('sb fix');
    const fixCtx = makeCtx(cwd);
    expect(await cmd('fix').run(fixCtx)).toBe(0);
    expect(readFileSync(file, 'utf8')).toContain('update: (user, row) => owns(user, row)');
    expect(await cmd('guard').run(makeCtx(cwd))).toBe(0);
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
    changed.models['Nota'] = { fields: { texto: 'string|max:200' } };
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

  it('a check with injected findings prints them and reports them in --json data', async () => {
    const c = makeCheckCommand('audit', () => Promise.resolve([{ kind: 'hand_rolled_without_mark', path: 'a.ts', line: 1, message: 'm', messageKey: 'generator.spec_invalid', params: {} }]));
    const ctx = makeCtx(tempDir());
    expect(await c.run(ctx)).toBe(1);
    expect(ctx.out.collected['findings']).toEqual([{ kind: 'hand_rolled_without_mark', path: 'a.ts', line: 1, message: 'm' }]);
  });
});
