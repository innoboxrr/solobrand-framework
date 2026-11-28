# @solobrand/auth

Cookie sessions, scoped API tokens, registration, verification, recovery, gates and policies.

Part of the [SoloBrand framework](../../README.md). Public API: `src/contracts.ts` (frozen, see CONTRIBUTING.md).

## Usage (the app's Worker)

```ts
import { createApplication } from '@solobrand/core';
import { createKernel } from '@solobrand/http';
import { authProvider, authRoutes, authMiddlewareMap, authMigrations, resolveAuthConfig } from '@solobrand/auth';

const auth = { tokens: { scopes: ['posts:read', 'posts:write'] }, verification: { required: true } };
const app = createApplication({ env, providers: [dbProvider, authProvider(auth)] }); // appUrl ← env.APP_URL
export default createKernel({
  app,
  routes: (r) => { authRoutes(r, { verificationRequired: true }); /* app routes… */ },
  middleware: { ...authMiddlewareMap(resolveAuthConfig([auth], env)) },
  global: ['auth.cookies', 'auth.csrf'], // after secure headers / CORS
});
// migrations: [...authMigrations, ...appMigrations]
```

Routes (all FormRequests, named `auth.*`): `POST /auth/register · login · logout · logout-all ·
forgot-password · reset-password · password · email/verify · email/resend`, `GET /auth/me · csrf`,
`GET|POST /auth/tokens`, `DELETE /auth/tokens/:id`. Middleware names: `auth`, `auth:session`,
`auth:token`, `verified`, `guest`, `scope:<s>` (one per declared scope), `auth.cookies`, `auth.csrf`.

## Status — accounts + provider sub-front

**Implemented**
- `DatabaseAccountService` (`AccountService` over the `Database` contract, parameterized SQL):
  register (e-mail trimmed+lowercased, unique; policy = the hasher's `checkPassword` + "not your
  e-mail"), `attempt` (throttle per e-mail+IP with lockout until the window decays, plus a 10×
  budget per IP; a dummy hash is verified for unknown e-mails; re-hash on `needsRehash`),
  verification and reset links (32 random bytes, only SHA-256 stored, single use by an atomic
  `used_at` compare-and-set, expiring, a new link spends the older ones), `resetPassword` (one D1
  batch: new hash + every reset link spent + every session deleted + every API token revoked),
  `changePassword` (current password, throttled, closes sessions, spends reset links), events
  `auth.registered|login|failed|lockout|verified|password_reset|password_changed` (ids only).
- `Throttle` over `auth_attempts` (atomic upsert; keys are SHA-256, no e-mail/IP stored).
- Mails through the `Mailer` port, es/en (`messages/*.json`, mirrored in `accounts/messages.ts`):
  verify, reset, "account already exists" (sent to the owner instead of a register error), "password
  changed". `memoryMailer()` for tests/dev; an unconfigured default that logs no recipient or body.
- Migrations `users`, `email_verifications`, `password_resets`, `auth_attempts`; `authMigrations`
  lists all six auth tables in order.
- `authProvider(config)` / `createAuthProvider(config, parts)`: config validated at boot (defaults ←
  app config `auth` ← argument, section-partial, https `appUrl` except localhost); binds every
  `authTokens` entry (gate pending, see below), the session/token guards (`authGuards`) and
  `authMiddlewareToken`; es/en messages of every auth piece.
- Middleware: a request with `Authorization: Bearer` is judged by the token ONLY (http's `csrf`
  exempts bearer requests, so a cookie riding along never counts); `auth:session` refuses bearer
  requests; `auth.csrf` requires the session's token only when the session is valid; `auth.cookies`
  is idempotent.
- No enumeration over HTTP: register and forgot-password answer the same status and bytes;
  forgot-password and resend run in `waitUntil` (timing says nothing); login answers the same body for
  unknown e-mail and wrong password, and does one hash verification either way.

**Tested** (accounts 41 + provider 28, real SQLite via `node:sqlite` behind `Database`, the real
core Application, http Kernel and db Migrator): enumeration (status, body bytes, hash-work count,
PBKDF2 timing bucket, deferred mail), brute force (lockout, decay, other IP unaffected, IP spray cap,
429 + Retry-After), reset token reuse, concurrent reuse, reset link after password change, older
link after newer used, reset revokes sessions + API tokens, another user's verification link (not
spent, not burned), bearer + cookie on CSRF-exempt requests, token cannot mint tokens, another user's
token id → 404, CSRF 419 without token or with foreign Origin, config refusals, es/en sync. Mutation
check: removing the bearer rule or the verification-owner rule turns those tests red.

**Left**
- `authTokens.gate` is bound to a `notImplemented('F3 auth gate')` factory until the gate sub-front
  lands: swap `defaultAuthParts.gate`.
- Routes and middleware are plugged in by the app (`authRoutes`, `authMiddlewareMap`): the kernel
  owns its router and middleware map, so a provider cannot add them — see CONTRACT-CHANGES.md.
- The `actingAs()` test hook in the guards (CONTRACT-CHANGES, testing) is not wired: pending decision.
- `register` hashes in both branches, but a new account does two more writes than a taken one; the
  answer is identical, the timing is close, not equal. With `verification.required` off, a caller who
  just registered can learn whether the address pre-existed by trying to log in with their password.
