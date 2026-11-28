/** The frontend pieces through the real engine: registered, written, huecos kept on regenerate, guard sees edits. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { guard } from '../../checks/checks.js';
import type { AppSpec } from '../../contracts.js';
import { memoryFileSystem } from '../../engine/fs.js';
import { generate } from '../../engine/generate.js';
import { registeredPieces } from '../registry.js';
import { frontendPieces } from './index.js';

const here = dirname(fileURLToPath(import.meta.url));
const spec = JSON.parse(readFileSync(join(here, '../../../fixtures/reservas.app.json'), 'utf8')) as AppSpec;
const LIST = 'web/src/modules/reservas/ListReservaPage.tsx';

describe('frontend pieces in the engine', () => {
  it('are registered', async () => {
    const names = (await registeredPieces()).map((p) => p.name);
    for (const p of frontendPieces) expect(names).toContain(p.name);
  });

  it('generate, keep a JSX hueco on regenerate, and let guard tell inside from outside', async () => {
    const fs = memoryFileSystem({ 'app.json': JSON.stringify(spec) });
    const first = await generate(spec, fs, { root: '' });
    expect(first.written).toContain(LIST);
    expect(first.written).toContain('web/src/modules/index.ts');
    expect(await guard(fs, '')).toEqual([]);

    const custom = "          <Button variant=\"secondary\" onClick={() => window.print()}>{t('web.crud.actions')}</Button>";
    const original = (await fs.read(LIST)) ?? '';
    await fs.write(LIST, original.replace('          {/* @hueco list.actions */}\n', `          {/* @hueco list.actions */}\n${custom}\n`));
    expect(await guard(fs, '')).toEqual([]);
    await generate(spec, fs, { root: '' });
    expect(await fs.read(LIST)).toContain(custom);

    await fs.write(LIST, ((await fs.read(LIST)) ?? '').replace("{t('web.reservas.title')}", 'Reservas'));
    expect(await guard(fs, '')).toEqual([expect.objectContaining({ kind: 'edited_outside_hueco', path: LIST })]);
  });
});
