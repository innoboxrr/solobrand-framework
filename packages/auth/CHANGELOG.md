# @solobrand/auth

## 0.2.18

### Patch Changes

- dc21880: OAuth of the app (door B): VS Code connects out of the box. It registers its two web relays (`https://vscode.dev/redirect` and
  `https://insiders.vscode.dev/redirect`) together with `http://127.0.0.1/`, and the whole registration was refused. Now those
  two exact URIs are left out and only the loopback ones are registered. They are still not trusted: no code is ever sent to
  `vscode.dev`, and any other untrusted URI refuses the registration as before. Nothing to change in the app.
  - @solobrand/core@0.2.18
  - @solobrand/db@0.2.18
  - @solobrand/http@0.2.18
  - @solobrand/validation@0.2.18

## 0.2.17

### Patch Changes

- @solobrand/core@0.2.17
- @solobrand/db@0.2.17
- @solobrand/http@0.2.17
- @solobrand/validation@0.2.17

## 0.2.16

### Patch Changes

- 9ecda6c: OAuth of the app (door B): ChatGPT connects out of the box. `chatgpt.com` joins `claude.ai` and `claude.com` as a host the
  authorization code may be handed to (OpenAI's connector callbacks, `https://chatgpt.com/connector_platform_oauth_redirect`
  and `https://chatgpt.com/connector/oauth/<id>`), and only at those two paths. Exact host only: `www.chatgpt.com`,
  `chat.openai.com` or another port are still refused. `oauth.redirectHosts` (and `DEFAULT_REDIRECT_HOSTS`) now also take
  `{ host, paths }` to pin paths (RegExps anchored `^\/…$`). Nothing to change in the app.
  - @solobrand/core@0.2.16
  - @solobrand/db@0.2.16
  - @solobrand/http@0.2.16
  - @solobrand/validation@0.2.16

## 0.2.15

### Patch Changes

- @solobrand/core@0.2.15
- @solobrand/db@0.2.15
- @solobrand/http@0.2.15
- @solobrand/validation@0.2.15

## 0.2.14

### Patch Changes

- 2f4ff7c: A key only enters routes that ask for a scope (P26-22-F2). With API tokens on, `auth` and `verified` now answer 403 (`auth.tokens.route_needs_scope`) to a key (`via: 'token'`) on a route that does not ask for `auth:token` or any `scope:<x>` (on the route or its group); before, any key entered any `auth` route whatever its scopes. Sessions, `/mcp` and door A are unchanged. `RouteInfo` gains `middleware` (the route's named middleware). Generated CRUD routes of an action with a scope now carry `scope:<x>`. `/auth/me` no longer takes keys.
- Updated dependencies [2f4ff7c]
  - @solobrand/http@0.2.14
  - @solobrand/core@0.2.14
  - @solobrand/db@0.2.14
  - @solobrand/validation@0.2.14

## 0.2.13

### Patch Changes

- 9b256ae: Screen actions can set declared cookies and take a file as their body (P26-22-P6). `cookies: ["sb_cart"]` lets the action's code call `call.cookie(name, value, { maxAge })`; only its screen route writes it (`HttpOnly; Secure; SameSite=Lax; Path=/`), only on success, never into the audit or the idempotency store, and every other surface ignores it. A framework cookie (`FRAMEWORK_COOKIES`, now one list in @solobrand/auth that buyers re-exports), a `__Host-`/`__Secure-` name or a non-token name is refused, so opening or closing a session never becomes an action. `binary: { types, max_bytes }` with one `binary` input field makes the body the file: only `surfaces: ["ui"]`, a POST or PUT, types from `BINARY_TYPES` (what @solobrand/storage proves by the bytes: no markup, nothing executable), a cap of up to 16 MiB enforced while reading (a larger Content-Length is 413 unread), the type checked by the bytes before the code runs (`ActionFile.type`), and only its type, size and sha256 kept. Its other fields come in the query string, so none may be `secret`.
  - @solobrand/core@0.2.13
  - @solobrand/db@0.2.13
  - @solobrand/http@0.2.13
  - @solobrand/validation@0.2.13

## 0.2.12

### Patch Changes

- Mail gets a purpose (P26-22-F2): the `Mailer` port and `client.mail.send` take `purpose?: 'access'` (`MailMessage`, `MailPurpose`), which SoloBrand counts apart from the app's daily quota of `mail.send`, so a full quota never keeps a person out of their account. The client sends it only when it is exactly `'access'` and refuses any other value without calling SoloBrand; without it, the request is the same as before. @solobrand/auth sets it on the verification and reset mails only: the «already registered» notice (anyone can set it off toward any address) and the «password changed» notice go on the normal count. An app's own sign-in links and invitations should set it too; its notices should not.
  - @solobrand/core@0.2.12
  - @solobrand/db@0.2.12
  - @solobrand/http@0.2.12
  - @solobrand/validation@0.2.12

## 0.2.11

### Patch Changes

- @solobrand/core@0.2.11
- @solobrand/db@0.2.11
- @solobrand/http@0.2.11
- @solobrand/validation@0.2.11

## 0.2.10

### Patch Changes

- @solobrand/core@0.2.10
- @solobrand/db@0.2.10
- @solobrand/http@0.2.10
- @solobrand/validation@0.2.10

## 0.2.9

### Patch Changes

- Updated dependencies [06290e8]
  - @solobrand/db@0.2.9
  - @solobrand/core@0.2.9
  - @solobrand/http@0.2.9
  - @solobrand/validation@0.2.9

## 0.2.8

### Patch Changes

- @solobrand/core@0.2.8
- @solobrand/db@0.2.8
- @solobrand/http@0.2.8
- @solobrand/validation@0.2.8

## 0.2.7

### Patch Changes

- @solobrand/core@0.2.7
- @solobrand/db@0.2.7
- @solobrand/http@0.2.7
- @solobrand/validation@0.2.7

## 0.2.6

### Patch Changes

- @solobrand/core@0.2.6
- @solobrand/db@0.2.6
- @solobrand/http@0.2.6
- @solobrand/validation@0.2.6

## 0.2.5

### Patch Changes

- f30b5c6: The app's own MCP (door B) can be connected by signing in: OAuth 2.1 with PKCE, dynamic client registration, a consent page that lists the actions each scope opens, one-hour access tokens, rotating refresh tokens and a page to end connections. New apps are born with it mounted, and still off until the owner turns the door on. In an existing app nothing changes until you add `oauth: true` to `appMcp` and mount its routes: copy them from a new app's `app/routes/solobrand.ts` and its `app.json`. `tokens.revokeAll(userId)` and any password change also end a person's OAuth connections.
- 1d4e926: An app's buyers can connect their own assistant to its MCP by OAuth, signing in with the mailed link or Google they already use; they only see buyer actions that declare a scope, over their own rows and with their own credit cap. Nothing to mount: `buyersProvider` and `appMcp({ oauth: true })` find each other. Behaviour change: an action with `who: { buyer: true, scope }` is now for buyers only; if your team runs it too, add `user: true` (or a `permission`) and check `call.principal.kind`. Blocking a buyer also ends their connections.
  - @solobrand/core@0.2.5
  - @solobrand/db@0.2.5
  - @solobrand/http@0.2.5
  - @solobrand/validation@0.2.5

## 0.2.4

### Patch Changes

- @solobrand/core@0.2.4
- @solobrand/db@0.2.4
- @solobrand/http@0.2.4
- @solobrand/validation@0.2.4

## 0.2.3

### Patch Changes

- @solobrand/core@0.2.3
- @solobrand/db@0.2.3
- @solobrand/http@0.2.3
- @solobrand/validation@0.2.3

## 0.2.2

### Patch Changes

- @solobrand/core@0.2.2
- @solobrand/db@0.2.2
- @solobrand/http@0.2.2
- @solobrand/validation@0.2.2

## 0.2.1

### Patch Changes

- @solobrand/core@0.2.1
- @solobrand/db@0.2.1
- @solobrand/http@0.2.1
- @solobrand/validation@0.2.1

## 0.2.0

### Minor Changes

- 311a7cd: Security (SB·7.22): `POST /auth/email/verify` needs the session of the account the link belongs to. A guest gets 401 and another account 422 (`auth.token_invalid`); neither spends the link nor learns whether it exists. Registration mails the link to the address, so before this someone who registered another person's e-mail kept that account's password and, once that person clicked the link, held a verified account — and with it `team.manage` (APP_MANAGERS), door A and the MCP's team. `VerifyEmailPage` asks a guest to sign in first and posts nothing, then verifies on the way back. The verification mail now says «if you did not create this account, ignore it» (`auth.mail.verify.not_you`). `AccountService.verifyEmail(token)` still verifies without a session for code that calls it on purpose; the route never does.

### Patch Changes

- Updated dependencies [9b6c309]
- Updated dependencies [a32c178]
  - @solobrand/http@0.2.0
  - @solobrand/core@0.2.0
  - @solobrand/db@0.2.0
  - @solobrand/validation@0.2.0

## 0.1.71

### Patch Changes

- @solobrand/core@0.1.71
- @solobrand/db@0.1.71
- @solobrand/http@0.1.71
- @solobrand/validation@0.1.71

## 0.1.70

### Patch Changes

- @solobrand/core@0.1.70
- @solobrand/db@0.1.70
- @solobrand/http@0.1.70
- @solobrand/validation@0.1.70

## 0.1.69

### Patch Changes

- @solobrand/core@0.1.69
- @solobrand/db@0.1.69
- @solobrand/http@0.1.69
- @solobrand/validation@0.1.69

## 0.1.68

### Patch Changes

- @solobrand/core@0.1.68
- @solobrand/db@0.1.68
- @solobrand/http@0.1.68
- @solobrand/validation@0.1.68

## 0.1.67

### Patch Changes

- @solobrand/core@0.1.67
- @solobrand/db@0.1.67
- @solobrand/http@0.1.67
- @solobrand/validation@0.1.67

## 0.1.66

### Patch Changes

- @solobrand/core@0.1.66
- @solobrand/db@0.1.66
- @solobrand/http@0.1.66
- @solobrand/validation@0.1.66

## 0.1.65

### Patch Changes

- @solobrand/core@0.1.65
- @solobrand/db@0.1.65
- @solobrand/http@0.1.65
- @solobrand/validation@0.1.65

## 0.1.64

### Patch Changes

- @solobrand/core@0.1.64
- @solobrand/db@0.1.64
- @solobrand/http@0.1.64
- @solobrand/validation@0.1.64

## 0.1.63

### Patch Changes

- @solobrand/core@0.1.63
- @solobrand/db@0.1.63
- @solobrand/http@0.1.63
- @solobrand/validation@0.1.63

## 0.1.62

### Patch Changes

- ea562f7: P24-249, four defaults born closed: a plugin's routes outside /api/public and /api/buyer get `auth` unless their group signs in (`publicRoutes` is the explicit exception); owner-access runs each call `id` once (409 `owner_access.replayed` for a replay within 600 s); API tokens exist only when app.json declares them (`tokens.enabled`: no /auth/tokens, no bearer sign-in; codemod 0.1.62 for config/auth.ts; `TokenManager.revokeAll` in the contract); a response to a signed-in request without its own Cache-Control gets `private, no-store`.
- Updated dependencies [ea562f7]
  - @solobrand/http@0.1.62
  - @solobrand/core@0.1.62
  - @solobrand/db@0.1.62
  - @solobrand/validation@0.1.62

## 0.1.61

### Patch Changes

- @solobrand/core@0.1.61
- @solobrand/db@0.1.61
- @solobrand/http@0.1.61
- @solobrand/validation@0.1.61

## 0.1.60

### Patch Changes

- @solobrand/core@0.1.60
- @solobrand/db@0.1.60
- @solobrand/http@0.1.60
- @solobrand/validation@0.1.60

## 0.1.59

### Patch Changes

- Updated dependencies [8afdea6]
  - @solobrand/core@0.1.59
  - @solobrand/validation@0.1.59
  - @solobrand/db@0.1.59
  - @solobrand/http@0.1.59

## 0.1.58

### Patch Changes

- @solobrand/core@0.1.58
- @solobrand/db@0.1.58
- @solobrand/http@0.1.58
- @solobrand/validation@0.1.58

## 0.1.57

### Patch Changes

- @solobrand/core@0.1.57
- @solobrand/db@0.1.57
- @solobrand/http@0.1.57
- @solobrand/validation@0.1.57

## 0.1.56

### Patch Changes

- @solobrand/core@0.1.56
- @solobrand/db@0.1.56
- @solobrand/http@0.1.56
- @solobrand/validation@0.1.56

## 0.1.55

### Patch Changes

- @solobrand/core@0.1.55
- @solobrand/db@0.1.55
- @solobrand/http@0.1.55
- @solobrand/validation@0.1.55

## 0.1.54

### Patch Changes

- @solobrand/core@0.1.54
- @solobrand/db@0.1.54
- @solobrand/http@0.1.54
- @solobrand/validation@0.1.54

## 0.1.53

### Patch Changes

- @solobrand/core@0.1.53
- @solobrand/db@0.1.53
- @solobrand/http@0.1.53
- @solobrand/validation@0.1.53

## 0.1.52

### Patch Changes

- @solobrand/core@0.1.52
- @solobrand/db@0.1.52
- @solobrand/http@0.1.52
- @solobrand/validation@0.1.52

## 0.1.51

### Patch Changes

- @solobrand/core@0.1.51
- @solobrand/db@0.1.51
- @solobrand/http@0.1.51
- @solobrand/validation@0.1.51

## 0.1.50

### Patch Changes

- @solobrand/core@0.1.50
- @solobrand/db@0.1.50
- @solobrand/http@0.1.50
- @solobrand/validation@0.1.50

## 0.1.49

### Patch Changes

- @solobrand/core@0.1.49
- @solobrand/db@0.1.49
- @solobrand/http@0.1.49
- @solobrand/validation@0.1.49

## 0.1.48

### Patch Changes

- @solobrand/core@0.1.48
- @solobrand/db@0.1.48
- @solobrand/http@0.1.48
- @solobrand/validation@0.1.48

## 0.1.47

### Patch Changes

- @solobrand/core@0.1.47
- @solobrand/db@0.1.47
- @solobrand/http@0.1.47
- @solobrand/validation@0.1.47

## 0.1.46

### Patch Changes

- @solobrand/core@0.1.46
- @solobrand/db@0.1.46
- @solobrand/http@0.1.46
- @solobrand/validation@0.1.46

## 0.1.45

### Patch Changes

- @solobrand/core@0.1.45
- @solobrand/db@0.1.45
- @solobrand/http@0.1.45
- @solobrand/validation@0.1.45

## 0.1.44

### Patch Changes

- @solobrand/core@0.1.44
- @solobrand/db@0.1.44
- @solobrand/http@0.1.44
- @solobrand/validation@0.1.44

## 0.1.43

### Patch Changes

- @solobrand/core@0.1.43
- @solobrand/db@0.1.43
- @solobrand/http@0.1.43
- @solobrand/validation@0.1.43

## 0.1.42

### Patch Changes

- @solobrand/core@0.1.42
- @solobrand/db@0.1.42
- @solobrand/http@0.1.42
- @solobrand/validation@0.1.42

## 0.1.41

### Patch Changes

- Updated dependencies [db98092]
  - @solobrand/http@0.1.41
  - @solobrand/core@0.1.41
  - @solobrand/db@0.1.41
  - @solobrand/validation@0.1.41

## 0.1.40

### Patch Changes

- @solobrand/core@0.1.40
- @solobrand/db@0.1.40
- @solobrand/http@0.1.40
- @solobrand/validation@0.1.40

## 0.1.39

### Patch Changes

- Updated dependencies [1d8f92f]
  - @solobrand/http@0.1.39
  - @solobrand/core@0.1.39
  - @solobrand/db@0.1.39
  - @solobrand/validation@0.1.39

## 0.1.38

### Patch Changes

- Updated dependencies [924b237]
  - @solobrand/http@0.1.38
  - @solobrand/core@0.1.38
  - @solobrand/db@0.1.38
  - @solobrand/validation@0.1.38

## 0.1.37

### Patch Changes

- Updated dependencies [5c59d77]
  - @solobrand/http@0.1.37
  - @solobrand/core@0.1.37
  - @solobrand/db@0.1.37
  - @solobrand/validation@0.1.37

## 0.1.36

### Patch Changes

- Updated dependencies [dfbeb8b]
  - @solobrand/core@0.1.36
  - @solobrand/db@0.1.36
  - @solobrand/http@0.1.36
  - @solobrand/validation@0.1.36

## 0.1.35

### Patch Changes

- @solobrand/core@0.1.35
- @solobrand/db@0.1.35
- @solobrand/http@0.1.35
- @solobrand/validation@0.1.35

## 0.1.34

### Patch Changes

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

- 56ab81a: `GET /auth/session` (named `auth.session`): who is signed in, for pages that may be public. It
  answers like `/auth/me` for a signed-in principal and `200 { user: null, via: null, scopes: [] }`
  for a guest; a Bearer token that does not authenticate is still a 401. `AuthProvider` loads it
  instead of `/auth/me`, so a public page no longer leaves a red 401 in every visitor's console
  (PageSpeed flags it). Against a server without it (404) it falls back to `/auth/me`. `/auth/me`
  keeps its 401 for guests: apps and their tests rely on it.
  - @solobrand/core@0.1.22
  - @solobrand/db@0.1.22
  - @solobrand/http@0.1.22
  - @solobrand/validation@0.1.22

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
  - @solobrand/db@0.1.21
  - @solobrand/http@0.1.21
  - @solobrand/validation@0.1.21

## 0.1.20

### Patch Changes

- df2d27f: Each app sets its own password policy in `config/auth.ts` → `passwords`: `minLength` (never below 8)
  and the new `rejectCommon` (default `true`, so nothing changes unless you say so). With
  `passwords: { minLength: 8, rejectCommon: false }` any password of 8 or more characters is accepted
  (still not the e-mail itself). Register, reset, change and owner setup links all follow it.
  `sb upgrade` adds `rejectCommon` to your `config/auth.ts` schema (its zod schema drops keys it does
  not declare); if it cannot, it writes `UPGRADE-0.1.20.md` with the two lines to add.
- 04c77fd: `accounts.issuePasswordResetLink(userId, { origin })` returns the «forgot password» link (one use,
  reset TTL, older links spent, every session closed on use) instead of mailing it, for owner-access
  `owners.access_link`. Links are never built from a localhost `APP_URL` for a deployed request:
  `POST /auth/forgot-password` answers 503 `auth.app_url_missing` and mails nothing until `APP_URL` is
  set to the app's public origin. Nothing to change in apps that already have `APP_URL`.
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

- @solobrand/core@0.1.14
- @solobrand/db@0.1.14
- @solobrand/http@0.1.14
- @solobrand/validation@0.1.14

## 0.1.13

### Patch Changes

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

- @solobrand/core@0.1.7
- @solobrand/db@0.1.7
- @solobrand/http@0.1.7
- @solobrand/validation@0.1.7

## 0.1.6

### Patch Changes

- Updated dependencies [6232093]
  - @solobrand/core@0.1.6
  - @solobrand/db@0.1.6
  - @solobrand/http@0.1.6
  - @solobrand/validation@0.1.6

## 0.1.5

### Patch Changes

- 1781635: `beginIdentity` / `completeIdentity`: an app's users sign in with Google or a one-time email link through SoloBrand (`identity.login` → visitor comes back with a one-time code → `identity.verify`), without an OAuth client or secret in the app. The state lives in a `__Host-sb_identity` cookie of the visitor; the code is redeemed once from the app's server. Takes anything with `services.call` (the platform client fits).
  - @solobrand/core@0.1.5
  - @solobrand/db@0.1.5
  - @solobrand/http@0.1.5
  - @solobrand/validation@0.1.5

## 0.1.4

### Patch Changes

- @solobrand/core@0.1.4
- @solobrand/db@0.1.4
- @solobrand/http@0.1.4
- @solobrand/validation@0.1.4

## 0.1.3

### Patch Changes

- Updated dependencies
  - @solobrand/http@0.1.3
  - @solobrand/core@0.1.3
  - @solobrand/db@0.1.3
  - @solobrand/validation@0.1.3

## 0.1.2

### Patch Changes

- @solobrand/core@0.1.2
- @solobrand/db@0.1.2
- @solobrand/http@0.1.2
- @solobrand/validation@0.1.2

## 0.1.1

### Patch Changes

- Fixes found by the first app built on 0.1.0.

  - **Security: `auth.registration` of `app.json` is enforced.** With `"closed"` (or `"invite"`, until invitations exist) `POST /auth/register` answers `403` with `auth.registration_closed` and hashes, writes and mails nothing. `"open"` or absent keeps today's behaviour; login, reset, verification and accounts created in code are unaffected. The auth config gains `registration` (`'open' | 'invite' | 'closed'`, default `'open'`). **Apps created before 0.1.1 must forward it:** in `config/auth.ts` add `registration?: 'open' | 'invite' | 'closed'` to `AuthSpec`, `registration: z.enum(['open', 'invite', 'closed'])` to the schema and `registration: declared.registration ?? 'open'` to the defaults (as the template now does); until then `/auth/register` stays open.
  - **`sb new` asks for `wrangler ^4`.** wrangler 3 refuses the `assets.run_worker_first` list the template's `wrangler.jsonc` writes, so `sb dev` did not start. Existing apps: `npm install -D wrangler@^4`.
  - **`sb dev` builds `web/`** with the same Vite build as `sb build`, into `assets.directory` of `wrangler.jsonc` (`web/dist`), before starting `wrangler dev`. It refuses a directory that is not a build folder inside the app, since Vite empties it.
  - **`sb build` deploys the app's `run_worker_first`** from `wrangler.jsonc` instead of a fixed list. The list may add routes (`/sitemap.xml`, `/robots.txt`) but must keep `/api/*`, `/auth/*`, `!/auth/reset-password` and `!/auth/verify-email`; otherwise the build stops and names what is missing.
  - **`sb build` no longer leaves source maps in `modules/`.** Every file there is a declared module (the platform refused the bundle with `unexpected_file`); the Worker's `.map` files go to `.solobrand/sourcemaps/`, outside the build and the uploaded artifact.
  - **`sb test` prints plain text when its output is not a terminal** (`sb test | tee .solobrand/test.log` in CI). vitest coloured its output on CI runners, and the escape codes around `Tests  88 passed (88)` made the build report read 0 tests. `FORCE_COLOR` or `NO_COLOR` set by the caller still wins.
  - @solobrand/core@0.1.1
  - @solobrand/db@0.1.1
  - @solobrand/http@0.1.1
  - @solobrand/validation@0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
