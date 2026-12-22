/**
 * @solobrand/cli — public contracts (FROZEN by F0). Implemented by F5 (P24-60).
 *
 * Commands (each a module in src/commands/, registered in src/registry.ts):
 *   sb new <name>          a working app from the template (auth included), passes its tests
 *   sb make:model|request|policy|migration|provider|middleware|test <Name>
 *   sb generate            app.json → code (alias: sb import)
 *   sb scopes [--write]    the default scope of each action an assistant could use
 *   sb verify | guard | audit | fix
 *   sb dev                 local Worker + local D1 (wrangler dev)
 *   sb migrate [--rollback] [--pretend]
 *   sb test
 *   sb build               the deploy bundle (see DeployBundle)
 *   sb deploy              uploads the bundle to SoloBrand (token SOLOBRAND_DEPLOY_TOKEN)
 *   sb add <package>       installs an @solobrand/* package and runs its installer
 *   sb outdated | upgrade  like composer outdated / update, with codemods
 *   sb doctor              node, wrangler, versions, manifest, secrets
 */
export interface CommandContext {
  readonly cwd: string;
  readonly args: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
  readonly out: { info(m: string): void; warn(m: string): void; error(m: string): void; success(m: string): void };
}

export interface Command {
  readonly name: string; // 'make:model'
  readonly description: string;
  readonly usage?: string;
  /** Exit code: 0 ok, 1 findings/failure, 2 misuse. */
  run(ctx: CommandContext): Promise<number>;
}

/**
 * The deploy bundle `sb build` writes to `.solobrand/build/`:
 *   bundle.json  this shape
 *   modules/*    the Worker ES modules (main + chunks)
 *   assets/*     the built frontend
 * SoloBrand's AppDeployer (P24-64) reads exactly this shape.
 */
export interface DeployBundle {
  readonly framework: string;
  readonly app: string;
  readonly main: string;
  readonly modules: readonly { readonly name: string; readonly path: string; readonly type: 'esm' | 'wasm' | 'text' | 'data' }[];
  readonly assets: { readonly dir: string; readonly manifest: Readonly<Record<string, { readonly hash: string; readonly size: number }>> } | null;
  readonly migrations: readonly { readonly name: string; readonly sql: readonly string[] }[];
  readonly assetsConfig?: { readonly not_found_handling?: 'single-page-application' | '404-page' | 'none'; readonly run_worker_first?: readonly string[] };
}

// ── Implementation (F5 commands): additions, the frozen contracts above are unchanged ──
export { commands, findCommand, runCli, type CliIO } from './registry.js';
export { parseArgs, type ParsedArgs } from './commands/support/args.js';
export { createOutput, useColor, setData, type CliOutput, type Report } from './output/index.js';
export { cliMessages, t, describe, type CliMessageKey } from './output/messages.js';
export { nodeFileSystem, confinedPath, OutsideRootError } from './commands/support/fs.js';
export type { Runner, RunOptions, RunResult } from './commands/support/process.js';
// The replay of `sb upgrade` (0.2.10): what an upgrade turns an app into, for SoloBrand's push guard.
export { replayUpgrade, pinFramework, type ReplayInput, type ReplayResult } from './commands/upgrade/replay.js';
