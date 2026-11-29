/**
 * `sb dev`: builds `web/` into the folder `wrangler.jsonc` serves (`assets.directory`, `web/dist`
 * in the template), then runs the Worker and a local D1 with `wrangler dev` (extra flags go to
 * wrangler). The frontend is built once, with the same Vite build as `sb build`; run `sb dev`
 * again (or Vite on its own) to see frontend changes.
 */
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Command } from '../../index.js';
import { BundleError } from '../../bundle/messages.js';
import { viteBuilder, type WebBuilder } from '../../bundle/web.js';
import { assetsDirectory, readWranglerConfig, safeDevOutDir } from '../../bundle/wrangler.js';
import { t } from '../../output/messages.js';
import { forwardFlags } from '../support/args.js';
import { requireTool, runTool, type ToolDeps } from '../support/tools.js';

export interface DevDeps extends ToolDeps {
  /** Builds the frontend (default: the Vite build `sb build` uses). */
  readonly web?: WebBuilder;
}

export function makeDevCommand(deps: DevDeps = {}): Command {
  return {
    name: 'dev',
    description: 'cli.dev.description',
    usage: 'sb dev [--port 8787] [-- <wrangler flags>]',
    async run(ctx) {
      if (!requireTool(ctx, deps, 'wrangler')) return 1;
      const webDir = join(ctx.cwd, 'web');
      if (existsSync(join(webDir, 'index.html'))) {
        try {
          const outDir = assetsDirectory(ctx.cwd, await readWranglerConfig(ctx.cwd));
          if (outDir !== null) {
            const shown = relative(ctx.cwd, outDir).replace(/\\/g, '/');
            if (!(await safeDevOutDir(ctx.cwd, webDir, outDir))) {
              ctx.out.error(t('cli.dev.web_unsafe_dir', { dir: shown }));
              return 1;
            }
            ctx.out.info(t('cli.dev.web_building', { dir: shown }));
            await (deps.web ?? viteBuilder)(webDir, outDir);
          }
        } catch (e) {
          if (e instanceof BundleError) {
            ctx.out.error(e.translated());
            return 1;
          }
          throw e;
        }
      }
      if (!existsSync(join(ctx.cwd, '.solobrand', 'migrations'))) ctx.out.warn(t('cli.dev.no_migrations'));
      const result = await runTool(ctx, deps, 'wrangler', ['dev', ...forwardFlags(ctx.flags), ...ctx.args]);
      return result.code === 0 ? 0 : 1;
    },
  };
}

export const devCommand: Command = makeDevCommand();
