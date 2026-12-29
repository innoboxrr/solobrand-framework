# @solobrand/actions

## 0.2.20

### Patch Changes

- eea70e5: A person's approval in the app's MCP: a change an assistant asks for is approved in the app, on “Your connections”, and then the assistant runs it. What needs nobody says so: `approval: "none"` in the action, or `policy.approval` in the model. An API token that writes through a model's own route gets 403 until then; the assistant uses the app's MCP.
- Updated dependencies [eea70e5]
  - @solobrand/http@0.2.20
  - @solobrand/auth@0.2.20
  - @solobrand/platform@0.2.20
  - @solobrand/core@0.2.20
  - @solobrand/db@0.2.20
  - @solobrand/storage@0.2.20
  - @solobrand/validation@0.2.20

## 0.2.19

### Patch Changes

- f3f491f: The plugins' states are read from the database once per request instead of once per question: routes, actions, contracts, settings and listeners of a request share one view, which dies with it, so turning a plugin on or off shows on the next request as before. A counter sale of the store went from 69 queries to 40. A tick of the cron does the same. Inside a request, `ctx.app` is that request's view of the application (`ctx.app.make(…)` reaches what is bound on `ctx.container`, and so do the listeners of what it tells). Nothing to change in your app.
- 7e4ff44: A plugin's public read may spend the owner's credits, declared with `public_credits: { daily, per_run }` (a store's AI search). The framework holds the cap, in credits, in one statement; the action is born off and whoever administers plugins turns it on accepting a daily maximum (`/api/plugins/:id/public-credits`); at the cap, or when it cannot count, `handle()` still answers, without AI. Fixed ceilings: 300 credits a day per app, 5 per run. A repeated question is answered from memory for 24 hours, uncharged. `sb verify` always lists it. Such a plugin needs `framework` `^0.2.19`.
- Updated dependencies [6f4c532]
- Updated dependencies [f3f491f]
- Updated dependencies [7edc88b]
  - @solobrand/http@0.2.19
  - @solobrand/core@0.2.19
  - @solobrand/auth@0.2.19
  - @solobrand/db@0.2.19
  - @solobrand/platform@0.2.19
  - @solobrand/storage@0.2.19
  - @solobrand/validation@0.2.19

## 0.2.18

### Patch Changes

- Updated dependencies [0f4b726]
  - @solobrand/http@0.2.18
  - @solobrand/auth@0.2.18
  - @solobrand/platform@0.2.18
  - @solobrand/core@0.2.18
  - @solobrand/db@0.2.18
  - @solobrand/storage@0.2.18
  - @solobrand/validation@0.2.18

## 0.2.17

### Patch Changes

- b006aad: An output field declared `json` takes any JSON value, `[]` and `{}` included: before, it was checked as `required` and an empty list or object made the action answer `output_invalid`. Missing still fails unless `sometimes`, and `null` only passes with `nullable`. Nothing to change in the app; a `json|nullable` written to work around it keeps working.
  - @solobrand/auth@0.2.17
  - @solobrand/core@0.2.17
  - @solobrand/db@0.2.17
  - @solobrand/http@0.2.17
  - @solobrand/platform@0.2.17
  - @solobrand/storage@0.2.17
  - @solobrand/validation@0.2.17

## 0.2.16

### Patch Changes

- a7c6808: Conectar un asistente («Allow») y `tools/list` ya no preguntan a la base por cada acción y cada alcance: en una tienda con 20 módulos la página de permisos hacía unas 1 390 lecturas seguidas y tardaba muchos segundos. Ahora se pregunta una vez por módulo. No hay nada que cambiar en la app. / Connecting an assistant (“Allow”) and `tools/list` no longer ask the database once per action and scope: in a store with 20 modules the consent page made about 1,390 reads one after another and took many seconds. Each module is now asked about once. Nothing to change in the app.
- Updated dependencies [9ecda6c]
  - @solobrand/auth@0.2.16
  - @solobrand/platform@0.2.16
  - @solobrand/core@0.2.16
  - @solobrand/db@0.2.16
  - @solobrand/http@0.2.16
  - @solobrand/storage@0.2.16
  - @solobrand/validation@0.2.16

## 0.2.15

### Patch Changes

- @solobrand/auth@0.2.15
- @solobrand/core@0.2.15
- @solobrand/db@0.2.15
- @solobrand/http@0.2.15
- @solobrand/platform@0.2.15
- @solobrand/storage@0.2.15
- @solobrand/validation@0.2.15

## 0.2.14

### Patch Changes

- Updated dependencies [2f4ff7c]
  - @solobrand/auth@0.2.14
  - @solobrand/http@0.2.14
  - @solobrand/platform@0.2.14
  - @solobrand/core@0.2.14
  - @solobrand/db@0.2.14
  - @solobrand/storage@0.2.14
  - @solobrand/validation@0.2.14

## 0.2.13

### Patch Changes

- 9b256ae: Screen actions can set declared cookies and take a file as their body (P26-22-P6). `cookies: ["sb_cart"]` lets the action's code call `call.cookie(name, value, { maxAge })`; only its screen route writes it (`HttpOnly; Secure; SameSite=Lax; Path=/`), only on success, never into the audit or the idempotency store, and every other surface ignores it. A framework cookie (`FRAMEWORK_COOKIES`, now one list in @solobrand/auth that buyers re-exports), a `__Host-`/`__Secure-` name or a non-token name is refused, so opening or closing a session never becomes an action. `binary: { types, max_bytes }` with one `binary` input field makes the body the file: only `surfaces: ["ui"]`, a POST or PUT, types from `BINARY_TYPES` (what @solobrand/storage proves by the bytes: no markup, nothing executable), a cap of up to 16 MiB enforced while reading (a larger Content-Length is 413 unread), the type checked by the bytes before the code runs (`ActionFile.type`), and only its type, size and sha256 kept. Its other fields come in the query string, so none may be `secret`.
- Updated dependencies [9b256ae]
  - @solobrand/auth@0.2.13
  - @solobrand/platform@0.2.13
  - @solobrand/core@0.2.13
  - @solobrand/db@0.2.13
  - @solobrand/http@0.2.13
  - @solobrand/storage@0.2.13
  - @solobrand/validation@0.2.13

## 0.2.12

### Patch Changes

- Updated dependencies
  - @solobrand/auth@0.2.12
  - @solobrand/platform@0.2.12
  - @solobrand/core@0.2.12
  - @solobrand/db@0.2.12
  - @solobrand/http@0.2.12
  - @solobrand/validation@0.2.12

## 0.2.11

### Patch Changes

- @solobrand/auth@0.2.11
- @solobrand/core@0.2.11
- @solobrand/db@0.2.11
- @solobrand/http@0.2.11
- @solobrand/platform@0.2.11
- @solobrand/validation@0.2.11

## 0.2.10

### Patch Changes

- @solobrand/auth@0.2.10
- @solobrand/core@0.2.10
- @solobrand/db@0.2.10
- @solobrand/http@0.2.10
- @solobrand/platform@0.2.10
- @solobrand/validation@0.2.10

## 0.2.9

### Patch Changes

- Updated dependencies [06290e8]
  - @solobrand/db@0.2.9
  - @solobrand/auth@0.2.9
  - @solobrand/platform@0.2.9
  - @solobrand/core@0.2.9
  - @solobrand/http@0.2.9
  - @solobrand/validation@0.2.9

## 0.2.8

### Patch Changes

- @solobrand/auth@0.2.8
- @solobrand/core@0.2.8
- @solobrand/db@0.2.8
- @solobrand/http@0.2.8
- @solobrand/platform@0.2.8
- @solobrand/validation@0.2.8

## 0.2.7

### Patch Changes

- Updated dependencies [a78142f]
  - @solobrand/platform@0.2.7
  - @solobrand/auth@0.2.7
  - @solobrand/core@0.2.7
  - @solobrand/db@0.2.7
  - @solobrand/http@0.2.7
  - @solobrand/validation@0.2.7

## 0.2.6

### Patch Changes

- 6467a2e: Automations inside the app: "when this happens, run that action", made on its screens by whoever manages it (`<Automations />` and `@solobrand/actions/automations`). They run as the person who made them, through the same gates, audit and credit caps as every other surface. Only actions declared `autonomy: auto` run alone; any other change waits for that person's click. New apps are born with the page mounted. `sb upgrade` mounts it in an existing app too. `platformProvider` now also tells the app of each event it emits (`platform.event_emitted` on `app.events`), and `runPluginTasks` of each cron tick (`schedule.tick`).
- Updated dependencies [6467a2e]
- Updated dependencies [d20fa59]
  - @solobrand/platform@0.2.6
  - @solobrand/auth@0.2.6
  - @solobrand/core@0.2.6
  - @solobrand/db@0.2.6
  - @solobrand/http@0.2.6
  - @solobrand/validation@0.2.6

## 0.2.5

### Patch Changes

- a79c41b: What the last routes of a real store need (P6). An app.json action may name in `record` a table of its own (not an app.json model): its row comes from the `<id>.load` hueco, a 404 until filled. Every app.json action gets an `<id>.authorize` hueco, run before the input is validated (`false` is a 403). An app.json action for buyers has its route under `/api/buyer`, mounted with the buyers' session and called by the request's buyer (`buyerOrSession`). `body_limit` raises an action route's body cap (up to 64 MiB), for app.json and plugins. The generated contract test expects `forbidden` when a team key calls a buyers-only action. `sb new`'s door A mounts `mcpSettingsOperations()` (found by 7.32), and the 0.2.5 codemod adds it to existing apps whose `app/routes/solobrand.ts` is the shape `sb new` wrote.
- 1d4e926: An app's buyers can connect their own assistant to its MCP by OAuth, signing in with the mailed link or Google they already use; they only see buyer actions that declare a scope, over their own rows and with their own credit cap. Nothing to mount: `buyersProvider` and `appMcp({ oauth: true })` find each other. Behaviour change: an action with `who: { buyer: true, scope }` is now for buyers only; if your team runs it too, add `user: true` (or a `permission`) and check `call.principal.kind`. Blocking a buyer also ends their connections.
- Updated dependencies [f30b5c6]
- Updated dependencies [1d4e926]
  - @solobrand/auth@0.2.5
  - @solobrand/platform@0.2.5
  - @solobrand/core@0.2.5
  - @solobrand/db@0.2.5
  - @solobrand/http@0.2.5
  - @solobrand/validation@0.2.5

## 0.2.4

### Patch Changes

- b3bc0fe: Door A ties what an action spends to its signed call: inside `actions.run`, every `services.call` of that request (also what it leaves for `waitUntil`, and on a preview) carries `X-SoloBrand-Call` with the id SoloBrand signed, and `capabilities.actions.call_header: true` says so. The mark lives on the request's container, set only by door A after the signature and the id are checked; it is not a client option. A 409 (`conflict`, also `rate_limited`/`unavailable`) with the app's own text keeps its per-field `errors`, translated with the app's texts and `attribute`, like the kernel; who-may and does-it-exist answers stay generic.

  Security fix: an action `who: { buyer, scope }` no longer lets a team user holding that scope run it (their id would have been read as a buyer's); the scope is what a key needs, never who may. Found by 7.32, published in 0.2.3.

- Updated dependencies [b3bc0fe]
  - @solobrand/platform@0.2.4
  - @solobrand/auth@0.2.4
  - @solobrand/core@0.2.4
  - @solobrand/db@0.2.4
  - @solobrand/http@0.2.4
  - @solobrand/validation@0.2.4

## 0.2.3

### Patch Changes

- 7e80069: More of what migrating a real store showed (P6). The runner answers with the app's texts (`requestRunnerOptions` passes the app's translator; a key it does not know falls back to the runner's own), so a plugin's 409 keeps its sentence instead of its key. `status: 204` answers no body. Field names may be camelCase. `middleware` (the app's named middleware, up to 8) also runs on an action's screen route — a limit per IP — for plugin and app.json actions. A buyer action's route answers the request's buyer even with a team session open in the same browser.
  - @solobrand/auth@0.2.3
  - @solobrand/core@0.2.3
  - @solobrand/db@0.2.3
  - @solobrand/http@0.2.3
  - @solobrand/platform@0.2.3
  - @solobrand/validation@0.2.3

## 0.2.2

### Patch Changes

- e4c25de: What migrating a real store to actions showed (P6). An action's route may carry named params besides the record's `:id` (`/variants/:variant`), each one an input field the action declares; `screenAction` passes them as input over the body's. `ActionSpec.status` (200 by default, 201 or 202) is what its screen route answers on success, so a route that answered 201 still does. A plugin written for 0.1 (`"framework": "^0.1.13"`) fits an app on 0.2 (`frameworkFits`: the plugin contract of 0.2 is 0.1.71's), and a plugin that declares `actions` must not admit 0.1. `sb verify --plugins` translates the `actions.spec.*` keys.
  - @solobrand/auth@0.2.2
  - @solobrand/core@0.2.2
  - @solobrand/db@0.2.2
  - @solobrand/http@0.2.2
  - @solobrand/platform@0.2.2
  - @solobrand/validation@0.2.2

## 0.2.1

### Patch Changes

- @solobrand/auth@0.2.1
- @solobrand/core@0.2.1
- @solobrand/db@0.2.1
- @solobrand/http@0.2.1
- @solobrand/platform@0.2.1
- @solobrand/validation@0.2.1

## 0.2.0

### Minor Changes

- c724985: `app.json` → `actions` (M6): declare what the app does that is not CRUD — `"bookings.confirm_booking": { label, record, input, output, who, risk, undone_by, route?, events? }` — and `sb generate` writes its class (`app/actions/bookings/ConfirmBookingAction.ts`: the contract and the owner-filtered `load` are generated, the code goes in the `bookings.confirm_booking.handle` hueco), registers it in `app/actions.generated.ts` and, with a `route`, its screen route (`screenAction`, session only). The spec refuses declarations that name a missing model, owner column, token scope or action. `@solobrand/actions` adds `screenAction`, `actionResponse`, `gateCan`, `requestRunnerOptions` and emits the declared CRM event after a successful run.
- 9b6c309: The contract test of every action (M7): `sb generate` writes `tests/actions.contract.test.ts`, which checks the catalog is whole, that every registered route that writes adapts a registered action (by identity: `adaptedAction` from `@solobrand/actions`) unless app.json exempts it or the baseline lists it — the lock at run time, which catches what the static one cannot see — and, for each action, that guests, keys without its scope, sessions on the MCP and unsigned SoloBrand calls are refused before its code runs. `@solobrand/http`'s router adds `routes()` (CONTRACT-CHANGES A3).
- f7b71a6: Credits in the action runner (M4): an action that spends credits (`credits: metered|fixed` with its `services`) runs for the app's end users (MCP, assistant, flows) only under a daily cap per principal that the app's owner sets (`setCreditCap(db, '*' | action, { daily, perCall })`); without one it answers `credit_cap_missing` and is not listed, past it `credit_cap_reached`. `d1CreditGate(db)` holds the credits atomically before running and gives them back if the run fails.
- a32c178: The generated CRUD becomes declared actions (M5 of «las apps nacen con MCP»). `sb generate` now also writes `app/actions.generated.ts`: every `index`/`show`/`store`/`update`/`destroy` of app.json as an action (`bookings.list_bookings`, `bookings.create_booking`…, with its risk, undo and who), run by its own FormRequest through `formRequestAction` — the same `runFormRequest`, policy, rules, owner filter and huecos as the screen route. Nothing changes on screen: same routes, same answers. Apps need `@solobrand/actions` in their dependencies (`sb upgrade` adds it). `@solobrand/http` exports `runFormRequest`; `@solobrand/actions` adds `who.user` and handlers that validate their own input.
- 9544571: `@solobrand/actions` keeps what it must in the app's D1 (M3): `d1ActionStores(db)` gives the runner its audit (`sb_action_invocations`, redacted), single-use two-step confirmations (`sb_action_confirmations`, only the id's hash is stored) and idempotency keys (`sb_action_idempotency`, 24 h). The tables are created on first use; call `pruneActionTables(db, { now })` from the daily cron (audit kept 90 days).
- 145af01: Door A, `actions@1` (M10): `solobrandActions({ actions, actor })` from `@solobrand/actions` is the signed endpoint (`POST /api/solobrand/actions`) through which SoloBrand's MCP, orb and flows list (`actions.list`) and run (`actions.run`) the app's actions, as the app's active owner via SoloBrand, through the same runner: surface `solobrand`, permissions, two-step confirmation, idempotency, credits with a daily cap per person, audit with the actor and the call id. Signed like owner-access@1 with its own key, `SOLOBRAND_ACTIONS_KEY` (never equal to the owner-access one), one-use call ids, body read up to 64 KiB, `secret` outputs redacted (what leaves ends in a model), nothing logged. `catalogEntry(decl)` is the catalog's serializer. `@solobrand/platform` adds `claimSignedCall` (the one-use ledger every signed door shares) and `ownerAccess(team, { capabilities })` so that `capabilities.actions` appears in `/.well-known/solobrand.json`.
- 94c5b70: Door A takes other signed operations: `solobrandActions({ actions, actor, operations })` adds named operations (`mcp.settings.get` / `mcp.settings.set` for SoloBrand's console) to the same signed endpoint. The door signs, dedupes, requires the actor as an active owner, audits every call and answers `{ v, id, result }`; the operation only does its job.
- 68b3ed8: New package `@solobrand/actions` (M2 of «las apps nacen con MCP»): the action as the unit of an app. `defineAction` declares who may run it, its risk, how it is undone, what it spends and where it may be called from; `createActionRunner` runs it through the same gates on every surface (screen, the app's MCP, SoloBrand, flows) and answers one envelope `{ ok, status, data, error: { code, message, fields }, preview?, confirmation_id? }`. Nothing changes in existing apps until the generator emits actions (M5).
- 9d1f9ba: `sb upgrade` to 0.2.0 joins an existing app to the actions without changing what it does (codemod `0.2.0-actions`): it adds `@solobrand/actions` to package.json, makes the daily cron prune the action tables (`pruneActions`, as `sb new` now does) and writes `.solobrand/actions-baseline.json` with every route that writes and is not an action yet, so `sb verify --strict` fails only if that list grows. An existing baseline is never touched; a route whose path is computed cannot be baselined and is reported. `sb new` starts with an empty baseline. The app's own MCP is not switched on.

### Patch Changes

- 06b0655: `plugin.json` → `actions` (M9, CONTRACT-CHANGES A4): a plugin declares what it does as actions — who (a permission it declares), risk, undo (one of its own actions), credits (services it declares), surfaces, an optional `route` and the event it emits — and gives their code in its app entry (`defineAppPlugin({ actions: { 'orders.refund_order': pluginAction({ load, handle }) } })`); the declaration is never repeated. `definePlugins` joins both into `PluginSet.actions` and refuses missing or undeclared code. `pluginsProvider` mounts the route of each action behind `plugin:<id>`, signed-in by default, and runs it through the action runner with `screenAction` (surface `ui`; buyers through `actions.buyer`), so M7's runtime lock recognizes it. `pluginActionActive` is gate 1 for the app's runner: while a plugin is off, its actions are `unknown_action` on every surface. `sb generate` refuses a plugin action that takes the id of one of the app's. `@solobrand/actions` accepts a plugin module with `-` in `who.permission`, and `screenAction` takes who calls (`principal`, for a buyer route).
- Updated dependencies [9b6c309]
- Updated dependencies [a32c178]
- Updated dependencies [145af01]
- Updated dependencies [311a7cd]
  - @solobrand/http@0.2.0
  - @solobrand/platform@0.2.0
  - @solobrand/auth@0.2.0
  - @solobrand/core@0.2.0
  - @solobrand/db@0.2.0
  - @solobrand/validation@0.2.0
