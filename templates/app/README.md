# {{app_title}}

A [SoloBrand](https://github.com/innoboxrr/solobrand-framework) app: one Cloudflare Worker,
its static frontend, one D1 database and one R2 bucket. Authentication comes done.

```bash
npm install
npm run dev        # sb dev: builds web/, then Worker + local D1, on http://localhost:8787
npm test           # sb test
```

## Where things are (if you know Laravel, you know this)

| Here | Laravel | What |
|---|---|---|
| `app.json` | — | **The source of truth.** Models, fields, actions, policies, auth. |
| `bootstrap/app.ts` | `bootstrap/app.php` | The application and its service providers |
| `config/*.ts` | `config/*.php` | Validated at boot (`app`, `auth`, `cors`, `database`) |
| `app/kernel.ts` | `app/Http/Kernel.php` | Global and named middleware, routes |
| `app/providers/` | `app/Providers/` | `AppServiceProvider` is yours |
| `app/routes/api.ts` | `routes/api.php` | Routes you write by hand |
| `app/routes/<model>.ts` | — | Routes `sb generate` writes from app.json |
| `app/http/requests/` | `app/Http/Requests/` | FormRequests: `rules`, `authorize`, `handle` |
| `app/http/middleware/` | `app/Http/Middleware/` | Your middleware |
| `app/models/`, `app/policies/` | `app/Models/`, `app/Policies/` | Generated, with huecos |
| `database/migrations/` | `database/migrations/` | The auth tables come from `@solobrand/auth` |
| `lang/{es,en}.json` | `lang/` | Every text a person reads |
| `tests/` | `tests/` | Real kernel, fresh D1 per test |
| `web/` | `resources/js` | Vite + React + Tailwind, `@solobrand/react` |
| `src/worker.ts` | `public/index.php` | The Worker entry; nothing to write |

## How you work

1. Describe the app in `app.json` (a model, its fields, who may do what).
2. `npx sb generate` writes the migration, model, FormRequests, policy, routes, tests and the
   React module. Your logic goes **inside the huecos** it leaves:

   ```ts
   // @hueco store.handle
   ...your code...
   // @fin-hueco
   ```
3. `npx sb verify && npx sb guard` before you commit: nothing stale, nothing edited outside a hueco.
4. Push to main: SoloBrand deploys it once its checks pass (or deploy from the Studio).

Change `app.json` and regenerate; your huecos are kept. Files that are only yours (providers,
`app/routes/api.ts`, `config/`, `web/src/App.tsx`) are never overwritten.

## Commands

`sb dev` · `sb test` · `sb generate` · `sb verify` · `sb guard` · `sb audit` · `sb migrate` ·
`sb make:request|model|policy|migration|provider|middleware|test <Name>` · `sb build` ·
`sb outdated` · `sb upgrade` · `sb doctor`

## Secrets

Locally in `.dev.vars` (see `.dev.vars.example`, never commit it). On SoloBrand, in the app's
settings. `APP_KEY` signs file URLs: 32 random bytes in base64url (`sb new` / `sb dev` write one;
by hand: `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`).
The example's `CHANGE_ME`, a sentence or a short key is refused at the first file operation.
