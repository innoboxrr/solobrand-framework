/**
 * `sb make:model|request|policy|migration|provider|middleware|test <Name>`.
 * Each writes one small file with huecos and refuses to overwrite (unless
 * --force). Where the app has an obvious list to join (migrations, providers,
 * named middleware) the new piece is wired in; otherwise the next step is printed.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Command, CommandContext } from '../../index.js';
import { setData } from '../../output/index.js';
import { t, type CliMessageKey } from '../../output/messages.js';
import { camel, isPascal, isSnake, kebab, snake, timestamp, withSuffix } from './naming.js';
import { middlewareTemplate, migrationTemplate, modelTemplate, policyTemplate, providerTemplate, requestTemplate, testTemplate } from './templates.js';

export interface Wiring {
  /** App-relative file to edit. */
  readonly file: string;
  readonly importLine: string;
  /** Finds the list; group 1 is everything before the insertion point, group 2 the rest. */
  readonly anchor: RegExp;
  readonly insert: string;
  /** Text whose presence means it is already wired. */
  readonly present: string;
}

export interface Plan {
  readonly path: string;
  readonly contents: string;
  readonly wiring?: Wiring;
  /** Printed when there is nothing to wire automatically (or wiring failed). */
  readonly hint: CliMessageKey;
  readonly hintParams?: Readonly<Record<string, string>>;
}

export type Planner = (name: string, now: Date) => Plan | null;

/** Inserts an import after the last import and an entry at the anchor; null when the anchor is not there. */
export function wire(text: string, w: Wiring): string | null {
  if (text.includes(w.present)) return text;
  const m = w.anchor.exec(text);
  if (!m || m.index === undefined) return null;
  const before = m[1] ?? '';
  const insert = before.trimEnd().endsWith('[') && w.insert.startsWith(', ') ? w.insert.slice(2) : w.insert;
  let out = text.slice(0, m.index) + before + insert + text.slice(m.index + before.length);
  const imports = [...out.matchAll(/^import [^\n]*;$/gm)];
  const last = imports[imports.length - 1];
  const at = last ? (last.index ?? 0) + last[0].length + 1 : 0;
  out = out.slice(0, at) + `${w.importLine}\n` + out.slice(at);
  return out;
}

const pascal = (name: string): string | null => (isPascal(name) ? name : null);

export const planners: Readonly<Record<string, Planner>> = {
  model(input) {
    const name = pascal(input);
    if (name === null) return null;
    return { path: `app/models/${name}.ts`, contents: modelTemplate(name), hint: 'cli.make.hint.model', hintParams: { name } };
  },
  request(input) {
    const name = pascal(input);
    if (name === null) return null;
    return { path: `app/http/requests/${name}.ts`, contents: requestTemplate(name), hint: 'cli.make.hint.request', hintParams: { name } };
  },
  policy(input) {
    const name = pascal(input);
    if (name === null) return null;
    const cls = withSuffix(name, 'Policy');
    const subject = cls.slice(0, -'Policy'.length);
    return { path: `app/policies/${cls}.ts`, contents: policyTemplate(cls, subject), hint: 'cli.make.hint.policy', hintParams: { name: cls, subject } };
  },
  migration(input, now) {
    const name = isSnake(input) ? input : isPascal(input) ? snake(input) : null;
    if (name === null) return null;
    const full = `${timestamp(now)}_${name}`;
    const id = camel(name);
    return {
      path: `database/migrations/${full}.ts`,
      contents: migrationTemplate(full, name),
      wiring: {
        file: 'database/index.ts',
        importLine: `import ${id} from './migrations/${full}.js';`,
        anchor: /(export const allMigrations[^=]*=\s*\[[^\]]*?)(\s*\];)/,
        insert: `, ${id}`,
        present: `./migrations/${full}.js`,
      },
      hint: 'cli.make.hint.migration',
      hintParams: { id, file: 'database/index.ts' },
    };
  },
  provider(input) {
    const name = pascal(input);
    if (name === null) return null;
    const cls = name.endsWith('Provider') ? name : withSuffix(name, 'ServiceProvider');
    return {
      path: `app/providers/${cls}.ts`,
      contents: providerTemplate(cls),
      wiring: {
        file: 'bootstrap/app.ts',
        importLine: `import { ${cls} } from '../app/providers/${cls}.js';`,
        anchor: /(export function providers\(\)[^{]*\{\s*return \[[\s\S]*?)(\n\s*\];)/,
        insert: `\n    new ${cls}(),`,
        present: `new ${cls}()`,
      },
      hint: 'cli.make.hint.provider',
      hintParams: { name: cls },
    };
  },
  middleware(input) {
    const name = pascal(input);
    if (name === null) return null;
    const id = camel(name);
    return {
      path: `app/http/middleware/${id}.ts`,
      contents: middlewareTemplate(name),
      wiring: {
        file: 'app/http/middleware/index.ts',
        importLine: `import { ${id} } from './${id}.js';`,
        anchor: /(export const appMiddleware[^=]*=\s*\{[\s\S]*?)(\n\};)/,
        insert: `\n  '${kebab(name)}': ${id},`,
        present: `'${kebab(name)}':`,
      },
      hint: 'cli.make.hint.middleware',
      hintParams: { name: kebab(name), id },
    };
  },
  test(input) {
    const name = pascal(input);
    if (name === null) return null;
    return { path: `tests/${kebab(name)}.test.ts`, contents: testTemplate(name), hint: 'cli.make.hint.test', hintParams: { path: `tests/${kebab(name)}.test.ts` } };
  },
};

export interface MakeDeps {
  readonly now?: () => Date;
}

async function applyWiring(ctx: CommandContext, w: Wiring): Promise<boolean> {
  const file = join(ctx.cwd, w.file);
  if (!existsSync(file)) return false;
  const text = await readFile(file, 'utf8');
  const next = wire(text, w);
  if (next === null) return false;
  if (next !== text) await writeFile(file, next);
  return true;
}

export function makeMakeCommand(kind: string, deps: MakeDeps = {}): Command {
  const planner = planners[kind];
  if (planner === undefined) throw new Error(`unknown make kind ${kind}`);
  return {
    name: `make:${kind}`,
    description: `cli.make.${kind}.description`,
    usage: kind === 'migration' ? 'sb make:migration <create_flights|add_notes_to_flights> [--force]' : `sb make:${kind} <Name> [--force]`,
    async run(ctx) {
      const input = ctx.args[0];
      const plan = input === undefined ? null : planner(input, (deps.now ?? (() => new Date()))());
      if (plan === null) {
        ctx.out.error(t(kind === 'migration' ? 'cli.make.bad_migration_name' : 'cli.make.bad_name', { name: input ?? '' }));
        return 2;
      }
      const target = join(ctx.cwd, plan.path);
      if (existsSync(target) && ctx.flags['force'] !== true) {
        ctx.out.error(t('cli.make.exists', { path: plan.path }));
        return 1;
      }
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, plan.contents);
      ctx.out.success(t('cli.make.created', { path: plan.path }));
      let wired: string | null = null;
      if (plan.wiring !== undefined && (await applyWiring(ctx, plan.wiring))) {
        wired = plan.wiring.file;
        ctx.out.info(t('cli.make.wired', { file: wired }));
      } else {
        ctx.out.info(t(plan.hint, plan.hintParams ?? {}));
      }
      setData(ctx, { path: plan.path, wired });
      return 0;
    },
  };
}

export const MAKE_KINDS = ['model', 'request', 'policy', 'migration', 'provider', 'middleware', 'test'] as const;

export const makeCommands: readonly Command[] = MAKE_KINDS.map((k) => makeMakeCommand(k));
