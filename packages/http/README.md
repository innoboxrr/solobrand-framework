# @solobrand/http

Router, FormRequest, responses, secure headers, CORS, CSRF, rate limiting for Workers.

Part of the [SoloBrand framework](../../README.md). Public API: `src/contracts.ts` (frozen, see CONTRIBUTING.md).

## Routing + kernel (F1 http, routing/kernel sub-front)

```ts
import { createKernel, throttle, secureHeaders, D1RateLimitStore, FormRequest } from '@solobrand/http';

class StoreReserva extends FormRequest {
  override readonly status = 201;
  override rules() { return { email: 'required|email', guests: 'required|integer' }; }
  override authorize(ctx) { return ctx.user !== null; } // default is FALSE
  handle(ctx, input) { return { id: 1, ...input }; }    // → { data: … } with 201
}

export default createKernel({
  app,
  global: ['headers'],
  middleware: { headers: secureHeaders(), throttle: throttle(new D1RateLimitStore(env.DB)) },
  limiters: { login: { max: 5, perSeconds: 60 } },
  routes: (r) => {
    r.group({ prefix: '/api', middleware: ['auth'], name: 'api.' }, (api) => {
      api.resource('reservas', { index: IndexReserva, show: ShowReserva, store: StoreReserva });
      api.get('/reservas/:id(\\d+)/pdf', pdf).name('reservas.pdf');
    });
    r.post('/login', Login).throttle('login');
  },
});
```

- **Paths**: `:id` matches one segment (URI-decoded); `:id(\d+)` is anchored as a whole.
  Static beats constrained beats plain, whatever the registration order. Trailing slash ignored.
- **Groups** stack prefix, middleware and name prefix. **Resources**: `GET /x` index,
  `POST /x` store, `GET /x/:id` show, `PUT|PATCH /x/:id` update, `DELETE /x/:id` destroy,
  named `x.index` … `x.destroy`. `router.url(name, params)` checks constraints; extra
  params become the query string.
- **Pipeline**: global (around routing, so 404/405/500 get security headers too) → group →
  route, onion-style; `next()` runs at most once. Whatever an inner step throws comes back
  from `next()` already rendered, so outer middleware (`secureHeaders`) decorates every error
  (SEC-008, fixed).
- **Build at boot**: routes and middleware are resolved once, on the first request, after
  `app.boot()` (so providers have registered). An unknown middleware / limiter / `prefix:`,
  a duplicate route or a name with two owners is a configuration error: every request is a
  logged 500 and nothing is routed unguarded.
- **KernelRegistry** (providers contribute without the app wiring them):
  `kernelRegistry(app)` (bound at `kernelRegistryToken`) → `routes(fn)` (runs after the
  app's `routes`), `middleware(name, mw)`, `middlewareFactory('scope', arg => mw)` for
  `scope:<arg>` (built once per name), `global(name)` (appended after the app's `global`;
  if the app lists the name, the app's position wins — that is how the app orders
  `session` before `csrf`), `limiter(name, limit)`. A name owned twice (registry and
  `KernelOptions`) is refused, never overridden. Sealed once the kernel reads it.
- **FormRequest**: `authorize()` must return exactly `true` (else 403) → body parsed once
  (JSON / urlencoded / multipart, `maxBody` default 1 MiB, counted on the stream; one route
  may raise or lower its own cap with `.bodyLimit(bytes)`, at most `MAX_ROUTE_BODY` = 16 MiB,
  and every other route keeps the global one, #19) →
  validated (query + body, only ruled fields pass, frozen) with the validator bound at
  `validatorToken` (= `validationTokens.validator`, same symbol), else the stock
  `createValidator()`, given the lookup bound at `validationLookupToken` when there is one
  (`unique` / `exists` count rows through it; `databaseLookup(db)` builds it over a
  `Database`; the app template binds it next to `dbTokens.database` — http never imports db,
  AUD-33) → `handle`. Data → `{ data }` with
  `status` (204 → empty body); a `Response` passes through.
  *Authorize runs before validation* (unlike the brief's order): `authorize(ctx)` never sees
  the input, and validating first would let an unauthorized caller probe `unique` rules.
- **HEAD** runs GET without a body; **OPTIONS** → 204 with `Allow` (CORS preflights are
  answered earlier by `cors()`); **405** with `Allow`; unknown verbs (PROPFIND, TRACE…) never
  routed, but their 404/405 runs inside the global middleware like any other (security
  headers, CORS; AUD-36).
- **Errors**: a 4xx `AppError` → `{ data: null, message, errors? }` translated by
  `Accept-Language` (es/en), error `headers` (e.g. `RateLimitError`) copied. **Every 5xx**
  (`AppError('internal' | 'unavailable')` or anything thrown) → `{ data: null, message }` with
  the generic `errors.internal` only — never its key, params or `errors` (AUD-32); those, and
  the stack, go to `app.logger` (`http.unhandled`).
- **Per request**: `app.scope()` container with `httpTokens.context` and `httpTokens.router`;
  `ctx.ip` = `CF-Connecting-IP` only; `ctx.locals.get(routeKey)` = matched route.
- **Throttle**: `route.throttle('login')` runs the middleware named `throttle` with
  `ctx.locals.get(throttleKey)` = `{ name, limit }`; `throttle(store)` is the adapter over
  `rateLimit`. A route with a limit and no `throttle` middleware is a boot error.
- `createContext({ request, app, … })` builds a context without a kernel (middleware tests).
- **actingAs hook**: `readTestPrincipal(request, env)` (+ `testPrincipalMiddleware`,
  `encodeTestPrincipal`, `generateTestKey`, `testHookEnabled`, header/env names) moved here
  from `@solobrand/testing`; honoured only with `SOLOBRAND_TESTING === '1'` and a
  `SOLOBRAND_TEST_KEY` that looks like ≥ 32 random bytes (`testKeyAcceptable`: 64 hex or
  ≥ 43 base64url chars, not repeated / patterned / a placeholder), matched in constant time.
  The kernel warns once at boot (`http.test_hook_enabled`) when the flag is on outside a
  local origin (SEC-013). Auth guards read it first.
- Defaults for `errors.*`, `validation.*` and `security.*` keys (es/en) are added only where
  the app has no translation of its own.

### Status

- **Implemented**: everything above (`src/router`, `src/kernel`, `src/context`, `src/index.ts`,
  which also re-exports `src/security`). Integrator decisions applied: KernelRegistry,
  `readTestPrincipal` moved, `validatorToken` = `validationTokens.validator`, SEC-008 and
  SEC-013 fixed.
- **Tested**: `src/**/*.test.ts` — path matching/constraints/escaping/decoding, specificity,
  groups/resources/names/url, duplicates and late registration; body parsing, `__proto__`
  keys, Content-Length and streamed caps, `CF-Connecting-IP` vs spoofed `X-Forwarded-For`;
  kernel order of middleware, 404/405/HEAD/OPTIONS, authorize-false/truthy-non-boolean → 403,
  authorize before validate, only validated fields reach `handle`, 413/422, no stack or
  message leak on 500, broken translator, boot once / retry after failed boot, request
  scope, throttle wiring fail-closed and 429 with `Retry-After` over `MemoryRateLimitStore`,
  errors from inner global/route middleware decorated by outer ones (SEC-008, plus
  `security/tests/http/kernel.test.ts`), configuration errors → 500 at boot; registry:
  provider routes/middleware/globals/limiters, `scope:*` factories, ordering, duplicate
  owners, bad names, sealing, foreign binding; the actingAs hook (flag, key, malformed
  principal), SEC-013 (weak/patterned/placeholder keys refused, generated keys accepted,
  never authenticates outside testing, boot warning without the key); one run on the real
  `createApplication`.
- **Left** (owned by others): `@solobrand/testing` still has its own copy of the hook in
  `src/hook.ts` — its owner switches it to a re-export of `@solobrand/http` (its
  `test-app.test.ts` mocks `@solobrand/core` wholesale, so the switch needs that mock to
  keep `token`, and its copy still checks the key by length only); the token guard reading
  the hook by default is F3 auth's to turn off (defence in depth); a DB `lookup` for
  `unique`/`exists` comes from whoever binds the validator; locale from the user's profile
  (only `Accept-Language` today).

TERMINADO 2026-11-28

## Security middleware (F1 http, security sub-front)

`src/security/` — details and integration notes in [`src/security/README.md`](src/security/README.md).

### Status

- **Implemented**: `secureHeaders()` + `cspNonce()` (nonce CSP, HSTS, nosniff,
  Referrer-Policy, Permissions-Policy, COOP/CORP, frame-ancestors none), `cors()`
  (exact allowlist, credentials only with explicit origins, preflight), `csrf()`
  (Origin / `Sec-Fetch-Site` check, `X-CSRF-Token` or `_token` form field compared in
  constant time against a `CsrfTokenSource`, Bearer exempt, 419), `rateLimit()` with
  `MemoryRateLimitStore` and `D1RateLimitStore` (fixed window, one atomic upsert,
  `X-RateLimit-*`, `Retry-After`, 429), `slidingRateLimit()` with
  `MemorySlidingRateLimitStore` / `D1SlidingRateLimitStore` (weighted two-window counter,
  no 2 × max boundary burst), `bodyLimit()` / `readLimited()` (Content-Length
  and streamed counting, 413), `securityMessages` (es/en, `{param}` as core interpolates).
- **Tested**: `src/security/*.test.ts`, 94 threat-oriented tests — cross-origin and
  look-alike origins, `null` origin, missing/empty/wrong token, token replay across
  sessions, duplicated headers and repeated `_token` fields, Bearer scheme case, CORS
  wildcard+credentials refused at boot, handler-added CORS grants stripped, CSP
  injection, oversized chunked and lying-length bodies, limiter key collisions,
  50 concurrent hits counted atomically on real SQLite, sliding window closing the
  boundary burst with an exact `Retry-After`, lagging isolate clocks never resetting a
  window, messages through core's
  translator. No red-team finding in `security/FINDINGS.md` is open against this
  sub-front (SEC-008 belongs to the kernel).
- **Left**: nothing here; `throttle()` (kernel) still uses the fixed window.

TERMINADO 2026-11-28
