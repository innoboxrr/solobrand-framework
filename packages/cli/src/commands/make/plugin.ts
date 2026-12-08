/**
 * `sb make:plugin <publisher.app.module>` and `sb make:theme <publisher.app.name>`: the folder of a
 * plugin@1 / theme@1 (docs/es/plugins.md), its manifest targeting THIS app, and the layers as
 * empty entries. The first plugin also wires `pluginMigrations` into database/index.ts. Then
 * `sb generate` writes the composition.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { GENERATOR_VERSION } from '@solobrand/generator';
import type { Command, CommandContext } from '../../index.js';
import { setData } from '../../output/index.js';
import { t } from '../../output/messages.js';
import { wire, type Wiring } from './index.js';

const PLUGIN_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*){2,}$/;

async function readJson(file: string): Promise<Record<string, unknown> | null> {
  try {
    const v = JSON.parse(await readFile(file, 'utf8')) as unknown;
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** `^major.minor` of a version, `*` without one. */
function caret(version: unknown): string {
  const m = typeof version === 'string' ? /^(\d+)\.(\d+)\./.exec(version) : null;
  return m ? `^${m[1]}.${m[2]}` : '*';
}

function title(module: string): string {
  return module.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

export function pluginFiles(kind: 'plugin' | 'theme', id: string, app: string, appVersion: unknown): Record<string, string> {
  const module = id.slice(id.lastIndexOf('.') + 1);
  const prefix = module.replace(/-/g, '_');
  const name = title(module);
  const dir = kind === 'plugin' ? `plugins/${id}` : `themes/${id}`;
  const manifest: Record<string, unknown> = {
    $schema: `https://solobrand.ai/schemas/${kind}@1.json`,
    id,
    version: '0.1.0',
    name: { es: name, en: name },
    description: { es: `${name}.`, en: `${name}.` },
    publisher: id.slice(0, id.indexOf('.')),
    targets: { [app]: caret(appVersion) },
    framework: caret(GENERATOR_VERSION),
  };
  if (kind === 'theme') {
    return {
      [`${dir}/theme.json`]: `${JSON.stringify(manifest, null, 2)}\n`,
      [`${dir}/web/index.tsx`]: `/** What this theme adds to the site (its templates, sections, tokens). The app decides the shape. */\nexport default {};\n`,
    };
  }
  Object.assign(manifest, { requires: {}, permissions: [`${module}.view`, `${module}.manage`], settings: {}, services: [], events: { emits: [], listens: [] } });
  return {
    [`${dir}/plugin.json`]: `${JSON.stringify(manifest, null, 2)}\n`,
    [`${dir}/app/index.ts`]:
      `import { defineAppPlugin } from '@solobrand/plugins';\nimport { respond } from '@solobrand/http';\n\n` +
      `/** Its routes are mounted behind \`plugin:${id}\`: while it is inactive they answer 404. */\n` +
      `export default defineAppPlugin({\n  routes: (router) => {\n    router.get('/api/${module}', () => respond({ items: [] }));\n  },\n});\n`,
    [`${dir}/migrations/index.ts`]:
      `import type { Migration } from '@solobrand/db';\n\n` +
      `/** Its own tables only, named ${prefix}_… (migration names: <date>_${prefix}_…). */\nexport const migrations: readonly Migration[] = [];\n`,
    [`${dir}/web/index.tsx`]: `/** What this plugin adds to the panel and the site (routes, menu, sections). The app decides the shape. */\nexport default {};\n`,
    [`${dir}/lang/es.json`]: '{}\n',
    [`${dir}/lang/en.json`]: '{}\n',
  };
}

/** database/index.ts gets the plugin migrations once: `...pluginMigrations` in allMigrations. */
export const PLUGIN_MIGRATIONS_WIRING: Wiring = {
  file: 'database/index.ts',
  importLine: "import { pluginMigrations } from '../app/plugins.generated.js';",
  anchor: /(export const allMigrations[^=]*=\s*\[[^\]]*?)(\s*\];)/,
  insert: ', ...pluginMigrations',
  present: '...pluginMigrations',
};

async function applyWiring(ctx: CommandContext, w: Wiring): Promise<boolean> {
  const file = join(ctx.cwd, w.file);
  if (!existsSync(file)) return false;
  const text = await readFile(file, 'utf8');
  const next = wire(text, w);
  if (next === null) return false;
  if (next !== text) await writeFile(file, next);
  return true;
}

export function makePluginCommand(kind: 'plugin' | 'theme'): Command {
  return {
    name: `make:${kind}`,
    description: `cli.make.${kind}.description`,
    usage: `sb make:${kind} <publisher.app.${kind === 'plugin' ? 'module' : 'name'}> [--force]`,
    async run(ctx) {
      const id = ctx.args[0] ?? '';
      if (!PLUGIN_ID.test(id) || id.length > 120) {
        ctx.out.error(t('cli.make.bad_plugin_id', { name: id }));
        return 2;
      }
      const spec = await readJson(join(ctx.cwd, 'app.json'));
      const app = typeof spec?.['app'] === 'string' ? spec['app'] : null;
      if (app === null) {
        ctx.out.error(t('cli.make.no_app_json'));
        return 1;
      }
      const dir = join(ctx.cwd, kind === 'plugin' ? 'plugins' : 'themes', id);
      if (existsSync(dir) && ctx.flags['force'] !== true) {
        ctx.out.error(t('cli.make.exists', { path: `${kind === 'plugin' ? 'plugins' : 'themes'}/${id}` }));
        return 1;
      }
      const pkg = await readJson(join(ctx.cwd, 'package.json'));
      const files = pluginFiles(kind, id, app, pkg?.['version']);
      for (const [path, contents] of Object.entries(files)) {
        const target = join(ctx.cwd, path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, contents);
        ctx.out.success(t('cli.make.created', { path }));
      }
      let wired: string | null = null;
      if (kind === 'plugin' && (await applyWiring(ctx, PLUGIN_MIGRATIONS_WIRING))) {
        wired = PLUGIN_MIGRATIONS_WIRING.file;
        ctx.out.info(t('cli.make.wired', { file: wired }));
      }
      ctx.out.info(t(kind === 'plugin' ? 'cli.make.hint.plugin' : 'cli.make.hint.theme'));
      setData(ctx, { files: Object.keys(files), wired });
      return 0;
    },
  };
}

export const pluginCommands: readonly Command[] = [makePluginCommand('plugin'), makePluginCommand('theme')];
