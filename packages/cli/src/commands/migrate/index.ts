/**
 * `sb migrate [--rollback] [--pretend] [--database DB]` on the local D1.
 *
 * The app's migrations (TypeScript, `database/index.ts`'s allMigrations) are
 * compiled to SQL with @solobrand/db's Schema into `.solobrand/migrations/`
 * (the `migrations_dir` of wrangler.jsonc), then `wrangler d1 migrations apply
 * --local` applies the pending ones. `--rollback` runs the last applied
 * migration's down() and forgets it. `--pretend` prints the SQL and runs nothing.
 * Production D1 is migrated by SoloBrand on `sb deploy`, never from here.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BundleError, collectMigrations, compileMigrations, loadMigrationsModule, MIGRATIONS_FILES, resolveSchemaFactory, type MigrationLike, type SchemaFactory } from '../../bundle/index.js';
import type { Command, CommandContext } from '../../index.js';
import { setData } from '../../output/index.js';
import { t } from '../../output/messages.js';
import { stringFlag } from '../support/args.js';
import { nodeRunner, type RunResult } from '../support/process.js';
import { requireTool, runTool, type ToolDeps } from '../support/tools.js';

export const MIGRATIONS_DIR = '.solobrand/migrations';

export interface LoadedMigrations {
  readonly list: readonly MigrationLike[];
  readonly createSchema: SchemaFactory | null;
}

export interface MigrateDeps extends ToolDeps {
  readonly load?: (cwd: string) => Promise<LoadedMigrations>;
}

/** The same file `sb build` reads: database/index.ts (auth + app, what the tests run), else database/migrations/index.ts. */
export async function loadAppMigrations(cwd: string): Promise<LoadedMigrations> {
  const file = MIGRATIONS_FILES.find((f) => existsSync(join(cwd, f)));
  if (file === undefined) return { list: [], createSchema: null };
  const mod = await loadMigrationsModule(cwd, file, join(cwd, '.solobrand', 'tmp'));
  const list = collectMigrations(mod, file);
  return { list, createSchema: list.length > 0 ? await resolveSchemaFactory(cwd) : null };
}

/** One statement per line group, each ending in `;`. */
export function sqlFile(name: string, sql: readonly string[]): string {
  const body = sql.map((s) => `${s.trim().replace(/;+$/, '')};`).join('\n');
  return `-- ${name}: compiled by sb migrate from the TypeScript migration. Do not edit; edit the migration.\n${body}\n`;
}

/** The D1 binding: --database, else the first d1_databases binding in wrangler.jsonc, else DB. */
export async function databaseBinding(ctx: CommandContext): Promise<string | null> {
  const flag = stringFlag(ctx.flags, 'database');
  let binding = flag;
  if (binding === undefined) {
    try {
      const text = await readFile(join(ctx.cwd, 'wrangler.jsonc'), 'utf8');
      binding = /"d1_databases"\s*:\s*\[\s*\{[^}]*?"binding"\s*:\s*"([^"]+)"/.exec(text)?.[1];
    } catch {
      /* no wrangler.jsonc */
    }
  }
  binding ??= 'DB';
  return /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(binding) ? binding : null;
}

function hasDown(m: MigrationLike): m is MigrationLike & { down(schema: unknown): void } {
  return typeof (m as { down?: unknown }).down === 'function';
}

/** The SQL of `down()` for the migration named `name`, with the schema state as it was after its `up()`. */
export function downSql(list: readonly MigrationLike[], name: string, createSchema: SchemaFactory): string[] | null {
  let state: unknown = undefined;
  for (const m of list) {
    const schema = state === undefined ? createSchema() : createSchema(state);
    m.up(schema);
    state = schema.state.clone();
    if (m.name !== name) continue;
    if (!hasDown(m)) return null;
    const down = createSchema(state);
    m.down(down);
    return down.toSql();
  }
  return null;
}

/** `wrangler d1 execute --json` output → the first row's `name`. */
export function lastAppliedFrom(stdout: string): string | null {
  try {
    const parsed: unknown = JSON.parse(stdout.slice(stdout.indexOf('[')));
    const first = Array.isArray(parsed) ? (parsed[0] as { results?: unknown } | undefined) : undefined;
    const rows = Array.isArray(first?.results) ? (first.results as unknown[]) : [];
    const name = (rows[0] as { name?: unknown } | undefined)?.name;
    return typeof name === 'string' ? name : null;
  } catch {
    return null;
  }
}

async function rollback(ctx: CommandContext, deps: MigrateDeps, binding: string, loaded: LoadedMigrations): Promise<number> {
  const pretend = ctx.flags['pretend'] === true;
  if (!requireTool(ctx, deps, 'wrangler')) return 1;
  const query = await (deps.runner ?? nodeRunner)(
    'npx',
    ['--no-install', 'wrangler', 'd1', 'execute', binding, '--local', '--json', '--command', 'SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1'],
    { cwd: ctx.cwd, capture: true },
  );
  const file = query.code === 0 ? lastAppliedFrom(query.stdout) : null;
  if (file === null || !/^[\w.-]+\.sql$/.test(file)) {
    ctx.out.error(t('cli.migrate.nothing_to_rollback'));
    setData(ctx, { rolledBack: null });
    return 1;
  }
  const name = file.slice(0, -'.sql'.length);
  const sql = loaded.createSchema === null ? null : downSql(loaded.list, name, loaded.createSchema);
  if (sql === null) {
    ctx.out.error(t('cli.migrate.no_down', { name }));
    return 1;
  }
  if (pretend) {
    ctx.out.info(sqlFile(name, sql).trimEnd());
    setData(ctx, { pretend: true, rollback: name, sql });
    return 0;
  }
  // AUD-40: the statements go in a file, never a multi-line `--command`. On Windows `npx` is
  // `npx.cmd`, and cmd.exe cuts an argument at its first line break: the table was dropped and
  // the ledger row stayed.
  const tmp = join(ctx.cwd, '.solobrand', 'tmp');
  await mkdir(tmp, { recursive: true });
  const sqlPath = join(tmp, `rollback-${name}.sql`);
  await writeFile(sqlPath, sqlFile(name, [...sql, `DELETE FROM d1_migrations WHERE name = '${file}'`]));
  let result: RunResult;
  try {
    result = await runTool(ctx, deps, 'wrangler', ['d1', 'execute', binding, '--local', '--file', sqlPath]);
  } finally {
    await rm(sqlPath, { force: true });
  }
  if (result.code !== 0) {
    ctx.out.error(t('cli.migrate.failed', { code: result.code }));
    return 1;
  }
  ctx.out.success(t('cli.migrate.rolled_back', { name }));
  setData(ctx, { rollback: name, sql });
  return 0;
}

export function makeMigrateCommand(deps: MigrateDeps = {}): Command {
  return {
    name: 'migrate',
    description: 'cli.migrate.description',
    usage: 'sb migrate [--rollback] [--pretend] [--database DB]',
    async run(ctx) {
      const binding = await databaseBinding(ctx);
      if (binding === null) {
        ctx.out.error(t('cli.migrate.bad_binding'));
        return 2;
      }
      let loaded: LoadedMigrations;
      try {
        loaded = await (deps.load ?? loadAppMigrations)(ctx.cwd);
      } catch (e) {
        if (e instanceof BundleError) {
          ctx.out.error(e.translated());
          return 1;
        }
        throw e;
      }
      if (ctx.flags['rollback'] === true) return rollback(ctx, deps, binding, loaded);

      const compiled = loaded.createSchema === null ? [] : compileMigrations(loaded.list, loaded.createSchema);
      if (ctx.flags['pretend'] === true) {
        for (const m of compiled) ctx.out.info(sqlFile(m.name, m.sql).trimEnd());
        setData(ctx, { pretend: true, migrations: compiled });
        return 0;
      }
      if (!requireTool(ctx, deps, 'wrangler')) return 1;
      const dir = join(ctx.cwd, MIGRATIONS_DIR);
      await mkdir(dir, { recursive: true });
      for (const m of compiled) {
        const path = join(dir, `${m.name}.sql`);
        const text = sqlFile(m.name, m.sql);
        if (!existsSync(path) || (await readFile(path, 'utf8')) !== text) await writeFile(path, text);
      }
      ctx.out.info(t('cli.migrate.compiled', { count: compiled.length, dir: MIGRATIONS_DIR }));
      const result = await runTool(ctx, deps, 'wrangler', ['d1', 'migrations', 'apply', binding, '--local']);
      setData(ctx, { migrations: compiled.map((m) => m.name), dir: MIGRATIONS_DIR });
      if (result.code !== 0) {
        ctx.out.error(t('cli.migrate.failed', { code: result.code }));
        return 1;
      }
      ctx.out.success(t('cli.migrate.done'));
      return 0;
    },
  };
}

export const migrateCommand: Command = makeMigrateCommand();
