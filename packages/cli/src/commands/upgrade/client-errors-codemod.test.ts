/** The 0.1.29 codemod of @solobrand/cli: browser errors reach the app's logs (P24-139), and the combined 0.1.29 step. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const FIX = join(CLI, 'src/commands/upgrade/__fixtures__');
const TPL = join(CLI, '../../templates/app');
const read = (p: string): string => readFileSync(p, 'utf8');
const step = (module: string): CodemodStep => ({ package: '@solobrand/cli', version: '0.1.29', module, dir: CLI });

async function upgrade(files: Record<string, string>, module = './codemods/0.1.29-client-errors.mjs'): Promise<{ cwd: string; changed: readonly string[]; logs: string[] }> {
  const cwd = tempDir('sb-client-errors-');
  writeFiles(cwd, files);
  const logs: string[] = [];
  const r = await runCodemods({ cwd, steps: [step(module)], from: () => '0.1.28', to: '0.1.29', log: (m) => logs.push(m) });
  return { cwd, changed: r.changed, logs };
}

describe('codemod 0.1.29: browser errors reach the app’s logs', () => {
  it('the 0.1.28 bootstrap and main.tsx become exactly what sb new wrote up to 0.1.60 (0.1.61 adds zod-config, its own codemod); twice changes nothing', async () => {
    const r = await upgrade({ 'bootstrap/app.ts': read(join(FIX, 'bootstrap-0.1.28.ts.txt')), 'web/src/main.tsx': read(join(FIX, 'main-0.1.28.tsx.txt')) });
    expect([...r.changed].sort()).toEqual(['bootstrap/app.ts', 'web/src/main.tsx']);
    // What sb new wrote up to 0.1.41; the 0.1.42 codemod takes it on to today's template.
    expect(read(join(r.cwd, 'bootstrap/app.ts'))).toBe(read(join(FIX, 'bootstrap-app-0.1.41.ts.txt')));
    expect(read(join(r.cwd, 'web/src/main.tsx'))).toBe(read(join(FIX, 'main-0.1.60.tsx.txt')));
    const again = await upgrade({ 'bootstrap/app.ts': read(join(FIX, 'bootstrap-app-0.1.41.ts.txt')), 'web/src/main.tsx': read(join(FIX, 'main-0.1.60.tsx.txt')) });
    expect(again.changed).toEqual([]);
  });

  it('an app’s own providers list without AppServiceProvider, an existing http import, a main without applyTheme', async () => {
    const bootstrap = "import { createKernel } from '@solobrand/http';\nexport function providers(): ServiceProvider[] {\n  return [\n    new DatabaseServiceProvider(),\n    shopProvider()\n  ];\n}\n";
    const main = "import { createRoot } from 'react-dom/client';\nimport { App } from './App.js';\ncreateRoot(document.getElementById('root')!).render(<App />);\n";
    const r = await upgrade({ 'bootstrap/app.ts': bootstrap, 'web/src/main.tsx': main });
    const b = read(join(r.cwd, 'bootstrap/app.ts'));
    expect(b).toContain("import { createKernel, clientErrorsProvider } from '@solobrand/http';");
    expect(b).toContain('    shopProvider(),\n    clientErrorsProvider(),\n  ];');
    const m = read(join(r.cwd, 'web/src/main.tsx'));
    expect(m).toContain("import { installErrorReporting } from '@solobrand/react';");
    expect(m.indexOf('installErrorReporting();')).toBeLessThan(m.indexOf('createRoot(document'));
  });

  it('no place, or no files: left alone with a log line', async () => {
    const r = await upgrade({ 'bootstrap/app.ts': 'export const x = 1;\n', 'web/src/main.tsx': 'render();\n' });
    expect(r.changed).toEqual([]);
    expect(r.logs.join('\n')).toMatch(/by hand/);
    expect((await upgrade({ 'app.json': '{}' })).logs.join('\n')).toMatch(/not found/);
  });

  it('the 0.1.29 step of package.json runs both: the worker’s plugin tasks and the browser errors', async () => {
    const pkg = JSON.parse(read(join(CLI, 'package.json'))) as { solobrand: { codemods: Record<string, string> } };
    expect(pkg.solobrand.codemods['0.1.29']).toBe('./codemods/0.1.29.mjs');
    const r = await upgrade(
      { 'src/worker.ts': read(join(FIX, 'worker-0.1.28.ts.txt')), 'bootstrap/app.ts': read(join(FIX, 'bootstrap-0.1.28.ts.txt')), 'web/src/main.tsx': read(join(FIX, 'main-0.1.28.tsx.txt')) },
      './codemods/0.1.29.mjs',
    );
    expect([...r.changed].sort()).toEqual(['bootstrap/app.ts', 'src/worker.ts', 'web/src/main.tsx']);
    // The worker as the template stood before 0.2.0 (whose own codemod adds the actions purge).
    expect(read(join(r.cwd, 'src/worker.ts'))).toBe(read(join(FIX, 'worker-0.1.71.ts.txt')));
  });
});
