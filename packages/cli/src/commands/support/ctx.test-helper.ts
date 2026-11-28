/** Test helpers: a temp app dir and a CommandContext whose output is captured. */
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { CommandContext } from '../../index.js';
import { createOutput, type BufferedOutput } from '../../output/index.js';
import type { RunOptions, RunResult, Runner } from './process.js';

export function tempDir(prefix = 'sb-cli-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function writeFiles(root: string, files: Readonly<Record<string, string>>): void {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), c);
  }
}

export interface TestCtx extends CommandContext {
  readonly out: BufferedOutput;
  /** Everything printed, one string. */
  text(): string;
}

export function makeCtx(cwd: string, args: readonly string[] = [], flags: Readonly<Record<string, string | boolean>> = {}): TestCtx {
  const lines: string[] = [];
  const out = createOutput({ json: false, color: false, stdout: (s) => lines.push(s), stderr: (s) => lines.push(s) });
  return { cwd, args, flags, out, text: () => lines.join('') };
}

export interface Call {
  readonly cmd: string;
  readonly args: readonly string[];
  readonly options: RunOptions;
}

/** A Runner that records calls and answers with `reply` (default: exit 0). */
export function fakeRunner(reply: (call: Call) => Partial<RunResult> | Promise<Partial<RunResult>> = () => ({})): Runner & { calls: Call[] } {
  const calls: Call[] = [];
  const runner = async (cmd: string, args: readonly string[], options: RunOptions): Promise<RunResult> => {
    const call = { cmd, args, options };
    calls.push(call);
    const r = await reply(call);
    return { code: 0, stdout: '', stderr: '', ...r };
  };
  return Object.assign(runner, { calls });
}
