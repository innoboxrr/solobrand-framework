/** Running the app's own tools (wrangler, vitest) through `npx --no-install`, never fetching them. */
import type { CommandContext } from '../../index.js';
import { setData } from '../../output/index.js';
import { t } from '../../output/messages.js';
import { localBin, nodeRunner, tail, type RunResult, type Runner } from './process.js';

export interface ToolDeps {
  readonly runner?: Runner;
  /** Where a tool is installed; null when it is not (default: node_modules/.bin lookup). */
  readonly resolve?: (cwd: string, tool: string) => string | null;
}

/** Tool → the package that ships it. */
const PACKAGES: Readonly<Record<string, string>> = { wrangler: 'wrangler', vitest: 'vitest' };

/** Prints the install hint and returns false when the tool is not installed in the app. */
export function requireTool(ctx: CommandContext, deps: ToolDeps, tool: string): boolean {
  const found = (deps.resolve ?? localBin)(ctx.cwd, tool);
  if (found !== null) return true;
  ctx.out.error(t('cli.tool.missing', { tool, install: `npm install -D ${PACKAGES[tool] ?? tool}` }));
  setData(ctx, { missing: tool });
  return false;
}

/** `npx --no-install <tool> …args`; with --json the output is captured into the report. */
export async function runTool(ctx: CommandContext, deps: ToolDeps, tool: string, args: readonly string[], env?: Readonly<Record<string, string>>): Promise<RunResult> {
  const capture = ctx.flags['json'] === true;
  const result = await (deps.runner ?? nodeRunner)('npx', ['--no-install', tool, ...args], { cwd: ctx.cwd, capture, ...(env ? { env } : {}) });
  if (result.missing === true) ctx.out.error(t('cli.tool.no_npx'));
  if (capture) setData(ctx, { tool, args: [tool, ...args], exitCode: result.code, stdout: tail(result.stdout), stderr: tail(result.stderr) });
  return result;
}
