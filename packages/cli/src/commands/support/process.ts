/** Child processes as a port, so commands that shell out (wrangler, vitest, npm) are testable. */
import spawn from 'cross-spawn';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface RunOptions {
  readonly cwd: string;
  /** Collect stdout/stderr instead of handing the terminal over (used by --json). */
  readonly capture?: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface RunResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  /** The program itself could not be started (ENOENT). */
  readonly missing?: boolean;
}

export type Runner = (cmd: string, args: readonly string[], options: RunOptions) => Promise<RunResult>;

const WINDOWS = process.platform === 'win32';

/**
 * spawn without a shell: arguments are never interpreted. On Windows `cross-spawn`
 * resolves `npm` → `npm.cmd` and escapes each argument for cmd.exe itself, so a
 * value such as a SQL statement or a package spec can never become a second command
 * (Node's own `shell: true` there would interpret `&`, `|` and `%VAR%`).
 */
export const nodeRunner: Runner = (cmd, args, options) =>
  new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    const child = spawn(cmd, [...args], {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: options.capture === true ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    });
    child.stdout?.on('data', (d: Uint8Array) => (stdout += String(d)));
    child.stderr?.on('data', (d: Uint8Array) => (stderr += String(d)));
    child.on('error', (e: NodeJS.ErrnoException) => resolve({ code: 127, stdout, stderr: stderr + e.message, missing: e.code === 'ENOENT' }));
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });

/** The app's local binary (`node_modules/.bin/<name>`), looking up from cwd like npx does; null when not installed. */
export function localBin(cwd: string, name: string): string | null {
  let dir = cwd;
  for (;;) {
    for (const file of WINDOWS ? [`${name}.cmd`, name] : [name]) {
      const p = join(dir, 'node_modules', '.bin', file);
      if (existsSync(p)) return p;
    }
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** Last lines of a captured output, for --json reports. */
export function tail(text: string, lines = 40): string {
  return text.split('\n').slice(-lines).join('\n');
}
