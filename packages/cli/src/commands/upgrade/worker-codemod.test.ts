/** The 0.1.18 codemod of @solobrand/cli: src/worker.ts gets the exchange-rates job (P24-136). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const MODULE = './codemods/0.1.18-worker-exchange-rates.mjs';
const fixture = (name: string): string => readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__', name), 'utf8');
// The template as 0.1.18 left it (unchanged until 0.1.29 added the plugins' tasks, codemod 0.1.29).
const TEMPLATE = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/worker-0.1.28.ts.txt'), 'utf8');
const COMPOSITION = "export const hostCurrencies = null;\n";

const step: CodemodStep = { package: '@solobrand/cli', version: '0.1.18', module: MODULE, dir: CLI };

async function upgrade(files: Record<string, string>): Promise<{ cwd: string; worker: string; changed: readonly string[] }> {
  const cwd = tempDir('sb-worker-');
  writeFiles(cwd, files);
  const r = await runCodemods({ cwd, steps: [step], from: () => '0.1.13', to: '0.1.18' });
  return { cwd, worker: readFileSync(join(cwd, 'src/worker.ts'), 'utf8'), changed: r.changed };
}

describe('codemod 0.1.18: src/worker.ts refreshes the exchange rates', () => {
  it('its template is the one sb new writes now', async () => {
    const m = (await import(join(CLI, MODULE))) as { workerSource(withHost: boolean): string };
    expect(m.workerSource(true)).toBe(TEMPLATE);
    expect(m.workerSource(false)).not.toContain('hostCurrencies');
  });

  it('a worker the template shipped, untouched, is replaced whole (hostCurrencies when the composition has it)', async () => {
    const plain = await upgrade({ 'src/worker.ts': fixture('worker-0.1.1.ts.txt') });
    expect(plain.worker).toContain('readAppCurrency(spec), null));');
    expect(plain.worker).not.toContain('plugins.generated');
    const withHost = await upgrade({ 'src/worker.ts': fixture('worker-0.1.15.ts.txt'), 'app/plugins.generated.ts': COMPOSITION });
    expect(withHost.worker).toBe(TEMPLATE);
  });

  it("a worker with the app's own jobs is patched, keeping them", async () => {
    const own = fixture('worker-with-own-jobs.ts.txt');
    const { worker } = await upgrade({ 'src/worker.ts': own, 'app/plugins.generated.ts': COMPOSITION });
    expect(worker).toContain('topUpDemoMedia(app)');
    expect(worker).toContain('claimUnownedLeads(');
    expect(worker).toContain("import { flushPlatformOutboxOf, readAppCurrency, refreshExchangeRatesOf } from '@solobrand/platform';");
    expect(worker).toContain("import { dbTokens, type Database } from '@solobrand/db';");
    expect(worker).toContain("import spec from '../app.json';");
    expect(worker).toContain("import { hostCurrencies } from '../app/plugins.generated.js';");
    expect(worker).toContain(
      '    if (controller.cron === PRUNE_CRON) {\n      jobs.push(pruneAuth(app));\n      jobs.push(refreshExchangeRatesOf(app, () => (app.has(dbTokens.database) ? app.make(dbTokens.database) : null), readAppCurrency(spec), hostCurrencies));\n    }',
    );
  });

  it('runs once and changes nothing the second time', async () => {
    const first = await upgrade({ 'src/worker.ts': fixture('worker-with-own-jobs.ts.txt') });
    const cwd = tempDir('sb-worker-');
    writeFiles(cwd, { 'src/worker.ts': first.worker });
    await runCodemods({ cwd, steps: [step], from: () => '0.1.13', to: '0.1.18' });
    expect(readFileSync(join(cwd, 'src/worker.ts'), 'utf8')).toBe(first.worker);
  });

  it('a worker it cannot patch is left alone, with UPGRADE-0.1.18.md saying what to add', async () => {
    const r = await upgrade({ 'src/worker.ts': fixture('worker-0.1.0.ts.txt') });
    expect(r.worker).toBe(fixture('worker-0.1.0.ts.txt'));
    expect(r.changed).toEqual(['UPGRADE-0.1.18.md']);
    expect(readFileSync(join(r.cwd, 'UPGRADE-0.1.18.md'), 'utf8')).toContain('jobs.push(refreshExchangeRatesOf(');
  });

  it('no src/worker.ts: nothing to do', async () => {
    const cwd = tempDir('sb-worker-');
    writeFiles(cwd, { 'package.json': '{}' });
    expect((await runCodemods({ cwd, steps: [step], from: () => '0.1.13', to: '0.1.18' })).changed).toEqual([]);
  });
});
