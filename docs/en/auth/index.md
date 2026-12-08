---
title: Authentication
outline: deep
---

# Authentication

SoloBrand apps come with authentication already built. You don't write a login controller, hash passwords yourself or decide how a session cookie is made: `@solobrand/auth` does all of it, and your app only **configures** it. Every secret it hands out (session, API token, verification link, reset link) is random, at least 32 bytes from `crypto.getRandomValues`, shown once, and stored only as its SHA-256 hash.

## Overview

The package gives you:

- [cookie sessions](./sessions) for browsers, with CSRF protection;
- [scoped API tokens](./tokens) for scripts and other servers;
- [registration and login](./registration), throttled and without account enumeration;
- [e-mail verification](./verification) and [password reset](./password-reset);
- a deny-by-default [gate with policies](../authorization).

Every text a person reads (`auth.failed`, `auth.unauthenticated`, `auth.throttled`, …) is a translation key with `es` and `en` texts that the provider registers. Override any of them in your `lang/*.json`.

## Guards

A guard turns a request into a `Principal`, or `null`. It never throws for a bad credential.

| Guard | Reads | Principal `via` | `scopes` |
|---|---|---|---|
| `session` | the `__Host-sb_session` cookie | `'session'` | `'*'` (everything) |
| `token` | `Authorization: Bearer <token>` only | `'token'` | the token's scopes, still declared in config |

```ts
interface Principal {
  readonly id: number;
  readonly email: string;
  readonly emailVerifiedAt: string | null;
  readonly via: 'session' | 'token';
  readonly scopes: readonly string[] | '*';
}
```

A request that carries `Authorization: Bearer …` is judged **by the token only**. A session cookie that rides along never counts, because bearer requests are exempt from the CSRF check (see [Security](../security)).

## Installing the auth provider

The app template already registers it in `bootstrap/app.ts`:

```ts
import { authProvider } from '@solobrand/auth';

export function providers(): ServiceProvider[] {
  return [
    new DatabaseServiceProvider(),
    authProvider(),            // reads config/auth.ts (the `auth` section)
    new AuthServiceProvider(), // registers your policies
    new AppServiceProvider(),
  ];
}
```

`authProvider(config?, options?)` binds everything in `authTokens` (`config`, `hasher`, `sessions`, `tokens`, `accounts`, `gate`, `mailer`), the guards, the named middleware and the `/auth` routes. Its configuration is merged as **defaults ← the app's `auth` config section ← the argument**, section by section, and validated once at boot:

```ts
authProvider({ throttle: { maxAttempts: 3 } }); // decaySeconds keeps its default
```

### Configuration

| Key | Default | Meaning |
|---|---|---|
| `session.cookie` | `'__Host-sb_session'` | Cookie name |
| `session.idleMinutes` | `120` | An unused session expires after this |
| `session.absoluteDays` | `30` | A session expires this long after login, used or not |
| `session.sameSite` | `'Lax'` | `'Lax'` or `'Strict'` |
| `tokens.scopes` | `[]` | Scopes an API token may carry |
| `tokens.defaultTtlDays` | `90` | Token lifetime; `null` = no expiry (discouraged) |
| `tokens.prefix` | `'sb_'` | Tokens look like `sb_<id>_<secret>` |
| `passwords.minLength` | `8` | Minimum length, in code points. Never below 8; an app raises it in `config/auth.ts` |
| `passwords.rejectCommon` | `false` | Refuse the common-password list; `false` = any password of `minLength` ([policy](./registration#passwords)) |
| `passwords.iterations` | `100000` | PBKDF2-SHA256 iterations (the Cloudflare Workers maximum) |
| `verification.required` | `false` | `app.json` → `auth.verify_email` |
| `verification.ttlMinutes` | `1440` | Lifetime of a verification link |
| `reset.ttlMinutes` | `60` | Lifetime of a reset link (single use) |
| `throttle.maxAttempts` | `5` | Failed logins per e-mail + IP per window |
| `throttle.decaySeconds` | `900` | Throttle window |
| `appUrl` | `env.APP_URL` | The app's own origin, used in e-mail links; `https` except on localhost |

### Migrations

Run the auth tables before your own:

```ts
import { authMigrations } from '@solobrand/auth';
import { migrations } from './migrations/index.js';

export const allMigrations = [...authMigrations, ...migrations];
```

`authMigrations` creates `users`, `sessions`, `api_tokens`, `email_verifications`, `password_resets` and `auth_attempts`. The generator never writes these tables. (`sb build` puts `authMigrations` first on its own when your app depends on `@solobrand/auth`.)

### The `/auth` routes

| Method and path | Middleware | Page |
|---|---|---|
| `POST /auth/register` | `guest` | [Registration and login](./registration) |
| `POST /auth/login` | `guest` | [Registration and login](./registration) |
| `POST /auth/logout` | `auth:session` | [Sessions](./sessions) |
| `POST /auth/logout-all` | `auth` | [Sessions](./sessions) |
| `POST /auth/forgot-password` · `POST /auth/password/reset` | — | [Password reset](./password-reset) |
| `POST /auth/password` | `auth:session` | [Registration and login](./registration) |
| `POST /auth/email/verify` · `POST /auth/email/resend` | — · `auth:session` (a browser session; an API token gets 401) | [Email verification](./verification) |
| `GET /auth/me` | `auth` | below |
| `GET /auth/session` | — | below |
| `GET /auth/csrf` | — (a guest gets `204`, no token) | [Security](../security) |
| `GET /auth/tokens` · `POST /auth/tokens` · `DELETE /auth/tokens/:id` | `auth:session` | [API tokens and scopes](./tokens) |

Every route is a FormRequest named `auth.*` (`auth.login`, `auth.tokens.store`, …). To mount them under another prefix, call `authRoutes(router, { prefix: '/account' })` in your routes; the provider then skips its own mount. To wire everything by hand, pass `authProvider(config, { kernel: false })` and use `authRoutes` plus `authMiddlewareTable(config)`.

The provider also adds two global middleware, `auth.cookies` (writes the session cookie and the `X-CSRF-Token` header) and `auth.csrf`, after your app's own globals. List them in your kernel's `global` only if you need to place them yourself.

## Protecting routes

The provider registers these named middleware:

| Name | Lets through | Otherwise |
|---|---|---|
| `auth` | a valid session **or** a valid API token | `401` |
| `auth:session` | a session only (a request with `Authorization: Bearer` is refused) | `401` |
| `auth:token` | an API token only | `401` |
| `verified` | a signed-in user whose e-mail is verified | `403` `auth.email_not_verified` |
| `scope:<name>` | a principal carrying that scope (sessions carry all) | `403` `auth.tokens.missing_scope` |
| `guest` | only when **not** signed in | `403` `auth.guest_only` |

```ts
router.group({ prefix: '/api', middleware: ['auth'] }, (r) => {
  r.get('/posts', IndexPostRequest);
  r.post('/posts', StorePostRequest).middleware('verified');
});
```

Being signed in is not the same as being allowed: what a user may do to a row is decided by the [gate](../authorization).

## Who is logged in

After an `auth*` middleware runs, the principal is `ctx.user` (it is `null` for guests):

```ts
class StorePostRequest extends FormRequest {
  override readonly status = 201;

  override authorize(ctx: HttpContext) {
    return ctx.user !== null;
  }

  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>) {
    const db = ctx.container.make(dbTokens.database);
    const id = await Post.query(db).insert({ ...input, user_id: ctx.user!.id });
    return { id };
  }
}
```

From the browser, `GET /auth/me` answers `{ data: { user, via, scopes } }` for any signed-in principal, and `401` for a guest. `GET /auth/session` answers the same for a signed-in principal and `200 { data: { user: null, via: null, scopes: [] } }` for a guest (a Bearer token that does not authenticate is still `401`): it is what the React kit loads on every page, so a public page leaves no `401` in the console (from 0.1.22; before, the kit loaded `/auth/me`). The `user` never contains `password_hash`. In React, `useAuth()` from `@solobrand/react` gives you the same user (see [Frontend](../frontend)).
