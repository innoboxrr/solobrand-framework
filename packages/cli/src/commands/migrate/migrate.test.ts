import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BundleError, type MigrationLike, type SchemaFactory } from '../../bundle/index.js';
import { makeDevCommand } from '../dev/index.js';
import { fakeRunner, makeCtx, tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { nodeRunner, type Runner } from '../support/process.js';
import { makeTestCommand } from '../test/index.js';
import { databaseBinding, downSql, lastAppliedFrom, loadAppMigrations, makeMigrateCommand, MIGRATIONS_DIR, sqlFile, type LoadedMigrations } from './index.js';

const installed = () => '/bin/tool';
const VITEST = fileURLToPath(new URL('../../../../../node_modules/vitest/vitest.mjs', import.meta.url));
const missing = () => null;

/** A Schema stand-in: each call records a statement; the state is the list of tables. */
const createSchema: SchemaFactory = (state?: unknown) => {
  const tables = new Set(state instanceof Set ? (state as Set<string>) : []);
  const sql: string[] = [];
  const schema = {
    create: (n: string) => {
      tables.add(n);
      sql.push(`CREATE TABLE "${n}" (id)`);
    },
    dropIfExists: (n: string) => {
      tables.delete(n);
      sql.push(`DROP TABLE IF EXISTS "${n}";`);
    },
    toSql: () => sql,
    state: { clone: () => new Set(tables) },
  };
  return schema as unknown as ReturnType<SchemaFactory>;
};

const mig = (name: string, table: string, down = true): MigrationLike =>
  ({
    name,
    up: (s: { create(n: string): void }) => s.create(table),
    ...(down ? { down: (s: { dropIfExists(n: string): void }) => s.dropIfExists(table) } : {}),
  }) as unknown as MigrationLike;

const loaded: LoadedMigrations = { list: [mig('2026_01_01_000001_create_users', 'users'), mig('2026_01_02_000001_create_flights', 'flights', false), mig('2026_01_03_000001_create_seats', 'seats')], createSchema };
const load = () => Promise.resolve(loaded);

describe('sb dev / sb test', () => {
  it('a missing tool is a clear error with the install command (exit 1), nothing run', async () => {
    for (const [cmd, tool] of [
      [makeDevCommand, 'wrangler'],
      [makeTestCommand, 'vitest'],
    ] as const) {
      const runner = fakeRunner();
      const ctx = makeCtx(tempDir());
      expect(await cmd({ runner, resolve: missing }).run(ctx)).toBe(1);
      expect(ctx.text()).toContain(`npm install -D ${tool}`);
      expect(runner.calls).toEqual([]);
    }
  });

  it('runs through npx --no-install (never downloads), forwarding flags and args', async () => {
    const runner = fakeRunner();
    const cwd = tempDir();
    expect(await makeDevCommand({ runner, resolve: installed }).run(makeCtx(cwd, ['--ip', '0.0.0.0'], { port: '9000' }))).toBe(0);
    expect(runner.calls[0]).toMatchObject({ cmd: 'npx', args: ['--no-install', 'wrangler', 'dev', '--port=9000', '--ip', '0.0.0.0'], options: { cwd, capture: false } });
    expect(await makeTestCommand({ runner, resolve: installed }).run(makeCtx(cwd, ['tests/a.test.ts']))).toBe(0);
    expect(runner.calls[1]?.args).toEqual(['--no-install', 'vitest', 'run', 'tests/a.test.ts']);
  });

  it('--json captures the tool output into the report; a failing tool exits 1', async () => {
    const runner = fakeRunner(() => ({ code: 3, stdout: 'FAIL x', stderr: 'boom' }));
    const ctx = makeCtx(tempDir(), [], { json: true });
    expect(await makeTestCommand({ runner, resolve: installed }).run(ctx)).toBe(1);
    expect(runner.calls[0]?.options.capture).toBe(true);
    expect(ctx.out.collected).toMatchObject({ tool: 'vitest', exitCode: 3, stdout: 'FAIL x', stderr: 'boom' });
  });

  it('sb test asks vitest for plain text when piped (CI tee into .solobrand/test.log), not in a terminal (FRAMEWORK-ISSUES #16)', async () => {
    const piped = fakeRunner();
    expect(await makeTestCommand({ runner: piped, resolve: installed, isTTY: () => false, env: {} }).run(makeCtx(tempDir()))).toBe(0);
    expect(piped.calls[0]?.options.env).toEqual({ NO_COLOR: '1' });
    const terminal = fakeRunner();
    await makeTestCommand({ runner: terminal, resolve: installed, isTTY: () => true, env: {} }).run(makeCtx(tempDir()));
    expect(terminal.calls[0]?.options.env).toBeUndefined();
    const forced = fakeRunner();
    await makeTestCommand({ runner: forced, resolve: installed, isTTY: () => false, env: { FORCE_COLOR: '1' } }).run(makeCtx(tempDir()));
    expect(forced.calls[0]?.options.env).toBeUndefined();
  });

  it('a real vitest run, piped, prints a Tests line the build report can read', async () => {
    const cwd = tempDir();
    writeFiles(cwd, { 'a.test.mjs': "it('a', () => {}); it('b', () => {});", 'package.json': '{"type":"module"}' });
    // The real vitest, as a GitHub runner sees it (CI set, colours on unless NO_COLOR), through `sb test`'s env.
    let out = '';
    const runner: Runner = async (_cmd, args, options) => {
      const env = { ...options.env, CI: 'true', GITHUB_ACTIONS: 'true', FORCE_COLOR: undefined, NO_COLOR: options.env?.['NO_COLOR'] };
      const r = await nodeRunner(process.execPath, [VITEST, ...args.slice(3), '--globals', '--root', cwd], { cwd, capture: true, env });
      out = r.stdout;
      return r;
    };
    expect(await makeTestCommand({ runner, resolve: installed, isTTY: () => false, env: {} }).run(makeCtx(cwd))).toBe(0);
    // What the report step greps: `grep -E '^\s*Tests\s' .solobrand/test.log`.
    const line = out.split(/\r?\n/).filter((l) => /^\s*Tests\s/.test(l)).pop();
    expect(line).toMatch(/2 passed/);
  }, 60_000);

  it('no npx at all says so', async () => {
    const ctx = makeCtx(tempDir());
    expect(await makeDevCommand({ runner: fakeRunner(() => ({ code: 127, missing: true })), resolve: installed }).run(ctx)).toBe(1);
    expect(ctx.text()).toContain('npx');
  });
});

describe('sb dev builds web/ first (FRAMEWORK-ISSUES #14)', () => {
  const WRANGLER = ['// local', '{ "name": "x", "assets": { "directory": "web/dist", "binding": "ASSETS" }, }'].join('\n');
  const recordingWeb = () => {
    const calls: [string, string][] = [];
    const web = async (from: string, to: string) => {
      calls.push([from, to]);
      writeFiles(to, { 'index.html': '<!doctype html>' });
    };
    return { calls, web };
  };

  it('builds web/ into assets.directory, then runs wrangler dev (which finds web/dist)', async () => {
    const cwd = tempDir();
    writeFiles(cwd, { 'wrangler.jsonc': WRANGLER, 'web/index.html': '<!doctype html>' });
    const { calls, web } = recordingWeb();
    const runner = fakeRunner(() => {
      expect(existsSync(join(cwd, 'web', 'dist', 'index.html'))).toBe(true);
      return { code: 0 };
    });
    const ctx = makeCtx(cwd);
    expect(await makeDevCommand({ runner, resolve: installed, web }).run(ctx)).toBe(0);
    expect(calls).toEqual([[join(cwd, 'web'), join(cwd, 'web', 'dist')]]);
    expect(ctx.text()).toContain('web/dist');
    expect(runner.calls).toHaveLength(1);
  });

  it('without web/index.html or without assets in wrangler.jsonc, it only runs wrangler', async () => {
    for (const files of [{ 'wrangler.jsonc': WRANGLER }, { 'wrangler.jsonc': '{ "name": "x" }', 'web/index.html': 'x' }] as Record<string, string>[]) {
      const cwd = tempDir();
      writeFiles(cwd, files);
      const { calls, web } = recordingWeb();
      const runner = fakeRunner();
      expect(await makeDevCommand({ runner, resolve: installed, web }).run(makeCtx(cwd))).toBe(0);
      expect(calls).toEqual([]);
      expect(runner.calls).toHaveLength(1);
    }
  });

  it('refuses an assets.directory Vite would wipe (the app, web/, a folder with sources); a failed build stops before wrangler', async () => {
    for (const [dir, extra] of [['.', {}], ['web', {}], ['../elsewhere', {}], ['web/src', { 'web/src/main.tsx': 'x' }]] as const) {
      const cwd = tempDir();
      writeFiles(cwd, { 'wrangler.jsonc': `{ "assets": { "directory": "${dir}" } }`, 'web/index.html': 'x', ...extra });
      const { calls, web } = recordingWeb();
      const runner = fakeRunner();
      const ctx = makeCtx(cwd);
      expect(await makeDevCommand({ runner, resolve: installed, web }).run(ctx)).toBe(1);
      expect(calls).toEqual([]);
      expect(runner.calls).toEqual([]);
      expect(existsSync(join(cwd, 'web', 'index.html'))).toBe(true);
    }
    const cwd = tempDir();
    writeFiles(cwd, { 'wrangler.jsonc': WRANGLER, 'web/index.html': 'x' });
    const runner = fakeRunner();
    const failing = async () => {
      throw new BundleError('cli.build.web_failed', { detail: 'boom' });
    };
    const ctx = makeCtx(cwd);
    expect(await makeDevCommand({ runner, resolve: installed, web: failing }).run(ctx)).toBe(1);
    expect(ctx.text()).toContain('boom');
    expect(runner.calls).toEqual([]);
  });
});

describe('sb migrate', () => {
  it('compiles to .solobrand/migrations/<name>.sql and applies with wrangler --local', async () => {
    const cwd = tempDir();
    const runner = fakeRunner();
    const ctx = makeCtx(cwd);
    expect(await makeMigrateCommand({ runner, resolve: installed, load }).run(ctx)).toBe(0);
    expect(readdirSync(join(cwd, MIGRATIONS_DIR)).sort()).toEqual(['2026_01_01_000001_create_users.sql', '2026_01_02_000001_create_flights.sql', '2026_01_03_000001_create_seats.sql']);
    expect(readFileSync(join(cwd, MIGRATIONS_DIR, '2026_01_01_000001_create_users.sql'), 'utf8')).toContain('CREATE TABLE "users" (id);');
    expect(runner.calls[0]?.args).toEqual(['--no-install', 'wrangler', 'd1', 'migrations', 'apply', 'DB', '--local']);
    // a second run rewrites nothing and applies again (wrangler skips what is applied)
    expect(await makeMigrateCommand({ runner, resolve: installed, load }).run(makeCtx(cwd))).toBe(0);
  });

  it('--pretend prints the SQL, writes nothing and needs no wrangler', async () => {
    const cwd = tempDir();
    const runner = fakeRunner();
    const ctx = makeCtx(cwd, [], { pretend: true });
    expect(await makeMigrateCommand({ runner, resolve: missing, load }).run(ctx)).toBe(0);
    expect(ctx.text()).toContain('CREATE TABLE "seats" (id);');
    expect(existsSync(join(cwd, MIGRATIONS_DIR))).toBe(false);
    expect(runner.calls).toEqual([]);
  });

  it('the binding comes from wrangler.jsonc or --database, and must be an identifier (exit 2)', async () => {
    const cwd = tempDir();
    writeFiles(cwd, { 'wrangler.jsonc': '{ // c\n "d1_databases": [ { "binding": "MAIN", "database_name": "x" } ] }' });
    expect(await databaseBinding(makeCtx(cwd))).toBe('MAIN');
    expect(await databaseBinding(makeCtx(cwd, [], { database: 'OTHER' }))).toBe('OTHER');
    expect(await databaseBinding(makeCtx(tempDir()))).toBe('DB');
    const ctx = makeCtx(cwd, [], { database: 'DB; rm -rf /' });
    expect(await makeMigrateCommand({ runner: fakeRunner(), resolve: installed, load }).run(ctx)).toBe(2);
  });

  it('a wrangler failure exits 1; a missing wrangler too', async () => {
    expect(await makeMigrateCommand({ runner: fakeRunner(() => ({ code: 1 })), resolve: installed, load }).run(makeCtx(tempDir()))).toBe(1);
    expect(await makeMigrateCommand({ runner: fakeRunner(), resolve: missing, load }).run(makeCtx(tempDir()))).toBe(1);
  });

  it('--rollback runs the last applied migration down() and forgets it', async () => {
    const runner = fakeRunner((c) => (c.args.includes('--json') ? { stdout: 'noise\n[{"results":[{"name":"2026_01_03_000001_create_seats.sql"}],"success":true}]' } : {}));
    const ctx = makeCtx(tempDir(), [], { rollback: true });
    expect(await makeMigrateCommand({ runner, resolve: installed, load }).run(ctx)).toBe(0);
    const exec = runner.calls[1]?.args ?? [];
    expect(exec.slice(0, 7)).toEqual(['--no-install', 'wrangler', 'd1', 'execute', 'DB', '--local', '--file']);
    expect(exec[7]).toMatch(/rollback-2026_01_03_000001_create_seats\.sql$/);
    expect(existsSync(exec[7] ?? '')).toBe(false); // the temp file is removed afterwards
  });

  it('AUD-40: --rollback through a real child process — the SQL reaches wrangler whole, in a --file, never a multi-line argument', async () => {
    const dir = tempDir('sb-fake-wrangler-');
    const log = join(dir, 'log.jsonl');
    const B = String.fromCharCode(92);
    writeFileSync(
      join(dir, 'rec.mjs'),
      [
        "import { appendFileSync, readFileSync } from 'node:fs';",
        'const argv = process.argv.slice(2);',
        "const at = argv.indexOf('--file');",
        "const file = at === -1 ? null : readFileSync(argv[at + 1], 'utf8');",
        `appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv, file }) + '\\n');`,
        "if (argv.includes('--json')) process.stdout.write(JSON.stringify([{ results: [{ name: '2026_01_03_000001_create_seats.sql' }] }]));",
      ].join('\n'),
    );
    // On Windows the fake is a .cmd, like npx.cmd: cmd.exe is what used to cut the SQL at its first line break.
    const windows = process.platform === 'win32';
    const fake = join(dir, windows ? 'wrangler.cmd' : 'wrangler');
    writeFileSync(fake, windows ? `@"${process.execPath}" "${dir}${B}rec.mjs" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${dir}/rec.mjs" "$@"\n`);
    chmodSync(fake, 0o755);
    const runner: Runner = (cmd, args, options) => {
      expect([cmd, ...args.slice(0, 2)]).toEqual(['npx', '--no-install', 'wrangler']);
      return nodeRunner(fake, args.slice(2), { ...options, capture: true });
    };
    const cwd = tempDir();
    expect(await makeMigrateCommand({ runner, resolve: installed, load }).run(makeCtx(cwd, [], { rollback: true }))).toBe(0);
    const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { argv: string[]; file: string | null });
    expect(calls).toHaveLength(2);
    for (const c of calls) for (const a of c.argv) expect(a).not.toMatch(/[\r\n]/);
    expect(calls[1]?.argv.slice(0, 5)).toEqual(['d1', 'execute', 'DB', '--local', '--file']);
    expect(calls[1]?.file).toContain('DROP TABLE IF EXISTS "seats";');
    expect(calls[1]?.file).toContain("DELETE FROM d1_migrations WHERE name = '2026_01_03_000001_create_seats.sql';");
    expect(readdirSync(join(cwd, '.solobrand', 'tmp'))).toEqual([]);
  });

  it('--rollback --pretend prints the down SQL only', async () => {
    const runner = fakeRunner(() => ({ stdout: '[{"results":[{"name":"2026_01_01_000001_create_users.sql"}]}]' }));
    const ctx = makeCtx(tempDir(), [], { rollback: true, pretend: true });
    expect(await makeMigrateCommand({ runner, resolve: installed, load }).run(ctx)).toBe(0);
    expect(runner.calls).toHaveLength(1);
    expect(ctx.text()).toContain('DROP TABLE IF EXISTS "users";');
  });

  it('security: a hostile name in d1_migrations is never put into SQL', async () => {
    const runner = fakeRunner(() => ({ stdout: `[{"results":[{"name":"x'; DROP TABLE users; --.sql"}]}]` }));
    const ctx = makeCtx(tempDir(), [], { rollback: true });
    expect(await makeMigrateCommand({ runner, resolve: installed, load }).run(ctx)).toBe(1);
    expect(runner.calls).toHaveLength(1);
  });

  it('--rollback: nothing applied, no down(), unknown name, wrangler failing', async () => {
    const answer = (name: string | null) => fakeRunner((c) => (c.args.includes('--json') ? { stdout: name === null ? '[{"results":[]}]' : `[{"results":[{"name":"${name}"}]}]` } : { code: 2 }));
    expect(await makeMigrateCommand({ runner: answer(null), resolve: installed, load }).run(makeCtx(tempDir(), [], { rollback: true }))).toBe(1);
    expect(await makeMigrateCommand({ runner: answer('2026_01_02_000001_create_flights.sql'), resolve: installed, load }).run(makeCtx(tempDir(), [], { rollback: true }))).toBe(1);
    expect(await makeMigrateCommand({ runner: answer('9999_x.sql'), resolve: installed, load }).run(makeCtx(tempDir(), [], { rollback: true }))).toBe(1);
    expect(await makeMigrateCommand({ runner: answer('2026_01_01_000001_create_users.sql'), resolve: installed, load }).run(makeCtx(tempDir(), [], { rollback: true }))).toBe(1);
    expect(await makeMigrateCommand({ runner: fakeRunner(), resolve: missing, load }).run(makeCtx(tempDir(), [], { rollback: true }))).toBe(1);
  });

  it('helpers', () => {
    expect(sqlFile('m', ['A;', 'B'])).toBe('-- m: compiled by sb migrate from the TypeScript migration. Do not edit; edit the migration.\nA;\nB;\n');
    expect(lastAppliedFrom('garbage')).toBeNull();
    expect(lastAppliedFrom('[{"results":[{"name":1}]}]')).toBeNull();
    expect(lastAppliedFrom('{}')).toBeNull();
    expect(downSql(loaded.list, 'nope', createSchema)).toBeNull();
  });

  it('an app without migrations files compiles nothing', async () => {
    expect(await loadAppMigrations(tempDir())).toEqual({ list: [], createSchema: null });
  });

  it('a broken migrations module is a translated error (exit 1)', async () => {
    const cwd = tempDir();
    writeFiles(cwd, { 'database/index.ts': 'export const allMigrations = 42;\n', 'package.json': '{}' });
    const ctx = makeCtx(cwd);
    expect(await makeMigrateCommand({ runner: fakeRunner(), resolve: installed }).run(ctx)).toBe(1);
    expect(ctx.text()).toContain('database/index.ts');
  });
});
