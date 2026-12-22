import { describe, expect, it } from 'vitest';
import type { Command } from './index.js';
import { commands, findCommand, runCli } from './registry.js';
import { tempDir } from './commands/support/ctx.test-helper.js';
import { cliMessages, describe as describeKey } from './output/messages.js';
import { columns, createOutput, setData, useColor, paint } from './output/index.js';

function io(extra: { isTTY?: boolean; env?: Record<string, string>; commands?: readonly Command[] } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { cwd: tempDir(), env: extra.env ?? {}, isTTY: extra.isTTY ?? false, stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s), ...(extra.commands ? { commands: extra.commands } : {}) } };
}

const CONTRACT = ['new', 'make:model', 'make:request', 'make:policy', 'make:migration', 'make:provider', 'make:middleware', 'make:test', 'make:plugin', 'make:theme', 'generate', 'import', 'scopes', 'verify', 'guard', 'audit', 'fix', 'adopt', 'resolve', 'huecos', 'edit', 'dev', 'migrate', 'test', 'build', 'deploy', 'add', 'outdated', 'upgrade', 'doctor'];

describe('the sb registry', () => {
  it('has every command of the contract, once, each with a translated description in es and en', () => {
    expect(commands.map((c) => c.name).sort()).toEqual([...CONTRACT].sort());
    for (const c of commands) {
      expect(describeKey(c.description, 'en')).not.toBe(c.description);
      expect(describeKey(c.description, 'es')).not.toBe(c.description);
    }
    expect(findCommand('doctor')?.name).toBe('doctor');
    expect(describeKey('nope.key')).toBe('nope.key');
  });

  it('es and en have the same keys', () => {
    expect(Object.keys(cliMessages.es).sort()).toEqual(Object.keys(cliMessages.en).sort());
  });

  it('help, --help, help <cmd>, <cmd> --help and --version', async () => {
    const a = io();
    expect(await runCli([], a.io)).toBe(0);
    expect(a.out.join('')).toContain('make:migration');
    const b = io();
    expect(await runCli(['make:model', '--help'], b.io)).toBe(0);
    expect(b.out.join('')).toContain('sb make:model <Name>');
    const c = io();
    expect(await runCli(['help', 'doctor'], c.io)).toBe(0);
    expect(c.out.join('')).toContain('sb doctor');
    const d = io();
    expect(await runCli(['--version'], d.io)).toBe(0);
    expect(d.out.join('')).toMatch(/^\d+\.\d+\.\d+\n$/);
    const e = io();
    expect(await runCli(['--help'], e.io)).toBe(0);
  });

  it('an unknown command is misuse (exit 2)', async () => {
    const a = io();
    expect(await runCli(['nope'], a.io)).toBe(2);
    expect(a.err.join('')).toContain('nope');
  });

  it('a command that throws is reported, exit 1', async () => {
    const boom: Command = { name: 'boom', description: 'x', run: () => Promise.reject(new Error('kaput')) };
    const a = io({ commands: [boom] });
    expect(await runCli(['boom'], a.io)).toBe(1);
    expect(a.err.join('')).toContain('kaput');
    const b = io({ commands: [{ name: 'boom', description: 'x', run: () => Promise.reject('str') }] });
    expect(await runCli(['boom', '--json'], b.io)).toBe(1);
    expect(JSON.parse(b.out.join(''))).toMatchObject({ command: 'boom', ok: false, exitCode: 1 });
  });

  it('--json: every command prints exactly one JSON report (here, in an empty folder, without touching the network)', async () => {
    for (const name of [...CONTRACT.filter((n) => n !== 'deploy'), 'help', 'nope']) {
      const a = io();
      const code = await runCli([name, '--json'], a.io);
      expect(a.err).toEqual([]);
      const lines = a.out.join('').trimEnd().split('\n');
      expect(lines, name).toHaveLength(1);
      const report = JSON.parse(lines[0] ?? '') as { command: string; ok: boolean; exitCode: number; messages: unknown[]; data: unknown };
      expect(report.exitCode, name).toBe(code);
      expect(report.ok).toBe(code === 0);
      expect(Array.isArray(report.messages)).toBe(true);
    }
    const v = io();
    await runCli(['--version', '--json'], v.io);
    expect(JSON.parse(v.out.join('')).data.version).toMatch(/^\d/);
  });

  it('colors only on a TTY, never with NO_COLOR or --json', async () => {
    const tty = io({ isTTY: true });
    await runCli(['nope'], tty.io);
    expect(tty.err.join('')).toContain('\x1b[31m');
    const plain = io({ isTTY: true, env: { NO_COLOR: '1' } });
    await runCli(['nope'], plain.io);
    expect(plain.err.join('')).not.toContain('\x1b[');
    const pipe = io();
    await runCli(['nope'], pipe.io);
    expect(pipe.err.join('')).not.toContain('\x1b[');
  });
});

describe('output', () => {
  it('useColor rules', () => {
    expect(useColor(true, {})).toBe(true);
    expect(useColor(false, {})).toBe(false);
    expect(useColor(false, { FORCE_COLOR: '1' })).toBe(true);
    expect(useColor(true, { FORCE_COLOR: '0' })).toBe(false);
    expect(useColor(true, { NO_COLOR: '1', FORCE_COLOR: '1' })).toBe(false);
    expect(useColor(true, {}, { 'no-color': true })).toBe(false);
    expect(useColor(true, {}, { json: true })).toBe(false);
    expect(paint(true, '', 'x')).toBe('x');
  });

  it('levels go to stdout/stderr with marks; --json buffers into one report', () => {
    const out: string[] = [];
    const err: string[] = [];
    const o = createOutput({ json: false, color: false, stdout: (s) => out.push(s), stderr: (s) => err.push(s) });
    o.info('i');
    o.success('s');
    o.warn('w');
    o.error('e');
    o.finish('x', 0);
    expect(out).toEqual(['i\n', '✓ s\n']);
    expect(err).toEqual(['! w\n', '✗ e\n']);
    const j: string[] = [];
    const jo = createOutput({ json: true, color: true, stdout: (s) => j.push(s), stderr: (s) => j.push(s) });
    jo.warn('w');
    setData({ out: jo }, { a: 1 });
    setData({ out: jo }, { b: 2 });
    jo.finish('x', 1);
    expect(JSON.parse(j.join(''))).toEqual({ command: 'x', ok: false, exitCode: 1, messages: [{ level: 'warn', text: 'w' }], data: { a: 1, b: 2 } });
    setData({ out: { info() {}, warn() {}, error() {}, success() {} } }, { ignored: true });
  });

  it('columns', () => {
    expect(columns([['a', 'bb', 'c'], ['ccc', 'd', 'e']])).toEqual(['a    bb  c', 'ccc  d   e']);
  });
});
