/** The 0.1.26 codemod of @solobrand/cli: useFailure shows the server message and clear 403/409 texts (P24-157). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const template = (path: string): string => readFileSync(join(CLI, '../../templates/app', path), 'utf8');
const fixture = (name: string): string => readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__', name), 'utf8');
const SUPPORT = 'web/src/modules/support.ts';
const ES = 'web/src/modules/i18n.es.json';
const EN = 'web/src/modules/i18n.en.json';
/** What sb new 0.1.25 wrote. */
const OLD = { [SUPPORT]: fixture('support-0.1.25.ts.txt'), [ES]: fixture('i18n.es-0.1.25.json.txt'), [EN]: fixture('i18n.en-0.1.25.json.txt') };

const S0126: CodemodStep = { package: '@solobrand/cli', version: '0.1.26', module: './codemods/0.1.26-support-failure.mjs', dir: CLI };

async function upgrade(files: Record<string, string>): Promise<{ cwd: string; changed: readonly string[]; logs: string[] }> {
  const cwd = tempDir('sb-support-failure-');
  writeFiles(cwd, files);
  const logs: string[] = [];
  const r = await runCodemods({ cwd, steps: [S0126], from: () => '0.1.25', to: '0.1.26', log: (m) => logs.push(m) });
  return { cwd, changed: r.changed, logs };
}
const read = (cwd: string, path: string): string => readFileSync(join(cwd, path), 'utf8');

describe('codemod 0.1.26: useFailure reads 403/409 clearly and shows the server message', () => {
  it('the 0.1.25 support.ts read 403 and 409 as «No se pudo completar»', () => {
    expect(OLD[SUPPORT]).toContain("return isApiError(e) && e.status === 404 ? t('web.crud.not_found') : t('web.crud.error');");
    expect(template(SUPPORT)).toContain('export function failureText(');
  });

  it('an app with no model (sb new 0.1.25) ends with exactly the files sb new writes now', async () => {
    const r = await upgrade(OLD);
    expect([...r.changed].sort()).toEqual([EN, ES, SUPPORT].sort());
    for (const path of [SUPPORT, ES, EN]) expect(read(r.cwd, path), path).toBe(template(path));
  });

  it('runs once: on its own output it changes nothing', async () => {
    const r = await upgrade({ [SUPPORT]: template(SUPPORT), [ES]: template(ES), [EN]: template(EN) });
    expect(r.changed).toEqual([]);
  });

  it('a useFailure edited by hand is left alone, and the app’s own words in a catalog stay', async () => {
    const edited = OLD[SUPPORT].replace("t('web.crud.error');", "'Oops';");
    const own = OLD[ES].replace('"Elige…"', '"Selecciona…"');
    const r = await upgrade({ [SUPPORT]: edited, [ES]: own });
    expect(read(r.cwd, SUPPORT)).toBe(edited);
    expect(r.logs.join('\n')).toContain('edited by hand');
    const es = JSON.parse(read(r.cwd, ES)) as Record<string, string>;
    expect(es['web.crud.choose']).toBe('Selecciona…');
    expect(es['web.crud.forbidden']).toBe('No tienes permiso para hacer esto.');
  });

  it('files sb generate owns (in the manifest) are left to it', async () => {
    const manifest = JSON.stringify({ version: 1, framework: '0.1.25', spec: 'x', files: { [SUPPORT]: { kind: 'generated' }, [ES]: { kind: 'generated' }, [EN]: { kind: 'generated' } } });
    const r = await upgrade({ ...OLD, '.solobrand/manifest.json': manifest });
    expect(r.changed).toEqual([]);
  });
});
