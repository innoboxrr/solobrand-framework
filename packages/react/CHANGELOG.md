# @solobrand/react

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

- @solobrand/core@0.2.7

## 0.2.6

### Patch Changes

- 886a6b3: An assistant inside the app: `<Assistant />` (`@solobrand/react`) talks to `appAssistant` (`@solobrand/mcp/assistant`), which uses the app's actions with the session of whoever is signed in. Reads run by themselves; every change is shown first and waits for a click. The owner pays each answer in credits, with the same daily cap per person, and turns it on apart from the MCP. New apps are born with it mounted and off. `sb upgrade` mounts it in an existing app too.
- 6467a2e: Automations inside the app: "when this happens, run that action", made on its screens by whoever manages it (`<Automations />` and `@solobrand/actions/automations`). They run as the person who made them, through the same gates, audit and credit caps as every other surface. Only actions declared `autonomy: auto` run alone; any other change waits for that person's click. New apps are born with the page mounted. `sb upgrade` mounts it in an existing app too. `platformProvider` now also tells the app of each event it emits (`platform.event_emitted` on `app.events`), and `runPluginTasks` of each cron tick (`schedule.tick`).
  - @solobrand/core@0.2.6

## 0.2.5

### Patch Changes

- @solobrand/core@0.2.5

## 0.2.4

### Patch Changes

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

- 311a7cd: Security (SB·7.22): `POST /auth/email/verify` needs the session of the account the link belongs to. A guest gets 401 and another account 422 (`auth.token_invalid`); neither spends the link nor learns whether it exists. Registration mails the link to the address, so before this someone who registered another person's e-mail kept that account's password and, once that person clicked the link, held a verified account — and with it `team.manage` (APP_MANAGERS), door A and the MCP's team. `VerifyEmailPage` asks a guest to sign in first and posts nothing, then verifies on the way back. The verification mail now says «if you did not create this account, ignore it» (`auth.mail.verify.not_you`). `AccountService.verifyEmail(token)` still verifies without a session for code that calls it on purpose; the route never does.

### Patch Changes

- @solobrand/core@0.2.0

## 0.1.71

### Patch Changes

- @solobrand/core@0.1.71

## 0.1.70

### Patch Changes

- @solobrand/core@0.1.70

## 0.1.69

### Patch Changes

- @solobrand/core@0.1.69

## 0.1.68

### Patch Changes

- @solobrand/core@0.1.68

## 0.1.67

### Patch Changes

- @solobrand/core@0.1.67

## 0.1.66

### Patch Changes

- @solobrand/core@0.1.66

## 0.1.65

### Patch Changes

- @solobrand/core@0.1.65

## 0.1.64

### Patch Changes

- @solobrand/core@0.1.64

## 0.1.63

### Patch Changes

- @solobrand/core@0.1.63

## 0.1.62

### Patch Changes

- @solobrand/core@0.1.62

## 0.1.61

### Patch Changes

- @solobrand/core@0.1.61

## 0.1.60

### Patch Changes

- @solobrand/core@0.1.60

## 0.1.59

### Patch Changes

- 8afdea6: Security: zod ^4.6.7 (GHSA-mrhx-c7xc-m3w5, memory exhaustion while validating oversized constrained collections; no zod 3 is patched). `ConfigSection` schemas are zod 4 types, so codemod 0.1.59 moves the app's own `zod` to ^4.6.7. `@solobrand/react` accepts react-router-dom `^6.28.0 || ^7.18.7` (6.x has unpatched advisories, among them an open redirect through `\` in `<Link>`/`useNavigate`), and `sb new` writes 7.18.7; an existing app moves when it is ready. cross-spawn fixed in the lockfile.
- Updated dependencies [8afdea6]
  - @solobrand/core@0.1.59

## 0.1.58

### Patch Changes

- @solobrand/core@0.1.58

## 0.1.57

### Patch Changes

- @solobrand/core@0.1.57

## 0.1.56

### Patch Changes

- @solobrand/core@0.1.56

## 0.1.55

### Patch Changes

- @solobrand/core@0.1.55

## 0.1.54

### Patch Changes

- @solobrand/core@0.1.54

## 0.1.53

### Patch Changes

- @solobrand/core@0.1.53

## 0.1.52

### Patch Changes

- @solobrand/core@0.1.52

## 0.1.51

### Patch Changes

- @solobrand/core@0.1.51

## 0.1.50

### Patch Changes

- @solobrand/core@0.1.50

## 0.1.49

### Patch Changes

- @solobrand/core@0.1.49

## 0.1.48

### Patch Changes

- @solobrand/core@0.1.48

## 0.1.47

### Patch Changes

- @solobrand/core@0.1.47

## 0.1.46

### Patch Changes

- 0843876: `ThemeIcon` (and `SunIcon`, `MoonIcon`, `usePageTheme`): the light/dark switch shows a sun while the page is light and a moon while it is dark, following `data-theme` on `<html>`, so an app keeps its own button and `toggleTheme`. The template's panel uses it instead of `◐`.
  - @solobrand/core@0.1.46

## 0.1.45

### Patch Changes

- @solobrand/core@0.1.45

## 0.1.44

### Patch Changes

- @solobrand/core@0.1.44

## 0.1.43

### Patch Changes

- @solobrand/core@0.1.43

## 0.1.42

### Patch Changes

- @solobrand/core@0.1.42

## 0.1.41

### Patch Changes

- @solobrand/core@0.1.41

## 0.1.40

### Patch Changes

- @solobrand/core@0.1.40

## 0.1.39

### Patch Changes

- @solobrand/core@0.1.39

## 0.1.38

### Patch Changes

- @solobrand/core@0.1.38

## 0.1.37

### Patch Changes

- @solobrand/core@0.1.37

## 0.1.36

### Patch Changes

- Updated dependencies [dfbeb8b]
  - @solobrand/core@0.1.36

## 0.1.35

### Patch Changes

- @solobrand/core@0.1.35

## 0.1.34

### Patch Changes

- @solobrand/core@0.1.34

## 0.1.33

### Patch Changes

- @solobrand/core@0.1.33

## 0.1.32

### Patch Changes

- @solobrand/core@0.1.32

## 0.1.31

### Patch Changes

- @solobrand/core@0.1.31

## 0.1.30

### Patch Changes

- @solobrand/core@0.1.30

## 0.1.29

### Patch Changes

- c12d3b0: P24-139 (framework part): errors of the visitor's browser reach the app's logs. `@solobrand/react` gains `installErrorReporting()` / `reportError()` (window `error` and `unhandledrejection`, each distinct error once, at most 10 per page load, no cookies, never the page's query); `@solobrand/http` gains `clientErrorsProvider()` with `POST /api/client-errors`, which logs `client.error` (query strings stripped from every URL, sizes cut, limited per address and in total, always 204) and, when the app has the secret `SENTRY_DSN`, forwards the report to Sentry inside `waitUntil`. `sb new` wires both; codemod 0.1.29 adds them to `bootstrap/app.ts` and `web/src/main.tsx` of an older app (and the plugins' tasks to `src/worker.ts`).
  - @solobrand/core@0.1.29

## 0.1.28

### Patch Changes

- @solobrand/core@0.1.28

## 0.1.27

### Patch Changes

- cfdd8f8: P24-131: `sb make:plugin` / `sb make:theme` create `web/index.tsx` (ready for JSX). The template's `web/tailwind.config.ts` scans `plugins/*/web` and `themes/*/web`, so a class used only by a plugin's screen is no longer dropped from the CSS; codemod 0.1.27 adds both globs to an app's config when it lists `'./src/**/*.{ts,tsx}'` and scans neither (any other config is left alone, with a log line). The kit's `Input`, `Textarea` and `Select` take `hideLabel` (the label stays for screen readers); a `Select` with no label, `aria-label` or `aria-labelledby` is named by its placeholder instead of nothing.
  - @solobrand/core@0.1.27

## 0.1.26

### Patch Changes

- @solobrand/core@0.1.26

## 0.1.25

### Patch Changes

- Updated dependencies
  - @solobrand/core@0.1.25

## 0.1.24

### Patch Changes

- @solobrand/core@0.1.24

## 0.1.23

### Patch Changes

- 0e28761: `ResetPasswordPage` and `VerifyEmailPage` no longer call a good link invalid after a remount. They
  remove `?token=` from the address bar on mount, so a remount (the template's router is keyed by the
  locale, which can resolve after the first render) found no token: the reset page opened on
  "invalid link" without sending anything, and the verify page dropped to "check your inbox". The
  token now stays in memory for the page load (never in storage), and a verification is posted once
  per token whatever remounts.
  - @solobrand/core@0.1.23

## 0.1.22

### Patch Changes

- 56ab81a: `GET /auth/session` (named `auth.session`): who is signed in, for pages that may be public. It
  answers like `/auth/me` for a signed-in principal and `200 { user: null, via: null, scopes: [] }`
  for a guest; a Bearer token that does not authenticate is still a 401. `AuthProvider` loads it
  instead of `/auth/me`, so a public page no longer leaves a red 401 in every visitor's console
  (PageSpeed flags it). Against a server without it (404) it falls back to `/auth/me`. `/auth/me`
  keeps its 401 for guests: apps and their tests rely on it.
  - @solobrand/core@0.1.22

## 0.1.21

### Patch Changes

- 22913f0: `GET /auth/csrf` answers `204` with no token to a guest (no session) instead of `401`. The React API
  client asks for it before the first POST of a public form (forgot password, register), which left a
  red 401 in every visitor's console (PageSpeed flags it). The client already treated "no token" as a
  guest, with either answer.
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
  - @solobrand/core@0.1.21

## 0.1.20

### Patch Changes

- @solobrand/core@0.1.20

## 0.1.19

### Patch Changes

- @solobrand/core@0.1.19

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

  - @solobrand/core@0.1.18

## 0.1.17

## 0.1.16

## 0.1.15

## 0.1.14

## 0.1.13

## 0.1.12

## 0.1.11

## 0.1.10

## 0.1.9

## 0.1.8

## 0.1.7

## 0.1.6

## 0.1.5

## 0.1.4

## 0.1.3

## 0.1.2

## 0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
