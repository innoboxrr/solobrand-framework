# @solobrand/http — security middleware

F1 http, security sub-front. Everything here is a `Middleware` factory (or a
helper) exported from `src/security/index.ts`; the integrator re-exports it
from the package index.

| Export | What it does |
|---|---|
| `secureHeaders(options?)` + `cspNonce(ctx)` | Nonce-based CSP (`strict-dynamic`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`), HSTS (2 y, includeSubDomains), `X-Content-Type-Options: nosniff` (always forced), `Referrer-Policy`, `Permissions-Policy`, COOP, CORP, `X-Frame-Options: DENY`; strips `Server` / `X-Powered-By`. A header the handler set itself (e.g. a per-route CSP) is kept. CSP sources are validated at boot (no `;`, `,`, CR/LF). |
| `cors({ origins, credentials?, … })` | Exact origin allowlist (validated as `scheme://host[:port]`, no `null`, no patterns). `'*'` only without credentials (throws at boot otherwise). Answers preflights itself (204); foreign-origin preflight → `AppError('forbidden')`; unlisted method/header → no grant. Strips any CORS grant a handler added for a foreign origin. Always `Vary: Origin`. |
| `csrf({ tokens, trustedOrigins?, header?, field?, maxFormBytes?, sessionCookie?, isCookieAuthenticated? })` | Unsafe methods only. `Authorization: Bearer …` exempt. `Origin` must be the app's own or trusted (`null` refused); `Sec-Fetch-Site` cross-site/same-site refused unless the origin is trusted. Cookie-authenticated requests (default: those carrying the `sessionCookie`, `__Host-sb_session` unless configured; any other cookie is not ambient authority, AUD-38) must send `X-CSRF-Token` equal (constant time) to `tokens.token(ctx)`; without the header, the `_token` field of an urlencoded/multipart form is read from a clone (at most `maxFormBytes`, default 1 MiB, else 413; exactly one string value; the header wins when present; `field: false` turns it off). Failure → `AppError('csrf_mismatch')` 419. `generateCsrfToken()` makes a 256-bit token. |
| `rateLimit(limits, store, { name?, now? })` | Fixed window, one or several limits. Key = user id, else `CF-Connecting-IP` (`ctx.ip`) through `ipRateLimitSubject()` — IPv4 as itself, IPv6 by its /64, `::ffff:a.b.c.d` as the IPv4 (AUD-34) — namespaced by limiter name / index / limit and percent-encoded (no collisions). Sends `X-RateLimit-Limit/Remaining/Reset`; exceeded → `RateLimitError` (`AppError('rate_limited')` 429) with `.headers` incl. `Retry-After`. Stores: `MemoryRateLimitStore` (tests/dev; bounded: past `maxKeys` it drops ended windows, `prune(now)`, AUD-38), `D1RateLimitStore` (single atomic `INSERT … ON CONFLICT DO UPDATE … RETURNING`; `RATE_LIMIT_MIGRATION`, `ensureTable()`, `prune()`). |
| `slidingRateLimit(limits, store, { name?, now? })` | Sliding window (weighted two-window counter): no boundary where a client gets 2 × max. Same keys, headers and `RateLimitError` as `rateLimit()`, own namespace (never shares a bucket with it). `Retry-After` is the moment one more request would pass; `X-RateLimit-Reset` is when the limit is fully restored. Rejected hits count, so hammering stays limited. Stores: `MemorySlidingRateLimitStore` (bounded the same way), `D1SlidingRateLimitStore` (one atomic upsert rolls current → previous; `SLIDING_RATE_LIMIT_MIGRATION`, `ensureTable()`, `prune()`). Use it for login, password reset, sign-up. |
| `bodyLimit(bytes)` + `readLimited(stream, max)` | Refuses by `Content-Length` before reading, and counts the real stream (chunked or lying length) on a clone, stopping at the limit; the handler can still read the body. → `AppError('payload_too_large')` 413. |
| `securityMessages` | `es` / `en` texts for every `security.*` key raised here; params use `{param}`, as core's translator interpolates. |

## Notes for the integrator (kernel / auth)

- **Render `RateLimitError.headers`**: `AppError` has no headers field, so the
  kernel's error renderer should copy `headers` from an error that has them
  (`error instanceof RateLimitError`) onto the 429 response.
- **Register messages**: `app.i18n.add('es', securityMessages.es)` and `en`.
- **Bearer exemption**: when a request carries `Authorization: Bearer`, the
  auth guard must authenticate by the token only, never by a session cookie on
  the same request — otherwise the CSRF exemption would cover a cookie session.
- `CsrfTokenSource` is the seam for the sessions sub-front: return the token
  stored with the current session row, or `null`.
- Suggested global order: `secureHeaders`, `cors`, `bodyLimit`, session, `csrf`.

## Status

- **Implemented**: everything in the table above.
- **Tested** (`*.test.ts`, 94 tests, threat-oriented): CSRF from another origin
  / look-alike origins / `null` origin / `Sec-Fetch-Site` (any case), missing /
  empty / wrong token, token replay across sessions, session without token,
  duplicated header values, every unsafe method, `_token` fallback (urlencoded
  and multipart, repeated field, file named `_token`, JSON/text/query string
  never read, wrong header not rescued, oversized form → 413), Bearer exemption incl. scheme
  case and malformed Bearer; CORS look-alike origins, wildcard+credentials at
  boot, handler-added grants stripped, preflight method/header allowlist; CSP
  injection via configured sources, nonce per request, immutable responses;
  oversized chunked body (stops reading near the limit), lying and malformed
  `Content-Length`; limiter key collisions (user 1 vs IP 1, crafted names and
  custom keys), missing IP shares a bucket, several limits, window reset,
  50 concurrent hits counted atomically on real SQLite (node:sqlite); sliding
  window: boundary burst closed (fixed lets 2 × max through), gradual recovery,
  skipped window, `Retry-After` exact to the second, hammering stays limited,
  D1 and memory stores roll identically; a lagging isolate clock never resets
  a window (fixed and sliding).
- **Left**: nothing in this sub-front. The kernel's `throttle()` still uses the
  fixed window; switching it (or making it configurable) is the kernel's call.

TERMINADO 2026-11-28
