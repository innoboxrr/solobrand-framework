# Golden test (F5)

The whole framework, end to end, the way a user meets it: the app template, the local
`@solobrand/*` packages, `sb generate` on a real spec ([`reservas.app.json`](./reservas.app.json):
services and bookings, owner policies, public actions, scopes, CRM events, soft deletes, and
rooms with a `unique` code and a foreign key to a site checked by `exists`), then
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
| `generate` | `app.json` ← the spec, `sb generate`; copies [`e2e/`](./e2e) into the app's `tests/` | link |
| `verify` | `sb verify`, `sb guard`, `sb audit` on fresh output: zero findings | generate |
| `typecheck` · `test` | after generating: `tsc`, then the template's tests + **the golden scenario** ([`e2e/golden.e2e.test.ts`](./e2e/golden.e2e.test.ts)) | generate |
| `test:generated` | the tests the generator writes (they use `actingAs()`) | typecheck |
| `web` | `tsc -p web` after generating | generate |

The golden scenario uses real HTTP only (no test hooks): Ana signs up, logs in, creates a service
and a booking, reads and lists them; Beto, in another browser with his own account, gets 404 on
show/update/delete, an empty list, and 422 booking on Ana's service; Ana's booking is untouched;
guests get 401; services are public to read but only the owner changes them (404 for others);
a room code already taken (by anyone) and a site that does not exist are 422 field errors, never 500.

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

- Storage: `bootstrap/app.ts` registers `storageProvider({ binding: files })` (R2 + APP_KEY);
  `DatabaseServiceProvider` binds D1 and, next to it, the validation lookup
  (`validationLookupToken` → `databaseLookup(db)`) that `unique` / `exists` count rows with (AUD-33).
- `web/src/i18n.ts` merges `modules/messages.ts` (generated catalogs) under `lang/*.json` (app keys win).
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

## Open items on other fronts (2026-11-28, third pass)

Nothing blocks the golden any more. Two items remain, each owned elsewhere:

| Item | Owner | Exact state |
|---|---|---|
| Tailwind v4 (integrator item 1) | **F5 cli** (`packages/cli/package.json` devDependencies) | **ready, not applied.** The repo resolves `tailwindcss` 3.4.19 (a devDependency of `@solobrand/cli`) and has no `@tailwindcss/vite`; with the template on v4, `packages/cli/src/bundle/template.test.ts` fails (`BundleError: cli.build.web_failed`). My edit of the CLI's devDependencies was refused (another front's package), so pushing v4 would turn `npm test` red. Apply together: `npm install -w @solobrand/cli -D tailwindcss@^4.1.0 @tailwindcss/vite@^4.1.0` and `git apply golden/patches/tailwind-v4.patch` (template on `@tailwindcss/vite` + `@import 'tailwindcss'` + the kit's `theme.css`/`kit.css`/`tailwind.css`, `data-theme` light/dark, kit token classes; drops `postcss.config.js`/`tailwind.config.ts`). Verified by hand with v4 in a scratch dir: `vite build web` → 27.6 kB CSS with `.bg-bg`, `.text-fg-muted`, `.bg-primary-soft`, `dark` via `data-theme`. Golden's `web:build` builds whichever version the template uses (BLOCKED with this owner if the template is on v4 and the deps are missing). |
| `{scope}` not interpolated | **F3 auth** / **F1 validation** | a token request with an undeclared scope answers `El permiso «{scope}» no está declarado en la configuración.` (param left in the message) |

Fixed in the template during these passes: `tests/support.ts` exports what the generated tests
import (`signIn`, `tokenFor`, `createUser` by real registration, `PASSWORD`); `config/auth.ts`
reads `auth.api_tokens.scopes` and `auth.verify_email` from `app.json`; generated files are
byte-identical to the generator's zero-model output; storage is `storageProvider()` wrapped by
the template's random-bytes APP_KEY rule (`app/providers/StorageServiceProvider.ts`) — storage's own
check lets `your-app-key-goes-here-your-app-key-goes-here` through, the template refuses it;
`t` reads the module catalogs; `sb build` from the app root built web without utilities (Tailwind 3
looked for its config in the cwd) — the PostCSS config now names it and `content` is relative.

## Status — TERMINADO 2026-11-28

`npm run golden` exits 0 end to end on `main` with **no BLOCKED steps**: build → template → link →
`typecheck:new` → `test:new` (22) → `web:new` → `sb generate` (47 files, no fallback) →
`sb verify`/`guard`/`audit` (no findings) → `typecheck` → `test` (25: template + the golden
scenario) → `test:generated` (14: the generator's tests, real sign-in, API tokens with scopes) →
`web` (generated React modules against the kit) → `web:build` (`vite build web` as `sb build` does,
utilities present). `tsc`, `npm test` (2025) and `npm run coverage` (99.2 % lines, 93.8 % branches)
green at push. Open, owned elsewhere: Tailwind v4 (ready patch, needs the CLI's devDependencies)
and an un-interpolated `{scope}` message (table above).

**Implemented**
- `templates/app`: `app.json` (auth on, no models), `src/worker.ts`, `bootstrap/app.ts`
  (providers: Database, storage, `authProvider()`, Auth, App), `config/{app,auth,cors,database}.ts`
  (zod, validated at boot; `auth` follows app.json), `app/kernel.ts` (auth via KernelRegistry),
  `app/providers/StorageServiceProvider.ts` + `app/support/appKey.ts` (SEC-012), routes,
  middleware, policies, services, `database/` (`allMigrations`), `lang/{es,en}.json`, `web/` (Vite +
  React + `@solobrand/react`, account routes, dashboard placeholder, modules hook, `t` over app +
  module catalogs, light/dark, `_headers` with a strict CSP; builds from the app root), generated
  files byte-identical to the generator's zero-model output, `tests/` (support with the generator's
  helpers, auth smoke, config, APP_KEY, lang), `wrangler.jsonc`, manifest, `package.json`,
  `.gitignore`, `.dev.vars.example` (`CHANGE_ME`), README, `AGENTS.md` / `CLAUDE.md`.
- `golden/run.mjs` (PASS/FAIL/BLOCKED per step, blame per package/front, JSON report),
  `golden/e2e/golden.e2e.test.ts`, `golden/reservas.app.json`, `golden/patches/tailwind-v4.patch`,
  root `npm run golden`.

**Tested** — green: guests 401, session isolation, no enumeration on forgot-password, 419 on a
forged CSRF token, 422 on a short password, secure headers, no CORS by default, config refusals,
APP_KEY refusals (SEC-012 and its verify cases), the golden scenario (another user's record 404 on
show/update/delete, list scoped to its owner, 422 on a foreign `servicio_id`, public read /
owner-only write) and the 14 generated tests (owner policies, scopes on real API tokens, `user_id`
from the session).

**Left**: the two open items above (other fronts).
