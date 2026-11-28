/** `sb dev`: the Worker and a local D1 with `wrangler dev` (extra flags go to wrangler). */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Command } from '../../index.js';
import { t } from '../../output/messages.js';
import { forwardFlags } from '../support/args.js';
import { requireTool, runTool, type ToolDeps } from '../support/tools.js';

export function makeDevCommand(deps: ToolDeps = {}): Command {
  return {
    name: 'dev',
    description: 'cli.dev.description',
    usage: 'sb dev [--port 8787] [-- <wrangler flags>]',
    async run(ctx) {
      if (!requireTool(ctx, deps, 'wrangler')) return 1;
      if (!existsSync(join(ctx.cwd, '.solobrand', 'migrations'))) ctx.out.warn(t('cli.dev.no_migrations'));
      const result = await runTool(ctx, deps, 'wrangler', ['dev', ...forwardFlags(ctx.flags), ...ctx.args]);
      return result.code === 0 ? 0 : 1;
    },
  };
}

export const devCommand: Command = makeDevCommand();
