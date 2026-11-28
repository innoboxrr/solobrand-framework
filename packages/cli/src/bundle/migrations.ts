import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSchema as frameworkCreateSchema } from '@solobrand/db';
import { BundleError } from './messages.js';

/** The structural bits of @solobrand/db's Migration/Schema the build needs. */
export interface MigrationLike {
  readonly name: string;
  up(schema: unknown): void;
}
export interface SchemaLike {
  toSql(): string[];
  readonly state: { clone(): unknown };
}
/** `createSchema(state?)` from @solobrand/db. */
export type SchemaFactory = (state?: unknown) => SchemaLike;

export interface CompiledMigration {
  readonly name: string;
  readonly sql: readonly string[];
}

function isMigration(value: unknown): value is MigrationLike {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Record<string, unknown>;
  return typeof m['name'] === 'string' && typeof m['up'] === 'function' && typeof m['down'] === 'function';
}

function isMigrationList(value: unknown): value is readonly MigrationLike[] {
  return Array.isArray(value) && value.every(isMigration);
}

function errorText(e: unknown): string {
  if (e instanceof Error) return 'key' in e && typeof e.key === 'string' ? `${e.key} (${e.message})` : e.message;
  return String(e);
}

/**
 * Every migration of the app, in order: the module's `allMigrations` if it has
 * one; otherwise `authMigrations` (from @solobrand/auth, when the app depends on
 * it) followed by its `migrations`. Same name twice = same object or an error.
 */
export function collectMigrations(mod: Readonly<Record<string, unknown>>, file: string): MigrationLike[] {
  const all = mod['allMigrations'];
  let list: MigrationLike[];
  if (all !== undefined) {
    if (!isMigrationList(all)) throw new BundleError('cli.build.migrations_invalid', { file });
    list = [...all];
  } else {
    const own = mod['migrations'];
    const auth = mod['authMigrations'] ?? [];
    if (!isMigrationList(own) || !isMigrationList(auth)) throw new BundleError('cli.build.migrations_invalid', { file });
    list = [...auth, ...own];
  }
  const byName = new Map<string, MigrationLike>();
  for (const m of list) {
    const seen = byName.get(m.name);
    if (seen !== undefined && seen !== m) throw new BundleError('cli.build.migration_duplicate', { name: m.name });
    byName.set(m.name, m);
  }
  // same order as the db Migrator: by name (the timestamp prefix)
  return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * Turns each migration's `up()` into SQL with the db package's Schema, carrying
 * the schema state forward (so a table rebuild knows the columns), exactly like
 * the Migrator plans pending ones. Pure: nothing touches a database.
 */
export function compileMigrations(migrations: readonly MigrationLike[], createSchema: SchemaFactory): CompiledMigration[] {
  let state: unknown = undefined;
  const out: CompiledMigration[] = [];
  for (const m of migrations) {
    const schema = state === undefined ? createSchema() : createSchema(state);
    try {
      m.up(schema);
      out.push({ name: m.name, sql: schema.toSql() });
    } catch (e) {
      throw new BundleError('cli.build.migration_sql_failed', { name: m.name, detail: errorText(e) });
    }
    state = schema.state.clone();
  }
  return out;
}

async function dependsOn(cwd: string, pkg: string): Promise<boolean> {
  try {
    const json = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8')) as Record<string, unknown>;
    return ['dependencies', 'devDependencies'].some((k) => {
      const deps = json[k];
      return typeof deps === 'object' && deps !== null && pkg in deps;
    });
  } catch {
    return false;
  }
}

/** Loads the app's migrations module (TypeScript) by bundling it for Node into a scratch dir. */
export async function loadMigrationsModule(cwd: string, file: string, scratchDir: string): Promise<Record<string, unknown>> {
  await mkdir(scratchDir, { recursive: true });
  const entry = join(scratchDir, 'migrations-entry.ts');
  const outfile = join(scratchDir, `migrations-${Date.now()}.mjs`);
  const lines = [`export * from ${JSON.stringify(join(cwd, file))};`];
  if (await dependsOn(cwd, '@solobrand/auth')) lines.push(`export { authMigrations } from '@solobrand/auth';`);
  await writeFile(entry, lines.join('\n') + '\n');
  try {
    await build({
      absWorkingDir: cwd,
      entryPoints: [entry],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node20',
      logLevel: 'silent',
      nodePaths: [join(cwd, 'node_modules')],
    });
    return (await import(pathToFileURL(outfile).href)) as Record<string, unknown>;
  } catch (e) {
    const errors = (e as { errors?: { text: string }[] }).errors;
    throw new BundleError('cli.build.migrations_failed', { file, detail: errors ? errors.map((x) => x.text).join('; ') : errorText(e) });
  } finally {
    await rm(scratchDir, { recursive: true, force: true });
  }
}

/** The CLI's own @solobrand/db `createSchema` (structurally a SchemaFactory). */
export const defaultSchemaFactory: SchemaFactory = frameworkCreateSchema as unknown as SchemaFactory;

/**
 * `createSchema` from the app's installed @solobrand/db, so the SQL matches the
 * db version the app runs; the CLI's own @solobrand/db when the app has none
 * (or an older one without it).
 */
export async function resolveSchemaFactory(cwd: string): Promise<SchemaFactory> {
  try {
    const href = pathToFileURL(createRequire(join(cwd, 'package.json')).resolve('@solobrand/db')).href;
    const factory = ((await import(href)) as Record<string, unknown>)['createSchema'];
    if (typeof factory === 'function') return factory as SchemaFactory;
  } catch {
    /* not installed in the app: use the CLI's own */
  }
  return defaultSchemaFactory;
}
