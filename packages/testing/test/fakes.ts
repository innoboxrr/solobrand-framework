/**
 * Minimal fakes of the contracts @solobrand/testing depends on, while F1/F2
 * implement the real ones: a Database over D1, a Migrator with a tiny Schema,
 * and a Kernel that behaves like the auth kit (session cookie + CSRF + hook).
 */
import type { Database, Migration, Migrator, Primitive, Row, Schema, Blueprint, ColumnDefinition, ForeignDefinition } from '@solobrand/db';
import type { Kernel, Principal } from '@solobrand/http';
import { readTestPrincipal } from '../src/hook.js';

export function fakeDatabase(d1: D1Database): Database {
  const bind = (sql: string, params: readonly Primitive[] = []) => d1.prepare(sql).bind(...params);
  return {
    async select<T extends Row = Row>(sql: string, params?: readonly Primitive[]) {
      return (await bind(sql, params).all<T>()).results;
    },
    async first<T extends Row = Row>(sql: string, params?: readonly Primitive[]) {
      return bind(sql, params).first<T>();
    },
    async execute(sql, params) {
      const result = await bind(sql, params).run();
      return { changes: result.meta.changes, lastRowId: result.meta.last_row_id };
    },
    async batch(statements) {
      await d1.batch(statements.map((s) => bind(s.sql, s.params)));
    },
    table() {
      throw new Error('fake: table() not needed here');
    },
  };
}

type Column = { sql: string };

function blueprint(columns: Column[]): Blueprint {
  const add = (sql: string): ForeignDefinition => {
    const column: Column = { sql };
    columns.push(column);
    const def: ForeignDefinition = {
      nullable: () => def,
      default: (v) => ((column.sql += ` DEFAULT ${typeof v === 'string' ? `'${v}'` : String(v)}`), def),
      unique: () => ((column.sql += ' UNIQUE'), def),
      index: () => def,
      constrained: (table) => ((column.sql += ` REFERENCES ${table ?? 'users'}(id)`), def),
      cascadeOnDelete: () => ((column.sql += ' ON DELETE CASCADE'), def),
      nullOnDelete: () => def,
    };
    return def;
  };
  const no = (): never => {
    throw new Error('fake blueprint: unsupported');
  };
  return {
    id: (name = 'id'): ColumnDefinition => add(`"${name}" INTEGER PRIMARY KEY AUTOINCREMENT`),
    string: (name) => add(`"${name}" TEXT NOT NULL`),
    text: (name) => add(`"${name}" TEXT`),
    integer: (name) => add(`"${name}" INTEGER NOT NULL`),
    bigInteger: (name) => add(`"${name}" INTEGER NOT NULL`),
    boolean: (name) => add(`"${name}" INTEGER NOT NULL DEFAULT 0`),
    datetime: (name) => add(`"${name}" TEXT`),
    date: (name) => add(`"${name}" TEXT`),
    json: (name) => add(`"${name}" TEXT`),
    money: (name) => add(`"${name}" INTEGER NOT NULL`),
    foreignId: (name) => add(`"${name}" INTEGER`),
    timestamps: () => {
      add('"created_at" TEXT');
      add('"updated_at" TEXT');
    },
    softDeletes: () => void add('"deleted_at" TEXT'),
    unique: no,
    index: no,
    dropColumn: no,
  };
}

function fakeSchema(): Schema {
  const statements: string[] = [];
  return {
    create(table, build) {
      const columns: Column[] = [];
      build(blueprint(columns));
      statements.push(`CREATE TABLE "${table}" (${columns.map((c) => c.sql).join(', ')})`);
    },
    table: () => {
      throw new Error('fake schema: table() unsupported');
    },
    drop: (table) => void statements.push(`DROP TABLE "${table}"`),
    dropIfExists: (table) => void statements.push(`DROP TABLE IF EXISTS "${table}"`),
    rename: (from, to) => void statements.push(`ALTER TABLE "${from}" RENAME TO "${to}"`),
    raw: (sql) => void statements.push(sql),
    toSql: () => [...statements],
  };
}

export function fakeMigrator(db: Database, migrations: readonly Migration[]): Migrator {
  return {
    async status() {
      return [];
    },
    async migrate() {
      await db.execute('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT)');
      for (const migration of migrations) {
        const schema = fakeSchema();
        migration.up(schema);
        await db.batch([...schema.toSql().map((sql) => ({ sql })), { sql: 'INSERT INTO _migrations (name, applied_at) VALUES (?, ?)', params: [migration.name, new Date().toISOString()] }]);
      }
      return migrations.map((m) => m.name);
    },
    async rollback() {
      return [];
    },
    async pending() {
      return [];
    },
  };
}

export const migrations: Migration[] = [
  {
    name: '2026_11_28_000001_create_users',
    up: (schema) =>
      schema.create('users', (t) => {
        t.id();
        t.string('email').unique();
        t.text('name');
        t.timestamps();
      }),
    down: (schema) => schema.drop('users'),
  },
  {
    name: '2026_11_28_000002_create_posts',
    up: (schema) =>
      schema.create('posts', (t) => {
        t.id();
        t.foreignId('user_id').constrained('users').cascadeOnDelete();
        t.string('title');
        t.boolean('published');
      }),
    down: (schema) => schema.drop('posts'),
  },
  {
    name: '2026_11_28_000003_create_audit',
    up: (schema) =>
      schema.create('audit', (t) => {
        t.id();
        t.string('event');
      }),
    down: (schema) => schema.drop('audit'),
  },
];

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });

function cookieValue(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

/**
 * A kernel that behaves like the auth kit would: a session cookie, a CSRF
 * token bound to it (sent back in the X-CSRF-Token response header), the test
 * hook consulted by its guard, and a FormRequest-like 422 envelope.
 */
export function fakeKernel(env: Record<string, unknown>): Kernel {
  const db = env['DB'] as D1Database;
  const sessions = new Map<string, { user: Principal; csrf: string }>();
  const SESSION = '__Host-sb_session';

  const guard = (request: Request): Principal | null => {
    const hooked = readTestPrincipal(request, env);
    if (hooked !== null) return hooked;
    const sid = cookieValue(request, SESSION);
    return sid === null ? null : (sessions.get(sid)?.user ?? null);
  };

  return {
    async fetch(request, _env, ctx) {
      const url = new URL(request.url);
      const route = `${request.method} ${url.pathname}`;
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) && url.pathname !== '/login' && url.pathname !== '/echo') {
        const sid = cookieValue(request, SESSION);
        const session = sid === null ? undefined : sessions.get(sid);
        const viaHook = readTestPrincipal(request, env);
        if (viaHook === null && (session === undefined || request.headers.get('x-csrf-token') !== session.csrf)) {
          return json({ data: null, message: 'errors.csrf_mismatch' }, 419);
        }
      }
      switch (route) {
        case 'GET /echo':
          return json({ data: { method: request.method, headers: Object.fromEntries(request.headers), body: await request.text() } });
        case 'POST /echo':
          return json({ data: { method: request.method, headers: Object.fromEntries(request.headers), body: await request.text() } });
        case 'POST /login': {
          const body = (await request.json()) as { email?: string };
          const user = await db.prepare('SELECT id, email FROM users WHERE email = ?').bind(body.email ?? '').first<{ id: number; email: string }>();
          if (user === null) return json({ data: null, errors: { email: ['auth.failed'] } }, 422);
          const sid = crypto.randomUUID();
          const csrf = crypto.randomUUID();
          sessions.set(sid, { user: { ...user, emailVerifiedAt: null, via: 'session', scopes: '*' }, csrf });
          return json({ data: user }, 200, { 'set-cookie': `${SESSION}=${sid}; Path=/; Secure; HttpOnly; SameSite=Lax`, 'x-csrf-token': csrf });
        }
        case 'POST /logout': {
          const sid = cookieValue(request, SESSION);
          if (sid !== null) sessions.delete(sid);
          return new Response(null, { status: 204, headers: { 'set-cookie': `${SESSION}=; Path=/; Max-Age=0; Secure; HttpOnly` } });
        }
        case 'GET /me': {
          const user = guard(request);
          return user === null ? json({ data: null, message: 'errors.unauthenticated' }, 401) : json({ data: user });
        }
        case 'POST /posts': {
          const user = guard(request);
          if (user === null) return json({ data: null, message: 'errors.unauthenticated' }, 401);
          if (user.via === 'token' && user.scopes !== '*' && !user.scopes.includes('posts:write')) return json({ data: null, message: 'errors.forbidden' }, 403);
          const body = (await request.json()) as { title?: unknown };
          if (typeof body.title !== 'string' || body.title === '') return json({ data: null, errors: { title: ['validation.required'] } }, 422);
          const result = await db.prepare('INSERT INTO posts (user_id, title, published) VALUES (?, ?, ?)').bind(user.id, body.title, false).run();
          ctx.waitUntil(
            (async () => {
              await new Promise((r) => setTimeout(r, 5));
              await db.prepare('INSERT INTO audit (event) VALUES (?)').bind(`post.created:${result.meta.last_row_id}`).run();
            })(),
          );
          return json({ data: { id: result.meta.last_row_id, title: body.title } }, 201);
        }
        case 'GET /env':
          return json({ data: { testing: env['SOLOBRAND_TESTING'] ?? null, hasKey: typeof env['SOLOBRAND_TEST_KEY'] === 'string', extra: env['EXTRA'] ?? null } });
        default:
          return json({ data: null, message: 'errors.not_found' }, 404);
      }
    },
  };
}
