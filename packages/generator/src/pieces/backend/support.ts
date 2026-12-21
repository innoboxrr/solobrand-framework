/**
 * App-level backend files (generated once per app, `model = null`):
 * `app/http/support.ts` (the helpers every generated request uses), the
 * routes and policies indexes, and `tests/support.ts` (kind `once`).
 */
import type { AppSpec, GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, q, render, type Lines } from './code.js';
import { allModels } from './info.js';

const SUPPORT = `${GENERATED_HEADER}
import { AppError } from '@solobrand/core';
import { authTokens } from '@solobrand/auth';
import { dbTokens, type Row } from '@solobrand/db';
import type { HttpContext, Principal } from '@solobrand/http';
import { platformExecutionToken, platformToken } from '@solobrand/platform';
import type { Rule } from '@solobrand/validation';

/** What the helpers need of a model class (its statics). */
export interface Resource {
  readonly subject: string;
  readonly table: string;
  readonly softDeletes: boolean;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;

function ident(name: string): string {
  if (!IDENT.test(name)) throw new AppError('internal', 'errors.internal');
  return name;
}

/** The authenticated principal; routes behind \`auth\` always have one. */
export function userOf(ctx: HttpContext): Principal {
  if (ctx.user === null) throw new AppError('unauthenticated');
  return ctx.user;
}

/** Class-level abilities (index, store): asks the gate with the model's subject. */
export async function allows(ctx: HttpContext, ability: string, resource: Resource): Promise<boolean> {
  if (ctx.user === null) return false;
  const gate = ctx.container.make(authTokens.gate);
  return gate.allows(ctx.user, ability, { __subject: resource.subject });
}

/**
 * Row-level abilities (show, update, destroy): loads the row and asks the
 * gate with it. Someone who may not see it gets 404, never 403, so a row's
 * existence is not leaked.
 */
export async function authorizeRecord(ctx: HttpContext, ability: string, resource: Resource): Promise<boolean> {
  if (ctx.user === null) return false;
  const row = await findRecord(ctx, resource);
  const gate = ctx.container.make(authTokens.gate);
  await gate.authorize(ctx.user, ability, { ...row, __subject: resource.subject }, { hide: true });
  return true;
}

/** The row named by the route's \`:id\` (soft-deleted rows do not exist). Cached for the request. */
export async function findRecord<T extends Row = Row>(ctx: HttpContext, resource: Resource): Promise<T> {
  const raw = ctx.params['id'] ?? '';
  const id = /^[1-9][0-9]{0,15}$/.test(raw) ? Number(raw) : null;
  if (id === null) throw new AppError('not_found');
  const cacheKey = \`record:\${resource.table}:\${id}\`;
  const cached = ctx.locals.get(cacheKey);
  if (cached !== undefined) return cached as T;
  const db = ctx.container.make(dbTokens.database);
  let query = db.table<T>(resource.table).where('id', id);
  if (resource.softDeletes) query = query.whereNull('deleted_at');
  const row = await query.firstOrFail();
  ctx.locals.set(cacheKey, row);
  return row;
}

/** Only the allowed keys of the validated input (mass assignment allowlist). */
export function pick<T extends Row>(input: Readonly<Record<string, unknown>>, fillable: readonly string[]): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const k of fillable) if (Object.prototype.hasOwnProperty.call(input, k)) out[k] = input[k];
  return out as Partial<T>;
}

/** \`?page=\` and \`?per_page=\` (1..100), defaulting to 1 and 15. */
export function pageOf(ctx: HttpContext): { page: number; perPage: number } {
  const int = (v: string | null, def: number, max: number): number => {
    const n = v !== null && /^[0-9]{1,6}$/.test(v) ? Number(v) : def;
    return Math.min(Math.max(n, 1), max);
  };
  return { page: int(ctx.query.get('page'), 1, 100000), perPage: int(ctx.query.get('per_page'), 15, 100) };
}

/** \`?q=\` as a LIKE pattern (at most 100 characters; always a bound parameter). */
export function searchOf(ctx: HttpContext): string | null {
  const v = (ctx.query.get('q') ?? '').trim().slice(0, 100);
  return v === '' ? null : \`%\${v}%\`;
}

/** The app clock (tests can freeze it); datetime casts store it as UTC ISO. */
export function now(ctx: HttpContext): Date {
  return ctx.app.clock.now();
}

/**
 * A foreign key must point at a row the current user owns: otherwise anyone
 * could attach their records to someone else's (an IDOR through the FK).
 */
export function ownedBy(ctx: HttpContext, table: string, ownerColumn: string, options: { softDeletes?: boolean } = {}): Rule {
  const userId = ctx.user?.id ?? null;
  const sql = \`select id from \${ident(table)} where id = ? and \${ident(ownerColumn)} = ?\${options.softDeletes ? ' and deleted_at is null' : ''} limit 1\`;
  return {
    name: 'owned_by',
    async validate(value) {
      const id = typeof value === 'number' ? value : typeof value === 'string' && /^[0-9]{1,16}$/.test(value) ? Number(value) : NaN;
      if (userId === null || !Number.isSafeInteger(id)) return { ok: false, messageKey: 'validation.exists' };
      const db = ctx.container.make(dbTokens.database);
      const row = await db.first(sql, [id, userId]);
      return row === null ? { ok: false, messageKey: 'validation.exists' } : { ok: true, value: id };
    },
  };
}

/** The CRM contact: which field of the row holds each part (app.json \`contact\`). */
export interface ContactFields {
  readonly name?: string;
  readonly email?: string;
  readonly phone?: string;
}

export type Contact = { name?: string; email?: string; phone?: string };

/** The contact of a row, from the fields app.json names; empty parts are left out. */
export function contactOf(row: Readonly<Record<string, unknown>>, fields: ContactFields): Contact | undefined {
  const out: Contact = {};
  for (const part of ['name', 'email', 'phone'] as const) {
    const field = fields[part];
    const value = field === undefined ? undefined : row[field];
    if (typeof value === 'string' && value.trim() !== '') out[part] = value.trim();
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Emits a CRM event after success. Never fails the request: the platform client queues and retries. */
export async function emit(ctx: HttpContext, type: string, data: Readonly<Record<string, unknown>>, contact?: Contact): Promise<void> {
  if (!ctx.container.has(platformToken)) {
    ctx.app.logger.warn('platform client not bound; event dropped', { type });
    return;
  }
  try {
    // The request's ExecutionContext, so delivery runs in waitUntil and never delays the response.
    if (!ctx.container.has(platformExecutionToken) && ctx.execution !== undefined) ctx.container.instance(platformExecutionToken, ctx.execution);
    await ctx.container.make(platformToken).events.emit({ type, data, ...(contact !== undefined ? { contact } : {}) });
  } catch (error) {
    ctx.app.logger.error('event emit failed', { type, error: String(error) });
  }
}
`;

export function supportFile(): GeneratedFile {
  return { path: 'app/http/support.ts', contents: SUPPORT, kind: 'generated', generator: 'request' };
}

export function routesIndex(app: AppSpec): GeneratedFile {
  const models = allModels(app);
  const routed = Object.values(app.actions ?? {}).some((a) => a.route !== undefined);
  const lines: Lines = [
    GENERATED_HEADER,
    "import type { Router } from '@solobrand/http';",
    ...models.map((m) => `import { ${m.camel}Routes } from ${q(`./${m.kebab}.js`)};`),
    routed ? "import { actionRoutes } from './actions.js';" : null,
    '',
    'export function registerRoutes(router: Router): void {',
    ...models.map((m) => `  ${m.camel}Routes(router);`),
    routed ? '  actionRoutes(router);' : null,
    '}',
  ];
  return { path: 'app/routes/index.ts', contents: render(lines), kind: 'generated', generator: 'routes' };
}

export function policiesIndex(app: AppSpec): GeneratedFile {
  const models = allModels(app);
  const lines: Lines = [
    GENERATED_HEADER,
    "import type { Gate } from '@solobrand/auth';",
    ...models.map((m) => `import { ${m.name}Policy } from ${q(`./${m.name}Policy.js`)};`),
    '',
    '/** Call from a provider\'s boot(): `registerPolicies(app.make(authTokens.gate))`. */',
    'export function registerPolicies(gate: Gate): void {',
    ...models.map((m) => `  gate.policy(${q(m.name)}, ${m.name}Policy);`),
    '}',
  ];
  return { path: 'app/policies/index.ts', contents: render(lines), kind: 'generated', generator: 'policy' };
}

const TEST_SUPPORT = `// Written once by @solobrand/generator; from here on it is yours.
// Users sign in for real (POST /auth/register + /auth/login): the session cookie and its
// CSRF token are the ones production uses, so the generated tests cover auth end to end.
import { authMigrations } from '@solobrand/auth';
import { createTestApp, type TestApp } from '@solobrand/testing';
import { kernel } from '../app/kernel.js';
import { migrations } from '../database/migrations/index.js';

export const PASSWORD = 'correct horse battery staple 42';

export async function makeApp(): Promise<TestApp> {
  return createTestApp({ kernel, migrations: [...authMigrations, ...migrations] });
}

/** Registers a user through /auth/register (on a throwaway client) and returns its id. */
export async function createUser(t: TestApp, email: string): Promise<{ id: number; email: string }> {
  const res = await t.anotherClient().request('/auth/register', { method: 'POST', json: { email, password: PASSWORD } });
  if (res.status !== 202) throw new Error(\`register \${email}: \${res.status} \${await res.text()}\`);
  const row = await t.db.first<{ id: number }>('select id from users where email = ?', [email]);
  if (row === null) throw new Error(\`register \${email}: no user row\`);
  return { id: row.id, email };
}

/** Logs \`client\` in as \`user\` (session cookie + CSRF token kept by the client). */
export async function signIn(client: TestApp, user: { email: string }): Promise<TestApp> {
  const res = await client.request('/auth/login', { method: 'POST', json: { email: user.email, password: PASSWORD } });
  if (res.status !== 200) throw new Error(\`login \${user.email}: \${res.status} \${await res.text()}\`);
  return client;
}

/** A real API token for \`user\` with exactly \`scopes\` (issued on a separate client). */
export async function tokenFor(t: TestApp, user: { email: string }, scopes: readonly string[]): Promise<string> {
  const client = await signIn(t.anotherClient(), user);
  const res = await client.request('/auth/tokens', { method: 'POST', json: { name: 'test', scopes } });
  if (res.status !== 201) throw new Error(\`token: \${res.status} \${await res.text()}\`);
  return (await res.json<{ data: { token: string } }>()).data.token;
}
`;

export function testSupportFile(): GeneratedFile {
  return { path: 'tests/support.ts', contents: TEST_SUPPORT, kind: 'once', generator: 'test' };
}
