import { describe, expect, it, vi } from 'vitest';
import * as cli from './index.js';

describe('the sb executable and the public exports', () => {
  it('bin.ts runs argv through runCli with the real stdout and sets the exit code', async () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const writeErr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const argv = process.argv;
    process.argv = [argv[0] ?? 'node', 'sb', 'nope-command'];
    try {
      await import('./bin.js');
      expect(process.exitCode).toBe(2);
      expect(writeErr).toHaveBeenCalled();
      expect(await cli.runCli(['--version'])).toBe(0);
      expect(String(write.mock.calls.at(-1)?.[0])).toMatch(/^\d+\.\d+\.\d+/);
    } finally {
      process.argv = argv;
      process.exitCode = 0;
      write.mockRestore();
      writeErr.mockRestore();
    }
  });

  it('exports the dispatcher, the parser, the output and the messages', () => {
    expect(cli.commands.length).toBeGreaterThan(20);
    expect(cli.findCommand('new')).toBeDefined();
    expect(cli.parseArgs(['x']).command).toBe('x');
    expect(typeof cli.createOutput).toBe('function');
    expect(cli.useColor(false, {})).toBe(false);
    expect(typeof cli.setData).toBe('function');
    expect(cli.t('cli.doctor.healthy', {}, 'en')).toBe('All good.');
    expect(cli.describe('cli.new.description', 'es')).toContain('plantilla');
    expect(Object.keys(cli.cliMessages)).toEqual(['es', 'en']);
    expect(typeof cli.nodeFileSystem().list).toBe('function');
  });
});
