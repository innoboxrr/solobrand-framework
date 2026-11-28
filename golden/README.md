# Golden test (F5)

The whole framework, end to end, the way a user meets it: the app template, the local
`@solobrand/*` packages, `sb generate` on a real spec ([`reservas.app.json`](./reservas.app.json):
services and bookings, owner policies, public actions, scopes, CRM events, soft deletes), then
typecheck and the app's own tests.

```bash
npm run golden                          # at the root: builds the packages first
npm --prefix golden run golden:fast     # --skip-build
node golden/run.mjs --keep --only=generate,verify   # keep the temp app to inspect it
```

| Step | What | Needs |
|---|---|---|
| `build` | `npm run build` at the root; every package has `dist/index.js` | |
| `stubs` | INFO: which packages still have `notImplemented()` stubs, and of which front | |
| `template` | copies `templates/app` to a temp dir, fills `{{app_name}}` `{{app_title}}` `{{framework_version}}`, fails on any placeholder left | |
| `link` | `node_modules` → the repo's (workspace links `@solobrand/*` → `packages/*`); lists app deps the repo lacks | template |
| `typecheck:new` · `test:new` | the app exactly as `sb new` leaves it (auth only): `tsc` + its tests | link |
| `web:new` | `tsc -p web` | link |
| `generate` | `app.json` ← the spec, `sb generate` (until `sb` exists: F4's `generateBackend()` directly, marked FALLBACK); copies [`e2e/`](./e2e) into the app's `tests/` | link |
| `verify` | `sb verify`, `sb guard`, `sb audit` on fresh output: zero findings | generate |
| `typecheck` · `test` | after generating: `tsc`, then the template's tests + **the golden scenario** ([`e2e/golden.e2e.test.ts`](./e2e/golden.e2e.test.ts)) | generate |
| `test:generated` | the tests the generator writes (they use `actingAs()`) | typecheck |
| `web` | `tsc -p web` after generating | generate |

The golden scenario uses real HTTP only (no test hooks): Ana signs up, logs in, creates a service
and a booking, reads and lists them; Beto, in another browser with his own account, gets 404 on
show/update/delete, an empty list, and 422 booking on Ana's service; Ana's booking is untouched;
guests get 401; services are public to read but only the owner changes them (404 for others).

Every step prints `PASS`/`FAIL`/`BLOCKED`/`SKIP (needs …)`. **BLOCKED** means the step waits on
a piece another front owns (named in the `waits on:` line); it does not fail the run. A failure prints a **blame** line — the
package or front at fault — and the relevant output:

- a `notImplemented('F2 db')` reached at runtime → `F2 db not implemented yet (@solobrand/db)`;
- `Module '"@solobrand/react"' has no exported member 'LoginPage'` → `@solobrand/react (missing export LoginPage)`;
- a type error in a file listed in the manifest → `@solobrand/generator (generated file)`; in any other app file → `templates/app`;
- a missing third-party module or its types → `missing dependency …`.

A machine-readable report goes to `golden/.out/report.json`. Exit code 0 only if nothing failed.
The temp app is kept on failure (path printed) for inspection.

## For the integrator

- **npm script**: root `npm run golden` → `node golden/run.mjs` (done at the integrator's request).
- **CI**: run `npm run golden` after `npm test`.
- **Web deps**: `web:new`/`web` need the app's frontend deps resolvable from the repo's
  `node_modules`: `react-router-dom`, `@types/react`, `@types/react-dom`, `tailwindcss`,
  `vite` (present), `@vitejs/plugin-react`. Add them as root devDependencies (or to
  `@solobrand/react`'s dev deps) when F6 lands.
- **`sb` contract the golden assumes**: `node packages/cli/dist/bin.js <cmd>` run with `cwd` = the
  app; `generate` reads `./app.json` and writes `.solobrand/manifest.json`; `verify`/`guard`/`audit`
  exit 0 with no findings.

## Template notes (templates/app) — what the other fronts must match

- `app/kernel.ts` exports `kernel(env): Kernel` (what the generator's `tests/support.ts` imports).
  It wires `app/routes/api.ts` (hand-written, `// @a-mano`) and the generated `registerRoutes`;
  global middleware `secure-headers` → `cors` (only when origins are configured). Auth comes from
  the `KernelRegistry`: `authProvider()` mounts `/auth`, its middleware, `scope:*` and the globals
  `auth.cookies` → `auth.csrf` after those.
- Generated files the template ships empty, byte-compatible with the generator's output for zero
  models: `app/routes/index.ts`, `app/policies/index.ts`, `database/migrations/index.ts`,
  `web/src/modules/index.ts`.
- **All migrations** = `database/index.ts` → `allMigrations` (`authMigrations` + the app's).
  `sb migrate`/`sb build` should read that. The template ships its own `tests/support.ts` (a `once`
  file, so the generator skips it) because the generator's version passes only the app's
  migrations, without the auth tables its `createUser` needs — F4 may want to fix that.
- `web/src/modules/types.ts` defines `AppModule` (`name`, `label` key, `routes[]`, `hidden?`); the
  React generator should emit `modules/index.ts` as `export const modules: readonly AppModule[]`.
- The auth mails link to `/auth/reset-password` and `/auth/verify-email` (GET): they are SPA pages,
  excluded from `run_worker_first` in `wrangler.jsonc` and from the Vite dev proxy. `sb build`'s
  `assetsConfig.run_worker_first` should carry the same list.
- `.gitignore` is a dotfile: if the CLI ships the template inside its npm package, npm drops it —
  copy it as `gitignore` and rename on `sb new`.
- Placeholders: `{{app_name}}`, `{{app_title}}`, `{{framework_version}}` (in `package.json`, `app.json`,
  `wrangler.jsonc`, `config/app.ts`, `lang/*.json`, `web/index.html`, the manifest, README).

## Blocked on other fronts (exact errors, 2026-11-28)

| Step | Owner | Exact error |
|---|---|---|
| `test:generated` | **F1 http** (export `readTestPrincipal` from `@solobrand/http`) + **F3 auth provider** (pass it to the guards; `SessionGuard` already accepts `readTestPrincipal`, the token guard too is needed for `via: 'token'`) — CONTRACT-CHANGES «testing: hook de `actingAs()`» | 12 of 14 generated tests: `AssertionError: expected 401 to be 201` (also `… 401 to be 422`, `… 401 to be 403`): `t.actingAs(alice)` sends `X-SoloBrand-Test-Principal`/`-Key` but the provider gives the guards no reader, so every request is anonymous |
| `generate` (runs as FALLBACK) | **F5 cli** (`packages/cli/dist/bin.js` + `sb generate`) + **F4 generator** (`generate()` in `packages/generator/src/index.ts` is `notImplemented('F4 generator')`) | `sb is not built: packages/cli/dist/bin.js is missing`; the golden drives `dist/pieces/backend/index.js` `generateBackend()` meanwhile (backend only: no manifest, no React module) |
| `verify` | **F5 cli** + **F4 generator** | `verify`/`guard`/`audit` are `notImplemented('F4 generator')`; no `sb` bin |
| `web:new`, `web` | **F6 react** | `TS2305: Module '"@solobrand/react"' has no exported member 'AuthProvider'` (also `useAuth`, `RequireAuth`, `LoginPage`, `RegisterPage`, `ForgotPasswordPage`, `ResetPasswordPage`, `VerifyEmailPage`) |
| `web:new`, `web` | **integrator** (root devDependencies) | `TS2307: Cannot find module 'react-router-dom'`; `TS7016: Could not find a declaration file for module 'react'` (`@types/react`, `@types/react-dom`); `tailwindcss` types |
| — (SEC-012 follow-up) | **F5 cli** (`sb new`, `sb dev`) | not built: they must write `.dev.vars` with `APP_KEY=` a fresh key. The template exports `generateAppKey()` from `app/support/appKey.ts` (WebCrypto, 32 bytes base64url); the provider refuses anything `isStrongAppKey` rejects. |

Seams found and fixed in the template: `/auth/me` answers `{ data: { user, via, scopes } }` (smoke
test read `data.email`); everything else (config sections ↔ `authProvider`, `resolveAuthConfig`,
kernel global order, `authMigrations` + app migrations, CSRF via the test client) joined first try.
Note for F6: the React `AuthState.user` must unwrap `data.user` from `/auth/me`.

## Status — TERMINADO 2026-11-28

`npm run golden` (root) exits 0 against the real core, validation, http, db, testing and auth on
`main`: build → template → link → `typecheck:new` → `test:new` (template: auth smoke, config
refusals, APP_KEY, lang parity) → generate (FALLBACK) → `typecheck` of the generated backend →
`test` (template + the golden scenario: sign up, log in, create, someone else gets 404 and an
empty list). `tsc`, `npm test` and `npm run coverage` green at push. Blocked, with owner and exact
error in the table above: `test:generated` (actingAs hook: F1 http export + F3 provider wiring),
`verify` (F5 cli `sb` + F4 checks), `web:new`/`web` (F6 react exports + web deps), and
`sb new`/`sb dev` writing APP_KEY (F5 cli). When `sb generate` exists, `run.mjs` uses it and the
FALLBACK branch is dead code to delete.

**Implemented**
- `templates/app`: `app.json` (auth on, no models), `src/worker.ts`, `bootstrap/app.ts`,
  `config/{app,auth,cors,database}.ts` (zod, validated at boot: https-only URL except localhost,
  exact CORS origins, binding names), `app/kernel.ts` (auth via KernelRegistry, no hand wiring),
  providers (`Database`, `Auth`, `App`), `app/support/appKey.ts` (SEC-012: random-bytes APP_KEY
  only), `app/routes/{api,index}.ts`, `app/http/middleware/` (example `json-only`),
  `app/policies/`, `app/services/`, `database/` (empty + auth from the provider),
  `lang/{es,en}.json`, `web/` (Vite + React + `@solobrand/react`, account routes, dashboard
  placeholder, modules hook, Tailwind light/dark via CSS variables, `_headers` with a strict CSP),
  `tests/` (auth smoke, config, APP_KEY, lang), `wrangler.jsonc` (DB, FILES, ASSETS),
  `.solobrand/manifest.json`, `package.json`, `.gitignore`, `.dev.vars.example` (`CHANGE_ME`,
  refused), README, `AGENTS.md` / `CLAUDE.md`.
- `golden/run.mjs` (PASS/FAIL/BLOCKED per step, blame per package/front, JSON report),
  `golden/e2e/golden.e2e.test.ts`, `golden/reservas.app.json`, root `npm run golden`.

**Tested** — all green: 401 for guests, session isolation between browsers, same answer for
known/unknown e-mail on forgot-password, 419 on a forged CSRF token, 422 on a short password,
secure headers, no CORS by default, config refusals, APP_KEY refusals (placeholder, sentence,
repeated, pattern, short, non-base64; SEC-012 flipped to `it` in `security/tests/template`), and
in the golden scenario: 404 for another user's record on show/update/delete, list scoped to the
owner, 422 for a foreign `servicio_id`, public read / owner-only write.

**Left**: the blocked rows above (other fronts).
