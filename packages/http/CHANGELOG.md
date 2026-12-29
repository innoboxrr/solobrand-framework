# @solobrand/http

## 0.2.20

### Patch Changes

- eea70e5: A person's approval in the app's MCP: a change an assistant asks for is approved in the app, on “Your connections”, and then the assistant runs it. What needs nobody says so: `approval: "none"` in the action, or `policy.approval` in the model. An API token that writes through a model's own route gets 403 until then; the assistant uses the app's MCP.
  - @solobrand/core@0.2.20
  - @solobrand/validation@0.2.20

## 0.2.19

### Patch Changes

- 6f4c532: No page stays blank while a version is being published. A built file the running version does not have answered `index.html` with a 200; now it is an uncached 404, and every page starts with a small script, added by `sb build`, that loads it again when one of its files fails. For this `sb build` sends `/assets/*` to the Worker, whatever `wrangler.jsonc` says, except each file it made, by name: serving those costs no invocation. If your `src/worker.ts` answers pages before the kernel, make it leave paths under `/assets/` to the kernel; otherwise there is nothing to do.
- f3f491f: The plugins' states are read from the database once per request instead of once per question: routes, actions, contracts, settings and listeners of a request share one view, which dies with it, so turning a plugin on or off shows on the next request as before. A counter sale of the store went from 69 queries to 40. A tick of the cron does the same. Inside a request, `ctx.app` is that request's view of the application (`ctx.app.make(…)` reaches what is bound on `ctx.container`, and so do the listeners of what it tells). Nothing to change in your app.
- 7edc88b: The app's daily cron deletes the rate limiters' counters whose window ended (`sb_rate_limits`, `sb_rate_limits_sliding`): nothing removed them before, so the table grew with every visitor. In batches of 500, at most 50 000 rows per table and day, and never a counter that still counts. Nothing to change in the app. For another cron: `pruneRateLimits(db, now)` of `@solobrand/http`.
- Updated dependencies [f3f491f]
  - @solobrand/core@0.2.19
  - @solobrand/validation@0.2.19

## 0.2.18

### Patch Changes

- 0f4b726: A plugin that asks for middleware your app does not have no longer takes the whole app down with a 500: that plugin does not start (404, and 409 when you turn it on, naming what is missing) and the rest serves. `sb generate` and `sb verify --plugins` now refuse such a plugin before it ships. A plugin brings its own rate limits in `plugin.json` (`limits`) and uses them as `limit:<name>`; its `framework` must then start at `^0.2.18`. Nothing to change in your app.
  - @solobrand/core@0.2.18
  - @solobrand/validation@0.2.18

## 0.2.17

### Patch Changes

- @solobrand/core@0.2.17
- @solobrand/validation@0.2.17

## 0.2.16

### Patch Changes

- @solobrand/core@0.2.16
- @solobrand/validation@0.2.16

## 0.2.15

### Patch Changes

- @solobrand/core@0.2.15
- @solobrand/validation@0.2.15

## 0.2.14

### Patch Changes

- 2f4ff7c: A key only enters routes that ask for a scope (P26-22-F2). With API tokens on, `auth` and `verified` now answer 403 (`auth.tokens.route_needs_scope`) to a key (`via: 'token'`) on a route that does not ask for `auth:token` or any `scope:<x>` (on the route or its group); before, any key entered any `auth` route whatever its scopes. Sessions, `/mcp` and door A are unchanged. `RouteInfo` gains `middleware` (the route's named middleware). Generated CRUD routes of an action with a scope now carry `scope:<x>`. `/auth/me` no longer takes keys.
  - @solobrand/core@0.2.14
  - @solobrand/validation@0.2.14

## 0.2.13

### Patch Changes

- @solobrand/core@0.2.13
- @solobrand/validation@0.2.13

## 0.2.12

### Patch Changes

- @solobrand/core@0.2.12
- @solobrand/validation@0.2.12

## 0.2.11

### Patch Changes

- @solobrand/core@0.2.11
- @solobrand/validation@0.2.11

## 0.2.10

### Patch Changes

- @solobrand/core@0.2.10
- @solobrand/validation@0.2.10

## 0.2.9

### Patch Changes

- @solobrand/core@0.2.9
- @solobrand/validation@0.2.9

## 0.2.8

### Patch Changes

- @solobrand/core@0.2.8
- @solobrand/validation@0.2.8

## 0.2.7

### Patch Changes

- @solobrand/core@0.2.7
- @solobrand/validation@0.2.7

## 0.2.6

### Patch Changes

- @solobrand/core@0.2.6
- @solobrand/validation@0.2.6

## 0.2.5

### Patch Changes

- @solobrand/core@0.2.5
- @solobrand/validation@0.2.5

## 0.2.4

### Patch Changes

- @solobrand/core@0.2.4
- @solobrand/validation@0.2.4

## 0.2.3

### Patch Changes

- @solobrand/core@0.2.3
- @solobrand/validation@0.2.3

## 0.2.2

### Patch Changes

- @solobrand/core@0.2.2
- @solobrand/validation@0.2.2

## 0.2.1

### Patch Changes

- @solobrand/core@0.2.1
- @solobrand/validation@0.2.1

## 0.2.0

### Minor Changes

- 9b6c309: The contract test of every action (M7): `sb generate` writes `tests/actions.contract.test.ts`, which checks the catalog is whole, that every registered route that writes adapts a registered action (by identity: `adaptedAction` from `@solobrand/actions`) unless app.json exempts it or the baseline lists it — the lock at run time, which catches what the static one cannot see — and, for each action, that guests, keys without its scope, sessions on the MCP and unsigned SoloBrand calls are refused before its code runs. `@solobrand/http`'s router adds `routes()` (CONTRACT-CHANGES A3).
- a32c178: The generated CRUD becomes declared actions (M5 of «las apps nacen con MCP»). `sb generate` now also writes `app/actions.generated.ts`: every `index`/`show`/`store`/`update`/`destroy` of app.json as an action (`bookings.list_bookings`, `bookings.create_booking`…, with its risk, undo and who), run by its own FormRequest through `formRequestAction` — the same `runFormRequest`, policy, rules, owner filter and huecos as the screen route. Nothing changes on screen: same routes, same answers. Apps need `@solobrand/actions` in their dependencies (`sb upgrade` adds it). `@solobrand/http` exports `runFormRequest`; `@solobrand/actions` adds `who.user` and handlers that validate their own input.

### Patch Changes

- @solobrand/core@0.2.0
- @solobrand/validation@0.2.0

## 0.1.71

### Patch Changes

- @solobrand/core@0.1.71
- @solobrand/validation@0.1.71

## 0.1.70

### Patch Changes

- @solobrand/core@0.1.70
- @solobrand/validation@0.1.70

## 0.1.69

### Patch Changes

- @solobrand/core@0.1.69
- @solobrand/validation@0.1.69

## 0.1.68

### Patch Changes

- @solobrand/core@0.1.68
- @solobrand/validation@0.1.68

## 0.1.67

### Patch Changes

- @solobrand/core@0.1.67
- @solobrand/validation@0.1.67

## 0.1.66

### Patch Changes

- @solobrand/core@0.1.66
- @solobrand/validation@0.1.66

## 0.1.65

### Patch Changes

- @solobrand/core@0.1.65
- @solobrand/validation@0.1.65

## 0.1.64

### Patch Changes

- @solobrand/core@0.1.64
- @solobrand/validation@0.1.64

## 0.1.63

### Patch Changes

- @solobrand/core@0.1.63
- @solobrand/validation@0.1.63

## 0.1.62

### Patch Changes

- ea562f7: P24-249, four defaults born closed: a plugin's routes outside /api/public and /api/buyer get `auth` unless their group signs in (`publicRoutes` is the explicit exception); owner-access runs each call `id` once (409 `owner_access.replayed` for a replay within 600 s); API tokens exist only when app.json declares them (`tokens.enabled`: no /auth/tokens, no bearer sign-in; codemod 0.1.62 for config/auth.ts; `TokenManager.revokeAll` in the contract); a response to a signed-in request without its own Cache-Control gets `private, no-store`.
  - @solobrand/core@0.1.62
  - @solobrand/validation@0.1.62

## 0.1.61

### Patch Changes

- @solobrand/core@0.1.61
- @solobrand/validation@0.1.61

## 0.1.60

### Patch Changes

- @solobrand/core@0.1.60
- @solobrand/validation@0.1.60

## 0.1.59

### Patch Changes

- Updated dependencies [8afdea6]
  - @solobrand/core@0.1.59
  - @solobrand/validation@0.1.59

## 0.1.58

### Patch Changes

- @solobrand/core@0.1.58
- @solobrand/validation@0.1.58

## 0.1.57

### Patch Changes

- @solobrand/core@0.1.57
- @solobrand/validation@0.1.57

## 0.1.56

### Patch Changes

- @solobrand/core@0.1.56
- @solobrand/validation@0.1.56

## 0.1.55

### Patch Changes

- @solobrand/core@0.1.55
- @solobrand/validation@0.1.55

## 0.1.54

### Patch Changes

- @solobrand/core@0.1.54
- @solobrand/validation@0.1.54

## 0.1.53

### Patch Changes

- @solobrand/core@0.1.53
- @solobrand/validation@0.1.53

## 0.1.52

### Patch Changes

- @solobrand/core@0.1.52
- @solobrand/validation@0.1.52

## 0.1.51

### Patch Changes

- @solobrand/core@0.1.51
- @solobrand/validation@0.1.51

## 0.1.50

### Patch Changes

- @solobrand/core@0.1.50
- @solobrand/validation@0.1.50

## 0.1.49

### Patch Changes

- @solobrand/core@0.1.49
- @solobrand/validation@0.1.49

## 0.1.48

### Patch Changes

- @solobrand/core@0.1.48
- @solobrand/validation@0.1.48

## 0.1.47

### Patch Changes

- @solobrand/core@0.1.47
- @solobrand/validation@0.1.47

## 0.1.46

### Patch Changes

- @solobrand/core@0.1.46
- @solobrand/validation@0.1.46

## 0.1.45

### Patch Changes

- @solobrand/core@0.1.45
- @solobrand/validation@0.1.45

## 0.1.44

### Patch Changes

- @solobrand/core@0.1.44
- @solobrand/validation@0.1.44

## 0.1.43

### Patch Changes

- @solobrand/core@0.1.43
- @solobrand/validation@0.1.43

## 0.1.42

### Patch Changes

- @solobrand/core@0.1.42
- @solobrand/validation@0.1.42

## 0.1.41

### Patch Changes

- db98092: HSTS no longer binds a client's whole domain: `secureHeaders` and `createPageSecurity` send `max-age=63072000` without `includeSubDomains` (and never `preload`) by default, because an app also answers on a client's own domain (`hildeyasociados.com`), where includeSubDomains would force https on every subdomain of it for two years. `hsts: { includeSubDomainsFor: ['solobrand.site'] }` adds it only under host suffixes the platform owns; `secureHeaders({ hsts: { includeSubDomains: true } })` still forces it everywhere when an app asks. Browsers that cached the old policy replace it on their next visit (a new header without includeSubDomains updates it).
  - @solobrand/core@0.1.41
  - @solobrand/validation@0.1.41

## 0.1.40

### Patch Changes

- @solobrand/core@0.1.40
- @solobrand/validation@0.1.40

## 0.1.39

### Patch Changes

- 1d8f92f: `createPageSecurity({ inlineStyles: true })`: `style-src 'self' 'unsafe-inline'` without the nonce (plus any `styles` extensions), for pages whose HTML carries `style=""` attributes or runtime `<style>` (a server-rendered head, a React theme, Leaflet) that a nonce cannot cover. Scripts keep the nonce and 'strict-dynamic'. Default false.
  - @solobrand/core@0.1.39
  - @solobrand/validation@0.1.39

## 0.1.38

### Patch Changes

- 924b237: `createPageSecurity` takes what a real app needs (sb-app-1: maps, video, a voice agent): `images` and `media` also accept the scheme `https:`, `connect` exact `wss://` origins, `scripts` https path prefixes ending in `/` and `blob:`, a new `workers` extension (`worker-src`, `blob:`), and `permissions` over the default Permissions-Policy (`{ microphone: ['self'] }`); each checked at creation. Pages with different policies use one instance each.
  - @solobrand/core@0.1.38
  - @solobrand/validation@0.1.38

## 0.1.37

### Patch Changes

- 5c59d77: One security policy for the HTML pages a Worker serves from `env.ASSETS` (which `_headers` does not cover): `createPageSecurity({ extensions, framedBySelf }).apply(response, request, nonce?)` in `@solobrand/http` sets the kernel's own headers — CSP with a nonce and 'strict-dynamic' (the nonce is written into the built page's same-origin `<script src>` and stylesheet / modulepreload links, never into inline scripts or styles), X-Frame-Options, nosniff, Referrer-Policy, COOP/CORP, Permissions-Policy, HSTS on https. Extensions add exact https origins per directive (maps, embeds); `framedBySelf` path prefixes get `frame-ancestors 'self'` / SAMEORIGIN. The template's `web/public/_headers` is generated from the same policy (`staticHeadersFile()`), and `sb verify` warns (`page_unprotected`, advisory) when an app serves HTML from `env.ASSETS` without it.
  - @solobrand/core@0.1.37
  - @solobrand/validation@0.1.37

## 0.1.36

### Patch Changes

- Updated dependencies [dfbeb8b]
  - @solobrand/core@0.1.36
  - @solobrand/validation@0.1.36

## 0.1.35

### Patch Changes

- @solobrand/core@0.1.35
- @solobrand/validation@0.1.35

## 0.1.34

### Patch Changes

- @solobrand/core@0.1.34
- @solobrand/validation@0.1.34

## 0.1.33

### Patch Changes

- @solobrand/core@0.1.33
- @solobrand/validation@0.1.33

## 0.1.32

### Patch Changes

- @solobrand/core@0.1.32
- @solobrand/validation@0.1.32

## 0.1.31

### Patch Changes

- @solobrand/core@0.1.31
- @solobrand/validation@0.1.31

## 0.1.30

### Patch Changes

- @solobrand/core@0.1.30
- @solobrand/validation@0.1.30

## 0.1.29

### Patch Changes

- c12d3b0: P24-139 (framework part): errors of the visitor's browser reach the app's logs. `@solobrand/react` gains `installErrorReporting()` / `reportError()` (window `error` and `unhandledrejection`, each distinct error once, at most 10 per page load, no cookies, never the page's query); `@solobrand/http` gains `clientErrorsProvider()` with `POST /api/client-errors`, which logs `client.error` (query strings stripped from every URL, sizes cut, limited per address and in total, always 204) and, when the app has the secret `SENTRY_DSN`, forwards the report to Sentry inside `waitUntil`. `sb new` wires both; codemod 0.1.29 adds them to `bootstrap/app.ts` and `web/src/main.tsx` of an older app (and the plugins' tasks to `src/worker.ts`).
  - @solobrand/core@0.1.29
  - @solobrand/validation@0.1.29

## 0.1.28

### Patch Changes

- @solobrand/core@0.1.28
- @solobrand/validation@0.1.28

## 0.1.27

### Patch Changes

- @solobrand/core@0.1.27
- @solobrand/validation@0.1.27

## 0.1.26

### Patch Changes

- @solobrand/core@0.1.26
- @solobrand/validation@0.1.26

## 0.1.25

### Patch Changes

- Updated dependencies
  - @solobrand/core@0.1.25
  - @solobrand/validation@0.1.25

## 0.1.24

### Patch Changes

- @solobrand/core@0.1.24
- @solobrand/validation@0.1.24

## 0.1.23

### Patch Changes

- @solobrand/core@0.1.23
- @solobrand/validation@0.1.23

## 0.1.22

### Patch Changes

- @solobrand/core@0.1.22
- @solobrand/validation@0.1.22

## 0.1.21

### Patch Changes

- @solobrand/core@0.1.21
- @solobrand/validation@0.1.21

## 0.1.20

### Patch Changes

- @solobrand/core@0.1.20
- @solobrand/validation@0.1.20

## 0.1.19

### Patch Changes

- @solobrand/core@0.1.19
- @solobrand/validation@0.1.19

## 0.1.18

### Patch Changes

- @solobrand/core@0.1.18
- @solobrand/validation@0.1.18

## 0.1.17

### Patch Changes

- @solobrand/core@0.1.17
- @solobrand/validation@0.1.17

## 0.1.16

### Patch Changes

- @solobrand/core@0.1.16
- @solobrand/validation@0.1.16

## 0.1.15

### Patch Changes

- @solobrand/core@0.1.15
- @solobrand/validation@0.1.15

## 0.1.14

### Patch Changes

- @solobrand/core@0.1.14
- @solobrand/validation@0.1.14

## 0.1.13

### Patch Changes

- @solobrand/core@0.1.13
- @solobrand/validation@0.1.13

## 0.1.12

### Patch Changes

- @solobrand/core@0.1.12
- @solobrand/validation@0.1.12

## 0.1.11

### Patch Changes

- @solobrand/core@0.1.11
- @solobrand/validation@0.1.11

## 0.1.10

### Patch Changes

- Updated dependencies [d5e9eda]
  - @solobrand/core@0.1.10
  - @solobrand/validation@0.1.10

## 0.1.9

### Patch Changes

- @solobrand/core@0.1.9
- @solobrand/validation@0.1.9

## 0.1.8

### Patch Changes

- @solobrand/core@0.1.8
- @solobrand/validation@0.1.8

## 0.1.7

### Patch Changes

- @solobrand/core@0.1.7
- @solobrand/validation@0.1.7

## 0.1.6

### Patch Changes

- Updated dependencies [6232093]
  - @solobrand/core@0.1.6
  - @solobrand/validation@0.1.6

## 0.1.5

### Patch Changes

- @solobrand/core@0.1.5
- @solobrand/validation@0.1.5

## 0.1.4

### Patch Changes

- @solobrand/core@0.1.4
- @solobrand/validation@0.1.4

## 0.1.3

### Patch Changes

- `.bodyLimit(bytes)` on a route (#19): that route's own cap for `ctx.body()`, raised or lowered, at most `MAX_ROUTE_BODY` (16 MiB). Every other route keeps the kernel's `maxBody` (1 MiB by default).
  - @solobrand/core@0.1.3
  - @solobrand/validation@0.1.3

## 0.1.2

### Patch Changes

- @solobrand/core@0.1.2
- @solobrand/validation@0.1.2

## 0.1.1

### Patch Changes

- `rateLimitMigration` and `slidingRateLimitMigration`: the rate limiters' tables as framework migrations (`CREATE TABLE IF NOT EXISTS`, so a table made by `ensureTable()` migrates cleanly).
- @solobrand/core@0.1.1
- @solobrand/validation@0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
