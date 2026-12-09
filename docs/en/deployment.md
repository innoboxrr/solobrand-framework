---
title: Deploying to SoloBrand
outline: deep
---

# Deploying to SoloBrand

A SoloBrand app deploys as one unit: one Cloudflare Worker script, its static frontend, one D1 database and one R2 bucket, hosted on SoloBrand's Workers for Platforms. You build the bundle with `sb build`, upload it with `sb deploy`, and SoloBrand provisions the database and bucket, applies pending migrations and publishes the new version.

```bash
npx sb build
npx sb deploy
```

## What a deploy is

`sb build` writes everything SoloBrand needs into `.solobrand/build/`:

| Path | What |
|---|---|
| `bundle.json` | The `DeployBundle` manifest (below) |
| `build-info.json` | `{ fingerprint, builtAt }`: a SHA-256 of the app's sources, used by `sb deploy` to refuse a stale build |
| `modules/*` | The Worker: bundled with esbuild as minified ES modules (`es2022`), dynamic `import()` split into chunks. The main module is `index.js`, first in the list. Source maps go to `.solobrand/sourcemaps/`, outside the bundle: every file in `modules/` is a declared module. |
| `assets/*` | The frontend, built with Vite from `web/` (only when `web/index.html` exists) |

`bundle.json` has exactly this shape, the contract SoloBrand's deployer reads:

```ts
export interface DeployBundle {
  readonly framework: string;     // '@solobrand/core@<installed version>'
  readonly app: string;           // `app` in app.json, else the package name
  readonly main: string;
  readonly modules: readonly { readonly name: string; readonly path: string; readonly type: 'esm' | 'wasm' | 'text' | 'data' }[];
  readonly assets: { readonly dir: string; readonly manifest: Readonly<Record<string, { readonly hash: string; readonly size: number }>> } | null;
  readonly migrations: readonly { readonly name: string; readonly sql: readonly string[] }[];
  readonly assetsConfig?: { readonly not_found_handling?: 'single-page-application' | '404-page' | 'none'; readonly run_worker_first?: readonly string[] };
}
```

- **Assets** are listed path → `{ hash, size }`, where `hash` is the first 32 hex characters of the SHA-256 of the file. Symlinks and odd file names in the output are refused, so nothing outside the build ships.
- **Migrations** come from `database/index.ts` (the template's `allMigrations`), else `database/migrations/index.ts` (`allMigrations`, or `migrations` with the auth migrations from `@solobrand/auth` placed first). They are sorted by name, like the migrator does, and compiled to SQL by running each `up()` on the schema builder; no database is touched. The bundle carries **every** migration; the deployer applies the ones its `_migrations` ledger does not have yet. See [Migrations](./database/migrations).
- **assetsConfig** is `{ not_found_handling: 'single-page-application', run_worker_first }`, where `run_worker_first` is `assets.run_worker_first` from the app's `wrangler.jsonc` (what `sb dev` serves too). It may add routes (`/sitemap.xml`, `/robots.txt`) to `['/api/*', '/auth/*', '!/auth/reset-password', '!/auth/verify-email']` or widen them (`/*` covers `/api/*` and `/auth/*`), but must cover every route and keep both exclusions: the build stops and names what is missing. A route another one already covers is dropped from the bundle, since wrangler 4.169+ rejects redundant ones (`["/*", "/api/*"]`). Without it, the bundle carries that list.

### Limits

`sb build` checks Cloudflare's limits before it writes `bundle.json`: at most 100 000 asset files, 25 MiB per asset, and 64 MiB of code. The build directory is wiped first, so a failed build never leaves a deployable bundle behind.

## `sb deploy`

`sb deploy` uploads the build to SoloBrand:

```bash
SOLOBRAND_API_URL=https://solobrand.app SOLOBRAND_DEPLOY_TOKEN=… npx sb deploy
```

| Variable | What |
|---|---|
| `SOLOBRAND_API_URL` | SoloBrand's API origin. Must be `https:` (plain `http:` only for `localhost`, `127.0.0.1`, `[::1]`) and carry no credentials. |
| `SOLOBRAND_DEPLOY_TOKEN` | The app's deploy token, from the app's settings on SoloBrand. |

It sends `POST ${SOLOBRAND_API_URL}/api/v1/apps/{app}/bundles` with `Authorization: Bearer <token>` and a multipart body — `bundle.json` first, then one part per module and per asset, each named by its path in the build — and prints the `version` and `url` SoloBrand answers with.

It refuses, without sending anything, when:

- the token or the URL is missing, or the URL is not allowed (above);
- there is no build;
- the build is **stale**: the app's sources changed after `sb build`, so what would ship is not what you have;
- `bundle.json` fails the shape check, or one of its paths leaves the build directory.

Redirects are not followed, so the token is never replayed to another host, and the token is redacted from every error message.

### From GitHub Actions

The framework ships a workflow template, `templates/github-actions/solobrand-deploy.yml`. Copy it to `.github/workflows/` in the app's repository, add the secret `SOLOBRAND_DEPLOY_TOKEN` and the variable `SOLOBRAND_API_URL`, and every push to `main` runs verify → test → build → deploy. Pull requests run verify, test and build only, with no secrets exposed:

```yaml
      - name: Verify (generated code untouched outside huecos)
        run: npx sb verify
      - name: Test
        run: npx sb test
      - name: Build
        run: npx sb build
      - name: Deploy to SoloBrand
        if: github.event_name != 'pull_request' && github.ref == 'refs/heads/main'
        env:
          SOLOBRAND_API_URL: ${{ vars.SOLOBRAND_API_URL }}
          SOLOBRAND_DEPLOY_TOKEN: ${{ secrets.SOLOBRAND_DEPLOY_TOKEN }}
        run: npx sb deploy | tee -a "$GITHUB_STEP_SUMMARY"
```

Because `sb deploy` refuses a stale build, the bundle that ships is the one built from that exact commit.

## Environments and secrets

Locally, `wrangler.jsonc` describes the app for `sb dev`: the D1 binding `DB`, the R2 binding `FILES`, the static assets, and non-secret vars:

```json
"vars": {
  "APP_URL": "http://localhost:8787",
  "APP_LOCALE": "es",
  "APP_DEBUG": "true"
}
```

On deploy, SoloBrand creates the app's own D1 database and R2 bucket and binds them under those same names, `DB` and `FILES`. The app's configuration reads them through `config/database.ts`.

**Secrets never go in `wrangler.jsonc`.** Locally they live in `.dev.vars` (copy `.dev.vars.example`, never commit it); on SoloBrand, in the app's settings.

| Secret / var | Used for |
|---|---|
| `APP_KEY` | Signs file URLs. Must be the base64url (or base64) encoding of at least 32 random bytes; the app refuses a weak or placeholder key. The rule (length, alphabet, 16 distinct characters, refused words) lives in `@solobrand/core` and is published as data in `@solobrand/core/app-key-rules.json` (contract `app-key-rules@1`, with vectors): whoever generates a key, SoloBrand included, draws again until `isStrongAppKey` accepts it (P24-172). |
| `APP_URL` | The app's own origin, where links in e-mails point. `https://` except on localhost; validated at boot. |
| `APP_LOCALE`, `APP_DEBUG` | Default locale (`es` or `en`) and debug mode. |
| `CORS_ORIGINS` | Optional, comma-separated exact origins allowed to call the API. Empty by default. |
| `SOLOBRAND_APP_TOKEN`, `SOLOBRAND_SERVICES_URL` | SoloBrand's services (AI, mail…). See [SoloBrand services](./services). Not needed for CRM events. |
| `SOLOBRAND_EVENTS_URL`, `SOLOBRAND_EVENTS_KEY` | CRM events: all they need. See [Events and the SoloBrand CRM](./events-crm). |
| `SENTRY_DSN` | Optional: the agency's Sentry DSN. With it, browser errors (`client.error`) also reach Sentry ([Browser errors](./frontend#browser-errors)). |

Configuration is validated once, at boot: a bad value stops the app naming its path (`app.url`), never halfway through a request. See [Configuration](./configuration).

::: danger
Give every environment its own random `APP_KEY`, and never set `SOLOBRAND_TESTING` or `SOLOBRAND_TEST_KEY` on a deployed app. See [Known pitfalls](./pitfalls).
:::

## Rollback <Badge type="warning" text="under construction" />

There is no rollback command yet: neither the CLI contract nor the `DeployBundle` defines one.

What exists today:

- Every `sb deploy` prints the version SoloBrand created, so you know what is live.
- Redeploying a previous commit (check it out, `sb build`, `sb deploy`) ships that code again. Its migrations are not undone: the deployer only applies migrations its ledger lacks, so database changes are forward-only on deploy.
- To undo a schema change, write a new migration that reverses it. The migrator's `rollback(steps)` exists for local and test databases (`sb migrate --rollback`, being wired into the CLI).

Keep migrations backwards compatible — add columns as nullable, drop them a deploy later — and a code rollback stays safe.
