/**
 * A tiny argv parser (no framework): `sb <command> [args] [--flag] [--key value|--key=value] [-- passthrough]`.
 *
 * Flags in BOOLEAN_FLAGS never take a value, so `sb make:model --force User`
 * keeps `User` as an argument. Everything after `--` is an argument as is.
 */
export interface ParsedArgs {
  readonly command: string | undefined;
  readonly args: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
}

export const BOOLEAN_FLAGS: ReadonlySet<string> = new Set([
  'json',
  'help',
  'version',
  'force',
  'dry-run',
  'rollback',
  'pretend',
  'no-color',
  'dev',
  'strict',
  'yes',
  'plugins',
]);

const SHORT: Readonly<Record<string, string>> = { h: 'help', v: 'version', f: 'force', D: 'dev', y: 'yes' };

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const args: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let command: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? '';
    if (a === '--') {
      args.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith('--') && a.length > 2) {
      const body = a.slice(2);
      const eq = body.indexOf('=');
      if (eq > 0) {
        flags[body.slice(0, eq)] = body.slice(eq + 1);
        continue;
      }
      const next = argv[i + 1];
      if (!BOOLEAN_FLAGS.has(body) && next !== undefined && !next.startsWith('-')) {
        flags[body] = next;
        i++;
      } else {
        flags[body] = true;
      }
      continue;
    }
    if (a.startsWith('-') && a.length > 1 && !/^-\d/.test(a)) {
      for (const ch of a.slice(1)) flags[SHORT[ch] ?? ch] = true;
      continue;
    }
    if (command === undefined) command = a;
    else args.push(a);
  }
  return { command, args, flags };
}

/** A string flag, or undefined (a bare `--x` is not a value). */
export function stringFlag(flags: Readonly<Record<string, string | boolean>>, name: string): string | undefined {
  const v = flags[name];
  return typeof v === 'string' ? v : undefined;
}

/** The flags sb does not use itself, back as argv (for wrangler / vitest). */
export function forwardFlags(flags: Readonly<Record<string, string | boolean>>, own: readonly string[] = []): string[] {
  const skip = new Set(['json', 'help', 'no-color', ...own]);
  const out: string[] = [];
  for (const [k, v] of Object.entries(flags)) {
    if (skip.has(k)) continue;
    out.push(v === true ? `--${k}` : v === false ? `--no-${k}` : `--${k}=${v}`);
  }
  return out;
}
