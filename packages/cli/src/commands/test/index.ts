/** `sb test`: the app's tests with vitest (`sb test tests/auth.test.ts`, extra flags go to vitest). */
import type { Command } from '../../index.js';
import { forwardFlags } from '../support/args.js';
import { requireTool, runTool, type ToolDeps } from '../support/tools.js';

export function makeTestCommand(deps: ToolDeps = {}): Command {
  return {
    name: 'test',
    description: 'cli.test.description',
    usage: 'sb test [files…] [-- <vitest flags>]',
    async run(ctx) {
      if (!requireTool(ctx, deps, 'vitest')) return 1;
      const result = await runTool(ctx, deps, 'vitest', ['run', ...forwardFlags(ctx.flags), ...ctx.args]);
      return result.code === 0 ? 0 : 1;
    },
  };
}

export const testCommand: Command = makeTestCommand();
