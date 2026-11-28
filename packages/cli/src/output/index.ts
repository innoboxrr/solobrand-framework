/**
 * What sb prints. Text for people (colors only on a TTY, never with NO_COLOR),
 * or one JSON object for AIs and scripts with `--json`:
 *
 *   {"command":"verify","ok":false,"exitCode":1,"messages":[{"level":"error","text":"…"}],"data":{…}}
 */
import type { CommandContext } from '../index.js';

export type Level = 'info' | 'warn' | 'error' | 'success';
export type Out = CommandContext['out'];

/** The out of `sb`: the four levels plus structured data for `--json`. */
export interface CliOutput extends Out {
  data(value: Readonly<Record<string, unknown>>): void;
}

export interface OutputOptions {
  readonly json: boolean;
  readonly color: boolean;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

export interface Report {
  readonly command: string;
  readonly ok: boolean;
  readonly exitCode: number;
  readonly messages: readonly { readonly level: Level; readonly text: string }[];
  readonly data: Readonly<Record<string, unknown>>;
}

export interface BufferedOutput extends CliOutput {
  /** In --json mode, prints the single report; in text mode, nothing. */
  finish(command: string, exitCode: number): void;
  readonly messages: readonly { readonly level: Level; readonly text: string }[];
  readonly collected: Readonly<Record<string, unknown>>;
}

const CODES: Readonly<Record<Level, string>> = { info: '', warn: '33', error: '31', success: '32' };
const MARKS: Readonly<Record<Level, string>> = { info: '', warn: '! ', error: '✗ ', success: '✓ ' };

/** Colors: never with NO_COLOR or --no-color, always with FORCE_COLOR (≠ 0), otherwise only on a TTY. */
export function useColor(isTTY: boolean, env: Readonly<Record<string, string | undefined>>, flags: Readonly<Record<string, string | boolean>> = {}): boolean {
  if (flags['no-color'] === true || flags['json'] === true) return false;
  if (env['NO_COLOR'] !== undefined && env['NO_COLOR'] !== '') return false;
  const force = env['FORCE_COLOR'];
  if (force !== undefined && force !== '') return force !== '0';
  return isTTY;
}

export function paint(color: boolean, code: string, text: string): string {
  return color && code !== '' ? `\x1b[${code}m${text}\x1b[0m` : text;
}

export function createOutput(options: OutputOptions): BufferedOutput {
  const messages: { level: Level; text: string }[] = [];
  let collected: Record<string, unknown> = {};
  const emit = (level: Level) => (text: string) => {
    messages.push({ level, text });
    if (options.json) return;
    const line = level === 'info' ? text : paint(options.color, CODES[level], `${MARKS[level]}${text}`);
    (level === 'warn' || level === 'error' ? options.stderr : options.stdout)(`${line}\n`);
  };
  return {
    info: emit('info'),
    warn: emit('warn'),
    error: emit('error'),
    success: emit('success'),
    data(value) {
      collected = { ...collected, ...value };
    },
    finish(command, exitCode) {
      if (!options.json) return;
      const report: Report = { command, ok: exitCode === 0, exitCode, messages, data: collected };
      options.stdout(`${JSON.stringify(report)}\n`);
    },
    get messages() {
      return messages;
    },
    get collected() {
      return collected;
    },
  };
}

function isCliOutput(out: Out): out is CliOutput {
  return typeof (out as Partial<CliOutput>).data === 'function';
}

/** Hands structured data to `--json` (a no-op with a plain out). */
export function setData(ctx: Pick<CommandContext, 'out'>, value: Readonly<Record<string, unknown>>): void {
  if (isCliOutput(ctx.out)) ctx.out.data(value);
}

/** Left-aligned columns, for tables in text mode. */
export function columns(rows: readonly (readonly string[])[]): string[] {
  const widths: number[] = [];
  for (const r of rows) r.forEach((c, i) => (widths[i] = Math.max(widths[i] ?? 0, c.length)));
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i] ?? 0))).join('  ').trimEnd());
}
