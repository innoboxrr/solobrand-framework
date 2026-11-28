# @solobrand/testing

Tests on the real Workers runtime: factories, per-test D1, actingAs.

Part of the [SoloBrand framework](../../README.md). Public API: `src/index.ts` (frozen types, see CONTRIBUTING.md).

```ts
import { createTestApp, defineFactory, assertStatus, assertJsonPath, assertValidationError, assertDatabaseHas } from '@solobrand/testing';
import { kernel } from '../src/kernel';
import { migrations } from '../database/migrations';

const users = defineFactory('users', (n) => ({ email: `user${n}@example.test`, name: `User ${n}` }));

it('creates a post', async () => {
  const t = await createTestApp({ kernel, migrations });     // fresh D1, migrations applied
  const ana = await users.create(t.db);

  const res = await t.actingAs(ana).request('/api/posts', { json: { title: 'Hola' } });
  await assertStatus(res, 201);
  await assertJsonPath(res, 'data.title', 'Hola');
  await assertDatabaseHas(t.db, 'posts', { title: 'Hola', user_id: ana.id });

  await assertStatus(await t.anotherClient().request(`/api/posts/${ana.id}`), 401); // another browser
  await assertValidationError(await t.request('/api/posts', { json: {} }), 'title');
});
```

## The client

`createTestApp({ kernel, migrations, env? })` builds a fresh app per call:

- **D1** — a fresh in-memory SQLite (`better-sqlite3`, Node only, loaded lazily) behind the
  `D1Database` interface, with D1's behaviour where a test can tell: foreign keys on,
  booleans bound as 0/1, `undefined` refused, `batch()` all or nothing, errors prefixed
  `D1_ERROR:`. Pass `env: { DB }` to use another D1 instead (see vitest-pool-workers below).
  `t.db` is `createDatabase(d1)` from `@solobrand/db`; the migrations run through
  `createMigrator(db, migrations).migrate()`.
- **env** — `{ SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: <random>, ...options.env, DB }`.
  Your values win, so `env: { SOLOBRAND_TESTING: '0' }` runs the app as production would.
- **`request(path, init)`** — goes straight through `kernel.fetch` on `https://app.test`.
  `json: value` serializes the body, sets `content-type`, and makes the method POST unless
  you give one. `accept: application/json` by default. Cookies (`Set-Cookie`) persist
  between calls (path, `Max-Age`, `Expires` honoured). `ctx.waitUntil` work is awaited
  before `request()` resolves, so its side effects are visible to the next assertion. The
  response body can be read any number of times.
- **CSRF, like the React kit** — the client picks up the token ONLY from the `X-CSRF-Token`
  response header (login and `GET /auth/csrf` send it); on POST/PUT/PATCH/DELETE it sends it
  back in `X-CSRF-Token` with `Origin` and `Sec-Fetch-Site: same-origin`. A header you pass
  yourself wins (send a forged one to test the 419).
- **`actingAs(user, { via?, scopes? })`** — mutates this client and returns it. Session
  principal by default (`scopes: '*'`); `via: 'token'` carries the given scopes (default
  none). `emailVerifiedAt` is "now" unless the user object has `emailVerifiedAt` or
  `email_verified_at` (pass `null` to test `verified`).
- **`anotherClient()`** — another browser: same app and db, empty cookie jar, no principal.
- **`app`** — return `{ kernel, app }` from your kernel factory and `t.app` is the kernel's
  own application, booted before `createTestApp` resolves. With a bare `Kernel`, it is a
  separate `Application` over the same env with `t.db` bound, built on first use.

### The actingAs hook (security)

`actingAs` does not forge cookies: it sends two headers, and the app's guard honours them
**only** when the app runs with `env.SOLOBRAND_TESTING === '1'` (exactly the string) **and**
`env.SOLOBRAND_TEST_KEY` is ≥ 32 chars and equals the key header (constant-time compare).

```
X-SoloBrand-Test-Principal: base64url(JSON Principal)
X-SoloBrand-Test-Key:       the app's SOLOBRAND_TEST_KEY
```

`createTestApp` generates a fresh key per app; deploys never set these vars, so in
production the headers are inert. The reader is `readTestPrincipal(request, env)` from
`@solobrand/http` (re-exported by `@solobrand/testing` and `@solobrand/testing/hook`) — a
guard calls it first and falls back to its real credential check on `null`.
`testPrincipalMiddleware` does the same as a global middleware. The writer (the headers
`actingAs` sends) is this package's client. Tests prove the hook is ignored with the flag missing / `'0'` /
`'true'` / `1`, without a key, with a short or wrong key, and with a malformed principal.

## Factories

```ts
const posts = defineFactory('posts', (n) => ({ title: `Post ${n}`, user_id: 1 }));
posts.make({ title: 'x' });              // a row, not inserted
await posts.create(db, { user_id: 2 });  // inserted (values bound), returns { ...row, id }
await posts.count(3).createMany(db);     // all three rows with their ids
posts.count(3).makeMany();               // three rows, not inserted
```

The sequence starts at 1 and never repeats within a factory (`count()` views share it).
`factory.count(n).create(db)` inserts n rows and resolves to the last; `createMany` /
`makeMany` return all of them (also exported as functions `createMany(factory, db)`). Table and column names
are validated as identifiers; values are always bound.

## Assertions

`assertStatus` is synchronous; the rest are async (they read the body or the db). They throw `TestAssertionError` with the
body or the table's first rows in the message:

| | |
|---|---|
| `assertStatus(res, 201)` | |
| `assertJsonPath(res, 'data.items.0.id', 3)` | deep equality, or a predicate `(v) => boolean`; returns the value |
| `assertValidationError(res, 'email', key?)` | 422 with `errors.email` non-empty (and containing `key`) |
| `assertNoValidationError(res, 'email')` | |
| `assertDatabaseHas(db, 'posts', { title: 'Hola', deleted_at: null })` | `null` matches `IS NULL`; booleans as 0/1 |
| `assertDatabaseMissing(db, table, where)` / `assertDatabaseCount(db, table, n, where?)` | |

## On @cloudflare/vitest-pool-workers

better-sqlite3 is native and does not load in workerd. On the Workers pool, give
`createTestApp` the pool's D1 — with `isolatedStorage: true` every test gets its own copy,
which is the "fresh D1 per test":

```ts
// vitest.config.ts
import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';
export default defineWorkersConfig({
  test: { poolOptions: { workers: { isolatedStorage: true, wrangler: { configPath: './wrangler.jsonc' } } } },
});

// a test
import { env } from 'cloudflare:test';
const t = await createTestApp({ kernel, migrations, env: { DB: env.DB } });
```

The SQLite adapter is only imported (dynamically) when no `env.DB` is given; if your
bundler still tries to resolve it, alias `better-sqlite3` to an empty module in the
Workers config. Do not set `SOLOBRAND_TESTING` in `wrangler` vars of a deployed env.

## Status

- **Implemented**: `createTestApp` (fresh SQLite D1 or given `env.DB`, migrations, env flags,
  kernel factory returning `Kernel` or `{ kernel, app }`, cookie-jar client, `json` sugar,
  CSRF from the `X-CSRF-Token` response header only, `waitUntil` awaited, re-readable
  bodies), `actingAs` (session/token, scopes, verified state) writing the keyed test-hook
  headers, `anotherClient`, `defineFactory` with sequences and `makeMany`/`createMany`, the
  assertions, `SqliteD1Database` (`@solobrand/testing/sqlite-d1`). The hook READER is
  `@solobrand/http`'s `readTestPrincipal`, re-exported (no copy of its own).
- **Tested**: unit tests against fakes of the db contract and of `createApplication` (D1
  adapter, the re-exported reader's refusal paths, client, factories incl. injection
  attempts, assertions, cookie jar) and **end to end against the real core/http/db/auth**
  (`test/e2e.test.ts`): register → login (CSRF header) → `/auth/me` → protected route →
  forged CSRF 419 → another client 401 → logout; validation envelope; `actingAs` session and
  token through the real `auth` middleware with `testPrincipalMiddleware` in `global`; the
  real guards ignore `actingAs` without the middleware when `SOLOBRAND_TESTING` is not `'1'`;
  `t.app` is the kernel's app. `npm run coverage` green (testing: 89–100 % lines per file).
- **Left (owner named)**:
  - **F3 auth provider**: `authProvider` builds `new SessionGuard(sessions)` without
    `readTestPrincipal`, and `resolvePrincipal` only asks the token guard when there is a
    Bearer header — so with the guards alone `actingAs` is still 401. When F3 wires it, flip
    `GUARDS_READ_HOOK` in `test/e2e.test.ts` to `true` (that test proves actingAs with no
    middleware in `global`). Mind SEC-013 (F1 http + F3): `generateTestKey()` already emits
    `^[0-9a-f]{64}$`, so a stricter key check or an explicit opt-in that `createTestApp`
    passes is compatible with this package.
  - **F5 template**: until then, `testPrincipalMiddleware` in `global` of `app/kernel.ts`
    (and returning `{ kernel, app }` gives tests the real app).
  - Running this package's own suite on vitest-pool-workers is not done.

TERMINADO 2026-11-28
