# auth · crypto + passwords + sessions (F3 sub-front)

Owned files: `src/crypto/**`, `src/passwords/**`, `src/sessions/**`.

## Usage

```ts
import { Pbkdf2PasswordHasher, checkPassword } from './passwords/index.js';
import { createSessionManager, SessionGuard, sessionCookies, createSessionsTable } from './sessions/index.js';

const hasher = new Pbkdf2PasswordHasher({ iterations: config.passwords.iterations });
const problems = checkPassword(input.password, { minLength: config.passwords.minLength }); // translation keys

const sessions = createSessionManager({ db, config: config.session, clock: app.clock });
const guard = new SessionGuard(sessions);   // Guard 'session'
// Register `sessionCookies` as a global middleware: login()/logout() queue the
// Set-Cookie line on ctx.locals and this middleware writes it onto the response.
await sessions.login(ctx, user);             // rotates; sets ctx.user
await sessions.verifyCsrf(ctx);              // reads X-CSRF-Token; constant time
```

## Design

- **Crypto** (`crypto/`): `randomToken()` (≥ 32 random bytes, base64url), `sha256Hex()`,
  `timingSafeEqual()` (no early exit; time depends only on the length of the second argument),
  `base64UrlEncode/Decode`, `randomBytes`. WebCrypto only.
- **Passwords** (`passwords/`): PBKDF2-HMAC-SHA256, format `pbkdf2_sha256$<it>$<salt>$<hash>`
  (16-byte salt, 32-byte key, base64url), interoperable with OpenSSL. `needsRehash` when iterations,
  salt or key are weaker than configured, or the hash is not ours. Malformed hashes return `false`
  after doing the same work (no timing oracle); `fakeVerify` for "no such user". `checkPassword`
  returns translation keys (`auth.password.too_short|too_long|too_common`, es + en in
  `passwordMessages`) — length in code points, ~500 common passwords (en + es), repeated patterns.
- **Sessions** (`sessions/`): table `sessions(id_hash, user_id, csrf_hash, last_seen_at, expires_at,
  ip, user_agent, created_at)`. Cookie `__Host-sb_session` = opaque 32-byte token; DB keeps only
  its SHA-256. Idle and absolute expiry, rotation on login (old id deleted in the same D1 batch as the
  insert), `last_seen_at` written at most once a minute, `logout`, `logoutEverywhere`, `pruneExpired`.
  CSRF token = HMAC-SHA256(session token, `solobrand.csrf.v1`), stored as SHA-256 in `csrf_hash`,
  rotates with the session; `token(ctx)` is @solobrand/http's `CsrfTokenSource` (`csrf({ tokens: sessions })`); `csrfToken(ctx)` / `verifyCsrf(ctx, token?)` for app code. The login response also carries the token in an `X-CSRF-Token` header (the testing front's proposal), and a cookie naming no live session is cleared (`Max-Age=0`).

## Status

**Implemented**
- `crypto/`: all helpers above.
- `passwords/`: `Pbkdf2PasswordHasher` (implements `PasswordHasher`), `parsePasswordHash`,
  `checkPassword`, `isCommonPassword`, `COMMON_PASSWORDS`, `passwordMessages`.
- `sessions/`: `DatabaseSessionManager` (implements `SessionManager` + `SessionCsrf`, whose `token(ctx)` is http's `CsrfTokenSource`),
  `SessionGuard` (implements `Guard`), `sessionCookies` middleware / `applySessionCookies` / `clearPendingSessionCookies`,
  `createSessionsTable` migration, `readCookie`, `serializeSessionCookie`.

**Tested** (`*.test.ts`, 55 tests)
- Crypto: entropy/length, base64url round-trip, SHA-256 vector, timing-safe compare reads every byte.
- Passwords: format, salting, OpenSSL vector, tampered/malformed hashes, planted high-iteration hash
  refused, needsRehash, boot-time refusal above the Workers cap, oversized input, policy (length,
  common list, es/en keys).
- Sessions attacks: **fixation** (planted real and made-up ids, rotation for same user),
  **stolen cookie after logout** (and `logoutEverywhere`, deleted user), **expired idle / absolute**,
  **tampered cookie** (bit flips, truncation, junk, SQL, oversized, wrong name, cookie tossing),
  CSRF bound to the session (cross-session, header, tampered, rotation, unauthenticated), touch
  throttling, per-request caching, migration columns.

- `SessionGuard(sessions, { readTestPrincipal })`: the `actingAs()` hook is read first; null falls
  through to the cookie check. Tested with the real hook: off unless `SOLOBRAND_TESTING=1` + key.

**Left / notes**
- Cloudflare Workers caps PBKDF2 at **100 000** iterations: the contract default is now 100 000
  (integrator decision, applied). The hasher refuses > `maxIterations` at construction.
- `@solobrand/http` now exports `readTestPrincipal` (the tests use it). The provider still has to
  pass it: `new SessionGuard(sessions, { readTestPrincipal })`.
- `clearPendingSessionCookies(ctx)`: the provider's `auth.cookies` should call it instead of
  writing the private `Symbol.for('solobrand.auth.session.cookies')` key itself.
- The provider (other sub-front) must bind `authTokens.hasher` / `authTokens.sessions`, register
  `sessionCookies` globally, and add `createSessionsTable` to the auth migrations
  (named `2026_11_28_000002_…`, so the `users` migration should sort before it).
- Tests use an in-memory fake `Database` keyed on `SESSION_SQL`; an integration test against the
  real `@solobrand/db` on D1/SQLite is for the integrator.
- Guests have no session, so `csrfToken` throws `unauthenticated` for them; login forms rely on
  `SameSite=Lax` plus the security middleware's origin check.
- **For the integrator:** http's `csrf()` treats any request with a `Cookie` header as
  cookie-authenticated. A browser whose session expired still sends the stale cookie with its next
  POST to the login form, and that POST gets a 419. We clear a dead cookie on the first response
  that sees it. That does not help a login POST that comes before any GET, so pass
  `isCookieAuthenticated: (ctx) => readCookie(ctx.request.headers.get('Cookie'), cookieName) !== null`
  and exempt the guest login route, or make the `/auth/login` page do a GET first.
