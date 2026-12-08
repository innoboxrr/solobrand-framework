/** sb huecos / sb edit (P24-121/122) on the golden app, through the real file system. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeCtx, tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { generatorCommands } from './index.js';

const spec = readFileSync(join(import.meta.dirname, '../../../../../golden/bookings.app.json'), 'utf8');
const cmd = (name: string) => {
  const c = generatorCommands.find((x) => x.name === name);
  if (!c) throw new Error(name);
  return c;
};

async function generated(): Promise<string> {
  const dir = tempDir();
  writeFiles(dir, { 'app.json': spec });
  expect(await cmd('generate').run(makeCtx(dir))).toBe(0);
  return dir;
}

describe('sb huecos / sb edit', { timeout: 120_000 }, () => {
  it('huecos lists huecos@1; edit applies a hueco body and an app file, guard stays clean', async () => {
    const cwd = await generated();
    const ctx = makeCtx(cwd);
    expect(await cmd('huecos').run(ctx)).toBe(0);
    expect(ctx.out.collected['contract']).toBe('huecos@1');
    const files = ctx.out.collected['files'] as { path: string; kind: string; huecos: { name: string }[] }[];
    const target = files.find((f) => f.kind === 'generated' && f.huecos.length > 0);
    if (target === undefined) throw new Error('no hueco in the golden app');
    const hueco = target.huecos[0]?.name ?? '';

    writeFileSync(join(cwd, 'edits.json'), JSON.stringify({ edits: [{ file: target.path, hueco, body: '    // edited by the chat' }, { file: 'app/services/notes.ts', contents: 'export const note = 1;\n' }] }));
    const dry = makeCtx(cwd, [], { from: 'edits.json', 'dry-run': true });
    expect(await cmd('edit').run(dry)).toBe(0);
    expect(readFileSync(join(cwd, target.path), 'utf8')).not.toContain('edited by the chat');

    const run = makeCtx(cwd, [], { from: 'edits.json' });
    expect(await cmd('edit').run(run)).toBe(0);
    expect(readFileSync(join(cwd, target.path), 'utf8')).toContain('    // edited by the chat');
    expect(readFileSync(join(cwd, 'app/services/notes.ts'), 'utf8')).toBe('export const note = 1;\n');
    expect(await cmd('guard').run(makeCtx(cwd))).toBe(0);

    // A whole generated file is refused, nothing written, exit 1 with the stable code.
    writeFileSync(join(cwd, 'bad.json'), JSON.stringify([{ file: target.path, contents: 'x' }]));
    const bad = makeCtx(cwd, [], { from: 'bad.json' });
    expect(await cmd('edit').run(bad)).toBe(1);
    expect((bad.out.collected['issues'] as { code: string }[]).map((i) => i.code)).toEqual(['skeleton_is_generated']);
    expect(readFileSync(join(cwd, target.path), 'utf8')).toContain('    // edited by the chat');
  });

  it('bad input is exit 2; no manifest is exit 1', async () => {
    const cwd = tempDir();
    writeFiles(cwd, { 'empty.json': '[]', 'nope.json': '{nope' });
    expect(await cmd('edit').run(makeCtx(cwd))).toBe(2);
    expect(await cmd('edit').run(makeCtx(cwd, [], { from: 'missing.json' }))).toBe(2);
    expect(await cmd('edit').run(makeCtx(cwd, [], { from: 'nope.json' }))).toBe(2);
    expect(await cmd('edit').run(makeCtx(cwd, [], { from: 'empty.json' }))).toBe(2);
    expect(await cmd('huecos').run(makeCtx(cwd))).toBe(1);
  });
});
