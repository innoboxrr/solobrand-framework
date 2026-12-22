# @solobrand/auth

Cookie sessions, scoped API tokens, registration, verification, recovery, gates and policies.

Part of the [SoloBrand framework](../../README.md). Public API: `src/contracts.ts` (frozen, see CONTRIBUTING.md).

## Usage (the app's Worker)

```ts
import { createApplication } from '@solobrand/core';
import { createKernel } from '@solobrand/http';
import { authProvider, authMigrations } from '@solobrand/auth';

const app = createApplication({ env, providers: [dbProvider, authProvider({ tokens: { scopes: ['posts:read'] } })] }); // appUrl ← env.APP_URL
export default createKernel({ app, routes: (r) => { /* app routes… */ }, global: ['secure-headers', 'cors'] });
// migrations: [...authMigrations, ...appMigrations]
```

The provider contributes to the http `KernelRegistry`: the `/auth` routes, the middleware `auth`,
`verified`, `guest`, `auth.cookies`, `auth.csrf`, the factories `auth:<session|token>` and
`scope:<name>` (any name), and the globals `auth.cookies` → `auth.csrf` (after the app's own; list
them in `global` to place them yourself). Mount `/auth` elsewhere with `authRoutes(r, { prefix })`
(the provider then skips its mount). Opt out with `authProvider(config, { kernel: false })` and wire
`authRoutes` + `authMiddlewareTable(config)` by hand. `authMiddlewareMap` is deprecated and returns
`{}`, so old `{ ...authMiddlewareMap(config) }` spreads keep working.

Routes (all FormRequests, named `auth.*`): `POST /auth/register · login · logout · logout-all ·
forgot-password · password/reset · password · email/verify · email/resend`, `GET /auth/me · session · csrf`,
`GET|POST /auth/tokens`, `DELETE /auth/tokens/:id`. Middleware names: `auth`, `auth:session`,
`auth:token`, `verified`, `guest`, `scope:<s>`, `auth.cookies`, `auth.csrf`.

## Sign in with Google or an email link, through SoloBrand (P24-35)

No OAuth client or secret in the app: SoloBrand authenticates the visitor and the app redeems a
one-time code from its server. `platform` is anything with `services.call` (`@solobrand/platform`).

```ts
// GET /auth/google → send the visitor to Google
const begun = await beginIdentity(platform, { provider: 'google', returnTo: 'https://my-app.example/auth/return' });
if (begun.ok) return redirect(begun.value.redirectTo!, { 'set-cookie': begun.value.setCookie });

// GET /auth/return → who came back (once), then find or create YOUR user and its session
const done = await completeIdentity(platform, request);
if (done.ok) { /* done.value.identity: { email, emailVerified, name, provider, sub } */ }
```

`provider: 'email'` (with `email`) sends a one-time link (15 min) instead. The state lives in
`__Host-sb_identity` on the visitor; `completeIdentity` refuses a code that came back to another
browser. The service is off until SoloBrand turns `identity` on.

## OAuth 2.1 for the app's own MCP (P26-22-F2)

`OAuthServer` is the app's authorization server without HTTP: public clients, single-use codes bound
to PKCE S256, one-hour access tokens, rotating refresh tokens, revocation. Its pages and routes are
`appMcp({ oauth: true })` of `@solobrand/mcp/runtime`. Its tokens (`sboa_`, `sbor_`) are not API tokens:
the `token` guard does not accept them. Tables `sb_oauth_*` are created on first use and pruned by
`pruneAuth`; `tokens.revokeAll(userId)` and any password change end a person's connections.

## API tokens and the gate (AUD-28)

A session carries every scope and the gate decides by the policy alone, as always. **An API
token is denied by the gate unless the ability declares a scope the token holds** (`createGate({
scopes })` / `requireScope`), **or the token holds `*`**, **or the policy check itself looks at
the token's scopes** (`(u) => hasScope(u, 'posts:write')`, what generated policies do). An
ability that declares nothing — `ownerPolicy`, `define('profile.edit', () => true)` — is
session-only; a `before` hook cannot admit a token there (it can still deny). `logout-all`,
`logout`, `password` and the token routes are session-only too: a leaked token can neither sign
its owner out everywhere nor mint more tokens.

## Credential version, prune, limits

- **`users.auth_version`** (migration `2026_11_28_000003_…`, after `sessions`) goes up in the
  same batch as every new password hash. A session stores the version its login VERIFIED and is
  refused (and deleted) when it is not the account's current one, so a login that checked the old
  password and lands after a reset or a change gets nothing usable; the known-device row is bound
  to the verified hash, and a re-hash or a password change only writes over the credential it
  checked (AUD-23).
- **`pruneAuth(app)`** deletes idle / expired / stale-version sessions, ended `auth_attempts`
  windows and used or expired links. The template's Worker calls it from `scheduled` (daily cron in
  `wrangler.jsonc`) (AUD-29).
- **Per-source limits** (AUD-24): register, forgot-password, reset-password and the verification
  resend count one request per IP (/64) before any hashing or mailing; 429 past
  `throttle.maxAttempts × 4` per window. Every mail throttle counts first (AUD-25).

## Status — API tokens sub-front

Details and the full rule list: [`src/tokens/README.md`](src/tokens/README.md).

**Implemented**
- `api_tokens` migration (`0001_01_01_000003_…`, after `users`); `DbTokenManager` (`issue` / `revoke` /
  `revokeAll` / `list`), `TokenGuard`, `tokenAuthMiddleware` (`auth:token`), `scopeMiddleware`
  (`scope:<name>`), `principalHasScope`, es/en `tokenMessages`.
- Tokens `sb_<id>_<secret>` (32 random bytes) shown once, only SHA-256(secret) stored; lookup by id then
  `timingSafeEqual` against the stored or a dummy hash; `Authorization: Bearer` only (query string and
  cookies ignored); scopes declared in config (undeclared refuses `issue`, `*` only if declared) and
  re-filtered against the config on every request; revocation and expiry immediate (unreadable expiry
  fails closed); deleted user refused; `last_used_at` at most once per minute (conditional UPDATE).

**Tested** (tokens 56, real SQLite via `node:sqlite` behind `Database`): guessed id + wrong secret,
secret moved to another id, stolen hash, revoked, expired at the instant, deleted user (with and without
the FK cascade), scope escalation (tampered column, narrowed config, missing scope → 403), timing (same
crypto work on every failure path), `?token=` / cookie ignored, once-per-minute touch. Security review
@ `150c5a1`: no finding (security/FINDINGS.md, "Reviewed, no finding").

- `actingAs()` hook: the token guard reads http's `readTestPrincipal` first (only a `via: 'token'`
  principal, scopes cut to the declared ones) and falls through to the bearer check on null; it never
  authenticates without `SOLOBRAND_TESTING=1` and the matching key (tested). `readTestPrincipal: false`
  turns it off.

**Left**
- Pruning old revoked/expired `api_tokens` rows: `pruneAuth` leaves them (the list shows them).

## Status — accounts + provider sub-front

**Implemented**
- `DatabaseAccountService` (`AccountService` over the `Database` contract, parameterized SQL):
  register (e-mail trimmed+lowercased, unique; policy = the hasher's `checkPassword` + "not your
  e-mail"), `attempt` (three counters — e-mail+IP, IP, account — counted atomically BEFORE the password
  is verified, so concurrent guesses cannot slip past the lockout (SEC-006); the IP and account budgets
  are 10× `maxAttempts`, IPv6 is bucketed by /64, a success gives the shared IP budget back and a reset
  lifts the account lockout (SEC-007); a known device (`__Host-sb_device`, set after
  each login, only a digest stored, bound to the password hash) skips the account counter with its own
  budget, so a targeted lockout does not lock out the owner's browser (SEC-011); a dummy hash is verified for unknown e-mails; re-hash on
  `needsRehash`); device trust is resolved FIRST, so a known device spends only its own budget and
  nobody on the owner's NAT can lock it out (AUD-26),
  verification and reset links (32 random bytes, only SHA-256 stored, single use by an atomic
  `used_at` compare-and-set, expiring, a new link spends the older ones), `resetPassword` (one D1
  batch: new hash + every reset link spent + every session deleted + every API token revoked),
  `changePassword` (current password, throttled, closes sessions, revokes API tokens — AUD-27 —,
  spends reset links), events
  `auth.registered|login|failed|lockout|verified|password_reset|password_changed` (ids only).
- `Throttle` over `auth_attempts` (atomic upsert; keys are SHA-256, no e-mail/IP stored).
- Mails through the `Mailer` port, es/en (`messages/*.json`, mirrored in `accounts/messages.ts`):
  verify, reset, "account already exists" (sent to the owner instead of a register error), "password
  changed". `memoryMailer()` for tests/dev; an unconfigured default that logs no recipient or body.
- Migrations `users`, `email_verifications`, `password_resets`, `auth_attempts`; `authMigrations`
  lists all six auth tables in order.
- `authProvider(config)` / `createAuthProvider(config, parts)`: config validated at boot (defaults ←
  app config `auth` ← argument, section-partial, https `appUrl` except localhost); binds every
  `authTokens` entry (the gate: one deny-by-default `createGate()` per app, policy errors logged with
  ids only), the session/token guards (`authGuards`) and
  `authMiddlewareToken`; es/en messages of every auth piece.
- Middleware: a request with `Authorization: Bearer` is judged by the token ONLY (http's `csrf`
  exempts bearer requests, so a cookie riding along never counts); `auth:session` refuses bearer
  requests; `auth.csrf` requires the session's token only when the session is valid; `auth.cookies`
  is idempotent.
- No enumeration over HTTP: register and forgot-password answer the same status and bytes;
  register, forgot-password and resend mail in `waitUntil` (timing says nothing), and register does
  the same database work before answering in both branches; login answers the same body for
  unknown e-mail and wrong password, does one hash verification and the same statements either way
  (the device lookup always runs, AUD-30).

**Tested** (accounts 54 + provider 41, real SQLite via `node:sqlite` behind `Database`, the real
core Application, http Kernel and db Migrator): enumeration (status, body bytes, hash-work count,
PBKDF2 work counted with a `deriveBits` spy — not milliseconds, deferred mail), brute force (lockout, decay, other IP unaffected, IP spray cap, concurrent
guesses, account cap across /64s, NAT budget, 429 + Retry-After), the gate through `can()`, reset token reuse, concurrent reuse, reset link after password change, older
link after newer used, reset revokes sessions + API tokens, another user's verification link (not
spent, not burned), bearer + cookie on CSRF-exempt requests, token cannot mint tokens, another user's
token id → 404, CSRF 419 without token or with foreign Origin, config refusals, es/en sync, KernelRegistry wiring (registry only, old hand wiring
without duplicates, custom prefix, `kernel: false`, unknown `auth:<guard>` fails the build). Mutation
check: removing the bearer rule or the verification-owner rule turns those tests red.

**Left**
- **F5 (template/golden), whose owner is active:** `templates/app/app/kernel.ts` can drop the
  `authRoutes(...)` call, the `...authMiddlewareMap(auth)` spread and `auth.cookies`/`auth.csrf` from
  `global` (keep them there only to fix their order). Nothing breaks if it waits: both are now no-ops.
- `actingAs()` hook: wired — the guards get `readTestPrincipal` only under `testHookAllowed(env)`
  (SEC-013, provider part); `auth.csrf` asks for the token only for a real cookie session, never for a
  hook principal. SEC-013 is Fixed (http's `testKeyAcceptable` + this provider gate).
- SEC-011: the owner on a NEW device during an attack is still capped (no mailed one-time login link
  yet); a password reset lifts it.
- With `verification.required` off, a caller who just registered can learn whether the address
  pre-existed by trying to log in with their password (inherent to open registration).

TERMINADO 2026-11-28

## Status — crypto + passwords + sessions sub-front

Details in `src/sessions/README.md`.

**Implemented**: `crypto/` (randomToken ≥ 32 B base64url, sha256Hex, timingSafeEqual);
`Pbkdf2PasswordHasher` (`pbkdf2_sha256$it$salt$hash`, needsRehash, boot-time refusal above the
Workers cap of 100 000, `fakeVerify`), `checkPassword` (length, common passwords, es/en keys);
`DatabaseSessionManager` (`__Host-sb_session`, only SHA-256 stored, idle + absolute expiry,
rotation on login, `last_seen_at` ≤ once a minute, logout / logoutEverywhere / pruneExpired, CSRF
bound to the session; `token(ctx)` is http's `CsrfTokenSource`; the token is delivered in the
`X-CSRF-Token` header of the login response), `SessionGuard` (reads the `actingAs()` hook first
when given one), `createSessionsTable`.

**Tested**: 56 tests — fixation, stolen cookie after logout, idle/absolute expiry, tampered and
tossed cookies, CSRF across sessions / tampered / rotated, timing-safe compare reads every byte,
OpenSSL PBKDF2 vector, planted high-iteration hash, test hook off outside `SOLOBRAND_TESTING=1`.

**Left**: nothing. The provider wired the test hook into `SessionGuard` and `auth.cookies` uses
`clearPendingSessionCookies` (ebdf1a4). No open finding in `security/FINDINGS.md` is ours.

TERMINADO 2026-11-28
