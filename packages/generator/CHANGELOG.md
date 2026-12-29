# @solobrand/generator

## 0.2.20

### Patch Changes

- eea70e5: A person's approval in the app's MCP: a change an assistant asks for is approved in the app, on “Your connections”, and then the assistant runs it. What needs nobody says so: `approval: "none"` in the action, or `policy.approval` in the model. An API token that writes through a model's own route gets 403 until then; the assistant uses the app's MCP.
- Updated dependencies [eea70e5]
  - @solobrand/actions@0.2.20
  - @solobrand/plugins@0.2.20
  - @solobrand/core@0.2.20

## 0.2.19

### Patch Changes

- 7e4ff44: A plugin's public read may spend the owner's credits, declared with `public_credits: { daily, per_run }` (a store's AI search). The framework holds the cap, in credits, in one statement; the action is born off and whoever administers plugins turns it on accepting a daily maximum (`/api/plugins/:id/public-credits`); at the cap, or when it cannot count, `handle()` still answers, without AI. Fixed ceilings: 300 credits a day per app, 5 per run. A repeated question is answered from memory for 24 hours, uncharged. `sb verify` always lists it. Such a plugin needs `framework` `^0.2.19`.
- Updated dependencies [f3f491f]
- Updated dependencies [7e4ff44]
- Updated dependencies [7edc88b]
  - @solobrand/core@0.2.19
  - @solobrand/plugins@0.2.19
  - @solobrand/actions@0.2.19

## 0.2.18

### Patch Changes

- 0f4b726: A plugin that asks for middleware your app does not have no longer takes the whole app down with a 500: that plugin does not start (404, and 409 when you turn it on, naming what is missing) and the rest serves. `sb generate` and `sb verify --plugins` now refuse such a plugin before it ships. A plugin brings its own rate limits in `plugin.json` (`limits`) and uses them as `limit:<name>`; its `framework` must then start at `^0.2.18`. Nothing to change in your app.
- 0c1191f: A plugin exempts its own signed webhook from the action lock: `plugin.json` takes `actions_exempt` (`"POST /api/public/<its module>/webhook…": "<reason>"`), so installing a payments plugin no longer asks you to edit `app.json`. Only a webhook that plugin registers without a session; `sb verify` lists each one with its reason and fails on any other. After `sb upgrade`, run `sb generate`: the generated contract test reads them. A line you had already added to `app.json` keeps working. If you publish a plugin that uses it, its `framework` must start at `^0.2.18`.
- Updated dependencies [0f4b726]
- Updated dependencies [0c1191f]
  - @solobrand/plugins@0.2.18
  - @solobrand/actions@0.2.18
  - @solobrand/core@0.2.18

## 0.2.17

### Patch Changes

- Updated dependencies [b006aad]
  - @solobrand/actions@0.2.17
  - @solobrand/plugins@0.2.17
  - @solobrand/core@0.2.17

## 0.2.16

### Patch Changes

- Updated dependencies [a7c6808]
  - @solobrand/actions@0.2.16
  - @solobrand/plugins@0.2.16
  - @solobrand/core@0.2.16

## 0.2.15

### Patch Changes

- @solobrand/actions@0.2.15
- @solobrand/core@0.2.15
- @solobrand/plugins@0.2.15

## 0.2.14

### Patch Changes

- 275ff6d: Default scopes, so an app's own MCP is never on with nothing behind it (P26-22-F2). `sb scopes [--write]` and the 0.2.14 codemod declare `<module>:read` / `<module>:write` in app.json for the actions an assistant could use, and list what a person must decide (the team, money, people's data, buyers, models with no owner). `mcp.settings.get` answers `serves`, and `mcp.settings.set` refuses to turn the door on with no scoped action (`conflict`, `no_scoped_actions`). `sb verify` says when actions are waiting for a scope, and `--strict` refuses a hand route with `auth:token` and no `scope:<x>`.
- 2f4ff7c: A key only enters routes that ask for a scope (P26-22-F2). With API tokens on, `auth` and `verified` now answer 403 (`auth.tokens.route_needs_scope`) to a key (`via: 'token'`) on a route that does not ask for `auth:token` or any `scope:<x>` (on the route or its group); before, any key entered any `auth` route whatever its scopes. Sessions, `/mcp` and door A are unchanged. `RouteInfo` gains `middleware` (the route's named middleware). Generated CRUD routes of an action with a scope now carry `scope:<x>`. `/auth/me` no longer takes keys.
  - @solobrand/actions@0.2.14
  - @solobrand/plugins@0.2.14
  - @solobrand/core@0.2.14

## 0.2.13

### Patch Changes

- 9b256ae: Screen actions can set declared cookies and take a file as their body (P26-22-P6). `cookies: ["sb_cart"]` lets the action's code call `call.cookie(name, value, { maxAge })`; only its screen route writes it (`HttpOnly; Secure; SameSite=Lax; Path=/`), only on success, never into the audit or the idempotency store, and every other surface ignores it. A framework cookie (`FRAMEWORK_COOKIES`, now one list in @solobrand/auth that buyers re-exports), a `__Host-`/`__Secure-` name or a non-token name is refused, so opening or closing a session never becomes an action. `binary: { types, max_bytes }` with one `binary` input field makes the body the file: only `surfaces: ["ui"]`, a POST or PUT, types from `BINARY_TYPES` (what @solobrand/storage proves by the bytes: no markup, nothing executable), a cap of up to 16 MiB enforced while reading (a larger Content-Length is 413 unread), the type checked by the bytes before the code runs (`ActionFile.type`), and only its type, size and sha256 kept. Its other fields come in the query string, so none may be `secret`.
- Updated dependencies [9b256ae]
  - @solobrand/actions@0.2.13
  - @solobrand/plugins@0.2.13
  - @solobrand/core@0.2.13

## 0.2.12

### Patch Changes

- @solobrand/actions@0.2.12
- @solobrand/plugins@0.2.12
- @solobrand/core@0.2.12

## 0.2.11

### Patch Changes

- @solobrand/actions@0.2.11
- @solobrand/core@0.2.11
- @solobrand/plugins@0.2.11

## 0.2.10

### Patch Changes

- 2cc1f21: ownership@1 gains `except`: file names never protected whatever pattern they match. `.dev.vars.example`, the template's public example of the variables (no value in it), is no longer caught by `.dev.vars*`; `.dev.vars` and every other `.dev.vars.*` stay protected. `PROTECTED_EXCEPT` is exported and `conformance/ownership.json` lists it.
  - @solobrand/actions@0.2.10
  - @solobrand/core@0.2.10
  - @solobrand/plugins@0.2.10

## 0.2.9

### Patch Changes

- aba8856: `sb new` starts with `"storage": { "public": [] }`: nothing in the bucket is public. The template's storage provider passes app.json `storage.public` to `storageProvider`, and the generated contract test checks it at run time (each declared prefix public, anything else and `..` not). `sb upgrade` wires the list into a provider of the shape `sb new` wrote, and writes the empty list into an app.json that has none only when no code calls `servePublic`; an app that serves files declares its prefixes by hand (`sb verify --strict` says where).
- 4210f26: `app.json` takes `storage.public`, the bucket's key prefixes served to anyone (each ends in `/`, nothing odd in it). Under `sb verify --strict` a new finding, `storage_exposed`, refuses: `servePublic` without that list; the bucket binding read from the environment (`env.FILES`, `env['FILES']`, destructured), or an environment name the check cannot read; `new Response(object.body)` of a `storage.get(…)` (use `servePrivate`); and `servePrivate` of a literal key under a public prefix. The binding is the one wrangler declares (`r2_buckets`).
  - @solobrand/actions@0.2.9
  - @solobrand/plugins@0.2.9
  - @solobrand/core@0.2.9

## 0.2.8

### Patch Changes

- ab21b85: The action lock reads JavaScript too: under `sb verify --strict`, routes in `.js`, `.mjs`, `.cjs`, `.mts`, `.cts` and `.jsx` files inside `app/` and plugins are locked like TypeScript ones (and the upgrade codemods see them). A provider's `registry.routes(fn)` in the app's code is refused (`generator.finding.routes_outside_kernel`): the contract test never mounts it; put those routes in the kernel's `appRoutes` or a module's `routes`. `src/worker.ts` must answer through the kernel (`generator.finding.worker_not_delegating`): its `fetch` delegates to `kernelFor(env).fetch(…)`, optionally after a `page` of the app whose first statement leaves for anything but GET/HEAD. A module's `routes: someFunction` naming a function of the app that takes `router: Router` is read where it is written instead of refused. Every `main` of wrangler (each environment's too) must be `src/worker.ts`. An `actions_exempt` entry that names no route the app registers, or an action's route, fails `--strict` and the generated contract test (`generator.finding.exempt_stale`, `exempt_is_action`): a stale exemption would exempt a new route of that name. An `app.json` action's `undone_by` may name an action of one of the app's plugins with the same `who` (`catalog.delete_product`). The 0.2.7 codemod now says plainly, when `app.json` is invalid, that the routes of modules were not baselined and that the step does not run again.
  - @solobrand/actions@0.2.8
  - @solobrand/core@0.2.8
  - @solobrand/plugins@0.2.8

## 0.2.7

### Patch Changes

- 063e596: The action lock covers the whole API. `app/kernel.ts` exports `appRoutes(router)` and mounts it; the generated contract test mounts that same function, so a business module's routes, a provider's and the doors are checked at run time too (before, only `app/routes/index.ts`). `sb verify --strict` fails when the kernel mounts its routes any other way (`generator.finding.routes_not_mounted`) and locks the routes of modules, of any function that takes `router: Router` and of `registry.routes(fn)` across `app/**`. `sb upgrade` moves the kernel's routes into `appRoutes` without changing them, and adds to the baseline the write routes of modules and providers that are not actions yet (it only shrinks from there); it names those it cannot read, to be written literally or exempted with a reason.
- a78142f: The CRM outbox keeps no personal data past its limit (72 hours by default): events SoloBrand refused, or that ran out of tries, lose their contact and data too, and so do those of an app not linked to the CRM yet. Linking an app later sends the events of the last 72 hours, not everything since it was made. `sb verify` warns, without failing, when an app sets no limit (`outboxMaxAgeDays: null`).
  - @solobrand/actions@0.2.7
  - @solobrand/plugins@0.2.7
  - @solobrand/core@0.2.7

## 0.2.6

### Patch Changes

- cba3d90: `sb verify` and `sb generate` fail when `app.json` repeats a key (`generator.spec.duplicate_key`): a merge that left two `"actions"` blocks used to keep only the last one without a word. `sb verify` also fails while `.solobrand/orphans/app/actions/` holds the code of an action that is gone from `app.json` (`generator.finding.orphaned_action`). Every `review` or `confirm` action in `app.json` gets the `<id>.preview` hueco: what the person confirming it from the MCP or the assistant sees; left empty it shows `{ action, input }`, as before.
- Updated dependencies [6467a2e]
- Updated dependencies [d20fa59]
  - @solobrand/actions@0.2.6
  - @solobrand/plugins@0.2.6
  - @solobrand/core@0.2.6

## 0.2.5

### Patch Changes

- a79c41b: What the last routes of a real store need (P6). An app.json action may name in `record` a table of its own (not an app.json model): its row comes from the `<id>.load` hueco, a 404 until filled. Every app.json action gets an `<id>.authorize` hueco, run before the input is validated (`false` is a 403). An app.json action for buyers has its route under `/api/buyer`, mounted with the buyers' session and called by the request's buyer (`buyerOrSession`). `body_limit` raises an action route's body cap (up to 64 MiB), for app.json and plugins. The generated contract test expects `forbidden` when a team key calls a buyers-only action. `sb new`'s door A mounts `mcpSettingsOperations()` (found by 7.32), and the 0.2.5 codemod adds it to existing apps whose `app/routes/solobrand.ts` is the shape `sb new` wrote.
- Updated dependencies [a79c41b]
- Updated dependencies [1d4e926]
  - @solobrand/actions@0.2.5
  - @solobrand/plugins@0.2.5
  - @solobrand/core@0.2.5

## 0.2.4

### Patch Changes

- Updated dependencies [b3bc0fe]
  - @solobrand/actions@0.2.4
  - @solobrand/plugins@0.2.4
  - @solobrand/core@0.2.4

## 0.2.3

### Patch Changes

- 7e80069: More of what migrating a real store showed (P6). The runner answers with the app's texts (`requestRunnerOptions` passes the app's translator; a key it does not know falls back to the runner's own), so a plugin's 409 keeps its sentence instead of its key. `status: 204` answers no body. Field names may be camelCase. `middleware` (the app's named middleware, up to 8) also runs on an action's screen route — a limit per IP — for plugin and app.json actions. A buyer action's route answers the request's buyer even with a team session open in the same browser.
- Updated dependencies [7e80069]
  - @solobrand/actions@0.2.3
  - @solobrand/plugins@0.2.3
  - @solobrand/core@0.2.3

## 0.2.2

### Patch Changes

- e4c25de: What migrating a real store to actions showed (P6). An action's route may carry named params besides the record's `:id` (`/variants/:variant`), each one an input field the action declares; `screenAction` passes them as input over the body's. `ActionSpec.status` (200 by default, 201 or 202) is what its screen route answers on success, so a route that answered 201 still does. A plugin written for 0.1 (`"framework": "^0.1.13"`) fits an app on 0.2 (`frameworkFits`: the plugin contract of 0.2 is 0.1.71's), and a plugin that declares `actions` must not admit 0.1. `sb verify --plugins` translates the `actions.spec.*` keys.
- Updated dependencies [e4c25de]
  - @solobrand/actions@0.2.2
  - @solobrand/plugins@0.2.2
  - @solobrand/core@0.2.2

## 0.2.1

### Patch Changes

- 9388fcc: `sb upgrade` from 0.1.x to 0.2.x works, and its baseline covers plugins. The 0.2.0 codemod read the generator inside the OLD `sb` (already loaded and cached: 0.1.x has no `actionsBaselineFor`), so every upgrade from 0.1.x failed with «actionsBaselineFor is not a function» and left the app on 0.2.0 without the codemod. The baseline is now computed in a fresh Node process, and the codemod is registered again under 0.2.1 (same module, idempotent) for the apps it failed on. The write lock of `sb verify --strict` (M8) also covers the routes a plugin registers in `routes` / `publicRoutes` of `plugins/<id>/app/` (the same ones the contract test mounts), so the baseline `sb upgrade` writes holds them, and an app with plugins does not fail its contract test right after the upgrade.
  - @solobrand/actions@0.2.1
  - @solobrand/core@0.2.1
  - @solobrand/plugins@0.2.1

## 0.2.0

### Minor Changes

- c724985: `app.json` → `actions` (M6): declare what the app does that is not CRUD — `"bookings.confirm_booking": { label, record, input, output, who, risk, undone_by, route?, events? }` — and `sb generate` writes its class (`app/actions/bookings/ConfirmBookingAction.ts`: the contract and the owner-filtered `load` are generated, the code goes in the `bookings.confirm_booking.handle` hueco), registers it in `app/actions.generated.ts` and, with a `route`, its screen route (`screenAction`, session only). The spec refuses declarations that name a missing model, owner column, token scope or action. `@solobrand/actions` adds `screenAction`, `actionResponse`, `gateCan`, `requestRunnerOptions` and emits the declared CRM event after a successful run.
- 9b6c309: The contract test of every action (M7): `sb generate` writes `tests/actions.contract.test.ts`, which checks the catalog is whole, that every registered route that writes adapts a registered action (by identity: `adaptedAction` from `@solobrand/actions`) unless app.json exempts it or the baseline lists it — the lock at run time, which catches what the static one cannot see — and, for each action, that guests, keys without its scope, sessions on the MCP and unsigned SoloBrand calls are refused before its code runs. `@solobrand/http`'s router adds `routes()` (CONTRACT-CHANGES A3).
- a32c178: The generated CRUD becomes declared actions (M5 of «las apps nacen con MCP»). `sb generate` now also writes `app/actions.generated.ts`: every `index`/`show`/`store`/`update`/`destroy` of app.json as an action (`bookings.list_bookings`, `bookings.create_booking`…, with its risk, undo and who), run by its own FormRequest through `formRequestAction` — the same `runFormRequest`, policy, rules, owner filter and huecos as the screen route. Nothing changes on screen: same routes, same answers. Apps need `@solobrand/actions` in their dependencies (`sb upgrade` adds it). `@solobrand/http` exports `runFormRequest`; `@solobrand/actions` adds `who.user` and handlers that validate their own input.
- 119822d: `sb new` is born with the two doors to the app's actions (M12): `app/routes/solobrand.ts` mounts the manifest `/.well-known/solobrand.json`, SoloBrand's signed door `POST /api/solobrand/actions` (it answers 503 until SoloBrand sets the app's own `SOLOBRAND_ACTIONS_KEY`) and the app's own MCP at `/mcp`, born off (its switch lives in the app's D1, so a clone is off too). app.json declares them public and exempt from the action lock. `capabilities.mcp` no longer publishes `enabled`: an off door is not announced, SoloBrand reads the switch through the signed channel. The generated `app/actions.generated.ts` imports `formRequestAction` only when the app has CRUD.
- 7a7ee43: The action contract test now covers plugins (the lock at run time, SB·6b): `tests/actions.contract.test.ts` joins the app's actions with every plugin's (`plugins.actions`) and registers every plugin route exactly as `pluginsProvider` mounts it (`registerPluginRoutes`, new in `@solobrand/plugins`, which the provider itself now uses), so a plugin's hand route that writes without an action fails the app's tests.
- c533cb4: The «every route that writes is an action» lock (M8): under `sb verify --strict` (SoloBrand's push check) a `post`/`put`/`patch`/`delete` route in `app/routes` that is not an action's `screenAction(…)` (the CRUD's `resource` already is one) fails with `write_route_not_action`, unless app.json lists it in the new `actions_exempt` with its reason (a provider's webhook) or `.solobrand/actions-baseline.json` lists it (apps that predate actions; `sb upgrade` writes it, and it only shrinks). New `FindingKind` `write_route_not_action`.
- 9d1f9ba: `sb upgrade` to 0.2.0 joins an existing app to the actions without changing what it does (codemod `0.2.0-actions`): it adds `@solobrand/actions` to package.json, makes the daily cron prune the action tables (`pruneActions`, as `sb new` now does) and writes `.solobrand/actions-baseline.json` with every route that writes and is not an action yet, so `sb verify --strict` fails only if that list grows. An existing baseline is never touched; a route whose path is computed cannot be baselined and is reported. `sb new` starts with an empty baseline. The app's own MCP is not switched on.

### Patch Changes

- 06b0655: `plugin.json` → `actions` (M9, CONTRACT-CHANGES A4): a plugin declares what it does as actions — who (a permission it declares), risk, undo (one of its own actions), credits (services it declares), surfaces, an optional `route` and the event it emits — and gives their code in its app entry (`defineAppPlugin({ actions: { 'orders.refund_order': pluginAction({ load, handle }) } })`); the declaration is never repeated. `definePlugins` joins both into `PluginSet.actions` and refuses missing or undeclared code. `pluginsProvider` mounts the route of each action behind `plugin:<id>`, signed-in by default, and runs it through the action runner with `screenAction` (surface `ui`; buyers through `actions.buyer`), so M7's runtime lock recognizes it. `pluginActionActive` is gate 1 for the app's runner: while a plugin is off, its actions are `unknown_action` on every surface. `sb generate` refuses a plugin action that takes the id of one of the app's. `@solobrand/actions` accepts a plugin module with `-` in `who.permission`, and `screenAction` takes who calls (`principal`, for a buyer route).
- Updated dependencies [c724985]
- Updated dependencies [9b6c309]
- Updated dependencies [f7b71a6]
- Updated dependencies [a32c178]
- Updated dependencies [9544571]
- Updated dependencies [145af01]
- Updated dependencies [94c5b70]
- Updated dependencies [7a7ee43]
- Updated dependencies [68b3ed8]
- Updated dependencies [06b0655]
- Updated dependencies [9d1f9ba]
  - @solobrand/actions@0.2.0
  - @solobrand/plugins@0.2.0
  - @solobrand/core@0.2.0

## 0.1.71

### Patch Changes

- @solobrand/plugins@0.1.71
- @solobrand/core@0.1.71

## 0.1.70

### Patch Changes

- @solobrand/plugins@0.1.70
- @solobrand/core@0.1.70

## 0.1.69

### Patch Changes

- @solobrand/plugins@0.1.69
- @solobrand/core@0.1.69

## 0.1.68

### Patch Changes

- @solobrand/plugins@0.1.68
- @solobrand/core@0.1.68

## 0.1.67

### Patch Changes

- @solobrand/plugins@0.1.67
- @solobrand/core@0.1.67

## 0.1.66

### Patch Changes

- @solobrand/plugins@0.1.66
- @solobrand/core@0.1.66

## 0.1.65

### Patch Changes

- @solobrand/core@0.1.65
- @solobrand/plugins@0.1.65

## 0.1.64

### Patch Changes

- @solobrand/core@0.1.64
- @solobrand/plugins@0.1.64

## 0.1.63

### Patch Changes

- 46b3688: P24-177: a fresh `sb new` app is green as created — app.json with no model is valid (`no_models` is gone), `sb new` runs `sb generate` on the new app.json so the copied manifest and generated files match it, and `sb doctor` no longer warns about a missing SOLOBRAND_DEPLOY_TOKEN (only `sb deploy` reads it; SoloBrand apps deploy with a push).
  - @solobrand/core@0.1.63
  - @solobrand/plugins@0.1.63

## 0.1.62

### Patch Changes

- Updated dependencies [ea562f7]
  - @solobrand/plugins@0.1.62
  - @solobrand/core@0.1.62

## 0.1.61

### Patch Changes

- @solobrand/core@0.1.61
- @solobrand/plugins@0.1.61

## 0.1.60

### Patch Changes

- @solobrand/core@0.1.60
- @solobrand/plugins@0.1.60

## 0.1.59

### Patch Changes

- 8afdea6: Security: zod ^4.6.7 (GHSA-mrhx-c7xc-m3w5, memory exhaustion while validating oversized constrained collections; no zod 3 is patched). `ConfigSection` schemas are zod 4 types, so codemod 0.1.59 moves the app's own `zod` to ^4.6.7. `@solobrand/react` accepts react-router-dom `^6.28.0 || ^7.18.7` (6.x has unpatched advisories, among them an open redirect through `\` in `<Link>`/`useNavigate`), and `sb new` writes 7.18.7; an existing app moves when it is ready. cross-spawn fixed in the lockfile.
- Updated dependencies [8afdea6]
  - @solobrand/core@0.1.59
  - @solobrand/plugins@0.1.59

## 0.1.58

### Patch Changes

- Updated dependencies [1af0419]
  - @solobrand/plugins@0.1.58
  - @solobrand/core@0.1.58

## 0.1.57

### Patch Changes

- d3ca44c: `sb verify` reports `manifest_mismatch` (P24-180): a generated file listed as `once` in the manifest (it would escape guard without being adopted), or an adopted entry whose base file is missing or is not the text it records. With it, a clean `sb verify --strict` proves the manifest is the one `sb generate`, `sb adopt` and `sb resolve` wrote, so SoloBrand's push check can accept a push that changes it (a new plugin, an upgrade) instead of refusing every manifest change.
  - @solobrand/core@0.1.57
  - @solobrand/plugins@0.1.57

## 0.1.56

### Patch Changes

- 744011a: `request_unauthorized` also catches an `authorize` that skips the gate (P24-180): an owned model's `show`/`update`/`destroy` request must call `authorizeRecord` (so the policy sees the row and checks the owner), any other non-public model request `allows` or `authorizeRecord`; before, only a literal `return true` was caught, and `return ctx.user !== null` let any member read another's row. Errors in adopted files and under `--strict`.
  - @solobrand/core@0.1.56
  - @solobrand/plugins@0.1.56

## 0.1.55

### Patch Changes

- dc1ff86: `sb resolve <file…>` and `resolve(fs, root, paths)` (P24-180, found by A.4): the person resolved a merge, so the file as it is becomes the answer, its base moves to what the framework generates now, its entry follows and the waiting merge is deleted; before, a resolution that kept the app's own change on the same lines conflicted again on every `sb generate`. It refuses a file with conflict markers left, one not adopted, or one with no waiting merge. The `merge_pending` and conflict messages point to it.
  - @solobrand/core@0.1.55
  - @solobrand/plugins@0.1.55

## 0.1.54

### Patch Changes

- 72a6a98: Three-way merge of adopted files (P24-180): when the framework changes what it generates for an adopted file, `sb generate`/`sb upgrade` merge that change into the app's text by lines (diff3: one-sided changes merge, the same change on both sides is taken once). A clean merge updates the file, its base and its manifest entry; a conflict leaves the file as it is and writes `.solobrand/merges/<file>` with markers, `sb verify` reports `merge_pending` until it is resolved, and the next clean run deletes it. The report and `sb generate --json` carry `merged` and `conflicts`. `FileSystem` gains an optional `remove`.
  - @solobrand/core@0.1.54
  - @solobrand/plugins@0.1.54

## 0.1.53

### Patch Changes

- 44b924d: `sb verify` checks owner scoping on the code (P24-180, C3, C5, C6, C7): `policy_permissive` (an owned model's show/update/destroy ability that does not check the owner), `fk_unscoped` (a key to an owned model validated without `ownedBy`), `query_unscoped` (listing, updating or deleting without `.ownedBy(owner, …)`, or inserting without the owner from the session) and `security_tests_missing` (an adopted test file that lost a generated security test). Errors in adopted files and under `--strict`, advisory in the app's own code; generated code has none, and sb-app-1 and sb-app-9 report none.
  - @solobrand/core@0.1.53
  - @solobrand/plugins@0.1.53

## 0.1.52

### Patch Changes

- @solobrand/core@0.1.52
- @solobrand/plugins@0.1.52

## 0.1.51

### Patch Changes

- 4b2ad1e: `sb adopt <file…>` / `sb adopt --edited` and `adopt(fs, root, paths)` (P24-180): the app takes a generated file over. It writes the framework's text to `.solobrand/base/<file>` and turns the manifest entry into `adopted` with `base`; guard stops reporting the file and verify judges it as errors. All or nothing: a protected path, a file the generator does not write, a missing file or an app.json that changed since `sb generate` refuses the call. `sb guard`'s hint mentions it.
  - @solobrand/core@0.1.51
  - @solobrand/plugins@0.1.51

## 0.1.50

### Patch Changes

- b1532d2: `sb verify --strict` (SoloBrand's push check) judges every file of app/ as errors (P24-180): a hand route outside `auth`/`buyer` or a FormRequest whose `authorize` returns `true` must be listed in the new app.json `public` (`routes: ["GET /api/health", …]`, `requests: [...]`); the finding prints the exact entry. Routes are named with the group prefixes of their file. `// @public` is gone: app.json is the one place. `@solobrand/buyers` registers a `buyer` middleware (401 `buyers.signed_out` without a buyer), which the checks count as signed in. `sb new`'s app.json lists `GET /api/health`; the golden runs verify and guard with `--strict`.
  - @solobrand/core@0.1.50
  - @solobrand/plugins@0.1.50

## 0.1.49

### Patch Changes

- ced1704: `sb verify --strict` and `sb guard --strict` (P24-180): a check that could not run (`semantic_unchecked`) fails instead of passing, for SoloBrand's own verifier, and the `--json` data carries `framework`, the generator version that judged.

  `conformance/ownership.json` adds `manifest_entries`: how a manifest entry is read (an `adopted` entry needs `base`; an unknown kind or a refused entry refuses the whole manifest), so SoloBrand's FileOwnership reads `adopted` exactly as `parseManifest`.

  - @solobrand/core@0.1.49
  - @solobrand/plugins@0.1.49

## 0.1.48

### Patch Changes

- 5dde1dd: `sb verify` checks the security a generated file promises on the code itself, so it holds once the app adopts the file (P24-180): `route_unauthenticated` (a model's resource outside `auth` for a non-public action; in an adopted routes file, any route added outside `auth` without `// @public`), `request_unauthorized` (a model's non-public FormRequest whose `authorize` returns `true`), `mass_assignment` (raw input written without `pick(…fillable)`, or a fillable with the owner column). Errors in an adopted file, advisory in the app's own code; the app's hand routes and requests of no model are not judged. It reads the code with the app's `typescript` (optional peer); without it, an advisory `semantic_unchecked`.
  - @solobrand/core@0.1.48
  - @solobrand/plugins@0.1.48

## 0.1.47

### Patch Changes

- cc1264b: Contract `ownership@1` (P24-180): `@solobrand/generator/conformance/ownership.json` publishes the paths an app never changes (`.github/**`, `.solobrand/manifest.json`, `src/worker.ts`, `.dev.vars*`, `.env*`, `*.pem`) and how a file's state is read (`protected`, `app`, `generated`, `edited`, `adopted`, `merge_pending`), pinned by a test to `protectedPattern` and `ownershipState`. The manifest accepts the kind `adopted` (with `base`, the sha256 of the framework's last text), `sb generate` leaves an adopted file as the app wrote it, and `sb huecos --json` reports it as `adopted`. Nothing adopts a file yet: `sb adopt` and the three-way merge come next.
  - @solobrand/core@0.1.47
  - @solobrand/plugins@0.1.47

## 0.1.46

### Patch Changes

- @solobrand/core@0.1.46
- @solobrand/plugins@0.1.46

## 0.1.45

### Patch Changes

- Updated dependencies [84d04af]
  - @solobrand/plugins@0.1.45
  - @solobrand/core@0.1.45

## 0.1.44

### Patch Changes

- 10359d4: `sb generate` quotes a host part whose name is not an identifier in the composition's context (`'media-server': '1.0.0'`): 0.1.43 wrote it bare, and `app/plugins.generated.ts` did not compile (TS1005) in an app declaring `media-server`.
  - @solobrand/core@0.1.44
  - @solobrand/plugins@0.1.44

## 0.1.43

### Patch Changes

- Updated dependencies [3fec7cb]
  - @solobrand/plugins@0.1.43
  - @solobrand/core@0.1.43

## 0.1.42

### Patch Changes

- Updated dependencies [7321f36]
  - @solobrand/plugins@0.1.42
  - @solobrand/core@0.1.42

## 0.1.41

### Patch Changes

- @solobrand/plugins@0.1.41
- @solobrand/core@0.1.41

## 0.1.40

### Patch Changes

- 4e57402: `sb verify` lists every `createPageSecurity({ inlineStyles: true })` as an advisory (`page_inline_styles`, with its line), so the choice of `style-src 'unsafe-inline'` never goes unnoticed. It never fails the check.
  - @solobrand/core@0.1.40
  - @solobrand/plugins@0.1.40

## 0.1.39

### Patch Changes

- @solobrand/plugins@0.1.39
- @solobrand/core@0.1.39

## 0.1.38

### Patch Changes

- @solobrand/plugins@0.1.38
- @solobrand/core@0.1.38

## 0.1.37

### Patch Changes

- 5c59d77: One security policy for the HTML pages a Worker serves from `env.ASSETS` (which `_headers` does not cover): `createPageSecurity({ extensions, framedBySelf }).apply(response, request, nonce?)` in `@solobrand/http` sets the kernel's own headers — CSP with a nonce and 'strict-dynamic' (the nonce is written into the built page's same-origin `<script src>` and stylesheet / modulepreload links, never into inline scripts or styles), X-Frame-Options, nosniff, Referrer-Policy, COOP/CORP, Permissions-Policy, HSTS on https. Extensions add exact https origins per directive (maps, embeds); `framedBySelf` path prefixes get `frame-ancestors 'self'` / SAMEORIGIN. The template's `web/public/_headers` is generated from the same policy (`staticHeadersFile()`), and `sb verify` warns (`page_unprotected`, advisory) when an app serves HTML from `env.ASSETS` without it.
  - @solobrand/plugins@0.1.37
  - @solobrand/core@0.1.37

## 0.1.36

### Patch Changes

- Updated dependencies [dfbeb8b]
  - @solobrand/core@0.1.36
  - @solobrand/plugins@0.1.36

## 0.1.35

### Patch Changes

- e4a12ce: P24-129 (framework part): host `team` 1.1 adds `requirePermission(ctx, permission)` (401 without a session, 403 when the member's role lacks it) and `can(ctx, permission)`, so a plugin guards its routes with the `permissions` its manifest declares and the app maps roles to permissions. Host parts can now add names in a later minor (`HostModule.since`): an app that declares `team` 1.1.0 must export them, one on 1.0.0 does not change, and a plugin asking `team ^1.1` does not install in it. `HOST_VERSION` is 1.2.0; `hostModuleExports` and the `HostTeam11` type are exported. `sb new`'s template declares `team` 1.1.0 (managers hold every permission; anyone else when the gate allows that name).
- Updated dependencies [e4a12ce]
  - @solobrand/plugins@0.1.35
  - @solobrand/core@0.1.35

## 0.1.34

### Patch Changes

- Updated dependencies [9d0f450]
  - @solobrand/plugins@0.1.34
  - @solobrand/core@0.1.34

## 0.1.33

### Patch Changes

- @solobrand/core@0.1.33
- @solobrand/plugins@0.1.33

## 0.1.32

### Patch Changes

- Updated dependencies [4015a2e]
  - @solobrand/plugins@0.1.32
  - @solobrand/core@0.1.32

## 0.1.31

### Patch Changes

- @solobrand/core@0.1.31
- @solobrand/plugins@0.1.31

## 0.1.30

### Patch Changes

- 7e4f376: P24-121/122 (framework part): huecos as data. `sb huecos [--json]` prints contract `huecos@1` (every manifest file, its owner, its huecos with lines and body sha256, broken markers, unknown or missing huecos, edited skeletons); `sb edit --from edits.json [--dry-run]` applies `{file, hueco, body}` / `{file, contents}` edits all or nothing, only inside huecos of generated files or whole files the app owns, and refuses with stable codes when an edit is invalid or `guard` finds anything on the result — the build Action's tool. `@solobrand/generator/conformance/huecos.json` publishes conformance vectors of the markers for other readers. The template's `solobrand-deploy.yml` now runs `sb guard` as its own step (`sb verify` never ran it).
  - @solobrand/core@0.1.30
  - @solobrand/plugins@0.1.30

## 0.1.29

### Patch Changes

- Updated dependencies [d861d5f]
  - @solobrand/plugins@0.1.29
  - @solobrand/core@0.1.29

## 0.1.28

### Patch Changes

- 6483e86: P24-135: identifiers in English, the interface in each language. `app.json` takes `"naming": "en"` (models pluralized in English whatever the locales: `Contact` → `contacts`; without it the first locale's rule stays, so existing tables never move; `sb new` now writes it) and, per model, `labels` per locale (`title`, `singular`, `fields`, `enum`) that the generated catalogs use instead of the humanized identifier. The schema builder gains `renameColumn(from, to)` in `Schema.table()` (`ALTER TABLE … RENAME COLUMN`), and the schema state follows it: type, default, indexes and other tables' REFERENCES move to the new name.
  - @solobrand/plugins@0.1.28
  - @solobrand/core@0.1.28

## 0.1.27

### Patch Changes

- c64b2c5: The generator's `GENERATOR_VERSION` follows its package again (P24-66): 0.1.26 stamped manifests with 0.1.25 because that release ran `changeset version` by hand. `npm run build` now rewrites the constant from `package.json`, and the pre-publish gate refuses a generator whose built constant differs. Nothing to do in an app: `sb upgrade` to the next version stamps the right framework version.
  - @solobrand/core@0.1.27
  - @solobrand/plugins@0.1.27

## 0.1.26

### Patch Changes

- d2c5c45: sb build accepts a run_worker_first that covers the framework routes with a wider pattern (`/*` covers `/api/*` and `/auth/*`) and drops the entries another one covers, since wrangler 4.169+ rejects redundant ones (P24-162). The generated useFailure (web/src/modules/support.ts) shows the server's first field error or its message, and clear texts for 403 (no permission) and 409 (conflict) in es and en, instead of «No se pudo completar» (P24-157); codemod 0.1.26 patches apps with no model yet (apps with models get it from sb generate on sb upgrade), and the template's module catalogs gain the web.crud keys they lacked. Released as a patch: a minor would push every @solobrand package to 1.0.0 through the fixed group's peer ranges.
  - @solobrand/core@0.1.26
  - @solobrand/plugins@0.1.26

## 0.1.25

### Patch Changes

- Updated dependencies
  - @solobrand/core@0.1.25
  - @solobrand/plugins@0.1.25

## 0.1.24

### Patch Changes

- @solobrand/plugins@0.1.24
- @solobrand/core@0.1.24

## 0.1.23

### Patch Changes

- @solobrand/core@0.1.23
- @solobrand/plugins@0.1.23

## 0.1.22

### Patch Changes

- @solobrand/plugins@0.1.22
- @solobrand/core@0.1.22

## 0.1.21

### Patch Changes

- 22913f0: `sb upgrade` leaves no stale `app/plugins.generated.ts` or `.solobrand/manifest.json`. It reads the
  version of the `sb` running it before the install (the app's own `sb` had its package.json replaced
  on disk while the old code stayed loaded, so it regenerated in process with the old generator and
  stamped the old version). An app with no model yet, as `sb new` leaves it, now regenerates its
  plugin composition and manifest (`sb generate --plugins`) instead of nothing; `composeAppPlugins`
  stamps the manifest with its version when the composition is all the app generates.
  - @solobrand/plugins@0.1.21
  - @solobrand/core@0.1.21

## 0.1.20

### Patch Changes

- @solobrand/plugins@0.1.20
- @solobrand/core@0.1.20

## 0.1.19

### Patch Changes

- @solobrand/core@0.1.19
- @solobrand/plugins@0.1.19

## 0.1.18

### Patch Changes

- @solobrand/core@0.1.18
- @solobrand/plugins@0.1.18

## 0.1.17

### Patch Changes

- 78a8d33: Host 1.1: the optional `currency` part (`@solobrand/host/currency` → `currencies(container)`), for
  apps whose owner changes the currency in the panel. The composition exports `hostCurrencies` and
  the daily cron uses it before app.json's `currency`, which is only the default
  (`refreshExchangeRatesOf(app, db, fallback, source)`; `currenciesView(ctx, db, fallback, source)`).
  Precedence: host part → `currencySourceToken` → app.json.

  Existing apps: run `sb generate` (or `sb generate --plugins`) and pass `hostCurrencies` from
  app/plugins.generated.ts as the 4th argument of `refreshExchangeRatesOf` in `src/worker.ts`.

- Updated dependencies [78a8d33]
  - @solobrand/plugins@0.1.17
  - @solobrand/core@0.1.17

## 0.1.16

### Patch Changes

- @solobrand/core@0.1.16
- @solobrand/plugins@0.1.16

## 0.1.15

### Patch Changes

- bfaab4b: Exchange rates without patches (P24-136): `app.json` accepts `currency` (`{ "base": "MXN", "display": ["USD", "EUR"] }`,
  ISO 4217) and the daily cron of new apps' `src/worker.ts` refreshes those rates from SoloBrand's
  `fx.rates` service. New in `@solobrand/platform`: `readAppCurrency(spec)` and
  `refreshExchangeRatesOf(app, db, currency)`, which skips (never fails) without a currency, without
  display currencies, without a database or with the app not linked to SoloBrand.

  Existing apps: add `currency` to app.json and, in `src/worker.ts`'s daily cron,
  `refreshExchangeRatesOf(app, app.make(dbTokens.database), readAppCurrency(spec))` with
  `import spec from '../app.json'` (or create a new app and copy its `src/worker.ts`).

  - @solobrand/core@0.1.15
  - @solobrand/plugins@0.1.15

## 0.1.14

### Patch Changes

- 8075af5: A plugin is agnostic to the app (P24-141): the **host contract 1.x**. `@solobrand/plugins` exports
  `HOST_VERSION`, `HOST_PARTS` (team, http, i18n, api, plugins, media, site) and the signatures
  (`HostTeam`, `HostHttp`, …), and implements the `http` part (`bodyOf`, `dbOf`, `nowIso`, `idParam`,
  `invalid`, `fieldError`, `parseJson`). A plugin imports `@solobrand/host/<module>` and declares the
  parts it uses in `plugin.json` (`"host": { "team": "^1" }`); `"targets": { "*": "*" }` serves any app.
  The app provides the host in `host/` (`"@solobrand/host": "file:./host"`, its `host/package.json`
  says which parts); `sb generate` and the boot refuse a plugin that needs a part the app lacks.

  `sb new` apps come with `@solobrand/plugins`, the composition wired (Worker, migrations, panel
  routes and menu) and a host with team, http, i18n, api and plugins (managers: `APP_MANAGERS`).
  `sb generate --plugins` works on a new app with no model yet. New: `sb verify --plugins` (manifest,
  lang, imports, host, contracts, events, theme tokens, es/en texts).

  Existing apps: nothing changes until they add `host/` (see docs/en/plugins.md, «The host contract»).

- Updated dependencies [8075af5]
  - @solobrand/plugins@0.1.14
  - @solobrand/core@0.1.14

## 0.1.13

### Patch Changes

- Updated dependencies [a2883b2]
  - @solobrand/plugins@0.1.13
  - @solobrand/core@0.1.13

## 0.1.12

### Patch Changes

- @solobrand/core@0.1.12
- @solobrand/plugins@0.1.12

## 0.1.11

### Patch Changes

- 24381bd: `sb verify`: the English-schema check follows a `drop`/`dropIfExists` in a loop over a literal array (`for (const t of [...])`, a `const TABLES = [...]` of the file, `.forEach`). A drop it cannot follow is one advisory (`schema_unverifiable`, a warning that never fails `verify`, `fix` or `doctor`) instead of a finding per name it could no longer judge.
  - @solobrand/core@0.1.11
  - @solobrand/plugins@0.1.11

## 0.1.10

### Patch Changes

- Updated dependencies [d5e9eda]
  - @solobrand/core@0.1.10
  - @solobrand/plugins@0.1.10

## 0.1.9

### Patch Changes

- 688bf90: `sb generate --plugins` (`composeAppPlugins`): writes only the plugin composition and its manifest entries after a plugin folder is copied in or taken out, with the same plugin checks as `sb generate`; every other generated file is left as it is.
  - @solobrand/core@0.1.9
  - @solobrand/plugins@0.1.9

## 0.1.8

### Patch Changes

- @solobrand/core@0.1.8
- @solobrand/plugins@0.1.8

## 0.1.7

### Patch Changes

- 84015a9: Error messages give English identifiers as examples (`Booking`, `ExtraService`, `tables:write`, `create_bookings`, `my-shop`) in both locales, matching the convention that tables, columns, models and code are named in English and only the visible text is translated.
- 1c7ca9b: `sb generate` refuses a plugin or theme with two entries for one layer (`web/index.ts` and `web/index.tsx`), naming both: before, the `.ts` one won silently.
- 4ef3271: A plugin may import another plugin only through its public entries (`app/exports.ts`, `web/index`, `shared/index`) and only one it names in `requires`. `sb generate` and `sb verify` refuse the rest (`plugins.compose.internal_import`, `plugins.compose.undeclared_import`).
- 20d0a0c: `sb verify` refuses Spanish identifiers in the app's final database schema (`spanish_identifier`, `generator.finding.spanish_identifier`). It replays the app's `database/migrations/*.ts` and each plugin's `plugins/<id>/migrations/*.ts` statically, in name order (create, table, drop, dropIfExists, rename, dropColumn, renameColumn and common raw DDL), and judges only the tables, columns and named indexes left at the end, so a later migration that drops or renames a Spanish table clears it. A proper noun is declared with `// sb-allow-identifier: <word>` in the migration file. The word list lives in `packages/generator/src/checks/spanish-words.ts`.
- Updated dependencies [1c7ca9b]
- Updated dependencies [4ef3271]
  - @solobrand/plugins@0.1.7
  - @solobrand/core@0.1.7

## 0.1.6

### Patch Changes

- 6232093: A plugin's `lang/es.json` and `lang/en.json` are composed by `sb generate` (Worker: `plugins.messages`, registered by `pluginsProvider`; browser: `messages` on each `webPlugins` entry). Keys must start with the plugin's module and exist in both languages. A text the app already has in its own `lang/` wins. `Translator.has(locale, key)` is new (optional in the contract). Apps that listed plugin texts by hand can drop that wiring after `sb generate`.
- Updated dependencies [c552251]
- Updated dependencies [6232093]
  - @solobrand/plugins@0.1.6
  - @solobrand/core@0.1.6

## 0.1.5

### Patch Changes

- 77dd07f: `sb verify` and `sb guard` now compose the app's plugins and themes like `sb generate` does: an app with `plugins/` no longer gets its `plugins.generated.ts` files reported as obsolete, and a hand edit to them is caught. Nothing to change in your app.
  - @solobrand/plugins@0.1.5
  - @solobrand/core@0.1.5

## 0.1.4

### Patch Changes

- cc26c50: **Plugins and themes inside an app (`plugin@1`, `theme@1`).** New package `@solobrand/plugins`: a plugin is a whole module in `plugins/<id>/` with a `plugin.json` (id, version, targets, framework, requires, permissions, settings with `secret`, services, events), a theme lives in `themes/<id>/`. Installing is copying the folder and rebuilding; activating and deactivating is a row in `_plugin_states` (no rebuild): an inactive plugin's routes answer 404 and its listeners do not run. `pluginsProvider({ set, authorize })` mounts every plugin's routes behind `plugin:<id>`, gates its listeners, exposes `GET /api/plugins/active` and, only with `authorize`, the admin routes (list, activate, deactivate, settings). Activation respects `requires` both ways; secret settings are AES-GCM encrypted with a key derived from `APP_KEY` and never returned. `sb generate` reads the manifests, checks that they fit the app (target, versions, dependencies, cycles) and writes `app/plugins.generated.ts` (+ `web/src/` and `shared/` when a layer exists); an app without `plugins/` or `themes/` generates exactly what it did before. `sb make:plugin <publisher.app.module>` and `sb make:theme` scaffold one and wire `pluginMigrations` into `database/index.ts`. Messages es/en; docs `plugins.md`.
- Updated dependencies [cc26c50]
  - @solobrand/plugins@0.1.4
  - @solobrand/core@0.1.4

## 0.1.3

### Patch Changes

- @solobrand/core@0.1.3

## 0.1.2

### Patch Changes

- @solobrand/core@0.1.2

## 0.1.1

### Patch Changes

- app.json: `plural` per model (`Lead` in a Spanish app → `leads`, not `leades`), `on_delete: { "<Parent>": "cascade" }` on a belongs_to key, the field modifier `readonly` (written only by the server: not fillable, not in the rules, the form or the generated payloads; with a `store` action it must be nullable or have a default) and `contact: { name, email, phone }`, sent with the model's CRM events, delivered in the request's `waitUntil`.
- @solobrand/core@0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
