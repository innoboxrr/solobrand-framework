# Security findings

Red-team findings against `main`. Each one has a **failing test** in `security/tests/**`, kept
as `it.fails('SEC-nnn: …')` so the suite stays green while the finding is open. When the
owning front fixes it, that test starts *passing*, which makes `it.fails` **fail** — the fixer
then turns `it.fails` into `it` and marks the finding **Fixed** here. The red team never edits
another front's code.

Severity: **Critical** (remote compromise / cross-user data with no preconditions) ·
**High** (cross-user data or auth bypass with a realistic precondition) · **Medium**
(weakens a defense the threat model relies on; exploitable through likely hueco code) ·
**Low** (defense in depth, unlikely precondition) · **Info**.

| ID | Severity | Owner | Status | Title |
|---|---|---|---|---|
| SEC-001 | Medium | F1 validation | Fixed | `exists` on a list passes with a missing value when the column is not unique |
| SEC-002 | Low | F1 core | Fixed | `deepMerge` assigns `__proto__`: merged object inherits attacker keys |
| SEC-003 | Medium | F1 core | Fixed | Logger writes secrets verbatim (no default redaction) |
| SEC-004 | **High** | F2 db (+ F4 generator) | Fixed (db; generator to adopt `ownedBy`) | Owner scope is escapable with `orWhere`; no way to group conditions |
| SEC-005 | Medium | F2 db | Fixed | `hidden` is not applied to `Model.query()` results (`get`/`first`/`paginate`) |
| SEC-006 | **High** | F3 accounts | Fixed | Login lockout is check-then-act: concurrent guesses bypass it |
| SEC-007 | Low | F3 accounts | Fixed | No per-account login cap: rotating IPs resets the budget |
| SEC-008 | Low | F1 http kernel | Fixed | Errors raised by global middleware are rendered without the security headers |
| SEC-009 | **High** | F4 generator | Open | Model names reach generated code and file paths unvalidated (code injection, path traversal) |
| SEC-010 | Medium | release / CI | Fixed | Release job runs mutable actions and dependency install scripts with publish + write credentials |

---

## SEC-001 — `exists` on a list passes with a missing value when the column is not unique

- **Severity**: Medium · **Threat**: T-IN-8 (API3/API1 adjacent) · **Owner**: F1 validation
- **Where**: `packages/validation/src/rules.ts:377-379`
  ```ts
  const sql = `SELECT COUNT(*) FROM ${t} WHERE ${c} IN (?, ?, …)`;
  return count >= values.length ? OK : fail('validation.exists');
  ```
- **Attack**: `exists:posts,user_id` (or any non-unique column: `tag`, `category`, `owner_id`)
  with `[1, 999]`. Two rows have `user_id = 1`, so `COUNT(*) = 2 ≥ 2` and the rule passes
  although `999` does not exist. A hueco that trusts the validated list (e.g. links rows,
  grants access to the listed ids, or charges per id) acts on an id that was never checked.
- **Test**: `security/tests/validation/injection-redos.test.ts` →
  `SEC-001: a missing value in a list fails on a NON-unique column too` (real SQLite).
- **Fix**: count distinct matches:
  `SELECT COUNT(DISTINCT ${c}) FROM ${t} WHERE ${c} IN (…)` and keep `=== values.length`
  (values are already de-duplicated). Note: SQLite compares `1` and `'1'` differently by
  column affinity; de-duplicate after `lookupValue` normalization, as today.
- **Status**: **Fixed** — `exists` now sends `SELECT COUNT(DISTINCT "c") FROM "t" WHERE "c" IN (…)`
  over the de-duplicated values and passes only when the count equals the number of values
  (`=== values.length`). Unit test in `packages/validation/src/validator.test.ts`
  (`SEC-001: duplicate rows of one value never cover a missing one`).

## SEC-002 — `deepMerge` assigns `__proto__`: merged object inherits attacker keys

- **Severity**: Low (config is developer input today) · **Threat**: T-IN-5, T-SE-4 · **Owner**: F1 core
- **Where**: `packages/core/src/config.ts:32`
  ```ts
  for (const [k, v] of Object.entries(override)) out[k] = deepMerge(base[k], v);
  ```
- **Attack**: `JSON.parse('{"__proto__":{"isAdmin":true}}')` has an *own* `__proto__` key.
  `out['__proto__'] = {...}` runs the setter, so the result's prototype becomes attacker data:
  `merged.isAdmin === true` while `Object.keys(merged)` is `[]`. The global prototype is not
  polluted, but zod (and any `obj.flag` check) reads inherited properties, so a config section
  — or any other caller of the **exported** `deepMerge` with request/JSON data (settings,
  per-user preferences, `app.json` overrides) — sees keys that no own-property check shows.
- **Test**: `security/tests/core/prototype-pollution.test.ts` →
  `SEC-002: the merged object does not inherit attacker keys through __proto__`.
- **Fix**: skip `__proto__`, `constructor` and `prototype` keys (or write with
  `Object.defineProperty(out, k, { value, enumerable: true, writable: true, configurable: true })`
  as `@solobrand/validation` already does), and read `base[k]` only if own.
- **Status**: **Fixed** (F1 core). `deepMerge` drops the three keys at every depth (base and
  override), reads only own `base` keys and writes with `defineProperty`; config section keys
  naming them are rejected (`errors.config.bad_key`). Test flipped to `it`; more in
  `packages/core/src/config.test.ts`.

## SEC-003 — Logger writes secrets verbatim (no default redaction)

- **Severity**: Medium · **Threat**: T-SE-1 (ASVS 7.1.1, 7.1.2, 8.3.4) · **Owner**: F1 core
- **Where**: `packages/core/src/logger.ts:57`
  ```ts
  const line = serialize({ ...base, ...context, level, message, time: … });
  ```
- **Attack**: AI-written hueco code routinely logs what it handles:
  `logger.info('store', { input })`, `logger.error('fail', { headers: Object.fromEntries(ctx.request.headers) })`.
  Passwords, `Authorization: Bearer sb_…`, the session cookie and `SOLOBRAND_APP_TOKEN` land in
  Workers logs / Logpush, readable by anyone with log access and retained long after rotation.
- **Test**: `security/tests/core/logging.test.ts` → `SEC-003: a <kind> in the context is redacted by default`
  (password, password_confirmation, authorization, cookie, token, api_key, `*_TOKEN`).
- **Fix**: in `serialize`, replace the value of any key matching (case-insensitive)
  `/^(password.*|.*_?token|.*secret.*|authorization|cookie|set-cookie|api[-_]?key|x-csrf-token)$/`
  with `'[REDACTED]'` at any depth; also redact `Bearer \S+` inside strings. Expose the pattern
  in `LoggerOptions.redact` (extendable, not disable-able by default).
- **Status**: **Fixed** (F1 core). `DEFAULT_REDACT` (the pattern above plus
  `proxy-authorization`, `x-api-key`) replaces matching values with `[REDACTED]` at any depth,
  arrays and child loggers included; `Bearer …` / `Basic …` inside any string (message and
  error messages too) become `Bearer [REDACTED]`. `LoggerOptions.redact` only extends the
  defaults. Tests flipped to `it`; more in `packages/core/src/clock-logger.test.ts`.

## SEC-004 — Owner scope is escapable with `orWhere`; no way to group conditions

- **Severity**: High · **Threat**: T-AC-1, T-AC-2 (API1 BOLA, ASVS 4.2.1) · **Owner**: F2 db (fix), F4 generator (how the scope is emitted)
- **Where**: `packages/db/src/query/builder.ts:105` (`orWhere`) and `:190` — only the
  soft-delete scope is parenthesised; every other where, including the owner filter the
  generator emits, is a flat `AND`/`OR` list. The frozen `QueryBuilder` contract has no
  grouping (`where(fn)`), so there is no safe way to write "mine AND (a OR b)".
- **Attack**: the most natural hueco for a search box —
  `Note.query(db).where('user_id', user.id).where('title', 'like', q).orWhere('body', 'like', q)`
  — compiles to `WHERE user_id = ? AND title LIKE ? OR body LIKE ?`. Any user searching
  `%secret%` reads **every other user's** matching rows. AI authors write exactly this — and
  the generator invites it: with `searchable: ["titulo", "cuerpo"]` the generated index
  searches **only the first** field (`packages/generator/src/pieces/backend/requests.ts:109`),
  precisely because the builder cannot group, so the first "fix" an AI makes in the
  `index.handle` hueco is the `orWhere` above.
- **Test**: `security/tests/db/query-builder.test.ts` → `SEC-004: a search orWhere after the owner filter never returns another user's rows` (real SQLite; bob's row comes back for ana).
- **Fix** (both needed):
  1. A *scope* clause kept outside the user's wheres, like soft deletes: e.g.
     `BuilderOptions.scopes` / `Model.query(db).ownedBy('user_id', id)` compiles to
     `WHERE (<user wheres>) AND "user_id" = ?` — an `orWhere` can never escape it. The
     generator emits the owner filter only through it.
  2. Grouping for the app: `where((q) => q.where(...).orWhere(...))` (contract change →
     `CONTRACT-CHANGES.md`), or at minimum wrap **all** user wheres in parentheses whenever
     any scope exists.

- **Status: Fixed (F2 db, 2026-11-28).** Decision: the safest default without a contract change.
  1. **`orWhere` binds to the condition right before it** (conditions are kept in conjunctive form:
     `where` opens a group, `orWhere` joins the last one). `where(A).where(B).orWhere(C)` compiles to
     `A AND (B OR C)`, so an `orWhere` can never widen conditions written before it — the hueco above
     is now safe as written. This deliberately differs from Laravel's flat precedence; documented in
     `packages/db/README.md`.
  2. **`Builder.ownedBy(column, value)`**: an owner scope ANDed outside every user condition, like the
     soft-delete scope; no `orWhere`, group or `withTrashed()` lifts it; null owner refused. Carried by
     reads, counts, pages, updates and deletes.
  3. **`where(fn)` / `orWhere(fn)`** for explicit groups (`where(q => q.where(...).orWhere(...))`).
  On `Builder` / `Model.query()`; adding them to the frozen `QueryBuilder` interface is proposed in
  `CONTRACT-CHANGES.md`. **F4 generator**: emit the owner filter as `.ownedBy('<owner>', user.id)` and
  search every `searchable` field inside one group (`where(q => q.where(a, 'like', s).orWhere(b, 'like', s))`).
  Tests: this suite's SEC-004 (now `it`), `packages/db/test/scopes.test.ts`.

## SEC-005 — `hidden` is not applied to `Model.query()` results

- **Severity**: Medium (generated `index`/`show` serialize through `new Model(row).toJSON()`, which hides; huecos and hand-written routes that return query rows do not) · **Threat**: T-IN-4 (API3 BOPLA, ASVS 8.3.4) · **Owner**: F2 db
- **Where**: `packages/db/src/model/model.ts:88` / `:151` — `Model.query(db)` decodes rows
  with casts only; `hidden` is honoured solely by instance `toJSON()`. `get()`, `first()` and
  `paginate()` return plain rows.
- **Attack**: the contract's own example (`await Reserva.query(db).where(...).paginate(1)`)
  is what generated `index` actions and huecos return. For `User` (or any model with
  `hidden: ['password_hash', 'remember_token', 'api_key']`) the envelope serializes every
  hidden column: `GET /api/users` → password hashes.
- **Test**: `security/tests/db/query-builder.test.ts` → `SEC-005: Model.query(db).paginate() never serializes hidden columns`.
- **Fix**: in `builderFor`, make `decode` drop `meta.hidden` keys (or return hydrated
  instances whose `toJSON` hides them) for every read path of `Model.query`. Keep an explicit
  opt-in (`.withHidden()`) for internal code such as the auth service, which uses raw SQL anyway.
- **Status: Fixed (F2 db, 2026-11-28).** `Model.query(db)` and the relation queries (`hasMany`,
  `belongsToMany`) drop `hidden` columns from every row read (`get` / `first` / `firstOrFail` /
  `paginate`); `.withHidden()` keeps them. Instances (`find`, `create`, eager-loaded relations) keep
  the attributes and hide them in `toJSON()`. A plain `db.table()` builder knows no model and hides
  nothing. Tests: this suite's SEC-005 (now `it`), `packages/db/test/scopes.test.ts`.

## SEC-006 — Login lockout is check-then-act: concurrent guesses bypass it

- **Severity**: High · **Threat**: T-AU-1 (API2, API6, ASVS 2.2.1) · **Owner**: F3 accounts
- **Where**: `packages/auth/src/accounts/service.ts:138` reads `tooManyAttempts(pairKey)`,
  the password is verified, and only then `:147` `throttle.hit(pairKey)` counts it.
- **Attack**: fire N guesses for one account at once (Workers scale out; HTTP/2 multiplexing
  makes 50–1000 concurrent requests trivial). All N read "0 attempts", all N verify a
  password. With `maxAttempts: 5`, 50 concurrent guesses ran **49 verifications** in the
  test. The lockout caps only sequential attackers.
- **Test**: `security/tests/auth/accounts.test.ts` → `SEC-006: 50 concurrent wrong guesses verify at most maxAttempts passwords`.
- **Fix**: count first, atomically, then decide: `const n = await throttle.hit(pairKey)`
  (the upsert already returns the count) and refuse **before** verifying when
  `n > maxAttempts`; on success `clear(pairKey)`. Same for the IP key and `changePassword`.
- **Status**: **Fixed** — `attempt()` hits the email+IP, IP and account counters (atomic upsert) *before*
  verifying and refuses once a count passes its budget; `changePassword` counts first too.

## SEC-007 — No per-account login cap: rotating IPs resets the budget

- **Severity**: Low (same as Laravel's default; SoloBrand's edge limits help) · **Threat**: T-AU-1 (ASVS 2.2.1) · **Owner**: F3 accounts
- **Where**: `packages/auth/src/accounts/service.ts:133` — keys are `login|email|ip` and
  `login-ip|ip`; nothing counts per account alone.
- **Attack**: one guess budget (5) per source address; an IPv6 /64 or a small botnet gives
  thousands of addresses → unbounded guesses against one account. 200 guesses from 200
  addresses all verified in the test.
- **Test**: `security/tests/auth/accounts.test.ts` → `SEC-007: one account is capped however many IPs the guesses come from`.
- **Fix**: add a third key `login-account|email` with a wider budget (e.g. `maxAttempts × 10`
  per window) that slows the account down (lockout or exponential delay) without a full
  denial-of-service lever; group IPv6 by /64 in the IP key.
- **Status**: **Fixed** — a `login-account|email` counter with a `maxAttempts × 10` budget per window;
  IPv6 is bucketed by /64 (`ipBucket`); a password reset clears the account counter, so an attacker's
  lockout ends as soon as the owner proves control of the inbox.

## SEC-008 — Errors raised by global middleware lack the security headers

- **Severity**: Low · **Threat**: T-BR-5 (ASVS 14.4.3, 14.4.4) · **Owner**: F1 http kernel
- **Where**: `packages/http/src/kernel/kernel.ts:119-122` — an `AppError` thrown by a global
  middleware *after* `secureHeaders` (csrf 419, cors 403, rate limit 429, body limit 413)
  unwinds through `secureHeaders` before it can decorate, and is rendered at the top level.
- **Attack**: those responses go out without `X-Content-Type-Options`, CSP, `X-Frame-Options`,
  HSTS. Low impact (JSON bodies), but the defaults the threat model relies on are not
  universal, and an HSTS-less 419 on first visit is a downgrade window.
- **Test**: `security/tests/http/kernel.test.ts` → `SEC-008: a 419 from the global csrf middleware still carries nosniff and the CSP`.
- **Fix**: render errors *inside* each global middleware step (wrap `next` so a throw
  becomes a rendered Response before returning up the chain), or let `secureHeaders` catch,
  render via the kernel's renderer and decorate.
- **Status**: **Fixed** (F1 http kernel). `runPipeline` takes the kernel's renderer and wraps
  every `next()`: whatever an inner step (global or route middleware, routing, the action)
  throws comes back to the outer middleware as a rendered envelope Response, so
  `secureHeaders` decorates 413/419/403/429/500 alike. The security test is a plain `it`
  now; unit tests in `packages/http/src/kernel/kernel.test.ts` (“SEC-008”) cover the global
  and the route chains.

## SEC-009 — Model names reach generated code and file paths unvalidated

- **Severity**: High · **Threat**: T-GE-2, T-GE-3 (ASVS 5.2.8, 10.3.2, 12.3.1) · **Owner**: F4 generator
- **Where**: `packages/generator/src/pieces/backend/model.ts:57` (`export class ${m.name} …`),
  `:70` (`path: app/models/${m.name}.ts`), and the same pattern in requests, policy, routes,
  factory, migration and test pieces. `modelInfo()` validates fields, owner, relations — not
  the model name. `parseSpec`, which the contract names as the gate, is still `notImplemented`,
  and `PieceGenerator.generate(app, model)` is public.
- **Attack**: `app.json` is written by people, by the dev MCP's `generate` tool from prompt
  content, and pasted from the internet (A5). A model named
  `X {} ; globalThis.pwned = 1; export class Y` is emitted verbatim into seven TypeScript
  files that run in the Worker (code execution in the app and in `sb test` on the developer's
  machine); `../../../../tmp/Pwned` produces `app/models/../../../../tmp/Pwned.ts` — a write
  outside the project root as soon as `generate()` writes through the FileSystem port.
- **Test**: `security/tests/generator/pieces.test.ts` → `SEC-009: model name … is refused or never reaches code or paths` (5 payloads).
- **Fix**: validate in `modelInfo()` too (defense in depth, not only in `parseSpec`): model
  names `^[A-Z][A-Za-z0-9]{0,63}$`, field / owner / searchable names `^[a-z][a-z0-9_]{0,63}$`,
  event names `^[a-z0-9]+(\.[a-z0-9_]+)+$`, scopes `^[a-z0-9_]+(:[a-z0-9_*]+)?$`; and make the
  writer refuse any `GeneratedFile.path` that is absolute, contains a `..` segment or a
  backslash. Field names are already safe in code (quoted with `q()`/`key()`, tested).

## SEC-010 — Release job runs mutable code with publish + write credentials

- **Severity**: Medium (needs a compromised upstream — but the blast radius is every app on the framework) · **Threat**: T-SC-1 (ASVS 10.3.2, 14.2.4) · **Owner**: release / CI (`.github/workflows/release.yml`)
- **Where**: `.github/workflows/release.yml:36` `actions/checkout@v4`, `:40` `actions/setup-node@v4`,
  `:63` `changesets/action@v1` — moving tags; `:57` `npm ci` — runs every dependency's
  `preinstall`/`postinstall`; checkout keeps the `contents: write` token in `.git/config`.
  The job holds `contents: write`, `pull-requests: write`, `id-token: write` and `NPM_TOKEN`.
- **Attack**: whoever moves the `changesets/action` `v1` tag, or publishes a malicious patch
  of any transitive devDependency (the tj-actions/changed-files and event-stream pattern), runs
  code in the job: publishes a backdoored `@solobrand/*` with valid provenance (every app gets
  it on `sb upgrade`) or pushes to `main`.
- **Test**: `security/tests/ci/supply-chain.test.ts` → `SEC-010: every action in release.yml is pinned to a full commit SHA` and `SEC-010: npm ci runs with --ignore-scripts and checkout does not persist credentials`.
- **Fix**: pin every `uses:` in `release.yml` to a 40-hex commit SHA (comment the version;
  Dependabot/Renovate keeps them current); `npm ci --ignore-scripts` (nothing in this repo
  needs install scripts — `better-sqlite3` is a devDependency only for tests, which do not run
  here; if it must build, run `npm rebuild better-sqlite3` explicitly); `persist-credentials: false`
  on checkout (changesets/action authenticates with `GITHUB_TOKEN` from `env`). Optionally
  split build and publish so the publish job installs nothing. The CI workflow (read-only
  token, no secrets) is fine with tags.
- **Status**: **Fixed** — `release.yml` is split into three jobs: `version-pr` (push to main;
  contents + PR write, no npm token, no OIDC, never publishes), `pack` (read-only, no
  secrets: `npm ci --ignore-scripts`, build, pre-publish gate, `npm pack` → artifact) and
  `publish` (NPM_TOKEN + `id-token`; installs and builds nothing, publishes the packed
  tarballs). Every `uses:` is pinned to a 40-hex SHA, every checkout has
  `persist-credentials: false`, and publishing needs an explicit yes: a manual dispatch from
  main typing `publish`, or a `v*` tag on main. Tests: the two SEC-010 tests above are now
  `it`, plus `scripts/release/release.test.mjs` → `release.yml (SEC-010 …)`.

---

## Reviewed, no finding (so nobody re-reviews it)

- **http security** (`csrf`, `cors`, `secureHeaders`, `rateLimit`, `bodyLimit`) @ `1b1d25a`:
  origin + Sec-Fetch-Site + constant-time token; exact CORS allowlist; CSP injection checked at
  boot; stream-counted body limit; encoded rate-limit keys. *Info*: a CORS origin like
  `https://*.example.com` is accepted but matched literally (never a wildcard) — harmless, but
  `cors()` could refuse it at boot so the developer notices.
- **auth crypto / passwords** @ `77adcde`, `6c4833c`: ≥ 32-byte tokens, SHA-256 at rest,
  no-early-exit compare, PBKDF2 capped (tampered iterations cannot DoS), 1024-char cap,
  `fakeVerify` for unknown users.
- **auth tokens** @ `af511ed`: header-only bearer, id+hash lookup with dummy compare, revocation,
  expiry fail-closed, scopes re-filtered against config, owner-only revoke.
- **validation** @ `dfb0b25`: own-property reads, `defineProperty` writes, only ruled fields
  returned, identifiers allowlisted and quoted, values bound, linear regexes with length caps.
  Only SEC-001.
- **auth sessions** @ `22ade99`: rotation on login (planted/made-up ids die), SHA-256 ids,
  CSRF = HMAC(session) stored hashed, cookie tossing refused, `__Host-`/Secure/HttpOnly/
  SameSite Lax|Strict (None refused at boot), idle + absolute expiry, logout server-side.
- **auth accounts** @ `cf9e83b`: dummy-hash verify on unknown e-mails, identical login
  errors, silent reset/verify requests, single-use newest-only hashed tokens with
  compare-and-set, reset kills sessions + tokens, links from `appUrl` only, e-mail
  normalized. Findings SEC-006, SEC-007.
- **db builder/model** @ `bd1ae0f` and earlier: identifiers allowlisted + quoted (incl.
  insert/update keys), closed operator and direction sets, values always bound, objects
  refused as values, `fillable` on create/update, paginate clamped to 100, soft-delete scope
  parenthesised. Findings SEC-004, SEC-005. *Info*: `like` values are not escaped (`%` / `_`
  match anything) — harmless inside a correct owner scope.
- **auth provider** @ `06e40ce`: a request with `Authorization: Bearer` is judged by the
  token guard only (T-BR-3 closed — proven end to end), `auth.csrf` requires the token only
  for a *valid* session, register/forgot/login answer identically for known and unknown
  e-mails, tokens are minted only by a session (never by a token) behind CSRF, with
  `Cache-Control: no-store`, revoke/list owner-scoped.
- **generator backend pieces** @ `c39e5ed`: routes behind `auth`, policies deny by default
  with 404 for non-owners, owner column set from the session and refused as a field,
  `pick(fillable)`, FK `ownedBy` rule against IDOR through foreign keys, `index` serialized
  via `toJSON`, paginate clamped, identifiers checked again at runtime. Finding SEC-009;
  SEC-004 is invited by the single-field search.
- **CI / release** @ `deb5cd4`: read-only default permissions, no `pull_request_target`,
  expressions via `env:`, release restricted to the canonical repo, scripts spawn without a
  shell. Finding SEC-010. *Info*: `ci.yml` interpolates `${{ matrix.package }}` (directory
  names from the PR) into `run:` — read-only token and no secrets, so harmless today; quote
  via `env:` if that job ever gets a secret.
- **router** @ `dfec861`: no unprotected spelling of a protected path (slashes, case, dot
  segments, `%2F`, `;`), unknown verbs never routed, HEAD runs GET's middleware, malformed
  `%` → 404. Params are URI-decoded (see cross-front risks).
- **db schema DDL** @ `bd1ae0f`: names allowlisted, DEFAULT literals SQL-escaped (`''`),
  NUL/NaN/objects refused — round-trips hostile strings on real SQLite.
- **http kernel/context** @ `dfec861`: closed `authorize`, generic 500s, own-property body
  parsing, body over query, `CF-Connecting-IP` only, stream-capped body. Finding SEC-008.
  *Info*: an `internal` AppError's `errors` map is rendered to the client (e.g. a boot-time
  `errors.config.invalid` lists config paths and zod messages to every request) — consider
  dropping `errors` for 5xx.

## Cross-front risks to watch (not findings yet)

- **T-ST-1**: the router URI-decodes params, so `GET /files/..%2F..%2Fusers%2F2%2Fx` hands a
  route `key = "../../users/2/x"` (tested in `tests/http/router.test.ts`). `@solobrand/storage`
  must refuse `..` segments, leading `/`, `\` and control characters in keys — never rely on
  the route pattern.

- **T-BR-3**: `csrf()` exempts any well-formed `Authorization: Bearer …`. The combined `auth`
  middleware (sessions sub-front) must then authenticate by the token **only** — never fall
  back to the session cookie when the bearer is invalid. Test is `it.todo` in
  `tests/http/csrf.test.ts` until the middleware lands.
- **T-AU-2**: `AccountService.register` returns `conflict` for a taken e-mail (by design);
  the `/auth/register` route must answer it exactly like a success. `it.todo` until the
  auth routes land.
- **T-AU-12**: accounts normalize e-mail (tested). A *generated* `unique:users,email` rule
  on raw input would not — the generator must normalize first.
