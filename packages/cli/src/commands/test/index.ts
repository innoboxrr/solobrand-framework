/** `sb test`: the app's tests with vitest (`sb test tests/auth.test.ts`, extra flags go to vitest). */
import type { Command } from '../../index.js';
import { forwardFlags } from '../support/args.js';
import { requireTool, runTool, type ToolDeps } from '../support/tools.js';

export interface TestDeps extends ToolDeps {
  /** Whether stdout is a terminal (default: process.stdout.isTTY). */
  readonly isTTY?: () => boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/**
 * Plain text when the output is not a terminal (`sb test | tee .solobrand/test.log` in CI):
 * vitest colours its output on CI runners, and the escape codes around `Tests  88 passed (88)`
 * kept the build report from reading the counts. FORCE_COLOR (or NO_COLOR) set by the caller wins.
 */
export function testEnv(isTTY: boolean, env: Readonly<Record<string, string | undefined>>): Record<string, string> | undefined {
  if (isTTY || env['FORCE_COLOR'] !== undefined || env['NO_COLOR'] !== undefined) return undefined;
  return { NO_COLOR: '1' };
}

export function makeTestCommand(deps: TestDeps = {}): Command {
  return {
    name: 'test',
    description: 'cli.test.description',
    usage: 'sb test [files…] [-- <vitest flags>]',
    async run(ctx) {
      if (!requireTool(ctx, deps, 'vitest')) return 1;
      const env = testEnv((deps.isTTY ?? (() => process.stdout.isTTY === true))(), deps.env ?? process.env);
      const result = await runTool(ctx, deps, 'vitest', ['run', ...forwardFlags(ctx.flags), ...ctx.args], env);
      return result.code === 0 ? 0 : 1;
    },
  };
}

export const testCommand: Command = makeTestCommand();
