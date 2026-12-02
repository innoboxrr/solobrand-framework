---
title: Testing
outline: deep
---

# Testing

SoloBrand apps are tested the way they run: every test sends real requests through the real HTTP kernel, with the real middleware, auth and validation, against a **fresh D1 database** with every migration applied. `@solobrand/testing` gives you that app, a client that behaves like a browser, factories, `actingAs()` and assertions for responses and the database.

```ts
import { createTestApp, defineFactory, assertStatus, assertJsonPath, assertValidationError, assertDatabaseHas } from '@solobrand/testing';
import { it } from 'vitest';
import { kernel } from '../app/kernel.js';
import { allMigrations } from '../database/index.js';

const users = defineFactory('users', (n) => ({ email: `user${n}@example.test`, name: `User ${n}` }));

it('creates a post', async () => {
  const t = await createTestApp({ kernel, migrations: allMigrations }); // fresh D1, migrations applied
  const ana = await users.create(t.db);

  const res = await t.actingAs(ana).request('/api/posts', { json: { title: 'Hola' } });
  assertStatus(res, 201);
  await assertJsonPath(res, 'data.title', 'Hola');
  await assertDatabaseHas(t.db, 'posts', { title: 'Hola', user_id: ana.id });

  assertStatus(await t.anotherClient().request('/api/posts'), 401); // another browser, signed out
  await assertValidationError(await t.request('/api/posts', { json: {} }), 'title');
});
```

## Running tests

Tests live in `tests/` and run with vitest:

```bash
npm test            # "test": "sb test"
npx vitest run      # the same suite, directly
```

The template's `vitest.config.ts` runs them in Node against an in-memory D1:

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
```

A new app already has tests: `tests/auth.test.ts` proves authentication comes done (register, login, `/auth/me`, logout, a wrong password, CSRF 419, secure headers, no CORS for a foreign origin), and `sb generate` writes `tests/<model>.test.ts` for every model (a guest gets 401, the happy path, 422 with the fields at fault, another user gets 404). If one of these fails, the wiring is broken, not your code.

`tests/support.ts` is written once and then belongs to you. It builds the app with the app's own kernel and migrations:

```ts
import { createTestApp, type TestApp } from '@solobrand/testing';
import { kernel } from '../app/kernel.js';
import { allMigrations } from '../database/index.js';

export const TEST_ENV: Record<string, unknown> = { APP_URL: 'http://localhost:8787' };

export async function makeApp(env: Record<string, unknown> = {}): Promise<TestApp> {
  return createTestApp({ kernel, migrations: allMigrations, env: { ...TEST_ENV, ...env } });
}
```

It also exports `createUser(t, email)` (a user row the guards can resolve) and `registerAndLogin(t, email?)` (registers and logs in through the real endpoints).

## The test client

`createTestApp({ kernel, migrations, env? })` returns a `TestApp`:

```ts
export interface TestApp {
  readonly app: Application;
  readonly db: Database;
  request(path: string, init?: RequestInit & { json?: unknown }): Promise<TestResponse>;
  actingAs(user: { id: number; email: string }, options?: { via?: Principal['via']; scopes?: readonly string[] }): TestApp;
  anotherClient(): TestApp;
}
```

`kernel` is a function of `env` that returns a `Kernel`, or `{ kernel, app }`. Return the pair and `t.app` is the kernel's own application, booted before `createTestApp` resolves, so `t.app.make(...)` works in the test. With a bare `Kernel`, `t.app` is a separate application over the same env with `t.db` bound.

### Making requests

`request(path, init)` goes straight through `kernel.fetch` on `https://app.test`:

- `json: value` serializes the body, sets `content-type`, and makes the method `POST` unless you give one.
- `accept: application/json` is sent by default.
- Cookies from `Set-Cookie` persist between calls, like a browser (path, `Max-Age` and `Expires` honoured).
- Work scheduled with `ctx.waitUntil` is awaited before `request()` resolves, so its side effects (a mail, a CRM event) are visible to the next assertion.
- The response body can be read any number of times.

```ts
const res = await t.request('/api/bookings/1', { method: 'PATCH', json: { party_size: 4 } });
const body = await res.json<{ data: { party_size: number } }>();
```

### CSRF, like the browser

The client picks up the CSRF token only from the `X-CSRF-Token` **response header** (the login response and `GET /auth/csrf` send it), exactly as the React kit does. On `POST`, `PUT`, `PATCH` and `DELETE` it sends it back in `X-CSRF-Token`, with `Origin` and `Sec-Fetch-Site: same-origin`. A header you pass yourself wins, which is how you test the 419:

```ts
await registerAndLogin(t);
const res = await t.request('/auth/logout', { method: 'POST', headers: { 'x-csrf-token': 'forged' } });
assertStatus(res, 419);
```

### Another browser

`anotherClient()` is a second, independent client: the same app and database, an empty cookie jar and no principal. Use it for "someone else gets 404" and "the session is not shared" tests:

```ts
assertStatus(await t.anotherClient().request('/auth/me'), 401);
```

### Assertions

`assertStatus` is synchronous; the others are async because they read the body or the database. A failure throws `TestAssertionError` with the body, or the table's first rows, in its message.

| Assertion | Checks |
|---|---|
| `assertStatus(res, 201)` | The status |
| `assertJsonPath(res, 'data.items.0.id', 3)` | Deep equality at a path, or a predicate `(v) => boolean`; returns the value |
| `assertValidationError(res, 'email', key?)` | 422 with `errors.email` non-empty (and containing `key`) |
| `assertNoValidationError(res, 'email')` | No error for that field |
| `assertDatabaseHas(db, 'posts', { title: 'Hola', deleted_at: null })` | A matching row exists; `null` matches `IS NULL`, booleans compare as 0/1 |
| `assertDatabaseMissing(db, table, where)` | No matching row |
| `assertDatabaseCount(db, table, n, where?)` | Exactly `n` matching rows |

`jsonPath(value, path)` reads a path without asserting.

## Factories

`defineFactory(table, (seq) => row)` describes a row; `seq` starts at 1 and never repeats within a factory, so unique columns stay unique:

```ts
import { defineFactory } from '@solobrand/testing';

const posts = defineFactory('posts', (n) => ({ title: `Post ${n}`, user_id: 1 }));

posts.make({ title: 'x' });                // a row, not inserted
await posts.create(t.db, { user_id: 2 });  // inserted, returns { ...row, id }
await posts.count(3).createMany(t.db);     // all three rows, in order, with their ids
posts.count(3).makeMany();                 // three rows, not inserted
```

`count(n).create(db)` inserts `n` rows and resolves to the last one. `makeMany` and `createMany` are also exported as functions (`createMany(factory, db)`). Table and column names are validated as identifiers and every value is bound.

`sb generate` writes a factory per model in `database/factories/<Name>Factory.ts`:

```ts
const aliceCustomer = await CustomerFactory.create(t.db, { user_id: alice.id });
```

## Database in tests

Every `createTestApp` call gets its own database, with your migrations applied through the real migrator. `t.db` is the app's `Database` (`createDatabase` from `@solobrand/db`), so you can seed and inspect with the same API the app uses:

```ts
await t.db.execute('update bookings set status = ? where id = ?', ['confirmed', id]);
const row = await t.db.first('select * from bookings where id = ?', [id]);
```

By default the database is an in-memory SQLite (`better-sqlite3`, Node only, loaded lazily) behind the `D1Database` interface, with D1's behaviour wherever a test could tell: foreign keys on, booleans bound as 0/1, `undefined` refused, `batch()` all or nothing, errors prefixed `D1_ERROR:`.

### On the Workers runtime

To run on the real Workers runtime with `@cloudflare/vitest-pool-workers`, give `createTestApp` the pool's D1. With `isolatedStorage: true` every test gets its own copy — the fresh D1 per test:

```ts
// vitest.config.ts
import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig({
  test: { poolOptions: { workers: { isolatedStorage: true, wrangler: { configPath: './wrangler.jsonc' } } } },
});
```

```ts
// a test
import { env } from 'cloudflare:test';

const t = await createTestApp({ kernel, migrations: allMigrations, env: { DB: env.DB } });
```

The SQLite adapter is imported only when no `env.DB` is given; if your bundler still tries to resolve `better-sqlite3`, alias it to an empty module in the Workers config.

The framework itself is checked this way on every push: the golden test's `workers` step (`golden/workers/`) runs the golden scenario on workerd with a real D1 and R2 — migrations on D1, two accounts kept apart, the API through the app's real entry (`SELF`) — with `@cloudflare/vitest-pool-workers` 0.12 (the line that supports vitest 3.2). Run it with `npm run golden -- --only=build,generate,typecheck,test,workers`.

### The environment

The app sees `{ SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: <random>, ...options.env, DB }`. Your values win, so `env: { SOLOBRAND_TESTING: '0' }` runs the app exactly as production would — `actingAs()` then has no effect.

## `actingAs`

`actingAs(user, options?)` makes the client's next requests authenticate as `user`, without logging in through the forms. It mutates the client and returns it:

```ts
const alice = await createUser(t, 'alice@example.com');

await t.actingAs(alice).request('/api/bookings');                                   // a session principal
await t.actingAs(alice, { via: 'token', scopes: ['bookings:read'] }).request('/api/bookings'); // an API token
```

- By default the principal is a **session** with every scope (`'*'`).
- `via: 'token'` carries exactly the scopes you pass (none by default), and the token guard cuts them to the scopes declared in config.
- `emailVerifiedAt` is "now" unless the user object has `emailVerifiedAt` or `email_verified_at`; pass `null` to test the `verified` middleware.

### How it works, and why it is safe

`actingAs` forges no cookie. It sends two headers:

```text
X-SoloBrand-Test-Principal: base64url(JSON Principal)
X-SoloBrand-Test-Key:       the app's SOLOBRAND_TEST_KEY
```

The session and token guards honour them **only** when the app runs with `env.SOLOBRAND_TESTING === '1'` (exactly that string) **and** `env.SOLOBRAND_TEST_KEY` looks like a generated key — 64 hex or at least 43 base64url characters, at least 8 distinct ones, no repeating pattern and no placeholder word — and equals the key header, compared in constant time. `createTestApp` generates a fresh key per app with `generateTestKey()`. A typed key such as `aaaa…` leaves the hook off, and the kernel logs a warning at boot (`http.test_hook_enabled`, never the key) when the flag is on outside localhost, loopback or a `.test` origin. Deploys never set these variables, so in production the headers are inert.

::: danger
Never set `SOLOBRAND_TESTING` or `SOLOBRAND_TEST_KEY` on a deployed app, not even "to debug". With both set, anyone who learns the key can act as any user. See [Known pitfalls](./pitfalls).
:::
