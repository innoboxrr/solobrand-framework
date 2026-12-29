# @solobrand/cli

## 0.2.20

### Patch Changes

- Updated dependencies [eea70e5]
  - @solobrand/generator@0.2.20
  - @solobrand/plugins@0.2.20
  - @solobrand/core@0.2.20
  - @solobrand/db@0.2.20

## 0.2.19

### Patch Changes

- 6f4c532: No page stays blank while a version is being published. A built file the running version does not have answered `index.html` with a 200; now it is an uncached 404, and every page starts with a small script, added by `sb build`, that loads it again when one of its files fails. For this `sb build` sends `/assets/*` to the Worker, whatever `wrangler.jsonc` says, except each file it made, by name: serving those costs no invocation. If your `src/worker.ts` answers pages before the kernel, make it leave paths under `/assets/` to the kernel; otherwise there is nothing to do.
- Updated dependencies [f3f491f]
- Updated dependencies [7e4ff44]
- Updated dependencies [7edc88b]
  - @solobrand/core@0.2.19
  - @solobrand/plugins@0.2.19
  - @solobrand/generator@0.2.19
  - @solobrand/db@0.2.19

## 0.2.18

### Patch Changes

- 0f4b726: A plugin that asks for middleware your app does not have no longer takes the whole app down with a 500: that plugin does not start (404, and 409 when you turn it on, naming what is missing) and the rest serves. `sb generate` and `sb verify --plugins` now refuse such a plugin before it ships. A plugin brings its own rate limits in `plugin.json` (`limits`) and uses them as `limit:<name>`; its `framework` must then start at `^0.2.18`. Nothing to change in your app.
- 0c1191f: A plugin exempts its own signed webhook from the action lock: `plugin.json` takes `actions_exempt` (`"POST /api/public/<its module>/webhook…": "<reason>"`), so installing a payments plugin no longer asks you to edit `app.json`. Only a webhook that plugin registers without a session; `sb verify` lists each one with its reason and fails on any other. After `sb upgrade`, run `sb generate`: the generated contract test reads them. A line you had already added to `app.json` keeps working. If you publish a plugin that uses it, its `framework` must start at `^0.2.18`.
- Updated dependencies [0f4b726]
- Updated dependencies [0c1191f]
  - @solobrand/plugins@0.2.18
  - @solobrand/generator@0.2.18
  - @solobrand/core@0.2.18
  - @solobrand/db@0.2.18

## 0.2.17

### Patch Changes

- f7aa6fe: `sb upgrade` refuses, changing nothing, when `node_modules` does not hold the versions `package.json` pins (a branch checked out without `npm ci`): before, it said «Everything is already at x», bumped `framework` in app.json and skipped the pins and codemods. Run `npm ci` and upgrade again. The storage codemod (0.2.9) now gives `file:line` of each `servePublic` it does not recognize.
  - @solobrand/generator@0.2.17
  - @solobrand/plugins@0.2.17
  - @solobrand/core@0.2.17
  - @solobrand/db@0.2.17

## 0.2.16

### Patch Changes

- @solobrand/generator@0.2.16
- @solobrand/plugins@0.2.16
- @solobrand/core@0.2.16
- @solobrand/db@0.2.16

## 0.2.15

### Patch Changes

- 53feced: A new app comes with `.github/workflows/clean-merged-branches.yml`, and `sb upgrade` (codemod 0.2.15) adds it to an existing one. On every push to main, every night and by hand, it deletes the `claude/*` branches that have no commit main lacks and whose last commit is over a day old, with the repository's own `GITHUB_TOKEN` (`contents: write`) and no third-party action. It never touches main nor any other branch. A workflow of that name the app already changed is left alone.
  - @solobrand/core@0.2.15
  - @solobrand/db@0.2.15
  - @solobrand/generator@0.2.15
  - @solobrand/plugins@0.2.15

## 0.2.14

### Patch Changes

- 275ff6d: Default scopes, so an app's own MCP is never on with nothing behind it (P26-22-F2). `sb scopes [--write]` and the 0.2.14 codemod declare `<module>:read` / `<module>:write` in app.json for the actions an assistant could use, and list what a person must decide (the team, money, people's data, buyers, models with no owner). `mcp.settings.get` answers `serves`, and `mcp.settings.set` refuses to turn the door on with no scoped action (`conflict`, `no_scoped_actions`). `sb verify` says when actions are waiting for a scope, and `--strict` refuses a hand route with `auth:token` and no `scope:<x>`.
- Updated dependencies [275ff6d]
- Updated dependencies [2f4ff7c]
  - @solobrand/generator@0.2.14
  - @solobrand/plugins@0.2.14
  - @solobrand/core@0.2.14
  - @solobrand/db@0.2.14

## 0.2.13

### Patch Changes

- Updated dependencies [9b256ae]
  - @solobrand/generator@0.2.13
  - @solobrand/plugins@0.2.13
  - @solobrand/core@0.2.13
  - @solobrand/db@0.2.13

## 0.2.12

### Patch Changes

- @solobrand/generator@0.2.12
- @solobrand/plugins@0.2.12
- @solobrand/core@0.2.12
- @solobrand/db@0.2.12

## 0.2.11

### Patch Changes

- 7a5f06c: `sb upgrade` declares `storage.public` for an app of the site template: when every file that calls `servePublic` is one of that template's, exactly as it wrote it (the legal plugin's `legal.ts` → `legal/`; the media library's `public.ts`, with `mediaKey` writing `site/…` and its variants `variants/media/…` → `site/`, `variants/media/`), it writes those prefixes and nothing else. Any other file that serves, or a template file that changed, and it writes nothing and says where to declare them by hand, as before. The step also runs for an app that already went through 0.2.9 without a list.
  - @solobrand/core@0.2.11
  - @solobrand/db@0.2.11
  - @solobrand/generator@0.2.11
  - @solobrand/plugins@0.2.11

## 0.2.10

### Patch Changes

- a98b379: `replayUpgrade({ files, from, to })`: what `sb upgrade` turns an app into, from its files alone, with no network or install: the `@solobrand/*` pins at `to` (local packages left alone), the codemods of the jump (those the ledger already lists skipped), app.json's `framework` and `sb generate` by this cli. It returns every changed, created or removed file but the ledger, and the ledger steps it added; it replays a jump to this cli's own version only, and the same files give the same result. SoloBrand's push guard runs it on an app's last trusted commit and accepts the protected files of an upgrade only when they match byte for byte.
- Updated dependencies [2cc1f21]
  - @solobrand/generator@0.2.10
  - @solobrand/core@0.2.10
  - @solobrand/db@0.2.10
  - @solobrand/plugins@0.2.10

## 0.2.9

### Patch Changes

- aba8856: `sb new` starts with `"storage": { "public": [] }`: nothing in the bucket is public. The template's storage provider passes app.json `storage.public` to `storageProvider`, and the generated contract test checks it at run time (each declared prefix public, anything else and `..` not). `sb upgrade` wires the list into a provider of the shape `sb new` wrote, and writes the empty list into an app.json that has none only when no code calls `servePublic`; an app that serves files declares its prefixes by hand (`sb verify --strict` says where).
- Updated dependencies [06290e8]
- Updated dependencies [aba8856]
- Updated dependencies [4210f26]
  - @solobrand/db@0.2.9
  - @solobrand/generator@0.2.9
  - @solobrand/plugins@0.2.9
  - @solobrand/core@0.2.9

## 0.2.8

### Patch Changes

- ab21b85: The action lock reads JavaScript too: under `sb verify --strict`, routes in `.js`, `.mjs`, `.cjs`, `.mts`, `.cts` and `.jsx` files inside `app/` and plugins are locked like TypeScript ones (and the upgrade codemods see them). A provider's `registry.routes(fn)` in the app's code is refused (`generator.finding.routes_outside_kernel`): the contract test never mounts it; put those routes in the kernel's `appRoutes` or a module's `routes`. `src/worker.ts` must answer through the kernel (`generator.finding.worker_not_delegating`): its `fetch` delegates to `kernelFor(env).fetch(…)`, optionally after a `page` of the app whose first statement leaves for anything but GET/HEAD. A module's `routes: someFunction` naming a function of the app that takes `router: Router` is read where it is written instead of refused. Every `main` of wrangler (each environment's too) must be `src/worker.ts`. An `actions_exempt` entry that names no route the app registers, or an action's route, fails `--strict` and the generated contract test (`generator.finding.exempt_stale`, `exempt_is_action`): a stale exemption would exempt a new route of that name. An `app.json` action's `undone_by` may name an action of one of the app's plugins with the same `who` (`catalog.delete_product`). The 0.2.7 codemod now says plainly, when `app.json` is invalid, that the routes of modules were not baselined and that the step does not run again.
- Updated dependencies [ab21b85]
  - @solobrand/generator@0.2.8
  - @solobrand/core@0.2.8
  - @solobrand/db@0.2.8
  - @solobrand/plugins@0.2.8

## 0.2.7

### Patch Changes

- 063e596: The action lock covers the whole API. `app/kernel.ts` exports `appRoutes(router)` and mounts it; the generated contract test mounts that same function, so a business module's routes, a provider's and the doors are checked at run time too (before, only `app/routes/index.ts`). `sb verify --strict` fails when the kernel mounts its routes any other way (`generator.finding.routes_not_mounted`) and locks the routes of modules, of any function that takes `router: Router` and of `registry.routes(fn)` across `app/**`. `sb upgrade` moves the kernel's routes into `appRoutes` without changing them, and adds to the baseline the write routes of modules and providers that are not actions yet (it only shrinks from there); it names those it cannot read, to be written literally or exempted with a reason.
- a78142f: The CRM outbox keeps no personal data past its limit (72 hours by default): events SoloBrand refused, or that ran out of tries, lose their contact and data too, and so do those of an app not linked to the CRM yet. Linking an app later sends the events of the last 72 hours, not everything since it was made. `sb verify` warns, without failing, when an app sets no limit (`outboxMaxAgeDays: null`).
- Updated dependencies [063e596]
- Updated dependencies [a78142f]
  - @solobrand/generator@0.2.7
  - @solobrand/plugins@0.2.7
  - @solobrand/core@0.2.7
  - @solobrand/db@0.2.7

## 0.2.6

### Patch Changes

- 886a6b3: An assistant inside the app: `<Assistant />` (`@solobrand/react`) talks to `appAssistant` (`@solobrand/mcp/assistant`), which uses the app's actions with the session of whoever is signed in. Reads run by themselves; every change is shown first and waits for a click. The owner pays each answer in credits, with the same daily cap per person, and turns it on apart from the MCP. New apps are born with it mounted and off. `sb upgrade` mounts it in an existing app too.
- 6467a2e: Automations inside the app: "when this happens, run that action", made on its screens by whoever manages it (`<Automations />` and `@solobrand/actions/automations`). They run as the person who made them, through the same gates, audit and credit caps as every other surface. Only actions declared `autonomy: auto` run alone; any other change waits for that person's click. New apps are born with the page mounted. `sb upgrade` mounts it in an existing app too. `platformProvider` now also tells the app of each event it emits (`platform.event_emitted` on `app.events`), and `runPluginTasks` of each cron tick (`schedule.tick`).
- ff6c114: `sb upgrade` wires door B's OAuth, the assistant and the automations into an existing app that has the two doors: its routes, its providers, its panel and its `app.json`, next to the app's own lines. If the door for assistants (the app's own MCP) is already on, after upgrading people can also connect to it by signing in (OAuth), not only with a key. Nothing else is switched on, and what does not fit is left alone and told. `appMcp(...).wiring` gives `appAssistant` the same actions and the same team as door B.
- cba3d90: `sb verify` and `sb generate` fail when `app.json` repeats a key (`generator.spec.duplicate_key`): a merge that left two `"actions"` blocks used to keep only the last one without a word. `sb verify` also fails while `.solobrand/orphans/app/actions/` holds the code of an action that is gone from `app.json` (`generator.finding.orphaned_action`). Every `review` or `confirm` action in `app.json` gets the `<id>.preview` hueco: what the person confirming it from the MCP or the assistant sees; left empty it shows `{ action, input }`, as before.
- Updated dependencies [6467a2e]
- Updated dependencies [d20fa59]
- Updated dependencies [cba3d90]
  - @solobrand/plugins@0.2.6
  - @solobrand/generator@0.2.6
  - @solobrand/core@0.2.6
  - @solobrand/db@0.2.6

## 0.2.5

### Patch Changes

- a79c41b: What the last routes of a real store need (P6). An app.json action may name in `record` a table of its own (not an app.json model): its row comes from the `<id>.load` hueco, a 404 until filled. Every app.json action gets an `<id>.authorize` hueco, run before the input is validated (`false` is a 403). An app.json action for buyers has its route under `/api/buyer`, mounted with the buyers' session and called by the request's buyer (`buyerOrSession`). `body_limit` raises an action route's body cap (up to 64 MiB), for app.json and plugins. The generated contract test expects `forbidden` when a team key calls a buyers-only action. `sb new`'s door A mounts `mcpSettingsOperations()` (found by 7.32), and the 0.2.5 codemod adds it to existing apps whose `app/routes/solobrand.ts` is the shape `sb new` wrote.
- f30b5c6: The app's own MCP (door B) can be connected by signing in: OAuth 2.1 with PKCE, dynamic client registration, a consent page that lists the actions each scope opens, one-hour access tokens, rotating refresh tokens and a page to end connections. New apps are born with it mounted, and still off until the owner turns the door on. In an existing app nothing changes until you add `oauth: true` to `appMcp` and mount its routes: copy them from a new app's `app/routes/solobrand.ts` and its `app.json`. `tokens.revokeAll(userId)` and any password change also end a person's OAuth connections.
- 426df31: New apps let SoloBrand's console turn the app's MCP (door B) on and set its credit caps: `app/routes/solobrand.ts` now passes `operations: mcpSettingsOperations()` to door A. Apps created with 0.2.0–0.2.3 answered `unknown_op` and could not be turned on: add that option (and its import from `@solobrand/mcp/runtime`) in `app/routes/solobrand.ts`.
- Updated dependencies [a79c41b]
  - @solobrand/plugins@0.2.5
  - @solobrand/generator@0.2.5
  - @solobrand/core@0.2.5
  - @solobrand/db@0.2.5

## 0.2.4

### Patch Changes

- @solobrand/generator@0.2.4
- @solobrand/plugins@0.2.4
- @solobrand/core@0.2.4
- @solobrand/db@0.2.4

## 0.2.3

### Patch Changes

- `upgrade-deps.json` declares `"0.2.0": { "requires": { "@solobrand/actions": "lockstep" } }`: the upgrade to 0.2.x adds `@solobrand/actions` at exactly the version every other `@solobrand/*` of the app moves to, so SoloBrand's push check accepts that new package (a `@solobrand/*` only ever appears there with the value `lockstep`).
- Updated dependencies [7e80069]
  - @solobrand/plugins@0.2.3
  - @solobrand/generator@0.2.3
  - @solobrand/core@0.2.3
  - @solobrand/db@0.2.3

## 0.2.2

### Patch Changes

- e4c25de: What migrating a real store to actions showed (P6). An action's route may carry named params besides the record's `:id` (`/variants/:variant`), each one an input field the action declares; `screenAction` passes them as input over the body's. `ActionSpec.status` (200 by default, 201 or 202) is what its screen route answers on success, so a route that answered 201 still does. A plugin written for 0.1 (`"framework": "^0.1.13"`) fits an app on 0.2 (`frameworkFits`: the plugin contract of 0.2 is 0.1.71's), and a plugin that declares `actions` must not admit 0.1. `sb verify --plugins` translates the `actions.spec.*` keys.
- Updated dependencies [e4c25de]
  - @solobrand/plugins@0.2.2
  - @solobrand/generator@0.2.2
  - @solobrand/core@0.2.2
  - @solobrand/db@0.2.2

## 0.2.1

### Patch Changes

- 9388fcc: `sb upgrade` from 0.1.x to 0.2.x works, and its baseline covers plugins. The 0.2.0 codemod read the generator inside the OLD `sb` (already loaded and cached: 0.1.x has no `actionsBaselineFor`), so every upgrade from 0.1.x failed with «actionsBaselineFor is not a function» and left the app on 0.2.0 without the codemod. The baseline is now computed in a fresh Node process, and the codemod is registered again under 0.2.1 (same module, idempotent) for the apps it failed on. The write lock of `sb verify --strict` (M8) also covers the routes a plugin registers in `routes` / `publicRoutes` of `plugins/<id>/app/` (the same ones the contract test mounts), so the baseline `sb upgrade` writes holds them, and an app with plugins does not fail its contract test right after the upgrade.
- Updated dependencies [9388fcc]
  - @solobrand/generator@0.2.1
  - @solobrand/core@0.2.1
  - @solobrand/db@0.2.1
  - @solobrand/plugins@0.2.1

## 0.2.0

### Minor Changes

- 119822d: `sb new` is born with the two doors to the app's actions (M12): `app/routes/solobrand.ts` mounts the manifest `/.well-known/solobrand.json`, SoloBrand's signed door `POST /api/solobrand/actions` (it answers 503 until SoloBrand sets the app's own `SOLOBRAND_ACTIONS_KEY`) and the app's own MCP at `/mcp`, born off (its switch lives in the app's D1, so a clone is off too). app.json declares them public and exempt from the action lock. `capabilities.mcp` no longer publishes `enabled`: an off door is not announced, SoloBrand reads the switch through the signed channel. The generated `app/actions.generated.ts` imports `formRequestAction` only when the app has CRUD.
- 9d1f9ba: `sb upgrade` to 0.2.0 joins an existing app to the actions without changing what it does (codemod `0.2.0-actions`): it adds `@solobrand/actions` to package.json, makes the daily cron prune the action tables (`pruneActions`, as `sb new` now does) and writes `.solobrand/actions-baseline.json` with every route that writes and is not an action yet, so `sb verify --strict` fails only if that list grows. An existing baseline is never touched; a route whose path is computed cannot be baselined and is reported. `sb new` starts with an empty baseline. The app's own MCP is not switched on.

### Patch Changes

- Updated dependencies [c724985]
- Updated dependencies [9b6c309]
- Updated dependencies [a32c178]
- Updated dependencies [119822d]
- Updated dependencies [7a7ee43]
- Updated dependencies [c533cb4]
- Updated dependencies [06b0655]
- Updated dependencies [9d1f9ba]
  - @solobrand/generator@0.2.0
  - @solobrand/plugins@0.2.0
  - @solobrand/core@0.2.0
  - @solobrand/db@0.2.0

## 0.1.71

### Patch Changes

- @solobrand/plugins@0.1.71
- @solobrand/generator@0.1.71
- @solobrand/core@0.1.71
- @solobrand/db@0.1.71

## 0.1.70

### Patch Changes

- @solobrand/plugins@0.1.70
- @solobrand/generator@0.1.70
- @solobrand/core@0.1.70
- @solobrand/db@0.1.70

## 0.1.69

### Patch Changes

- @solobrand/plugins@0.1.69
- @solobrand/generator@0.1.69
- @solobrand/core@0.1.69
- @solobrand/db@0.1.69

## 0.1.68

### Patch Changes

- @solobrand/plugins@0.1.68
- @solobrand/generator@0.1.68
- @solobrand/core@0.1.68
- @solobrand/db@0.1.68

## 0.1.67

### Patch Changes

- @solobrand/plugins@0.1.67
- @solobrand/generator@0.1.67
- @solobrand/core@0.1.67
- @solobrand/db@0.1.67

## 0.1.66

### Patch Changes

- @solobrand/plugins@0.1.66
- @solobrand/generator@0.1.66
- @solobrand/core@0.1.66
- @solobrand/db@0.1.66

## 0.1.65

### Patch Changes

- ba6fc71: P24-212: `sb build --preview`, the Studio's preview build — `data-sb-src="<path>:<line>:<column>"` on every native element of the app's own JSX and an Alt+click runtime that posts `solobrand:studio:reveal` to the parent frame (origin of document.referrer only). A build without the flag has neither (tested).
  - @solobrand/core@0.1.65
  - @solobrand/db@0.1.65
  - @solobrand/generator@0.1.65
  - @solobrand/plugins@0.1.65

## 0.1.64

### Patch Changes

- 003194b: P24-240: `sb build --worker-sha256 <hex>` builds only when the entry is src/worker.ts and its sha256 (LF line ends) is the approved one given by SoloBrand's verdict or the clean build job; otherwise exit 1 (`cli.build.worker_mismatch`) and nothing is built. Without the flag, as before.
  - @solobrand/core@0.1.64
  - @solobrand/db@0.1.64
  - @solobrand/generator@0.1.64
  - @solobrand/plugins@0.1.64

## 0.1.63

### Patch Changes

- 46b3688: P24-177: a fresh `sb new` app is green as created — app.json with no model is valid (`no_models` is gone), `sb new` runs `sb generate` on the new app.json so the copied manifest and generated files match it, and `sb doctor` no longer warns about a missing SOLOBRAND_DEPLOY_TOKEN (only `sb deploy` reads it; SoloBrand apps deploy with a push).
- Updated dependencies [46b3688]
  - @solobrand/generator@0.1.63
  - @solobrand/core@0.1.63
  - @solobrand/db@0.1.63
  - @solobrand/plugins@0.1.63

## 0.1.62

### Patch Changes

- ea562f7: P24-249, four defaults born closed: a plugin's routes outside /api/public and /api/buyer get `auth` unless their group signs in (`publicRoutes` is the explicit exception); owner-access runs each call `id` once (409 `owner_access.replayed` for a replay within 600 s); API tokens exist only when app.json declares them (`tokens.enabled`: no /auth/tokens, no bearer sign-in; codemod 0.1.62 for config/auth.ts; `TokenManager.revokeAll` in the contract); a response to a signed-in request without its own Cache-Control gets `private, no-store`.
- Updated dependencies [ea562f7]
  - @solobrand/plugins@0.1.62
  - @solobrand/generator@0.1.62
  - @solobrand/core@0.1.62
  - @solobrand/db@0.1.62

## 0.1.61

### Patch Changes

- 91a76dc: sb new writes web/src/zod-config.ts (zod `jitless`), imported first by web/src/main.tsx: zod 4's `new Function('')` probe no longer trips the page's CSP in the browser. Codemod 0.1.61 adds it to existing apps, unless main.tsx already sets `jitless`.
  - @solobrand/core@0.1.61
  - @solobrand/db@0.1.61
  - @solobrand/generator@0.1.61
  - @solobrand/plugins@0.1.61

## 0.1.60

### Patch Changes

- 53a5b36: `@solobrand/cli/upgrade-deps.json` (contract `upgrade-deps@1`): per framework version, the app dependencies (outside @solobrand/\*) an upgrade `requires` (and writes) and `allows`, with exact ranges, so SoloBrand's push check accepts those changes and only those in that upgrade's push. 0.1.59: requires `zod ^4.6.7`, allows `react-router-dom ^7.18.7`. A test pins it to the codemod and to what `sb new` writes.
  - @solobrand/core@0.1.60
  - @solobrand/db@0.1.60
  - @solobrand/generator@0.1.60
  - @solobrand/plugins@0.1.60

## 0.1.59

### Patch Changes

- 8afdea6: Security: zod ^4.6.7 (GHSA-mrhx-c7xc-m3w5, memory exhaustion while validating oversized constrained collections; no zod 3 is patched). `ConfigSection` schemas are zod 4 types, so codemod 0.1.59 moves the app's own `zod` to ^4.6.7. `@solobrand/react` accepts react-router-dom `^6.28.0 || ^7.18.7` (6.x has unpatched advisories, among them an open redirect through `\` in `<Link>`/`useNavigate`), and `sb new` writes 7.18.7; an existing app moves when it is ready. cross-spawn fixed in the lockfile.
- Updated dependencies [8afdea6]
  - @solobrand/core@0.1.59
  - @solobrand/generator@0.1.59
  - @solobrand/plugins@0.1.59
  - @solobrand/db@0.1.59

## 0.1.58

### Patch Changes

- Updated dependencies [1af0419]
  - @solobrand/plugins@0.1.58
  - @solobrand/generator@0.1.58
  - @solobrand/core@0.1.58
  - @solobrand/db@0.1.58

## 0.1.57

### Patch Changes

- Updated dependencies [d3ca44c]
  - @solobrand/generator@0.1.57
  - @solobrand/core@0.1.57
  - @solobrand/db@0.1.57
  - @solobrand/plugins@0.1.57

## 0.1.56

### Patch Changes

- Updated dependencies [744011a]
  - @solobrand/generator@0.1.56
  - @solobrand/core@0.1.56
  - @solobrand/db@0.1.56
  - @solobrand/plugins@0.1.56

## 0.1.55

### Patch Changes

- dc1ff86: `sb resolve <file…>` and `resolve(fs, root, paths)` (P24-180, found by A.4): the person resolved a merge, so the file as it is becomes the answer, its base moves to what the framework generates now, its entry follows and the waiting merge is deleted; before, a resolution that kept the app's own change on the same lines conflicted again on every `sb generate`. It refuses a file with conflict markers left, one not adopted, or one with no waiting merge. The `merge_pending` and conflict messages point to it.
- Updated dependencies [dc1ff86]
  - @solobrand/generator@0.1.55
  - @solobrand/core@0.1.55
  - @solobrand/db@0.1.55
  - @solobrand/plugins@0.1.55

## 0.1.54

### Patch Changes

- 72a6a98: Three-way merge of adopted files (P24-180): when the framework changes what it generates for an adopted file, `sb generate`/`sb upgrade` merge that change into the app's text by lines (diff3: one-sided changes merge, the same change on both sides is taken once). A clean merge updates the file, its base and its manifest entry; a conflict leaves the file as it is and writes `.solobrand/merges/<file>` with markers, `sb verify` reports `merge_pending` until it is resolved, and the next clean run deletes it. The report and `sb generate --json` carry `merged` and `conflicts`. `FileSystem` gains an optional `remove`.
- Updated dependencies [72a6a98]
  - @solobrand/generator@0.1.54
  - @solobrand/core@0.1.54
  - @solobrand/db@0.1.54
  - @solobrand/plugins@0.1.54

## 0.1.53

### Patch Changes

- Updated dependencies [44b924d]
  - @solobrand/generator@0.1.53
  - @solobrand/core@0.1.53
  - @solobrand/db@0.1.53
  - @solobrand/plugins@0.1.53

## 0.1.52

### Patch Changes

- 6c70336: Codemod 0.1.52 (P24-180): an app made by an older `sb new` gets `"public": { "routes": ["GET /api/health"] }` in app.json, so its template health route passes `sb verify --strict` (SoloBrand's push check). Only when app/routes/api.ts still has the template's route and app.json has no `public` yet; otherwise it says what to add by hand.
  - @solobrand/core@0.1.52
  - @solobrand/db@0.1.52
  - @solobrand/generator@0.1.52
  - @solobrand/plugins@0.1.52

## 0.1.51

### Patch Changes

- 4b2ad1e: `sb adopt <file…>` / `sb adopt --edited` and `adopt(fs, root, paths)` (P24-180): the app takes a generated file over. It writes the framework's text to `.solobrand/base/<file>` and turns the manifest entry into `adopted` with `base`; guard stops reporting the file and verify judges it as errors. All or nothing: a protected path, a file the generator does not write, a missing file or an app.json that changed since `sb generate` refuses the call. `sb guard`'s hint mentions it.
- Updated dependencies [4b2ad1e]
  - @solobrand/generator@0.1.51
  - @solobrand/core@0.1.51
  - @solobrand/db@0.1.51
  - @solobrand/plugins@0.1.51

## 0.1.50

### Patch Changes

- b1532d2: `sb verify --strict` (SoloBrand's push check) judges every file of app/ as errors (P24-180): a hand route outside `auth`/`buyer` or a FormRequest whose `authorize` returns `true` must be listed in the new app.json `public` (`routes: ["GET /api/health", …]`, `requests: [...]`); the finding prints the exact entry. Routes are named with the group prefixes of their file. `// @public` is gone: app.json is the one place. `@solobrand/buyers` registers a `buyer` middleware (401 `buyers.signed_out` without a buyer), which the checks count as signed in. `sb new`'s app.json lists `GET /api/health`; the golden runs verify and guard with `--strict`.
- Updated dependencies [b1532d2]
  - @solobrand/generator@0.1.50
  - @solobrand/core@0.1.50
  - @solobrand/db@0.1.50
  - @solobrand/plugins@0.1.50

## 0.1.49

### Patch Changes

- 15f57cc: `sb deploy` uploads nothing: it posted to `/api/v1/apps/{app}/bundles`, which SoloBrand does not have. SoloBrand deploys an app itself, from a push to main (once its checks pass) or from the Studio, so the command says so and exits 1 (a script that still calls it never reads a deploy as a success). The upload code, `templates/github-actions/solobrand-deploy.yml` and the template's `deploy` script are gone; `sb build`, `verifyBuild` and `parseBundle` stay. Docs en/es.
- ced1704: `sb verify --strict` and `sb guard --strict` (P24-180): a check that could not run (`semantic_unchecked`) fails instead of passing, for SoloBrand's own verifier, and the `--json` data carries `framework`, the generator version that judged.

  `conformance/ownership.json` adds `manifest_entries`: how a manifest entry is read (an `adopted` entry needs `base`; an unknown kind or a refused entry refuses the whole manifest), so SoloBrand's FileOwnership reads `adopted` exactly as `parseManifest`.

- Updated dependencies [ced1704]
  - @solobrand/generator@0.1.49
  - @solobrand/core@0.1.49
  - @solobrand/db@0.1.49
  - @solobrand/plugins@0.1.49

## 0.1.48

### Patch Changes

- Updated dependencies [5dde1dd]
  - @solobrand/generator@0.1.48
  - @solobrand/core@0.1.48
  - @solobrand/db@0.1.48
  - @solobrand/plugins@0.1.48

## 0.1.47

### Patch Changes

- Updated dependencies [cc1264b]
  - @solobrand/generator@0.1.47
  - @solobrand/core@0.1.47
  - @solobrand/db@0.1.47
  - @solobrand/plugins@0.1.47

## 0.1.46

### Patch Changes

- @solobrand/core@0.1.46
- @solobrand/db@0.1.46
- @solobrand/generator@0.1.46
- @solobrand/plugins@0.1.46

## 0.1.45

### Patch Changes

- 84d04af: `operations.get` is free for a plugin that declares any SoloBrand service (`PLUGIN_FREE_SERVICES`): `pluginServices(…).call('operations.get', …)` goes through without declaring it, it never counts in `servicesMissing` (SoloBrand does not link it), and `sb verify --plugins` does not flag it.
- Updated dependencies [84d04af]
  - @solobrand/plugins@0.1.45
  - @solobrand/generator@0.1.45
  - @solobrand/core@0.1.45
  - @solobrand/db@0.1.45

## 0.1.44

### Patch Changes

- Updated dependencies [10359d4]
  - @solobrand/generator@0.1.44
  - @solobrand/core@0.1.44
  - @solobrand/db@0.1.44
  - @solobrand/plugins@0.1.44

## 0.1.43

### Patch Changes

- Updated dependencies [3fec7cb]
  - @solobrand/plugins@0.1.43
  - @solobrand/generator@0.1.43
  - @solobrand/core@0.1.43
  - @solobrand/db@0.1.43

## 0.1.42

### Patch Changes

- 7321f36: A plugin whose SoloBrand services are not linked to the app is not turned on (P24-114): with `pluginsProvider({ linkedServices: platformLinkedServices })` (from `@solobrand/plugins/services`) activation asks `services.linked` and answers 409 `plugins.errors.service_unlinked` naming the missing service, and `GET /api/plugins` carries per plugin `servicesLinked` (null when it could not be told), `servicesMissing` and `serviceQuotas` (`calls_per_month`, `calls_used`, `credits_per_month`, `credits_used`), cached a minute per isolate. When SoloBrand cannot be asked it does not block: SoloBrand still refuses an unlinked call. The template wires it; codemod 0.1.42 adds it to an existing app's `bootstrap/app.ts`.
- Updated dependencies [7321f36]
  - @solobrand/plugins@0.1.42
  - @solobrand/generator@0.1.42
  - @solobrand/core@0.1.42
  - @solobrand/db@0.1.42

## 0.1.41

### Patch Changes

- @solobrand/plugins@0.1.41
- @solobrand/generator@0.1.41
- @solobrand/core@0.1.41
- @solobrand/db@0.1.41

## 0.1.40

### Patch Changes

- 4e57402: `sb verify` lists every `createPageSecurity({ inlineStyles: true })` as an advisory (`page_inline_styles`, with its line), so the choice of `style-src 'unsafe-inline'` never goes unnoticed. It never fails the check.
- Updated dependencies [4e57402]
  - @solobrand/generator@0.1.40
  - @solobrand/core@0.1.40
  - @solobrand/db@0.1.40
  - @solobrand/plugins@0.1.40

## 0.1.39

### Patch Changes

- @solobrand/plugins@0.1.39
- @solobrand/generator@0.1.39
- @solobrand/core@0.1.39
- @solobrand/db@0.1.39

## 0.1.38

### Patch Changes

- @solobrand/plugins@0.1.38
- @solobrand/generator@0.1.38
- @solobrand/core@0.1.38
- @solobrand/db@0.1.38

## 0.1.37

### Patch Changes

- 5c59d77: One security policy for the HTML pages a Worker serves from `env.ASSETS` (which `_headers` does not cover): `createPageSecurity({ extensions, framedBySelf }).apply(response, request, nonce?)` in `@solobrand/http` sets the kernel's own headers — CSP with a nonce and 'strict-dynamic' (the nonce is written into the built page's same-origin `<script src>` and stylesheet / modulepreload links, never into inline scripts or styles), X-Frame-Options, nosniff, Referrer-Policy, COOP/CORP, Permissions-Policy, HSTS on https. Extensions add exact https origins per directive (maps, embeds); `framedBySelf` path prefixes get `frame-ancestors 'self'` / SAMEORIGIN. The template's `web/public/_headers` is generated from the same policy (`staticHeadersFile()`), and `sb verify` warns (`page_unprotected`, advisory) when an app serves HTML from `env.ASSETS` without it.
- Updated dependencies [5c59d77]
  - @solobrand/generator@0.1.37
  - @solobrand/plugins@0.1.37
  - @solobrand/core@0.1.37
  - @solobrand/db@0.1.37

## 0.1.36

### Patch Changes

- dfbeb8b: P24-172 (framework part): the APP_KEY rule lives in one place. `@solobrand/core` exports `isStrongAppKey`, `generateAppKey` (draws again until the key passes) and `APP_KEY_RULES`, and publishes the same rule as data with vectors in `@solobrand/core/app-key-rules.json` (contract `app-key-rules@1`), so SoloBrand's key generator can prove it uses it. The rule is unchanged (not relaxed). `sb new` / `sb dev` draw with it, and the template's `app/support/appKey.ts` re-exports it for new apps; existing apps keep their own copy.
- Updated dependencies [dfbeb8b]
  - @solobrand/core@0.1.36
  - @solobrand/db@0.1.36
  - @solobrand/generator@0.1.36
  - @solobrand/plugins@0.1.36

## 0.1.35

### Patch Changes

- e4a12ce: P24-129 (framework part): host `team` 1.1 adds `requirePermission(ctx, permission)` (401 without a session, 403 when the member's role lacks it) and `can(ctx, permission)`, so a plugin guards its routes with the `permissions` its manifest declares and the app maps roles to permissions. Host parts can now add names in a later minor (`HostModule.since`): an app that declares `team` 1.1.0 must export them, one on 1.0.0 does not change, and a plugin asking `team ^1.1` does not install in it. `HOST_VERSION` is 1.2.0; `hostModuleExports` and the `HostTeam11` type are exported. `sb new`'s template declares `team` 1.1.0 (managers hold every permission; anyone else when the gate allows that name).
- Updated dependencies [e4a12ce]
  - @solobrand/plugins@0.1.35
  - @solobrand/generator@0.1.35
  - @solobrand/core@0.1.35
  - @solobrand/db@0.1.35

## 0.1.34

### Patch Changes

- 9d0f450: P24-113 (framework part): a plugin's SoloBrand services. `@solobrand/plugins/services` exports `pluginServices(container, id)`, which calls only the services the plugin declares in `plugin.json` `services` and only while it is active (else `plugins.errors.service_undeclared` / `service_inactive`, without reaching SoloBrand), tagging each call `X-SoloBrand-Caller: plugin:<id>` through the platform client's new `caller` option so SoloBrand can attribute the spend. `sb verify --plugins` gains the `services` rule: no `platformToken` / `createPlatformClient` in a plugin, and every literal service it calls is declared. App-side enforcement only: the spending boundary stays SoloBrand's token and CreditService.
- Updated dependencies [9d0f450]
  - @solobrand/plugins@0.1.34
  - @solobrand/generator@0.1.34
  - @solobrand/core@0.1.34
  - @solobrand/db@0.1.34

## 0.1.33

### Patch Changes

- @solobrand/core@0.1.33
- @solobrand/db@0.1.33
- @solobrand/generator@0.1.33
- @solobrand/plugins@0.1.33

## 0.1.32

### Patch Changes

- Updated dependencies [4015a2e]
  - @solobrand/plugins@0.1.32
  - @solobrand/generator@0.1.32
  - @solobrand/core@0.1.32
  - @solobrand/db@0.1.32

## 0.1.31

### Patch Changes

- c64916f: Codemod 0.1.31: `app.json`'s `"framework"` becomes `"^<target>"` when its range fell behind. `sb upgrade` already did it since 0.1.28, but the `sb` that runs an upgrade is the one installed before it, so an app coming from 0.1.27 or older kept `"^0.1.3"`; codemods load from the newly installed package, so this one covers every upgrade that starts below 0.1.31.
  - @solobrand/core@0.1.31
  - @solobrand/db@0.1.31
  - @solobrand/generator@0.1.31
  - @solobrand/plugins@0.1.31

## 0.1.30

### Patch Changes

- 7e4f376: P24-121/122 (framework part): huecos as data. `sb huecos [--json]` prints contract `huecos@1` (every manifest file, its owner, its huecos with lines and body sha256, broken markers, unknown or missing huecos, edited skeletons); `sb edit --from edits.json [--dry-run]` applies `{file, hueco, body}` / `{file, contents}` edits all or nothing, only inside huecos of generated files or whole files the app owns, and refuses with stable codes when an edit is invalid or `guard` finds anything on the result — the build Action's tool. `@solobrand/generator/conformance/huecos.json` publishes conformance vectors of the markers for other readers. The template's `solobrand-deploy.yml` now runs `sb guard` as its own step (`sb verify` never ran it).
- Updated dependencies [7e4f376]
  - @solobrand/generator@0.1.30
  - @solobrand/core@0.1.30
  - @solobrand/db@0.1.30
  - @solobrand/plugins@0.1.30

## 0.1.29

### Patch Changes

- c12d3b0: P24-139 (framework part): errors of the visitor's browser reach the app's logs. `@solobrand/react` gains `installErrorReporting()` / `reportError()` (window `error` and `unhandledrejection`, each distinct error once, at most 10 per page load, no cookies, never the page's query); `@solobrand/http` gains `clientErrorsProvider()` with `POST /api/client-errors`, which logs `client.error` (query strings stripped from every URL, sizes cut, limited per address and in total, always 204) and, when the app has the secret `SENTRY_DSN`, forwards the report to Sentry inside `waitUntil`. `sb new` wires both; codemod 0.1.29 adds them to `bootstrap/app.ts` and `web/src/main.tsx` of an older app (and the plugins' tasks to `src/worker.ts`).
- d861d5f: P24-127: a plugin's scheduled tasks. `defineAppPlugin({ scheduled: [{ name, every: 'every_5_minutes' | 'hourly' | 'daily', run(app, at) }] })`; the app's cron calls `runPluginTasks(app, plugins, controller, { dailyCron: PRUNE_CRON })` and a task runs only when due and while its plugin is active (one failing is logged as `plugins.task_failed` and never stops the rest). Plugins add no crons: they ride the app's two. `sb new`'s `src/worker.ts` has the call; codemod 0.1.29 adds it to an app's worker before its `ctx.waitUntil(Promise.all(jobs)…)`, keeping the app's own jobs.
- Updated dependencies [d861d5f]
  - @solobrand/plugins@0.1.29
  - @solobrand/generator@0.1.29
  - @solobrand/core@0.1.29
  - @solobrand/db@0.1.29

## 0.1.28

### Patch Changes

- 6483e86: P24-135: identifiers in English, the interface in each language. `app.json` takes `"naming": "en"` (models pluralized in English whatever the locales: `Contact` → `contacts`; without it the first locale's rule stays, so existing tables never move; `sb new` now writes it) and, per model, `labels` per locale (`title`, `singular`, `fields`, `enum`) that the generated catalogs use instead of the humanized identifier. The schema builder gains `renameColumn(from, to)` in `Schema.table()` (`ALTER TABLE … RENAME COLUMN`), and the schema state follows it: type, default, indexes and other tables' REFERENCES move to the new name.
- Updated dependencies [6483e86]
  - @solobrand/generator@0.1.28
  - @solobrand/db@0.1.28
  - @solobrand/plugins@0.1.28
  - @solobrand/core@0.1.28

## 0.1.27

### Patch Changes

- a3934c0: P24-167: owner-access@1 lives in the framework. `@solobrand/platform/owner-access` exports `ownerAccess(team)`: `manifest(ctx)` for `GET /.well-known/solobrand.json` and `handle(ctx)` for `POST /api/solobrand/owner-access` — key, signature on the raw body, body limit, `v`, `id`, op dispatch, every error code, and `owners.access_link` through `@solobrand/auth` (https check, 503 `no_app_url`, 404 `unknown_op` without the method). The app gives only `listOwners`, `createInvitation`, `listInvitations`, `revokeInvitation` and `auditAccessLink`. Apps with their own copy keep working (same contract); moving to the export is deleting the copy (docs/es/owner-access.md, «En la app»). `sb upgrade` also raises `app.json`'s `"framework"` to `^<target>` when its range fell behind (and regenerates for it).
- cfdd8f8: P24-131: `sb make:plugin` / `sb make:theme` create `web/index.tsx` (ready for JSX). The template's `web/tailwind.config.ts` scans `plugins/*/web` and `themes/*/web`, so a class used only by a plugin's screen is no longer dropped from the CSS; codemod 0.1.27 adds both globs to an app's config when it lists `'./src/**/*.{ts,tsx}'` and scans neither (any other config is left alone, with a log line). The kit's `Input`, `Textarea` and `Select` take `hideLabel` (the label stays for screen readers); a `Select` with no label, `aria-label` or `aria-labelledby` is named by its placeholder instead of nothing.
- Updated dependencies [c64b2c5]
  - @solobrand/generator@0.1.27
  - @solobrand/core@0.1.27
  - @solobrand/db@0.1.27
  - @solobrand/plugins@0.1.27

## 0.1.26

### Patch Changes

- d2c5c45: sb build accepts a run_worker_first that covers the framework routes with a wider pattern (`/*` covers `/api/*` and `/auth/*`) and drops the entries another one covers, since wrangler 4.169+ rejects redundant ones (P24-162). The generated useFailure (web/src/modules/support.ts) shows the server's first field error or its message, and clear texts for 403 (no permission) and 409 (conflict) in es and en, instead of «No se pudo completar» (P24-157); codemod 0.1.26 patches apps with no model yet (apps with models get it from sb generate on sb upgrade), and the template's module catalogs gain the web.crud keys they lacked. Released as a patch: a minor would push every @solobrand package to 1.0.0 through the fixed group's peer ranges.
- Updated dependencies [d2c5c45]
  - @solobrand/generator@0.1.26
  - @solobrand/core@0.1.26
  - @solobrand/db@0.1.26
  - @solobrand/plugins@0.1.26

## 0.1.25

### Patch Changes

- sb build reads the app's @solobrand/core version from disk (node_modules walk), so a core whose exports lacks "./package.json" no longer yields `framework: @solobrand/core@0.0.0` in bundle.json (the console rejected plugins for it). Every @solobrand/\* package now exports "./package.json".
- Updated dependencies
  - @solobrand/core@0.1.25
  - @solobrand/db@0.1.25
  - @solobrand/generator@0.1.25
  - @solobrand/plugins@0.1.25

## 0.1.24

### Patch Changes

- 28f3a4c: The framework's password default is now **at least 8 characters, any password**:
  `passwords.minLength` defaults to 8 (still never below 8) and `passwords.rejectCommon` to `false`.
  Each app raises it in its own `config/auth.ts` (e.g. `passwords: { minLength: 12, rejectCommon: true }`);
  every path that sets a password (owner setup, invitation, register, reset, change) follows that
  config, and the pages show the server's message with the app's own `minLength`.

  - `sb new` writes `passwords: { minLength: 8, rejectCommon: false }`.
  - `sb upgrade` (codemod 0.1.24): a `config/auth.ts` that still has exactly the old defaults
    (`minLength: 12, rejectCommon: true`, as `sb new` and the 0.1.20 codemod wrote them) moves to
    8 / `false`. Any other value is the app's own choice and is left as it is. To keep the old policy,
    write it back after the upgrade.
  - `sb upgrade` on an app already at the target whose `.solobrand/manifest.json` says an older
    version regenerates it with the new `sb`: an `sb` of 0.1.20 or older regenerated apps with models
    with its own old generator and left `app/plugins.generated.ts` and the manifest stale. After an
    upgrade started from 0.1.20 or older, run `npx sb upgrade` once more (the codemod says so).
  - @solobrand/plugins@0.1.24
  - @solobrand/core@0.1.24
  - @solobrand/db@0.1.24
  - @solobrand/generator@0.1.24

## 0.1.23

### Patch Changes

- @solobrand/core@0.1.23
- @solobrand/db@0.1.23
- @solobrand/generator@0.1.23
- @solobrand/plugins@0.1.23

## 0.1.22

### Patch Changes

- @solobrand/plugins@0.1.22
- @solobrand/core@0.1.22
- @solobrand/db@0.1.22
- @solobrand/generator@0.1.22

## 0.1.21

### Patch Changes

- 22913f0: «Forgot password» works on Cloudflare. The reset API moves to `POST /auth/password/reset` (same
  name `auth.reset-password`, same body): it shared its path with the page the e-mail links to,
  `/auth/reset-password`, which `run_worker_first` keeps out of the Worker, so the POST hit the static
  assets and answered 405 once deployed (and in `sb dev`). `@solobrand/react`'s `resetPassword` calls
  the new path; the e-mail link is still `/auth/reset-password`. An app that mounted
  `POST /auth/password/reset` itself as a workaround keeps its route (the framework skips its own).
  The "account exists" and "password changed" e-mails now link to the SPA pages `/login` and
  `/forgot-password` (they pointed to `/auth/login` and `/auth/forgot-password`, which reach the Worker
  and answer 404). `AUTH_PAGES` (auth) lists the linked pages; `reachesWorker` (cli) answers whether a
  path reaches the Worker under a `run_worker_first` list, and a test composes both with every auth route.
- 22913f0: `sb upgrade` leaves no stale `app/plugins.generated.ts` or `.solobrand/manifest.json`. It reads the
  version of the `sb` running it before the install (the app's own `sb` had its package.json replaced
  on disk while the old code stayed loaded, so it regenerated in process with the old generator and
  stamped the old version). An app with no model yet, as `sb new` leaves it, now regenerates its
  plugin composition and manifest (`sb generate --plugins`) instead of nothing; `composeAppPlugins`
  stamps the manifest with its version when the composition is all the app generates.
- Updated dependencies [22913f0]
  - @solobrand/generator@0.1.21
  - @solobrand/plugins@0.1.21
  - @solobrand/core@0.1.21
  - @solobrand/db@0.1.21

## 0.1.20

### Patch Changes

- df2d27f: Each app sets its own password policy in `config/auth.ts` → `passwords`: `minLength` (never below 8)
  and the new `rejectCommon` (default `true`, so nothing changes unless you say so). With
  `passwords: { minLength: 8, rejectCommon: false }` any password of 8 or more characters is accepted
  (still not the e-mail itself). Register, reset, change and owner setup links all follow it.
  `sb upgrade` adds `rejectCommon` to your `config/auth.ts` schema (its zod schema drops keys it does
  not declare); if it cannot, it writes `UPGRADE-0.1.20.md` with the two lines to add.
  - @solobrand/plugins@0.1.20
  - @solobrand/core@0.1.20
  - @solobrand/db@0.1.20
  - @solobrand/generator@0.1.20

## 0.1.19

### Patch Changes

- 18136f5: `sb upgrade` regenerates with the NEW `sb` once `@solobrand/cli` moved: the process running the
  upgrade is the version installed before it, and its generator stamped the old framework version
  on what it wrote (the plugin composition then read as stale in `sb verify`). From this version on,
  upgrades no longer need a separate `sb generate`.
  - @solobrand/core@0.1.19
  - @solobrand/db@0.1.19
  - @solobrand/generator@0.1.19
  - @solobrand/plugins@0.1.19

## 0.1.18

### Patch Changes

- fdbe8f0: `sb upgrade` on an app with no model yet (as `sb new` leaves it) no longer fails at the end: there
  is nothing to regenerate, so it says so and finishes.
- 2568d27: `sb upgrade` brings the exchange-rates cron to existing apps (P24-136): a codemod of
  `@solobrand/cli` 0.1.18 replaces `src/worker.ts` when it is one the template shipped, patches it
  when it has the app's own jobs (keeping them), and otherwise leaves it with `UPGRADE-0.1.18.md`
  saying what to add.

  Fix: the template's daily cron of 0.1.15–0.1.17 resolved the database before the app booted, so
  the rates job always skipped. `refreshExchangeRatesOf` now boots the app first and takes the
  database as a function (`() => app.make(dbTokens.database)`).

  New in `@solobrand/react`: `useCurrencies(url)`, `<Converted>`, `<ChargedIn>`, `loadCurrencies`,
  `resetCurrencies` — a visitor's currency over `currenciesView` (only fetch and localStorage; texts as
  props). `@solobrand/react` now depends on `@solobrand/core`.

  - @solobrand/core@0.1.18
  - @solobrand/db@0.1.18
  - @solobrand/generator@0.1.18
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
  - @solobrand/generator@0.1.17
  - @solobrand/core@0.1.17
  - @solobrand/db@0.1.17

## 0.1.16

### Patch Changes

- @solobrand/core@0.1.16
- @solobrand/db@0.1.16
- @solobrand/generator@0.1.16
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

- Updated dependencies [bfaab4b]
  - @solobrand/generator@0.1.15
  - @solobrand/core@0.1.15
  - @solobrand/db@0.1.15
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
  - @solobrand/generator@0.1.14
  - @solobrand/core@0.1.14
  - @solobrand/db@0.1.14

## 0.1.13

### Patch Changes

- Updated dependencies [a2883b2]
  - @solobrand/plugins@0.1.13
  - @solobrand/generator@0.1.13
  - @solobrand/core@0.1.13
  - @solobrand/db@0.1.13

## 0.1.12

### Patch Changes

- 5e948a7: The app template's `generateAppKey()` draws again when random bytes spell a word that `isStrongAppKey` refuses («xxx», «todo», «your»…; about 1 key in 800). Before, a test app could get such a key and answer 500 `app.errors.app_key_missing` at random. `sb new` already redrew its keys.
  - @solobrand/core@0.1.12
  - @solobrand/db@0.1.12
  - @solobrand/generator@0.1.12
  - @solobrand/plugins@0.1.12

## 0.1.11

### Patch Changes

- 24381bd: `sb verify`: the English-schema check follows a `drop`/`dropIfExists` in a loop over a literal array (`for (const t of [...])`, a `const TABLES = [...]` of the file, `.forEach`). A drop it cannot follow is one advisory (`schema_unverifiable`, a warning that never fails `verify`, `fix` or `doctor`) instead of a finding per name it could no longer judge.
- Updated dependencies [24381bd]
  - @solobrand/generator@0.1.11
  - @solobrand/core@0.1.11
  - @solobrand/db@0.1.11
  - @solobrand/plugins@0.1.11

## 0.1.10

### Patch Changes

- Updated dependencies [d5e9eda]
  - @solobrand/core@0.1.10
  - @solobrand/db@0.1.10
  - @solobrand/generator@0.1.10
  - @solobrand/plugins@0.1.10

## 0.1.9

### Patch Changes

- 688bf90: `sb generate --plugins` (`composeAppPlugins`): writes only the plugin composition and its manifest entries after a plugin folder is copied in or taken out, with the same plugin checks as `sb generate`; every other generated file is left as it is.
- Updated dependencies [688bf90]
  - @solobrand/generator@0.1.9
  - @solobrand/core@0.1.9
  - @solobrand/db@0.1.9
  - @solobrand/plugins@0.1.9

## 0.1.8

### Patch Changes

- @solobrand/core@0.1.8
- @solobrand/db@0.1.8
- @solobrand/generator@0.1.8
- @solobrand/plugins@0.1.8

## 0.1.7

### Patch Changes

- 84015a9: Error messages give English identifiers as examples (`Booking`, `ExtraService`, `tables:write`, `create_bookings`, `my-shop`) in both locales, matching the convention that tables, columns, models and code are named in English and only the visible text is translated.
- Updated dependencies [84015a9]
- Updated dependencies [1c7ca9b]
- Updated dependencies [4ef3271]
- Updated dependencies [20d0a0c]
  - @solobrand/generator@0.1.7
  - @solobrand/plugins@0.1.7
  - @solobrand/core@0.1.7
  - @solobrand/db@0.1.7

## 0.1.6

### Patch Changes

- Updated dependencies [c552251]
- Updated dependencies [6232093]
  - @solobrand/plugins@0.1.6
  - @solobrand/core@0.1.6
  - @solobrand/generator@0.1.6
  - @solobrand/db@0.1.6

## 0.1.5

### Patch Changes

- Updated dependencies [77dd07f]
  - @solobrand/generator@0.1.5
  - @solobrand/plugins@0.1.5
  - @solobrand/core@0.1.5
  - @solobrand/db@0.1.5

## 0.1.4

### Patch Changes

- cc26c50: **Plugins and themes inside an app (`plugin@1`, `theme@1`).** New package `@solobrand/plugins`: a plugin is a whole module in `plugins/<id>/` with a `plugin.json` (id, version, targets, framework, requires, permissions, settings with `secret`, services, events), a theme lives in `themes/<id>/`. Installing is copying the folder and rebuilding; activating and deactivating is a row in `_plugin_states` (no rebuild): an inactive plugin's routes answer 404 and its listeners do not run. `pluginsProvider({ set, authorize })` mounts every plugin's routes behind `plugin:<id>`, gates its listeners, exposes `GET /api/plugins/active` and, only with `authorize`, the admin routes (list, activate, deactivate, settings). Activation respects `requires` both ways; secret settings are AES-GCM encrypted with a key derived from `APP_KEY` and never returned. `sb generate` reads the manifests, checks that they fit the app (target, versions, dependencies, cycles) and writes `app/plugins.generated.ts` (+ `web/src/` and `shared/` when a layer exists); an app without `plugins/` or `themes/` generates exactly what it did before. `sb make:plugin <publisher.app.module>` and `sb make:theme` scaffold one and wire `pluginMigrations` into `database/index.ts`. Messages es/en; docs `plugins.md`.
- Updated dependencies [cc26c50]
  - @solobrand/plugins@0.1.4
  - @solobrand/generator@0.1.4
  - @solobrand/core@0.1.4
  - @solobrand/db@0.1.4

## 0.1.3

### Patch Changes

- The published package carries `templates/app` again, so `sb new` works from npm. The release packed every package with `npm pack --ignore-scripts`, which skipped the cli's own `prepack` (the step that copies the template): 0.1.0 to 0.1.2 shipped without it. The release now runs each package's own `prepack`/`postpack`, and refuses a tarball that lacks anything its `files` promises.
  - @solobrand/core@0.1.3
  - @solobrand/db@0.1.3
  - @solobrand/generator@0.1.3

## 0.1.2

### Patch Changes

- @solobrand/core@0.1.2
- @solobrand/db@0.1.2
- @solobrand/generator@0.1.2

## 0.1.1

### Patch Changes

- Fixes found by the first app built on 0.1.0.
  - **Security: `auth.registration` of `app.json` is enforced.** With `"closed"` (or `"invite"`, until invitations exist) `POST /auth/register` answers `403` with `auth.registration_closed` and hashes, writes and mails nothing. `"open"` or absent keeps today's behaviour; login, reset, verification and accounts created in code are unaffected. The auth config gains `registration` (`'open' | 'invite' | 'closed'`, default `'open'`). **Apps created before 0.1.1 must forward it:** in `config/auth.ts` add `registration?: 'open' | 'invite' | 'closed'` to `AuthSpec`, `registration: z.enum(['open', 'invite', 'closed'])` to the schema and `registration: declared.registration ?? 'open'` to the defaults (as the template now does); until then `/auth/register` stays open.
  - **`sb new` asks for `wrangler ^4`.** wrangler 3 refuses the `assets.run_worker_first` list the template's `wrangler.jsonc` writes, so `sb dev` did not start. Existing apps: `npm install -D wrangler@^4`.
  - **`sb dev` builds `web/`** with the same Vite build as `sb build`, into `assets.directory` of `wrangler.jsonc` (`web/dist`), before starting `wrangler dev`. It refuses a directory that is not a build folder inside the app, since Vite empties it.
  - **`sb build` deploys the app's `run_worker_first`** from `wrangler.jsonc` instead of a fixed list. The list may add routes (`/sitemap.xml`, `/robots.txt`) but must keep `/api/*`, `/auth/*`, `!/auth/reset-password` and `!/auth/verify-email`; otherwise the build stops and names what is missing.
  - **`sb build` no longer leaves source maps in `modules/`.** Every file there is a declared module (the platform refused the bundle with `unexpected_file`); the Worker's `.map` files go to `.solobrand/sourcemaps/`, outside the build and the uploaded artifact.
  - **`sb test` prints plain text when its output is not a terminal** (`sb test | tee .solobrand/test.log` in CI). vitest coloured its output on CI runners, and the escape codes around `Tests  88 passed (88)` made the build report read 0 tests. `FORCE_COLOR` or `NO_COLOR` set by the caller still wins.
  - **The template (`sb new`) wires the platform:** `platformProvider()` with the database outbox, each request's ExecutionContext bound for it, `platformMigrations` and `rateLimitMigration` in `allMigrations`, and a cron every 5 minutes that delivers the outbox (`flushPlatformOutboxOf`) while auth pruning stays daily.
  - @solobrand/core@0.1.1
  - @solobrand/db@0.1.1
  - @solobrand/generator@0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
