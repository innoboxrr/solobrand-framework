# @solobrand/platform

## 0.2.20

### Patch Changes

- @solobrand/core@0.2.20

## 0.2.19

### Patch Changes

- Updated dependencies [f3f491f]
  - @solobrand/core@0.2.19

## 0.2.18

### Patch Changes

- @solobrand/core@0.2.18

## 0.2.17

### Patch Changes

- @solobrand/core@0.2.17

## 0.2.16

### Patch Changes

- @solobrand/core@0.2.16

## 0.2.15

### Patch Changes

- @solobrand/core@0.2.15

## 0.2.14

### Patch Changes

- @solobrand/core@0.2.14

## 0.2.13

### Patch Changes

- @solobrand/core@0.2.13

## 0.2.12

### Patch Changes

- Mail gets a purpose (P26-22-F2): the `Mailer` port and `client.mail.send` take `purpose?: 'access'` (`MailMessage`, `MailPurpose`), which SoloBrand counts apart from the app's daily quota of `mail.send`, so a full quota never keeps a person out of their account. The client sends it only when it is exactly `'access'` and refuses any other value without calling SoloBrand; without it, the request is the same as before. @solobrand/auth sets it on the verification and reset mails only: the «already registered» notice (anyone can set it off toward any address) and the «password changed» notice go on the normal count. An app's own sign-in links and invitations should set it too; its notices should not.
  - @solobrand/core@0.2.12

## 0.2.11

### Patch Changes

- @solobrand/core@0.2.11

## 0.2.10

### Patch Changes

- @solobrand/core@0.2.10

## 0.2.9

### Patch Changes

- @solobrand/core@0.2.9

## 0.2.8

### Patch Changes

- @solobrand/core@0.2.8

## 0.2.7

### Patch Changes

- a78142f: The CRM outbox keeps no personal data past its limit (72 hours by default): events SoloBrand refused, or that ran out of tries, lose their contact and data too, and so do those of an app not linked to the CRM yet. Linking an app later sends the events of the last 72 hours, not everything since it was made. `sb verify` warns, without failing, when an app sets no limit (`outboxMaxAgeDays: null`).
  - @solobrand/core@0.2.7

## 0.2.6

### Patch Changes

- 6467a2e: Automations inside the app: "when this happens, run that action", made on its screens by whoever manages it (`<Automations />` and `@solobrand/actions/automations`). They run as the person who made them, through the same gates, audit and credit caps as every other surface. Only actions declared `autonomy: auto` run alone; any other change waits for that person's click. New apps are born with the page mounted. `sb upgrade` mounts it in an existing app too. `platformProvider` now also tells the app of each event it emits (`platform.event_emitted` on `app.events`), and `runPluginTasks` of each cron tick (`schedule.tick`).
- d20fa59: Fix: the cron never sent the CRM events kept in the outbox. `flushPlatformOutboxOf(app)` looked for the outbox before the app had booted and returned without doing anything, so an event SoloBrand did not take at once stayed there. After upgrading, the first ticks send what each app had kept in the last 72 hours (50 per tick, with their original dates). Older ones are not sent, so that they do not set off flows for something long gone or bring back someone who asked to be forgotten: their contact and data are erased, only type, id and dates stay, marked `expired`, and the app's owners get an e-mail with how many (`platformProvider({ outboxMaxAgeDays, owners })`; by default, `APP_MANAGERS`). A tick with nothing to do now costs one question to D1 per job and does not boot the app.
  - @solobrand/core@0.2.6

## 0.2.5

### Patch Changes

- @solobrand/core@0.2.5

## 0.2.4

### Patch Changes

- b3bc0fe: Door A ties what an action spends to its signed call: inside `actions.run`, every `services.call` of that request (also what it leaves for `waitUntil`, and on a preview) carries `X-SoloBrand-Call` with the id SoloBrand signed, and `capabilities.actions.call_header: true` says so. The mark lives on the request's container, set only by door A after the signature and the id are checked; it is not a client option. A 409 (`conflict`, also `rate_limited`/`unavailable`) with the app's own text keeps its per-field `errors`, translated with the app's texts and `attribute`, like the kernel; who-may and does-it-exist answers stay generic.

  Security fix: an action `who: { buyer, scope }` no longer lets a team user holding that scope run it (their id would have been read as a buyer's); the scope is what a key needs, never who may. Found by 7.32, published in 0.2.3.

  - @solobrand/core@0.2.4

## 0.2.3

### Patch Changes

- @solobrand/core@0.2.3

## 0.2.2

### Patch Changes

- @solobrand/core@0.2.2

## 0.2.1

### Patch Changes

- @solobrand/core@0.2.1

## 0.2.0

### Minor Changes

- 145af01: Door A, `actions@1` (M10): `solobrandActions({ actions, actor })` from `@solobrand/actions` is the signed endpoint (`POST /api/solobrand/actions`) through which SoloBrand's MCP, orb and flows list (`actions.list`) and run (`actions.run`) the app's actions, as the app's active owner via SoloBrand, through the same runner: surface `solobrand`, permissions, two-step confirmation, idempotency, credits with a daily cap per person, audit with the actor and the call id. Signed like owner-access@1 with its own key, `SOLOBRAND_ACTIONS_KEY` (never equal to the owner-access one), one-use call ids, body read up to 64 KiB, `secret` outputs redacted (what leaves ends in a model), nothing logged. `catalogEntry(decl)` is the catalog's serializer. `@solobrand/platform` adds `claimSignedCall` (the one-use ledger every signed door shares) and `ownerAccess(team, { capabilities })` so that `capabilities.actions` appears in `/.well-known/solobrand.json`.

### Patch Changes

- @solobrand/core@0.2.0

## 0.1.71

### Patch Changes

- 8304768: socialService.remove (P24-274): deletes one of the app's posts on the networks and in SoloBrand, only with `confirmed: true` after the app's person said yes; what a network cannot delete through its API (Instagram) comes back in `left_on_network` with its link.
  - @solobrand/auth@0.1.71
  - @solobrand/core@0.1.71
  - @solobrand/db@0.1.71

## 0.1.70

### Patch Changes

- a78f9c2: socialService.autoReply / setAutoReply (P24-269: each account's comment auto-reply with its goal, the network's instructions and the owner's private message), post({ repeat }) plus series / stopSeries (P24-270: a post that repeats on weekdays at a time, until a date, N times or with no end; a result with status `series` and its `series_id`).
  - @solobrand/auth@0.1.70
  - @solobrand/core@0.1.70
  - @solobrand/db@0.1.70

## 0.1.69

### Patch Changes

- 7ba0d61: socialService.comments and socialService.reply (P24-268): the comments on this app's posts with what was already answered, and answering one as a person wrote it (SoloBrand asks for direct posting on).
- 323d117: socialService.list (P24-267): the posts this app made, newest first, with each network's link (https only) and its latest metrics; `ref_prefix` narrows them to one entity (`listing-42-`).
  - @solobrand/auth@0.1.69
  - @solobrand/core@0.1.69
  - @solobrand/db@0.1.69

## 0.1.68

### Patch Changes

- 4b1a875: socialService reads every post state SoloBrand returns (published, publishing, partially_published, cancelled), not only draft/scheduled/failed: a post sent now came back as a bad answer although it went out.
  - @solobrand/auth@0.1.68
  - @solobrand/core@0.1.68
  - @solobrand/db@0.1.68

## 0.1.67

### Patch Changes

- 1cef43a: P24-262 Autopost: `socialService` now waits for a slow call. SoloBrand holds a service call about 8 s and then answers `{ status: 'pending', operation_id }`; a post that adapts several photos takes longer, and `post()` read that pending answer as `platform.bad_response` although the post was made. Every `socialService` method now waits for the operation (`services.wait`, up to 20 s) and returns its result; still running after that, the error is `platform.pending` with its `operation_id`. `services.wait()` also keeps a failed operation's `detail` code (`no_social_accounts`…) in `params.detail`, as a direct call already did.
  - @solobrand/auth@0.1.67
  - @solobrand/core@0.1.67
  - @solobrand/db@0.1.67

## 0.1.66

### Patch Changes

- c3b9326: P24-262 Autopost: `socialService(client)` — targets, formats, compose and post over `social.post` / `social.compose`, every answer checked and every request checked first with the contract's limits (per-field `validation_failed`). A service error now keeps its `detail` code in `params.detail` (`no_social_accounts`, `direct_posting_off`, `service_not_linked`, `not_publishable`); free text is never kept.
  - @solobrand/auth@0.1.66
  - @solobrand/core@0.1.66
  - @solobrand/db@0.1.66

## 0.1.65

### Patch Changes

- @solobrand/auth@0.1.65
- @solobrand/core@0.1.65
- @solobrand/db@0.1.65

## 0.1.64

### Patch Changes

- @solobrand/auth@0.1.64
- @solobrand/core@0.1.64
- @solobrand/db@0.1.64

## 0.1.63

### Patch Changes

- @solobrand/auth@0.1.63
- @solobrand/core@0.1.63
- @solobrand/db@0.1.63

## 0.1.62

### Patch Changes

- ea562f7: P24-249, four defaults born closed: a plugin's routes outside /api/public and /api/buyer get `auth` unless their group signs in (`publicRoutes` is the explicit exception); owner-access runs each call `id` once (409 `owner_access.replayed` for a replay within 600 s); API tokens exist only when app.json declares them (`tokens.enabled`: no /auth/tokens, no bearer sign-in; codemod 0.1.62 for config/auth.ts; `TokenManager.revokeAll` in the contract); a response to a signed-in request without its own Cache-Control gets `private, no-store`.
- Updated dependencies [ea562f7]
  - @solobrand/auth@0.1.62
  - @solobrand/core@0.1.62
  - @solobrand/db@0.1.62

## 0.1.61

### Patch Changes

- @solobrand/auth@0.1.61
- @solobrand/core@0.1.61
- @solobrand/db@0.1.61

## 0.1.60

### Patch Changes

- @solobrand/auth@0.1.60
- @solobrand/core@0.1.60
- @solobrand/db@0.1.60

## 0.1.59

### Patch Changes

- Updated dependencies [8afdea6]
  - @solobrand/core@0.1.59
  - @solobrand/auth@0.1.59
  - @solobrand/db@0.1.59

## 0.1.58

### Patch Changes

- @solobrand/auth@0.1.58
- @solobrand/core@0.1.58
- @solobrand/db@0.1.58

## 0.1.57

### Patch Changes

- @solobrand/auth@0.1.57
- @solobrand/core@0.1.57
- @solobrand/db@0.1.57

## 0.1.56

### Patch Changes

- @solobrand/auth@0.1.56
- @solobrand/core@0.1.56
- @solobrand/db@0.1.56

## 0.1.55

### Patch Changes

- @solobrand/auth@0.1.55
- @solobrand/core@0.1.55
- @solobrand/db@0.1.55

## 0.1.54

### Patch Changes

- @solobrand/auth@0.1.54
- @solobrand/core@0.1.54
- @solobrand/db@0.1.54

## 0.1.53

### Patch Changes

- @solobrand/auth@0.1.53
- @solobrand/core@0.1.53
- @solobrand/db@0.1.53

## 0.1.52

### Patch Changes

- @solobrand/auth@0.1.52
- @solobrand/core@0.1.52
- @solobrand/db@0.1.52

## 0.1.51

### Patch Changes

- @solobrand/auth@0.1.51
- @solobrand/core@0.1.51
- @solobrand/db@0.1.51

## 0.1.50

### Patch Changes

- @solobrand/auth@0.1.50
- @solobrand/core@0.1.50
- @solobrand/db@0.1.50

## 0.1.49

### Patch Changes

- @solobrand/auth@0.1.49
- @solobrand/core@0.1.49
- @solobrand/db@0.1.49

## 0.1.48

### Patch Changes

- @solobrand/auth@0.1.48
- @solobrand/core@0.1.48
- @solobrand/db@0.1.48

## 0.1.47

### Patch Changes

- @solobrand/auth@0.1.47
- @solobrand/core@0.1.47
- @solobrand/db@0.1.47

## 0.1.46

### Patch Changes

- @solobrand/auth@0.1.46
- @solobrand/core@0.1.46
- @solobrand/db@0.1.46

## 0.1.45

### Patch Changes

- @solobrand/auth@0.1.45
- @solobrand/core@0.1.45
- @solobrand/db@0.1.45

## 0.1.44

### Patch Changes

- @solobrand/auth@0.1.44
- @solobrand/core@0.1.44
- @solobrand/db@0.1.44

## 0.1.43

### Patch Changes

- @solobrand/auth@0.1.43
- @solobrand/core@0.1.43
- @solobrand/db@0.1.43

## 0.1.42

### Patch Changes

- @solobrand/auth@0.1.42
- @solobrand/core@0.1.42
- @solobrand/db@0.1.42

## 0.1.41

### Patch Changes

- @solobrand/auth@0.1.41
- @solobrand/core@0.1.41
- @solobrand/db@0.1.41

## 0.1.40

### Patch Changes

- @solobrand/auth@0.1.40
- @solobrand/core@0.1.40
- @solobrand/db@0.1.40

## 0.1.39

### Patch Changes

- @solobrand/auth@0.1.39
- @solobrand/core@0.1.39
- @solobrand/db@0.1.39

## 0.1.38

### Patch Changes

- @solobrand/auth@0.1.38
- @solobrand/core@0.1.38
- @solobrand/db@0.1.38

## 0.1.37

### Patch Changes

- @solobrand/auth@0.1.37
- @solobrand/core@0.1.37
- @solobrand/db@0.1.37

## 0.1.36

### Patch Changes

- Updated dependencies [dfbeb8b]
  - @solobrand/core@0.1.36
  - @solobrand/auth@0.1.36
  - @solobrand/db@0.1.36

## 0.1.35

### Patch Changes

- @solobrand/auth@0.1.35
- @solobrand/core@0.1.35
- @solobrand/db@0.1.35

## 0.1.34

### Patch Changes

- 9d0f450: P24-113 (framework part): a plugin's SoloBrand services. `@solobrand/plugins/services` exports `pluginServices(container, id)`, which calls only the services the plugin declares in `plugin.json` `services` and only while it is active (else `plugins.errors.service_undeclared` / `service_inactive`, without reaching SoloBrand), tagging each call `X-SoloBrand-Caller: plugin:<id>` through the platform client's new `caller` option so SoloBrand can attribute the spend. `sb verify --plugins` gains the `services` rule: no `platformToken` / `createPlatformClient` in a plugin, and every literal service it calls is declared. App-side enforcement only: the spending boundary stays SoloBrand's token and CreditService.
  - @solobrand/auth@0.1.34
  - @solobrand/core@0.1.34
  - @solobrand/db@0.1.34

## 0.1.33

### Patch Changes

- @solobrand/auth@0.1.33
- @solobrand/core@0.1.33
- @solobrand/db@0.1.33

## 0.1.32

### Patch Changes

- @solobrand/auth@0.1.32
- @solobrand/core@0.1.32
- @solobrand/db@0.1.32

## 0.1.31

### Patch Changes

- @solobrand/auth@0.1.31
- @solobrand/core@0.1.31
- @solobrand/db@0.1.31

## 0.1.30

### Patch Changes

- @solobrand/auth@0.1.30
- @solobrand/core@0.1.30
- @solobrand/db@0.1.30

## 0.1.29

### Patch Changes

- @solobrand/auth@0.1.29
- @solobrand/core@0.1.29
- @solobrand/db@0.1.29

## 0.1.28

### Patch Changes

- Updated dependencies [6483e86]
  - @solobrand/db@0.1.28
  - @solobrand/auth@0.1.28
  - @solobrand/core@0.1.28

## 0.1.27

### Patch Changes

- a3934c0: P24-167: owner-access@1 lives in the framework. `@solobrand/platform/owner-access` exports `ownerAccess(team)`: `manifest(ctx)` for `GET /.well-known/solobrand.json` and `handle(ctx)` for `POST /api/solobrand/owner-access` — key, signature on the raw body, body limit, `v`, `id`, op dispatch, every error code, and `owners.access_link` through `@solobrand/auth` (https check, 503 `no_app_url`, 404 `unknown_op` without the method). The app gives only `listOwners`, `createInvitation`, `listInvitations`, `revokeInvitation` and `auditAccessLink`. Apps with their own copy keep working (same contract); moving to the export is deleting the copy (docs/es/owner-access.md, «En la app»). `sb upgrade` also raises `app.json`'s `"framework"` to `^<target>` when its range fell behind (and regenerates for it).
  - @solobrand/auth@0.1.27
  - @solobrand/core@0.1.27
  - @solobrand/db@0.1.27

## 0.1.26

### Patch Changes

- @solobrand/auth@0.1.26
- @solobrand/core@0.1.26
- @solobrand/db@0.1.26

## 0.1.25

### Patch Changes

- Updated dependencies
  - @solobrand/core@0.1.25
  - @solobrand/auth@0.1.25
  - @solobrand/db@0.1.25

## 0.1.24

### Patch Changes

- Updated dependencies [28f3a4c]
  - @solobrand/auth@0.1.24
  - @solobrand/core@0.1.24
  - @solobrand/db@0.1.24

## 0.1.23

### Patch Changes

- @solobrand/auth@0.1.23
- @solobrand/core@0.1.23
- @solobrand/db@0.1.23

## 0.1.22

### Patch Changes

- Updated dependencies [56ab81a]
  - @solobrand/auth@0.1.22
  - @solobrand/core@0.1.22
  - @solobrand/db@0.1.22

## 0.1.21

### Patch Changes

- Updated dependencies [22913f0]
- Updated dependencies [22913f0]
  - @solobrand/auth@0.1.21
  - @solobrand/core@0.1.21
  - @solobrand/db@0.1.21

## 0.1.20

### Patch Changes

- Updated dependencies [df2d27f]
- Updated dependencies [04c77fd]
  - @solobrand/auth@0.1.20
  - @solobrand/core@0.1.20
  - @solobrand/db@0.1.20

## 0.1.19

### Patch Changes

- @solobrand/auth@0.1.19
- @solobrand/core@0.1.19
- @solobrand/db@0.1.19

## 0.1.18

### Patch Changes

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

  - @solobrand/auth@0.1.18
  - @solobrand/core@0.1.18
  - @solobrand/db@0.1.18

## 0.1.17

### Patch Changes

- 78a8d33: Host 1.1: the optional `currency` part (`@solobrand/host/currency` → `currencies(container)`), for
  apps whose owner changes the currency in the panel. The composition exports `hostCurrencies` and
  the daily cron uses it before app.json's `currency`, which is only the default
  (`refreshExchangeRatesOf(app, db, fallback, source)`; `currenciesView(ctx, db, fallback, source)`).
  Precedence: host part → `currencySourceToken` → app.json.

  Existing apps: run `sb generate` (or `sb generate --plugins`) and pass `hostCurrencies` from
  app/plugins.generated.ts as the 4th argument of `refreshExchangeRatesOf` in `src/worker.ts`.

  - @solobrand/auth@0.1.17
  - @solobrand/core@0.1.17
  - @solobrand/db@0.1.17

## 0.1.16

### Patch Changes

- 80d1797: Currencies that change at runtime (P24-136): `currencySourceToken` lets the app or a plugin say its
  base and display currencies (a setting the owner edits, not app.json); the cron's
  `refreshExchangeRatesOf` asks it before app.json's `currency`. `currenciesView(ctx, db, fallback)`
  builds the public answer (`{ base, display, rates[+stale] }`) and refreshes old rates in the
  background (`waitUntil`), keeping the last ones on failure. `appCurrencyOf(container, fallback)`.
  - @solobrand/auth@0.1.16
  - @solobrand/core@0.1.16
  - @solobrand/db@0.1.16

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

  - @solobrand/auth@0.1.15
  - @solobrand/core@0.1.15
  - @solobrand/db@0.1.15

## 0.1.14

### Patch Changes

- @solobrand/auth@0.1.14
- @solobrand/core@0.1.14
- @solobrand/db@0.1.14

## 0.1.13

### Patch Changes

- @solobrand/auth@0.1.13
- @solobrand/core@0.1.13
- @solobrand/db@0.1.13

## 0.1.12

### Patch Changes

- @solobrand/auth@0.1.12
- @solobrand/core@0.1.12
- @solobrand/db@0.1.12

## 0.1.11

### Patch Changes

- @solobrand/auth@0.1.11
- @solobrand/core@0.1.11
- @solobrand/db@0.1.11

## 0.1.10

### Patch Changes

- d5e9eda: Money and exchange rates (P24-136 F1). `@solobrand/core` adds `Money` (`{ minor, currency }` in the ISO 4217 minor unit), `convert()` for display only (integer math, a direct, inverse or cross rate), `formatMoney()`, `displayPrice()` (`≈` with the original and the rate date) and `roundPrice()` for generated price lists. `@solobrand/platform` adds the `exchange_rates` table to `platformMigrations` (run your migrations), `refreshExchangeRates()` for your cron (asks SoloBrand's free `fx.rates` once a day and keeps the last rates on failure) and `readExchangeRates()`. Nothing changes until you use them.
- Updated dependencies [d5e9eda]
  - @solobrand/core@0.1.10
  - @solobrand/auth@0.1.10
  - @solobrand/db@0.1.10

## 0.1.9

### Patch Changes

- @solobrand/auth@0.1.9
- @solobrand/core@0.1.9
- @solobrand/db@0.1.9

## 0.1.8

### Patch Changes

- `events.enabled(type)`: whether the app's CRM source accepts a type, read from `SOLOBRAND_EVENTS_TYPES` (written by SoloBrand). Optional events such as `user.registered` (off by default, switched on per app in SoloBrand) are emitted only when it is true; an app not linked to its CRM answers false.
  - @solobrand/auth@0.1.8
  - @solobrand/core@0.1.8
  - @solobrand/db@0.1.8

## 0.1.7

### Patch Changes

- @solobrand/auth@0.1.7
- @solobrand/core@0.1.7
- @solobrand/db@0.1.7

## 0.1.6

### Patch Changes

- Updated dependencies [6232093]
  - @solobrand/core@0.1.6
  - @solobrand/auth@0.1.6
  - @solobrand/db@0.1.6

## 0.1.5

### Patch Changes

- Updated dependencies [1781635]
  - @solobrand/auth@0.1.5
  - @solobrand/core@0.1.5
  - @solobrand/db@0.1.5

## 0.1.4

### Patch Changes

- 45c5c74: **`services.call` takes `idempotencyKey`, and `services.wait()` reads a slow operation.** A request to SoloBrand is cut at 10 s; until now a slow service answered `platform.unavailable` and the app could not read what SoloBrand had already done (and charged). `services.call(name, input, { idempotencyKey })` sends the key in the input, so the same key twice is ONE operation on SoloBrand (one hold, one charge) and a call cut by the timeout can be repeated safely; a bad key answers `platform.idempotency_invalid` without a request. `services.wait(operationId, { timeoutMs?, intervalMs? })` polls the free `operations.get` until the operation succeeds (its value), fails (its error, mapped like any service error) or `timeoutMs` passes (`platform.pending` with `{operation_id}`). New messages `platform.pending` and `platform.idempotency_invalid` (es, en). Nothing to change in an app that does not use them.
  - @solobrand/auth@0.1.4
  - @solobrand/core@0.1.4
  - @solobrand/db@0.1.4

## 0.1.3

### Patch Changes

- @solobrand/auth@0.1.3
- @solobrand/core@0.1.3
- @solobrand/db@0.1.3

## 0.1.2

### Patch Changes

- **CRM events no longer need the services vars.** Until 0.1.1 every event (`events.emit`, `events.sale.*`, the outbox and its cron) asked for all four `SOLOBRAND_*`: an app linked only as an event source (with `SOLOBRAND_EVENTS_URL` + `SOLOBRAND_EVENTS_KEY`, no `SOLOBRAND_SERVICES_URL` / `SOLOBRAND_APP_TOKEN`) kept its leads in the outbox and nothing reached the CRM. Now the env has two independent parts: events need only the two events vars; `services.call` and `mail.send` need only the two services vars and, without them, answer `platform.env_missing` naming them, while events keep going out. In `platformProvider()` a wrong or missing part degrades alone; `createPlatformClient` still refuses a var that is set but wrong (T-PL-2) and throws when neither part is set; `strict: true` still checks all four at boot. New exports: `readEventsEnv`, `readServicesEnv`, `EVENTS_ENV_KEYS`, `SERVICES_ENV_KEYS`, `EventsEnv`, `ServicesEnv`. Nothing to change in an app: new events go out at once after upgrading; events already held in the outbox go out on the next run of the cron (`flushPlatformOutboxOf`).
  - @solobrand/auth@0.1.2
  - @solobrand/core@0.1.2
  - @solobrand/db@0.1.2

## 0.1.1

### Patch Changes

- `platformProvider()` no longer fails `boot()` without `SOLOBRAND_*` (`strict: true` keeps the check): events go to the outbox or are dropped with a warning, services and mail answer the env error. One client per container, so each request delivers in its own `waitUntil` (`platformExecutionToken`). `flushPlatformOutboxOf(app)` for the cron.
- Updated dependencies
  - @solobrand/auth@0.1.1
  - @solobrand/core@0.1.1
  - @solobrand/db@0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
