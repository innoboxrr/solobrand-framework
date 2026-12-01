/**
 * Every `sb` command, and the dispatcher `runCli(argv)` that bin.ts calls.
 *
 *   sb                    the list of commands
 *   sb <command> --help   its usage
 *   sb --version
 *   --json                one JSON report on stdout (for AIs and scripts)
 */
import type { Command } from './index.js';
import { addCommand } from './commands/add/index.js';
import { buildCommand } from './commands/build/index.js';
import { deployCommand } from './commands/deploy/index.js';
import { devCommand } from './commands/dev/index.js';
import { doctorCommand } from './commands/doctor/index.js';
import { generatorCommands } from './commands/generator/index.js';
import { makeCommands } from './commands/make/index.js';
import { pluginCommands } from './commands/make/plugin.js';
import { migrateCommand } from './commands/migrate/index.js';
import { cliVersion, newCommand } from './commands/new/index.js';
import { parseArgs } from './commands/support/args.js';
import { testCommand } from './commands/test/index.js';
import { outdatedCommand, upgradeCommand } from './commands/upgrade/index.js';
import { columns, createOutput, paint, useColor } from './output/index.js';
import { describe, t } from './output/messages.js';

export const commands: readonly Command[] = [
  newCommand,
  ...makeCommands,
  ...pluginCommands,
  ...generatorCommands,
  devCommand,
  migrateCommand,
  testCommand,
  buildCommand,
  deployCommand,
  addCommand,
  outdatedCommand,
  upgradeCommand,
  doctorCommand,
];

export function findCommand(name: string, list: readonly Command[] = commands): Command | undefined {
  return list.find((c) => c.name === name);
}

export interface CliIO {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
  readonly isTTY?: boolean;
  readonly commands?: readonly Command[];
}

function helpText(list: readonly Command[], color: boolean): string {
  const rows = list.map((c) => [`  ${c.name}`, describe(c.description)]);
  return [`${paint(color, '1', 'sb')} ${cliVersion()}: ${t('cli.help.tagline')}`, '', t('cli.help.usage'), '', ...columns(rows), '', t('cli.help.more')].join('\n') + '\n';
}

/** Runs one command line; resolves to the exit code (0 ok, 1 findings/failure, 2 misuse). */
export async function runCli(argv: readonly string[], io: CliIO = {}): Promise<number> {
  const list = io.commands ?? commands;
  const stdout = io.stdout ?? ((s: string) => void process.stdout.write(s));
  const stderr = io.stderr ?? ((s: string) => void process.stderr.write(s));
  const env = io.env ?? process.env;
  const parsed = parseArgs(argv);
  const json = parsed.flags['json'] === true;
  const color = useColor(io.isTTY ?? process.stdout.isTTY === true, env, parsed.flags);
  const out = createOutput({ json, color, stdout, stderr });
  const name = parsed.command ?? 'help';

  if (parsed.flags['version'] === true && parsed.command === undefined) {
    if (json) out.data({ version: cliVersion() });
    else stdout(`${cliVersion()}\n`);
    out.finish('version', 0);
    return 0;
  }
  if (name === 'help' || (parsed.command === undefined && parsed.flags['help'] === true)) {
    const topic = parsed.command === 'help' ? parsed.args[0] : undefined;
    const cmd = topic === undefined ? undefined : findCommand(topic, list);
    if (json) out.data({ commands: list.map((c) => ({ name: c.name, description: describe(c.description), usage: c.usage ?? `sb ${c.name}` })) });
    else stdout(cmd ? `${cmd.usage ?? `sb ${cmd.name}`}\n\n${describe(cmd.description)}\n` : helpText(list, color));
    out.finish('help', 0);
    return 0;
  }

  const cmd = findCommand(name, list);
  if (cmd === undefined) {
    out.error(t('cli.unknown_command', { name }));
    out.info(t('cli.help.more'));
    out.finish(name, 2);
    return 2;
  }
  if (parsed.flags['help'] === true) {
    if (json) out.data({ name: cmd.name, description: describe(cmd.description), usage: cmd.usage ?? `sb ${cmd.name}` });
    else stdout(`${cmd.usage ?? `sb ${cmd.name}`}\n\n${describe(cmd.description)}\n`);
    out.finish(cmd.name, 0);
    return 0;
  }

  let code: number;
  try {
    code = await cmd.run({ cwd: io.cwd ?? process.cwd(), args: parsed.args, flags: parsed.flags, out });
  } catch (e) {
    out.error(t('cli.unexpected', { command: cmd.name, detail: e instanceof Error ? e.message : String(e) }));
    code = 1;
  }
  out.finish(cmd.name, code);
  return code;
}
