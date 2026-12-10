---
title: Security (CSRF, CORS, headers, limits)
outline: deep
---

# Security (CSRF, CORS, headers, limits)

In SoloBrand, security is configured, not written. The HTTP package ships the middleware a Worker needs: CSRF protection, a strict CORS allowlist, secure headers with a nonce-based Content Security Policy, body size limits and rate limits. They are all built from `@solobrand/http` and are on in the app template. Every rule on this page has a test that would fail if it broke.

## Defaults

A new app's kernel (`app/kernel.ts`) runs these globals on every request, before routing:

| Order | Middleware | What it does |
|---|---|---|
| 1 | `secure-headers` → `secureHeaders()` | Wraps everything, so 404s, 405s, 413s, 429s and 500s get the headers too |
| 2 | `cors` → `cors(...)` | Only when `config/cors.ts` lists origins; answers preflights |
| 3 | `auth.cookies` | Writes the session cookie and the `X-CSRF-Token` header |
| 4 | `auth.csrf` | The CSRF check, bound to the session |

The suggested order when you build your own kernel is `secureHeaders`, `cors`, `bodyLimit`, session, `csrf`. Beyond the middleware, the kernel itself:

- caps every request body at `maxBody` (1 MiB by default), counted on the stream;
- reads the client IP from `CF-Connecting-IP` only (`ctx.ip`), never `X-Forwarded-For`;
- never puts a stack trace or an internal message in a response: a non-`AppError` becomes `500 errors.internal`, logged with its stack;
- refuses to route anything if a route names an unknown middleware or limiter: a misconfigured app answers 500, never unguarded;
- the logger redacts passwords, tokens, secrets, cookies and `Authorization` values by default, at any depth; you can extend the list, not disable it.

Every message these middleware raise is a `security.*` translation key with `es` and `en` texts (`securityMessages`).

## CSRF

`csrf(options)` protects unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`). For each one:

1. A request with `Authorization: Bearer …` is exempt (it is authenticated by token, not cookie; the auth middleware then ignores any cookie on it).
2. `Origin` must be the app's own or one of `trustedOrigins`; the `null` origin is refused. `Sec-Fetch-Site: cross-site` or `same-site` is refused unless the origin is trusted.
3. A cookie-authenticated request must send `X-CSRF-Token` equal, in constant time, to the token of its session. Without the header, the `_token` field of an urlencoded or multipart form is read (at most `maxFormBytes`, 1 MiB by default; exactly one string value; the header wins when present).

Failure answers **419** with `csrf_mismatch`.

With the auth provider you don't wire any of this: `auth.csrf` calls `csrf({ tokens: sessions })`, where the session manager is the token source. Get the token from the `X-CSRF-Token` header of the login response or from:

```http
GET /auth/csrf
```

```json
{ "data": { "csrfToken": "…" } }
```

A guest (no session) gets `204` with no token and no body: there is nothing to protect yet, and public forms (forgot password, register) ask before their first POST, so it is never a `401`. Before 0.1.21 it was a `401`, which left a red error in the console of every visitor.

The React API client sends it for you. For a classic HTML form, add a hidden field:

```html
<input type="hidden" name="_token" value="…">
```

Options of `csrf()`:

| Option | Default | |
|---|---|---|
| `tokens` | — | A `CsrfTokenSource`: `{ token(ctx) → string \| null }` |
| `header` | `'X-CSRF-Token'` | |
| `field` | `'_token'` | `false` accepts the header only |
| `maxFormBytes` | 1 MiB | Larger form → 413 |
| `trustedOrigins` | `[]` | Exact origins allowed besides the app's own |
| `isCookieAuthenticated` | has a `Cookie` header | Which requests need the token |

`generateCsrfToken()` makes a 256-bit token if you build your own source.

::: tip Login after the session expired
`csrf()` treats any request with a `Cookie` header as cookie-authenticated. A browser whose session expired still sends the stale cookie, so a login POST made before any GET gets 419. Have the login page do a `GET /auth/csrf` first, which also clears the dead cookie.
:::

## CORS

The frontend is served by the same Worker, so by default there is **no CORS at all**: cross-origin browsers get no grant. Add exact origins only when another site must call your API:

```bash
# config/cors.ts reads CORS_ORIGINS (comma-separated) from the Worker vars
CORS_ORIGINS=https://admin.example.com
```

The kernel then adds `cors({ origins, credentials, maxAge })`. You can also use it directly:

```ts
import { cors } from '@solobrand/http';

cors({
  origins: ['https://admin.example.com'],
  credentials: true,
  methods: ['GET', 'POST'],
  allowHeaders: ['Content-Type', 'X-CSRF-Token'],
  exposeHeaders: ['X-CSRF-Token'],
  maxAge: 600,
});
```

- Origins are compared byte for byte and validated as `scheme://host[:port]`. No patterns, no suffixes, no `null`.
- `'*'` is allowed only without credentials; `'*'` with `credentials: true` throws at boot.
- Preflights are answered by `cors()` itself (204). A preflight from a foreign origin is `forbidden`; an unlisted method or header gets no grant.
- Any CORS header a handler added for a foreign origin is stripped. `Vary: Origin` is always sent.

## Secure headers

`secureHeaders(options?)` sets, on every response:

| Header | Value |
|---|---|
| `Content-Security-Policy` | nonce-based, see below |
| `Strict-Transport-Security` | `max-age=63072000` (2 years), **without** `includeSubDomains` or `preload` since 0.1.41: an app also answers on a client's own domain, and either would bind every subdomain of it to https. `hsts: { includeSubDomainsFor: ['solobrand.site'] }` asks for it only under a platform domain; `includeSubDomains: true` forces it everywhere (not for an app with its own domain) |
| `X-Content-Type-Options` | `nosniff` (always forced) |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | camera, microphone, geolocation, payment, usb, interest-cohort denied |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Cross-Origin-Resource-Policy` | `same-origin` |
| `X-DNS-Prefetch-Control` | `off` |

`Server` and `X-Powered-By` are removed. A header your handler set itself (a per-route CSP, say) is kept, except `X-Content-Type-Options`.

### The Content Security Policy

The default policy is `default-src 'self'`, `script-src 'self' 'nonce-…' 'strict-dynamic'`, `style-src 'self' 'nonce-…'`, `img-src 'self' data: blob:`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`. Each request gets a fresh 128-bit nonce:

```ts
import { cspNonce } from '@solobrand/http';

const nonce = cspNonce(ctx);
return new Response(`<script nonce="${nonce}">…</script>`, { headers: { 'content-type': 'text/html' } });
```

Change directives with `csp` (a directive you give replaces the default one; `NONCE_SOURCE` marks where the nonce goes); sources are validated at boot and may not contain `;`, `,` or line breaks:

```ts
import { NONCE_SOURCE, secureHeaders } from '@solobrand/http';

secureHeaders({
  csp: { 'img-src': ["'self'", 'https://images.example.com'], 'script-src': ["'self'", NONCE_SOURCE] },
  hsts: { maxAge: 31536000, preload: true },
  referrerPolicy: 'no-referrer',
  permissionsPolicy: { camera: ['self'] },
});
```

`csp: false` and `hsts: false` turn those headers off; don't.

### HTML pages the Worker serves: `createPageSecurity`

`web/public/_headers` only covers what Cloudflare serves without the Worker, and `secureHeaders()`
only what goes through the kernel. An app whose Worker serves `index.html` from `env.ASSETS` (with
`run_worker_first`, to write each page's `<head>`) passes it through `createPageSecurity` (since
0.1.37). It is one policy, the kernel's:

```ts
import { createPageSecurity } from '@solobrand/http';

const pages = createPageSecurity({
  extensions: { frames: ['https://www.google.com'], images: ['https://maps.gstatic.com'] }, // maps
  framedBySelf: ['/preview/'], // the editor's preview, framed by the app itself
});

const res = await pages.apply(await env.ASSETS.fetch(request), request); // outside the kernel
// inside the kernel: pages.apply(res, ctx.request, cspNonce(ctx)) — the kernel's own nonce
```

- **CSP with a nonce and `'strict-dynamic'`** (`DEFAULT_CSP`). The nonce is written into the built
  page's own files: same-origin `<script src>` and `<link rel="stylesheet|modulepreload" href>`. Vite's
  SPA runs and every chunk it imports is trusted through `'strict-dynamic'`. An inline `<script>` or
  `<style>` **never** gets it: apply `pages.apply` to the `env.ASSETS` response **before** writing a
  head from data, and anything the app writes itself carries the nonce explicitly (JSON-LD needs
  none: it does not run). Chosen over `'self'`: with `'self'`, any same-origin script would run,
  injected ones included.
- Also: `X-Frame-Options: DENY` (or `SAMEORIGIN` on `framedBySelf` paths), `nosniff`,
  `Referrer-Policy`, COOP and CORP `same-origin`, the default `Permissions-Policy`, and HSTS on https. HSTS: 2 years, without `includeSubDomains` or `preload` (as the kernel; `hsts: { includeSubDomainsFor }` as above).
- **Extensions:** `frames`, `images`, `media`, `connect`, `scripts`, `styles`, `fonts`, `workers`
  (`worker-src`). Each entry is an exact https origin, never a wildcard; besides, `images` and `media`
  take the scheme `https:` (a tile server on any host), `connect` exact `wss://` origins, `scripts`
  https path prefixes ending in `/` (`https://cdn.jsdelivr.net/npm/`) and `blob:`, and `workers`
  `blob:`. A bad one fails at boot, not per page. With `'strict-dynamic'`, whatever the nonced scripts
  load is already trusted (an `import()` from jsDelivr, a `blob:` worklet or worker, tested in
  Chromium); `scripts` and `workers` only matter to old browsers.
- **`permissions`:** features the page may use, over the default `Permissions-Policy` (which denies
  them): `{ microphone: ['self'] }` for a voice agent; `self` or exact https origins.
- **`inlineStyles: true`** (since 0.1.39): `style-src 'self' 'unsafe-inline'` without the nonce, for a
  page whose HTML carries `style=""` attributes (what `renderToString` paints, Leaflet) or a `<style>`
  the client writes (a React theme): a nonce cannot cover them, and with a nonce `'unsafe-inline'` is
  ignored. Scripts keep the nonce and `'strict-dynamic'`. An inline style runs no code; the risk is
  CSS exfiltration, bounded by `connect-src` and `img-src`. Default `false`. `sb verify` always lists
  it (`page_inline_styles`, an advisory that never fails) so it never goes unnoticed.
- Pages with different policies (the site with voice, the panel without): one `createPageSecurity`
  each, chosen by path in the app.
- **`framedBySelf`:** path prefixes (`/preview/` covers `/preview` and below, not `/previews`) where
  `frame-ancestors 'self'`.
- Cloudflare Web Analytics' beacon, which the platform injects without a nonce, does not run:
  SoloBrand's measurement is its own script.
- The template's `web/public/_headers` comes from the same policy (`staticHeadersFile()`; a static
  file cannot carry a nonce, so its CSP has none). `sb verify` warns (`page_unprotected`, not
  failing) when an app serves HTML from `env.ASSETS` and never uses `createPageSecurity`.

## What `sb verify` checks in the code (since 0.1.48; owner scoping since 0.1.53)

A generated route, request or model keeps its guarantees by not changing outside its huecos. Since an
app can take a generated file over (`adopted`, ownership@1), `sb verify` also checks those guarantees
on the code itself, with the app's `typescript`:

| Finding | What it means |
|---|---|
| `route_unauthenticated` | A resource of an app.json model outside a group with the `auth` (or `buyer`) middleware, for an action app.json does not declare public. In an adopted routes file, and everywhere under `--strict`, also any hand route outside `auth`/`buyer` that app.json `public.routes` does not list. |
| `request_unauthorized` | A FormRequest whose `authorize` returns `true` outright (a model's non-public action always; under `--strict`, any request app.json `public.requests` does not list), or, since 0.1.56, a model's non-public action whose `authorize` skips the gate: an owned model's `show`/`update`/`destroy` must call `authorizeRecord` (the policy sees the row and checks the owner), any other `allows` or `authorizeRecord`. |
| `mass_assignment` | A FormRequest that writes its raw input (`input`, `ctx.body()`) to `insert`/`update` without `pick(…fillable)`, or a model whose `fillable` lists its owner column. |
| `policy_permissive` | An owned model's policy whose `show`/`update`/`destroy` ability does not check the owner (`owns(user, row)` or the owner column). |
| `fk_unscoped` | A store/update request whose rule for a key to an owned model lacks `ownedBy(…)`: the row could point at another user's row. |
| `query_unscoped` | An owned model's request that lists without `.ownedBy(owner, …)`, updates or deletes without it, or inserts without setting the owner from the session. |
| `security_tests_missing` | An adopted test file that lost a security test the generator writes (401 for a guest, 404 for another user, owner from the session, keys to the same user's rows). |
| `manifest_mismatch` | Since 0.1.57: the manifest says what the generation does not — a generated file listed as `once` (which would escape guard), or an adopted entry whose base file is missing or is not the text the entry records. With it, a clean `sb verify --strict` proves the manifest is what `sb generate`, `sb adopt` and `sb resolve` wrote, so SoloBrand can accept a push that changes it. |
| `semantic_unchecked` | The checks could not run (no `typescript`): advisory. |

They are errors in an adopted file, and everywhere with `--strict` (since 0.1.50: what SoloBrand runs before it deploys a push, so a push or the Studio's chat cannot open a route or skip `authorize` by accident). Without `--strict`, the app's own code gets advisories and its hand routes are not judged.

## Body and rate limits

### Body size

The kernel's `maxBody` (default 1 MiB) applies to every `ctx.body()`. It refuses by `Content-Length` before reading and also counts the real stream, so a chunked body or a lying length is stopped at the limit. Past it: **413** `payload_too_large`.

```ts
createKernel({ app, routes, maxBody: 5 * 1024 * 1024 });
```

For a global cap before any route runs, use `bodyLimit(bytes)` as middleware.

### Rate limits

Declare named limiters in the kernel and attach them to routes:

```ts
import { createKernel, D1RateLimitStore, throttle } from '@solobrand/http';

createKernel({
  app,
  middleware: { throttle: throttle(new D1RateLimitStore(env.DB)) },
  limiters: {
    contact: { max: 5, perSeconds: 60 },
    search: { max: 60, perSeconds: 60, key: (ctx) => ctx.ip ?? 'unknown' },
  },
  routes: (r) => {
    r.post('/api/contact', ContactRequest).throttle('contact');
  },
});
```

- A request is counted by user id when signed in, else by `CF-Connecting-IP`, unless you give `key`. Keys are namespaced by limiter, so user `1` and IP `1` never share a bucket.
- Fixed window; the D1 store counts with one atomic `INSERT … ON CONFLICT DO UPDATE … RETURNING`, so concurrent hits are counted exactly. Create its table with `RATE_LIMIT_MIGRATION` or `store.ensureTable()`; `prune()` deletes old windows.
- Every limited response carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`. Over the limit: **429** `rate_limited` with `Retry-After`.
- A route with `.throttle()` and no `throttle` middleware is a boot error.
- `MemoryRateLimitStore` is for tests and local development.

`rateLimit(limits, store, { name? })` is the lower-level middleware, for one or several limits at once. Login has its own account throttle; see [Registration and login](./auth/registration#throttling).

### The test hook

`actingAs()` in tests (see [Testing](./testing)) sends two headers, `X-SoloBrand-Test-Principal` and `X-SoloBrand-Test-Key`. The guards honour them **only** when the app runs with `SOLOBRAND_TESTING` set to exactly `'1'` **and** `SOLOBRAND_TEST_KEY` looks like generated randomness (`testKeyAcceptable`: at least 32 random bytes as 64 hex or 43+ base64url characters, at least 8 distinct characters, no short repeating pattern, no placeholder word such as `changeme` or `secret`), and the key header equals it in constant time. `createTestApp` sets both with a fresh key from `generateTestKey()`; a typed key like `aaaa…` is refused.

If the flag is on outside localhost, loopback or a `.test` origin — or with a key the hook refuses — the kernel logs `http.test_hook_enabled` (a warning, once, without the key) at boot. Never set `SOLOBRAND_TESTING` or `SOLOBRAND_TEST_KEY` on a deployed app.

## Reporting a vulnerability

Please do not open a public issue. Report it privately through GitHub's **Security → Report a vulnerability** on the framework repository; you can write in English or Spanish. Response times, supported versions and the disclosure policy are in [`SECURITY.md`](https://github.com/innoboxrr/solobrand-framework/blob/main/SECURITY.md).
