# @solobrand/plugins

## 0.2.20

### Patch Changes

- Updated dependencies [eea70e5]
  - @solobrand/actions@0.2.20
  - @solobrand/http@0.2.20
  - @solobrand/core@0.2.20
  - @solobrand/db@0.2.20
  - @solobrand/validation@0.2.20

## 0.2.19

### Patch Changes

- f3f491f: The plugins' states are read from the database once per request instead of once per question: routes, actions, contracts, settings and listeners of a request share one view, which dies with it, so turning a plugin on or off shows on the next request as before. A counter sale of the store went from 69 queries to 40. A tick of the cron does the same. Inside a request, `ctx.app` is that request's view of the application (`ctx.app.make(…)` reaches what is bound on `ctx.container`, and so do the listeners of what it tells). Nothing to change in your app.
- 7e4ff44: A plugin's public read may spend the owner's credits, declared with `public_credits: { daily, per_run }` (a store's AI search). The framework holds the cap, in credits, in one statement; the action is born off and whoever administers plugins turns it on accepting a daily maximum (`/api/plugins/:id/public-credits`); at the cap, or when it cannot count, `handle()` still answers, without AI. Fixed ceilings: 300 credits a day per app, 5 per run. A repeated question is answered from memory for 24 hours, uncharged. `sb verify` always lists it. Such a plugin needs `framework` `^0.2.19`.
- 7edc88b: The app's daily cron deletes the rate limiters' counters whose window ended (`sb_rate_limits`, `sb_rate_limits_sliding`): nothing removed them before, so the table grew with every visitor. In batches of 500, at most 50 000 rows per table and day, and never a counter that still counts. Nothing to change in the app. For another cron: `pruneRateLimits(db, now)` of `@solobrand/http`.
- Updated dependencies [6f4c532]
- Updated dependencies [f3f491f]
- Updated dependencies [7e4ff44]
- Updated dependencies [7edc88b]
  - @solobrand/http@0.2.19
  - @solobrand/core@0.2.19
  - @solobrand/actions@0.2.19
  - @solobrand/db@0.2.19
  - @solobrand/validation@0.2.19

## 0.2.18

### Patch Changes

- 0f4b726: A plugin that asks for middleware your app does not have no longer takes the whole app down with a 500: that plugin does not start (404, and 409 when you turn it on, naming what is missing) and the rest serves. `sb generate` and `sb verify --plugins` now refuse such a plugin before it ships. A plugin brings its own rate limits in `plugin.json` (`limits`) and uses them as `limit:<name>`; its `framework` must then start at `^0.2.18`. Nothing to change in your app.
- 0c1191f: A plugin exempts its own signed webhook from the action lock: `plugin.json` takes `actions_exempt` (`"POST /api/public/<its module>/webhook…": "<reason>"`), so installing a payments plugin no longer asks you to edit `app.json`. Only a webhook that plugin registers without a session; `sb verify` lists each one with its reason and fails on any other. After `sb upgrade`, run `sb generate`: the generated contract test reads them. A line you had already added to `app.json` keeps working. If you publish a plugin that uses it, its `framework` must start at `^0.2.18`.
- Updated dependencies [0f4b726]
  - @solobrand/http@0.2.18
  - @solobrand/actions@0.2.18
  - @solobrand/core@0.2.18
  - @solobrand/db@0.2.18
  - @solobrand/validation@0.2.18

## 0.2.17

### Patch Changes

- Updated dependencies [b006aad]
  - @solobrand/actions@0.2.17
  - @solobrand/core@0.2.17
  - @solobrand/db@0.2.17
  - @solobrand/http@0.2.17
  - @solobrand/validation@0.2.17

## 0.2.16

### Patch Changes

- Updated dependencies [a7c6808]
  - @solobrand/actions@0.2.16
  - @solobrand/core@0.2.16
  - @solobrand/db@0.2.16
  - @solobrand/http@0.2.16
  - @solobrand/validation@0.2.16

## 0.2.15

### Patch Changes

- @solobrand/actions@0.2.15
- @solobrand/core@0.2.15
- @solobrand/db@0.2.15
- @solobrand/http@0.2.15
- @solobrand/validation@0.2.15

## 0.2.14

### Patch Changes

- Updated dependencies [2f4ff7c]
  - @solobrand/http@0.2.14
  - @solobrand/actions@0.2.14
  - @solobrand/core@0.2.14
  - @solobrand/db@0.2.14
  - @solobrand/validation@0.2.14

## 0.2.13

### Patch Changes

- Updated dependencies [9b256ae]
  - @solobrand/actions@0.2.13
  - @solobrand/core@0.2.13
  - @solobrand/db@0.2.13
  - @solobrand/http@0.2.13
  - @solobrand/validation@0.2.13

## 0.2.12

### Patch Changes

- @solobrand/actions@0.2.12
- @solobrand/core@0.2.12
- @solobrand/db@0.2.12
- @solobrand/http@0.2.12
- @solobrand/validation@0.2.12

## 0.2.11

### Patch Changes

- @solobrand/actions@0.2.11
- @solobrand/core@0.2.11
- @solobrand/db@0.2.11
- @solobrand/http@0.2.11
- @solobrand/validation@0.2.11

## 0.2.10

### Patch Changes

- @solobrand/actions@0.2.10
- @solobrand/core@0.2.10
- @solobrand/db@0.2.10
- @solobrand/http@0.2.10
- @solobrand/validation@0.2.10

## 0.2.9

### Patch Changes

- Updated dependencies [06290e8]
  - @solobrand/db@0.2.9
  - @solobrand/actions@0.2.9
  - @solobrand/core@0.2.9
  - @solobrand/http@0.2.9
  - @solobrand/validation@0.2.9

## 0.2.8

### Patch Changes

- @solobrand/actions@0.2.8
- @solobrand/core@0.2.8
- @solobrand/db@0.2.8
- @solobrand/http@0.2.8
- @solobrand/validation@0.2.8

## 0.2.7

### Patch Changes

- @solobrand/actions@0.2.7
- @solobrand/core@0.2.7
- @solobrand/db@0.2.7
- @solobrand/http@0.2.7
- @solobrand/validation@0.2.7

## 0.2.6

### Patch Changes

- 6467a2e: Automations inside the app: "when this happens, run that action", made on its screens by whoever manages it (`<Automations />` and `@solobrand/actions/automations`). They run as the person who made them, through the same gates, audit and credit caps as every other surface. Only actions declared `autonomy: auto` run alone; any other change waits for that person's click. New apps are born with the page mounted. `sb upgrade` mounts it in an existing app too. `platformProvider` now also tells the app of each event it emits (`platform.event_emitted` on `app.events`), and `runPluginTasks` of each cron tick (`schedule.tick`).
- d20fa59: Fix: the cron never sent the CRM events kept in the outbox. `flushPlatformOutboxOf(app)` looked for the outbox before the app had booted and returned without doing anything, so an event SoloBrand did not take at once stayed there. After upgrading, the first ticks send what each app had kept in the last 72 hours (50 per tick, with their original dates). Older ones are not sent, so that they do not set off flows for something long gone or bring back someone who asked to be forgotten: their contact and data are erased, only type, id and dates stay, marked `expired`, and the app's owners get an e-mail with how many (`platformProvider({ outboxMaxAgeDays, owners })`; by default, `APP_MANAGERS`). A tick with nothing to do now costs one question to D1 per job and does not boot the app.
- Updated dependencies [6467a2e]
  - @solobrand/actions@0.2.6
  - @solobrand/core@0.2.6
  - @solobrand/db@0.2.6
  - @solobrand/http@0.2.6
  - @solobrand/validation@0.2.6

## 0.2.5

### Patch Changes

- a79c41b: What the last routes of a real store need (P6). An app.json action may name in `record` a table of its own (not an app.json model): its row comes from the `<id>.load` hueco, a 404 until filled. Every app.json action gets an `<id>.authorize` hueco, run before the input is validated (`false` is a 403). An app.json action for buyers has its route under `/api/buyer`, mounted with the buyers' session and called by the request's buyer (`buyerOrSession`). `body_limit` raises an action route's body cap (up to 64 MiB), for app.json and plugins. The generated contract test expects `forbidden` when a team key calls a buyers-only action. `sb new`'s door A mounts `mcpSettingsOperations()` (found by 7.32), and the 0.2.5 codemod adds it to existing apps whose `app/routes/solobrand.ts` is the shape `sb new` wrote.
- Updated dependencies [a79c41b]
- Updated dependencies [1d4e926]
  - @solobrand/actions@0.2.5
  - @solobrand/core@0.2.5
  - @solobrand/db@0.2.5
  - @solobrand/http@0.2.5
  - @solobrand/validation@0.2.5

## 0.2.4

### Patch Changes

- Updated dependencies [b3bc0fe]
  - @solobrand/actions@0.2.4
  - @solobrand/core@0.2.4
  - @solobrand/db@0.2.4
  - @solobrand/http@0.2.4
  - @solobrand/validation@0.2.4

## 0.2.3

### Patch Changes

- 7e80069: More of what migrating a real store showed (P6). The runner answers with the app's texts (`requestRunnerOptions` passes the app's translator; a key it does not know falls back to the runner's own), so a plugin's 409 keeps its sentence instead of its key. `status: 204` answers no body. Field names may be camelCase. `middleware` (the app's named middleware, up to 8) also runs on an action's screen route — a limit per IP — for plugin and app.json actions. A buyer action's route answers the request's buyer even with a team session open in the same browser.
- Updated dependencies [7e80069]
  - @solobrand/actions@0.2.3
  - @solobrand/core@0.2.3
  - @solobrand/db@0.2.3
  - @solobrand/http@0.2.3
  - @solobrand/validation@0.2.3

## 0.2.2

### Patch Changes

- e4c25de: What migrating a real store to actions showed (P6). An action's route may carry named params besides the record's `:id` (`/variants/:variant`), each one an input field the action declares; `screenAction` passes them as input over the body's. `ActionSpec.status` (200 by default, 201 or 202) is what its screen route answers on success, so a route that answered 201 still does. A plugin written for 0.1 (`"framework": "^0.1.13"`) fits an app on 0.2 (`frameworkFits`: the plugin contract of 0.2 is 0.1.71's), and a plugin that declares `actions` must not admit 0.1. `sb verify --plugins` translates the `actions.spec.*` keys.
- Updated dependencies [e4c25de]
  - @solobrand/actions@0.2.2
  - @solobrand/core@0.2.2
  - @solobrand/db@0.2.2
  - @solobrand/http@0.2.2
  - @solobrand/validation@0.2.2

## 0.2.1

### Patch Changes

- @solobrand/actions@0.2.1
- @solobrand/core@0.2.1
- @solobrand/db@0.2.1
- @solobrand/http@0.2.1
- @solobrand/validation@0.2.1

## 0.2.0

### Minor Changes

- 7a7ee43: The action contract test now covers plugins (the lock at run time, SB·6b): `tests/actions.contract.test.ts` joins the app's actions with every plugin's (`plugins.actions`) and registers every plugin route exactly as `pluginsProvider` mounts it (`registerPluginRoutes`, new in `@solobrand/plugins`, which the provider itself now uses), so a plugin's hand route that writes without an action fails the app's tests.
- 06b0655: `plugin.json` → `actions` (M9, CONTRACT-CHANGES A4): a plugin declares what it does as actions — who (a permission it declares), risk, undo (one of its own actions), credits (services it declares), surfaces, an optional `route` and the event it emits — and gives their code in its app entry (`defineAppPlugin({ actions: { 'orders.refund_order': pluginAction({ load, handle }) } })`); the declaration is never repeated. `definePlugins` joins both into `PluginSet.actions` and refuses missing or undeclared code. `pluginsProvider` mounts the route of each action behind `plugin:<id>`, signed-in by default, and runs it through the action runner with `screenAction` (surface `ui`; buyers through `actions.buyer`), so M7's runtime lock recognizes it. `pluginActionActive` is gate 1 for the app's runner: while a plugin is off, its actions are `unknown_action` on every surface. `sb generate` refuses a plugin action that takes the id of one of the app's. `@solobrand/actions` accepts a plugin module with `-` in `who.permission`, and `screenAction` takes who calls (`principal`, for a buyer route).

### Patch Changes

- Updated dependencies [c724985]
- Updated dependencies [9b6c309]
- Updated dependencies [f7b71a6]
- Updated dependencies [a32c178]
- Updated dependencies [9544571]
- Updated dependencies [145af01]
- Updated dependencies [94c5b70]
- Updated dependencies [68b3ed8]
- Updated dependencies [06b0655]
- Updated dependencies [9d1f9ba]
  - @solobrand/actions@0.2.0
  - @solobrand/http@0.2.0
  - @solobrand/core@0.2.0
  - @solobrand/db@0.2.0
  - @solobrand/validation@0.2.0

## 0.1.71

### Patch Changes

- Updated dependencies [8304768]
  - @solobrand/platform@0.1.71
  - @solobrand/core@0.1.71
  - @solobrand/db@0.1.71
  - @solobrand/http@0.1.71
  - @solobrand/validation@0.1.71

## 0.1.70

### Patch Changes

- Updated dependencies [a78f9c2]
  - @solobrand/platform@0.1.70
  - @solobrand/core@0.1.70
  - @solobrand/db@0.1.70
  - @solobrand/http@0.1.70
  - @solobrand/validation@0.1.70

## 0.1.69

### Patch Changes

- Updated dependencies [7ba0d61]
- Updated dependencies [323d117]
  - @solobrand/platform@0.1.69
  - @solobrand/core@0.1.69
  - @solobrand/db@0.1.69
  - @solobrand/http@0.1.69
  - @solobrand/validation@0.1.69

## 0.1.68

### Patch Changes

- Updated dependencies [4b1a875]
  - @solobrand/platform@0.1.68
  - @solobrand/core@0.1.68
  - @solobrand/db@0.1.68
  - @solobrand/http@0.1.68
  - @solobrand/validation@0.1.68

## 0.1.67

### Patch Changes

- Updated dependencies [1cef43a]
  - @solobrand/platform@0.1.67
  - @solobrand/core@0.1.67
  - @solobrand/db@0.1.67
  - @solobrand/http@0.1.67
  - @solobrand/validation@0.1.67

## 0.1.66

### Patch Changes

- Updated dependencies [c3b9326]
  - @solobrand/platform@0.1.66
  - @solobrand/core@0.1.66
  - @solobrand/db@0.1.66
  - @solobrand/http@0.1.66
  - @solobrand/validation@0.1.66

## 0.1.65

### Patch Changes

- @solobrand/core@0.1.65
- @solobrand/db@0.1.65
- @solobrand/http@0.1.65
- @solobrand/platform@0.1.65
- @solobrand/validation@0.1.65

## 0.1.64

### Patch Changes

- @solobrand/core@0.1.64
- @solobrand/db@0.1.64
- @solobrand/http@0.1.64
- @solobrand/platform@0.1.64
- @solobrand/validation@0.1.64

## 0.1.63

### Patch Changes

- @solobrand/core@0.1.63
- @solobrand/db@0.1.63
- @solobrand/http@0.1.63
- @solobrand/platform@0.1.63
- @solobrand/validation@0.1.63

## 0.1.62

### Patch Changes

- ea562f7: P24-249, four defaults born closed: a plugin's routes outside /api/public and /api/buyer get `auth` unless their group signs in (`publicRoutes` is the explicit exception); owner-access runs each call `id` once (409 `owner_access.replayed` for a replay within 600 s); API tokens exist only when app.json declares them (`tokens.enabled`: no /auth/tokens, no bearer sign-in; codemod 0.1.62 for config/auth.ts; `TokenManager.revokeAll` in the contract); a response to a signed-in request without its own Cache-Control gets `private, no-store`.
- Updated dependencies [ea562f7]
  - @solobrand/platform@0.1.62
  - @solobrand/http@0.1.62
  - @solobrand/core@0.1.62
  - @solobrand/db@0.1.62
  - @solobrand/validation@0.1.62

## 0.1.61

### Patch Changes

- @solobrand/core@0.1.61
- @solobrand/db@0.1.61
- @solobrand/http@0.1.61
- @solobrand/platform@0.1.61
- @solobrand/validation@0.1.61

## 0.1.60

### Patch Changes

- @solobrand/core@0.1.60
- @solobrand/db@0.1.60
- @solobrand/http@0.1.60
- @solobrand/platform@0.1.60
- @solobrand/validation@0.1.60

## 0.1.59

### Patch Changes

- 8afdea6: Security: zod ^4.6.7 (GHSA-mrhx-c7xc-m3w5, memory exhaustion while validating oversized constrained collections; no zod 3 is patched). `ConfigSection` schemas are zod 4 types, so codemod 0.1.59 moves the app's own `zod` to ^4.6.7. `@solobrand/react` accepts react-router-dom `^6.28.0 || ^7.18.7` (6.x has unpatched advisories, among them an open redirect through `\` in `<Link>`/`useNavigate`), and `sb new` writes 7.18.7; an existing app moves when it is ready. cross-spawn fixed in the lockfile.
- Updated dependencies [8afdea6]
  - @solobrand/core@0.1.59
  - @solobrand/validation@0.1.59
  - @solobrand/db@0.1.59
  - @solobrand/http@0.1.59
  - @solobrand/platform@0.1.59

## 0.1.58

### Patch Changes

- 1af0419: The 409 that refuses a plugin with unlinked SoloBrand services names them for people, never by id (owner's rule): `plugins.errors.service_unlinked` lists their names from `plugins.service.<id with _>` in the app's lang (es and en), and without every name it says `plugins.errors.service_unlinked_unnamed` (how many, no ids). `params.services` keeps the ids (comma-separated) for a screen; `params.service` is gone. `RegistryOptions.serviceName` resolves the names.
  - @solobrand/core@0.1.58
  - @solobrand/db@0.1.58
  - @solobrand/http@0.1.58
  - @solobrand/platform@0.1.58
  - @solobrand/validation@0.1.58

## 0.1.57

### Patch Changes

- @solobrand/core@0.1.57
- @solobrand/db@0.1.57
- @solobrand/http@0.1.57
- @solobrand/platform@0.1.57
- @solobrand/validation@0.1.57

## 0.1.56

### Patch Changes

- @solobrand/core@0.1.56
- @solobrand/db@0.1.56
- @solobrand/http@0.1.56
- @solobrand/platform@0.1.56
- @solobrand/validation@0.1.56

## 0.1.55

### Patch Changes

- @solobrand/core@0.1.55
- @solobrand/db@0.1.55
- @solobrand/http@0.1.55
- @solobrand/platform@0.1.55
- @solobrand/validation@0.1.55

## 0.1.54

### Patch Changes

- @solobrand/core@0.1.54
- @solobrand/db@0.1.54
- @solobrand/http@0.1.54
- @solobrand/platform@0.1.54
- @solobrand/validation@0.1.54

## 0.1.53

### Patch Changes

- @solobrand/core@0.1.53
- @solobrand/db@0.1.53
- @solobrand/http@0.1.53
- @solobrand/platform@0.1.53
- @solobrand/validation@0.1.53

## 0.1.52

### Patch Changes

- @solobrand/core@0.1.52
- @solobrand/db@0.1.52
- @solobrand/http@0.1.52
- @solobrand/platform@0.1.52
- @solobrand/validation@0.1.52

## 0.1.51

### Patch Changes

- @solobrand/core@0.1.51
- @solobrand/db@0.1.51
- @solobrand/http@0.1.51
- @solobrand/platform@0.1.51
- @solobrand/validation@0.1.51

## 0.1.50

### Patch Changes

- @solobrand/core@0.1.50
- @solobrand/db@0.1.50
- @solobrand/http@0.1.50
- @solobrand/platform@0.1.50
- @solobrand/validation@0.1.50

## 0.1.49

### Patch Changes

- @solobrand/core@0.1.49
- @solobrand/db@0.1.49
- @solobrand/http@0.1.49
- @solobrand/platform@0.1.49
- @solobrand/validation@0.1.49

## 0.1.48

### Patch Changes

- @solobrand/core@0.1.48
- @solobrand/db@0.1.48
- @solobrand/http@0.1.48
- @solobrand/platform@0.1.48
- @solobrand/validation@0.1.48

## 0.1.47

### Patch Changes

- @solobrand/core@0.1.47
- @solobrand/db@0.1.47
- @solobrand/http@0.1.47
- @solobrand/platform@0.1.47
- @solobrand/validation@0.1.47

## 0.1.46

### Patch Changes

- @solobrand/core@0.1.46
- @solobrand/db@0.1.46
- @solobrand/http@0.1.46
- @solobrand/platform@0.1.46
- @solobrand/validation@0.1.46

## 0.1.45

### Patch Changes

- 84d04af: `operations.get` is free for a plugin that declares any SoloBrand service (`PLUGIN_FREE_SERVICES`): `pluginServices(…).call('operations.get', …)` goes through without declaring it, it never counts in `servicesMissing` (SoloBrand does not link it), and `sb verify --plugins` does not flag it.
  - @solobrand/core@0.1.45
  - @solobrand/db@0.1.45
  - @solobrand/http@0.1.45
  - @solobrand/platform@0.1.45
  - @solobrand/validation@0.1.45

## 0.1.44

### Patch Changes

- @solobrand/core@0.1.44
- @solobrand/db@0.1.44
- @solobrand/http@0.1.44
- @solobrand/platform@0.1.44
- @solobrand/validation@0.1.44

## 0.1.43

### Patch Changes

- 3fec7cb: Host contract 1.3: the optional `media-server` part (`@solobrand/host/media-server`, Worker) with `importMedia(ctx, url, { kind: 'image' | 'video', alt? })` → `{ id }`, so a plugin stores a file from an https URL (an AI service's result) in the app's media library (P24-114). Its signature is `HostMediaServer` (with `HostLocalized`), for `hostCheck<HostMediaServer>(…)`; the app enforces its size limits and the bytes' real type.
  - @solobrand/core@0.1.43
  - @solobrand/db@0.1.43
  - @solobrand/http@0.1.43
  - @solobrand/platform@0.1.43
  - @solobrand/validation@0.1.43

## 0.1.42

### Patch Changes

- 7321f36: A plugin whose SoloBrand services are not linked to the app is not turned on (P24-114): with `pluginsProvider({ linkedServices: platformLinkedServices })` (from `@solobrand/plugins/services`) activation asks `services.linked` and answers 409 `plugins.errors.service_unlinked` naming the missing service, and `GET /api/plugins` carries per plugin `servicesLinked` (null when it could not be told), `servicesMissing` and `serviceQuotas` (`calls_per_month`, `calls_used`, `credits_per_month`, `credits_used`), cached a minute per isolate. When SoloBrand cannot be asked it does not block: SoloBrand still refuses an unlinked call. The template wires it; codemod 0.1.42 adds it to an existing app's `bootstrap/app.ts`.
  - @solobrand/core@0.1.42
  - @solobrand/db@0.1.42
  - @solobrand/http@0.1.42
  - @solobrand/platform@0.1.42
  - @solobrand/validation@0.1.42

## 0.1.41

### Patch Changes

- Updated dependencies [db98092]
  - @solobrand/http@0.1.41
  - @solobrand/platform@0.1.41
  - @solobrand/core@0.1.41
  - @solobrand/db@0.1.41
  - @solobrand/validation@0.1.41

## 0.1.40

### Patch Changes

- @solobrand/core@0.1.40
- @solobrand/db@0.1.40
- @solobrand/http@0.1.40
- @solobrand/platform@0.1.40
- @solobrand/validation@0.1.40

## 0.1.39

### Patch Changes

- Updated dependencies [1d8f92f]
  - @solobrand/http@0.1.39
  - @solobrand/platform@0.1.39
  - @solobrand/core@0.1.39
  - @solobrand/db@0.1.39
  - @solobrand/validation@0.1.39

## 0.1.38

### Patch Changes

- Updated dependencies [924b237]
  - @solobrand/http@0.1.38
  - @solobrand/platform@0.1.38
  - @solobrand/core@0.1.38
  - @solobrand/db@0.1.38
  - @solobrand/validation@0.1.38

## 0.1.37

### Patch Changes

- Updated dependencies [5c59d77]
  - @solobrand/http@0.1.37
  - @solobrand/platform@0.1.37
  - @solobrand/core@0.1.37
  - @solobrand/db@0.1.37
  - @solobrand/validation@0.1.37

## 0.1.36

### Patch Changes

- Updated dependencies [dfbeb8b]
  - @solobrand/core@0.1.36
  - @solobrand/db@0.1.36
  - @solobrand/http@0.1.36
  - @solobrand/platform@0.1.36
  - @solobrand/validation@0.1.36

## 0.1.35

### Patch Changes

- e4a12ce: P24-129 (framework part): host `team` 1.1 adds `requirePermission(ctx, permission)` (401 without a session, 403 when the member's role lacks it) and `can(ctx, permission)`, so a plugin guards its routes with the `permissions` its manifest declares and the app maps roles to permissions. Host parts can now add names in a later minor (`HostModule.since`): an app that declares `team` 1.1.0 must export them, one on 1.0.0 does not change, and a plugin asking `team ^1.1` does not install in it. `HOST_VERSION` is 1.2.0; `hostModuleExports` and the `HostTeam11` type are exported. `sb new`'s template declares `team` 1.1.0 (managers hold every permission; anyone else when the gate allows that name).
  - @solobrand/core@0.1.35
  - @solobrand/db@0.1.35
  - @solobrand/http@0.1.35
  - @solobrand/platform@0.1.35
  - @solobrand/validation@0.1.35

## 0.1.34

### Patch Changes

- 9d0f450: P24-113 (framework part): a plugin's SoloBrand services. `@solobrand/plugins/services` exports `pluginServices(container, id)`, which calls only the services the plugin declares in `plugin.json` `services` and only while it is active (else `plugins.errors.service_undeclared` / `service_inactive`, without reaching SoloBrand), tagging each call `X-SoloBrand-Caller: plugin:<id>` through the platform client's new `caller` option so SoloBrand can attribute the spend. `sb verify --plugins` gains the `services` rule: no `platformToken` / `createPlatformClient` in a plugin, and every literal service it calls is declared. App-side enforcement only: the spending boundary stays SoloBrand's token and CreditService.
- Updated dependencies [9d0f450]
  - @solobrand/platform@0.1.34
  - @solobrand/core@0.1.34
  - @solobrand/db@0.1.34
  - @solobrand/http@0.1.34
  - @solobrand/validation@0.1.34

## 0.1.33

### Patch Changes

- @solobrand/core@0.1.33
- @solobrand/db@0.1.33
- @solobrand/http@0.1.33
- @solobrand/validation@0.1.33

## 0.1.32

### Patch Changes

- 4015a2e: P24-141.1 at runtime: turning plugins on and off respects contracts. `activate` is refused (`plugins.errors.contract_inactive`) when a required (not optional) consumed contract has no active provider in range, and `deactivate` (`plugins.errors.provides_required`) when the plugin is the last active provider an active consumer needs; a contract the app provides always counts. Every activation error names the plugins by their manifest `name` in the request's language (params also carry the ids and `*_es` / `*_en` names; anexo C H-02), and `states()` exposes `consumes` and `provides`.
  - @solobrand/core@0.1.32
  - @solobrand/db@0.1.32
  - @solobrand/http@0.1.32
  - @solobrand/validation@0.1.32

## 0.1.31

### Patch Changes

- @solobrand/core@0.1.31
- @solobrand/db@0.1.31
- @solobrand/http@0.1.31
- @solobrand/validation@0.1.31

## 0.1.30

### Patch Changes

- @solobrand/core@0.1.30
- @solobrand/db@0.1.30
- @solobrand/http@0.1.30
- @solobrand/validation@0.1.30

## 0.1.29

### Patch Changes

- d861d5f: P24-127: a plugin's scheduled tasks. `defineAppPlugin({ scheduled: [{ name, every: 'every_5_minutes' | 'hourly' | 'daily', run(app, at) }] })`; the app's cron calls `runPluginTasks(app, plugins, controller, { dailyCron: PRUNE_CRON })` and a task runs only when due and while its plugin is active (one failing is logged as `plugins.task_failed` and never stops the rest). Plugins add no crons: they ride the app's two. `sb new`'s `src/worker.ts` has the call; codemod 0.1.29 adds it to an app's worker before its `ctx.waitUntil(Promise.all(jobs)…)`, keeping the app's own jobs.
- Updated dependencies [c12d3b0]
  - @solobrand/http@0.1.29
  - @solobrand/core@0.1.29
  - @solobrand/db@0.1.29
  - @solobrand/validation@0.1.29

## 0.1.28

### Patch Changes

- Updated dependencies [6483e86]
  - @solobrand/db@0.1.28
  - @solobrand/core@0.1.28
  - @solobrand/http@0.1.28
  - @solobrand/validation@0.1.28

## 0.1.27

### Patch Changes

- @solobrand/core@0.1.27
- @solobrand/db@0.1.27
- @solobrand/http@0.1.27
- @solobrand/validation@0.1.27

## 0.1.26

### Patch Changes

- @solobrand/core@0.1.26
- @solobrand/db@0.1.26
- @solobrand/http@0.1.26
- @solobrand/validation@0.1.26

## 0.1.25

### Patch Changes

- Updated dependencies
  - @solobrand/core@0.1.25
  - @solobrand/db@0.1.25
  - @solobrand/http@0.1.25
  - @solobrand/validation@0.1.25

## 0.1.24

### Patch Changes

- @solobrand/core@0.1.24
- @solobrand/db@0.1.24
- @solobrand/http@0.1.24
- @solobrand/validation@0.1.24

## 0.1.23

### Patch Changes

- @solobrand/core@0.1.23
- @solobrand/db@0.1.23
- @solobrand/http@0.1.23
- @solobrand/validation@0.1.23

## 0.1.22

### Patch Changes

- @solobrand/core@0.1.22
- @solobrand/db@0.1.22
- @solobrand/http@0.1.22
- @solobrand/validation@0.1.22

## 0.1.21

### Patch Changes

- @solobrand/core@0.1.21
- @solobrand/db@0.1.21
- @solobrand/http@0.1.21
- @solobrand/validation@0.1.21

## 0.1.20

### Patch Changes

- @solobrand/core@0.1.20
- @solobrand/db@0.1.20
- @solobrand/http@0.1.20
- @solobrand/validation@0.1.20

## 0.1.19

### Patch Changes

- @solobrand/core@0.1.19
- @solobrand/db@0.1.19
- @solobrand/http@0.1.19
- @solobrand/validation@0.1.19

## 0.1.18

### Patch Changes

- @solobrand/core@0.1.18
- @solobrand/db@0.1.18
- @solobrand/http@0.1.18
- @solobrand/validation@0.1.18

## 0.1.17

### Patch Changes

- 78a8d33: Host 1.1: the optional `currency` part (`@solobrand/host/currency` → `currencies(container)`), for
  apps whose owner changes the currency in the panel. The composition exports `hostCurrencies` and
  the daily cron uses it before app.json's `currency`, which is only the default
  (`refreshExchangeRatesOf(app, db, fallback, source)`; `currenciesView(ctx, db, fallback, source)`).
  Precedence: host part → `currencySourceToken` → app.json.

  Existing apps: run `sb generate` (or `sb generate --plugins`) and pass `hostCurrencies` from
  app/plugins.generated.ts as the 4th argument of `refreshExchangeRatesOf` in `src/worker.ts`.

  - @solobrand/core@0.1.17
  - @solobrand/db@0.1.17
  - @solobrand/http@0.1.17
  - @solobrand/validation@0.1.17

## 0.1.16

### Patch Changes

- @solobrand/core@0.1.16
- @solobrand/db@0.1.16
- @solobrand/http@0.1.16
- @solobrand/validation@0.1.16

## 0.1.15

### Patch Changes

- @solobrand/core@0.1.15
- @solobrand/db@0.1.15
- @solobrand/http@0.1.15
- @solobrand/validation@0.1.15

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

  - @solobrand/core@0.1.14
  - @solobrand/db@0.1.14
  - @solobrand/http@0.1.14
  - @solobrand/validation@0.1.14

## 0.1.13

### Patch Changes

- a2883b2: Contracts between plugins (P24-141.1): `plugin.json` declares `provides` (contract → version) and `consumes` (contract → range, or `{ range, optional }`); the composition fails when a required contract has no provider in range, or when the code's `provides: [provide(contract, impl)]` differs from the manifest. At run time `contractsToken` answers the active implementations of the same major; the app can provide contracts to its plugins with `pluginsProvider({ provides })`.
  - @solobrand/core@0.1.13
  - @solobrand/db@0.1.13
  - @solobrand/http@0.1.13
  - @solobrand/validation@0.1.13

## 0.1.12

### Patch Changes

- @solobrand/core@0.1.12
- @solobrand/db@0.1.12
- @solobrand/http@0.1.12
- @solobrand/validation@0.1.12

## 0.1.11

### Patch Changes

- @solobrand/core@0.1.11
- @solobrand/db@0.1.11
- @solobrand/http@0.1.11
- @solobrand/validation@0.1.11

## 0.1.10

### Patch Changes

- Updated dependencies [d5e9eda]
  - @solobrand/core@0.1.10
  - @solobrand/db@0.1.10
  - @solobrand/http@0.1.10
  - @solobrand/validation@0.1.10

## 0.1.9

### Patch Changes

- @solobrand/core@0.1.9
- @solobrand/db@0.1.9
- @solobrand/http@0.1.9
- @solobrand/validation@0.1.9

## 0.1.8

### Patch Changes

- @solobrand/core@0.1.8
- @solobrand/db@0.1.8
- @solobrand/http@0.1.8
- @solobrand/validation@0.1.8

## 0.1.7

### Patch Changes

- 1c7ca9b: `sb generate` refuses a plugin or theme with two entries for one layer (`web/index.ts` and `web/index.tsx`), naming both: before, the `.ts` one won silently.
- 4ef3271: A plugin may import another plugin only through its public entries (`app/exports.ts`, `web/index`, `shared/index`) and only one it names in `requires`. `sb generate` and `sb verify` refuse the rest (`plugins.compose.internal_import`, `plugins.compose.undeclared_import`).
  - @solobrand/core@0.1.7
  - @solobrand/db@0.1.7
  - @solobrand/http@0.1.7
  - @solobrand/validation@0.1.7

## 0.1.6

### Patch Changes

- c552251: `GET /api/plugins` (and `registry.states()`) now include each plugin's `settings` rules and `services`, so an administration screen can draw the settings form. Label convention: the plugin's text `<module>.settings.<key>`.
- 6232093: A plugin's `lang/es.json` and `lang/en.json` are composed by `sb generate` (Worker: `plugins.messages`, registered by `pluginsProvider`; browser: `messages` on each `webPlugins` entry). Keys must start with the plugin's module and exist in both languages. A text the app already has in its own `lang/` wins. `Translator.has(locale, key)` is new (optional in the contract). Apps that listed plugin texts by hand can drop that wiring after `sb generate`.
- Updated dependencies [6232093]
  - @solobrand/core@0.1.6
  - @solobrand/db@0.1.6
  - @solobrand/http@0.1.6
  - @solobrand/validation@0.1.6

## 0.1.5

### Patch Changes

- @solobrand/core@0.1.5
- @solobrand/db@0.1.5
- @solobrand/http@0.1.5
- @solobrand/validation@0.1.5

## 0.1.4

### Patch Changes

- cc26c50: **Plugins and themes inside an app (`plugin@1`, `theme@1`).** New package `@solobrand/plugins`: a plugin is a whole module in `plugins/<id>/` with a `plugin.json` (id, version, targets, framework, requires, permissions, settings with `secret`, services, events), a theme lives in `themes/<id>/`. Installing is copying the folder and rebuilding; activating and deactivating is a row in `_plugin_states` (no rebuild): an inactive plugin's routes answer 404 and its listeners do not run. `pluginsProvider({ set, authorize })` mounts every plugin's routes behind `plugin:<id>`, gates its listeners, exposes `GET /api/plugins/active` and, only with `authorize`, the admin routes (list, activate, deactivate, settings). Activation respects `requires` both ways; secret settings are AES-GCM encrypted with a key derived from `APP_KEY` and never returned. `sb generate` reads the manifests, checks that they fit the app (target, versions, dependencies, cycles) and writes `app/plugins.generated.ts` (+ `web/src/` and `shared/` when a layer exists); an app without `plugins/` or `themes/` generates exactly what it did before. `sb make:plugin <publisher.app.module>` and `sb make:theme` scaffold one and wire `pluginMigrations` into `database/index.ts`. Messages es/en; docs `plugins.md`.
  - @solobrand/core@0.1.4
  - @solobrand/db@0.1.4
  - @solobrand/http@0.1.4
  - @solobrand/validation@0.1.4
