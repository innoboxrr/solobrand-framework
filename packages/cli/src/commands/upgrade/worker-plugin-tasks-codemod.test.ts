/** The 0.1.29 codemod of @solobrand/cli: src/worker.ts runs the active plugins' scheduled tasks (P24-127). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const FIX = join(CLI, 'src/commands/upgrade/__fixtures__');
// The template as it stood before 0.2.0 (whose own codemod adds the actions purge on top).
const TEMPLATE = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/worker-0.1.71.ts.txt'), 'utf8');
const OLD = readFileSync(join(FIX, 'worker-0.1.28.ts.txt'), 'utf8');
const OWN = readFileSync(join(FIX, 'worker-with-own-jobs-0.1.28.ts.txt'), 'utf8');
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.1.29', module: './codemods/0.1.29-worker-plugin-tasks.mjs', dir: CLI };
const PATH = 'src/worker.ts';

async function upgrade(worker: string | null): Promise<{ text: string | null; changed: readonly string[]; logs: string[] }> {
  const cwd = tempDir('sb-plugin-tasks-');
  writeFiles(cwd, worker === null ? { 'app.json': '{}' } : { [PATH]: worker });
  const logs: string[] = [];
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.1.28', to: '0.1.29', log: (m) => logs.push(m) });
  let text: string | null = null;
  try {
    text = readFileSync(join(cwd, PATH), 'utf8');
  } catch {
    text = null;
  }
  return { text, changed: r.changed, logs };
}

describe('codemod 0.1.29: the cron runs the plugins’ scheduled tasks', () => {
  it('the 0.1.28 template becomes exactly the template sb new writes now', async () => {
    expect(OLD).not.toContain('runPluginTasks');
    const r = await upgrade(OLD);
    expect(r.changed).toEqual([PATH]);
    expect(r.text).toBe(TEMPLATE);
  });

  it('a worker with the app’s own jobs keeps them and gains the job and imports; twice changes nothing', async () => {
    const r = await upgrade(OWN);
    expect(r.text).toContain('sendReminders(app).catch(() => 0)');
    expect(r.text).toContain("import { runPluginTasks } from '@solobrand/plugins';");
    expect(r.text).toContain("import { hostCurrencies, plugins } from '../app/plugins.generated.js';");
    expect(r.text).toMatch(/jobs\.push\(runPluginTasks\(app, plugins, controller, \{ dailyCron: PRUNE_CRON \}\)\);\n\s*ctx\.waitUntil/);
    const again = await upgrade(r.text);
    expect(again.changed).toEqual([]);
    expect(again.logs.join('\n')).toMatch(/already/);
  });

  it('an existing @solobrand/plugins import gains the name; a local `plugins` is not shadowed; no PRUNE_CRON, no dailyCron', async () => {
    const src =
      "import { definePlugins } from '@solobrand/plugins';\nconst plugins = 1;\nexport default {\n  scheduled(controller, env, ctx) {\n    const app = createApp(env);\n    const jobs = [];\n    ctx.waitUntil(Promise.all(jobs));\n  },\n};\n";
    const r = await upgrade(src);
    expect(r.text).toContain("import { definePlugins, runPluginTasks } from '@solobrand/plugins';");
    expect(r.text).toContain("import { plugins as appPlugins } from '../app/plugins.generated.js';");
    expect(r.text).toContain('jobs.push(runPluginTasks(app, appPlugins, controller));');
  });

  it('no place for the job, or no worker: left alone with a log line', async () => {
    const odd = await upgrade('export default { fetch() { return new Response(); } };\n');
    expect(odd.changed).toEqual([]);
    expect(odd.logs.join('\n')).toMatch(/by hand/);
    const none = await upgrade(null);
    expect(none.logs.join('\n')).toMatch(/not found/);
  });
});
