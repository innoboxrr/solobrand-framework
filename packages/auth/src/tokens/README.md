# API tokens (F3 · `@solobrand/auth`, sub-front tokens)

Sanctum-like personal access tokens for Workers + D1.

```ts
import { createTokenManager, createTokenGuard, tokenAuthMiddleware, scopeMiddleware, createApiTokensTable } from './tokens/index.js';

const options = { db, config: { tokens: { scopes: ['posts:read', 'posts:write'], defaultTtlDays: 90, prefix: 'sb_' } }, clock };
const tokens = createTokenManager(options);
const issued = await tokens.issue(user.id, 'CLI', ['posts:read']); // issued.value.plainText shown ONCE
const guard = createTokenGuard(options);
middleware: { 'auth:token': tokenAuthMiddleware(guard), 'scope:posts:read': scopeMiddleware('posts:read') }
```

## Rules (each one has a test in `tokens.test.ts`)

- Token = `<prefix><id>_<secret>`, secret = 32 random bytes (base64url). Only `SHA-256(secret)` is stored in `api_tokens.token_hash`; no column contains the secret.
- Lookup by id, then constant-time compare (`timingSafeEqual` from `../crypto`). Unknown id, wrong secret and malformed tokens do the same crypto work (one SHA-256 + one 64-byte compare against a dummy hash).
- Read ONLY from `Authorization: Bearer`. `?token=`, `?access_token=` and cookies are ignored.
- Scopes must be declared in `AuthConfig.tokens.scopes`; an undeclared scope refuses `issue` (nothing written). `*` only if declared. At request time a token only carries scopes that are *still* declared (a scope removed from config — `*` included — stops working at once; a tampered `scopes` column cannot escalate).
- Revocation and expiry checked on every request (expired at the exact instant; unreadable `expires_at` fails closed). Corrupt scopes JSON → refused.
- Token of a deleted user → refused (owner is re-read on each request; the FK also cascades).
- `last_used_at` written at most once per minute (JS check + conditional `UPDATE … WHERE last_used_at <= now-60s` for concurrent requests); refused tokens are never touched.
- `issue` validates name (1–100), TTL (integer 1–3650 days, `null` = no expiry, default from config) and that the user exists.
- `revoke(userId, tokenId)` only by the owner. `revokeAll(userId)` (extra, for password reset / account deletion) revokes every live token.
- Errors are translation keys (`tokenMessages`, es + en); middleware throws `AppError('unauthenticated' | 'forbidden')`.

## For the provider / integrator console

- `createApiTokensTable` — Migration `0001_01_01_000003_create_api_tokens_table` (must run after `users`).
- `createTokenManager(options)` → bind to `authTokens.tokens`. `createTokenGuard(options)` → the `token` guard.
- `tokenAuthMiddleware(guard)` → `auth:token`; `scopeMiddleware(name)` → `scope:<name>`; `principalHasScope(p, s)` for the combined `auth` middleware or gates.
- `options.findUser(id)` overrides the default `SELECT id, email, email_verified_at FROM users WHERE id = ?` (e.g. if `users` gains soft deletes, filter them there).
- `tokenMessages` → add to the translator (`i18n.add('es', tokenMessages.es)`).

## Status

- **Implemented:** migration, `DbTokenManager` (issue / revoke / revokeAll / list), `TokenGuard`, `auth:token` and `scope:<name>` middleware factories, strict token/bearer parsing, es/en messages. Uses the shared `../crypto` helpers (the temporary local copy is gone).
- **Tested:** 56 tests over a real in-memory SQLite (`node:sqlite`, tests only) behind the `Database` contract: format, migration shape, issue/revoke/list, and attacks — guessed id + wrong secret, secret moved to another id, stolen hash, revoked, expired, deleted user, scope escalation (tampered column, config narrowed, missing scope → 403), timing (same work on every failure path, compare without early exit), query-string/cookie token ignored, once-per-minute touch.
- **actingAs() hook:** the guard reads `readTestPrincipal` (`@solobrand/http`) first — only `via: 'token'` principals, scopes cut to the declared ones; null (always, outside `SOLOBRAND_TESTING=1` + key) falls through to the bearer check. `readTestPrincipal: false` disables it.
- **Left:** running the migration through the real `Schema`/`Migrator` once `@solobrand/db` lands (the test checks the Blueprint calls, the DDL is the db front's); pruning old revoked/expired rows (a scheduled job, not yet specified).
