---
title: Directory structure
outline: deep
---

# Directory structure

A new app follows Laravel's layout closely: if you know where something lives in a Laravel
project, you know where it lives here. Some files are **generated** from `app.json` and
regenerated every time you run `sb generate`; others are **yours** and are never overwritten.

## The tree

```text
my-app/
├── app.json                  the source of truth: models, fields, actions, policies, auth
├── app/
│   ├── kernel.ts             global and named middleware, routes      (Http/Kernel.php)
│   ├── providers/            AppServiceProvider and friends           (app/Providers)
│   ├── routes/
│   │   ├── api.ts            routes you write by hand                 (routes/api.php)
│   │   ├── index.ts          registers the generated routes
│   │   └── <model>.ts        generated from app.json
│   ├── http/
│   │   ├── requests/         FormRequests: rules, authorize, handle   (app/Http/Requests)
│   │   ├── middleware/       your middleware                          (app/Http/Middleware)
│   │   └── support.ts        helpers the generated requests share
│   ├── models/               generated, with huecos                   (app/Models)
│   ├── policies/             generated, with huecos                   (app/Policies)
│   └── services/             your own services
├── bootstrap/app.ts          the application and its providers        (bootstrap/app.php)
├── config/                   app, auth, cors, database; validated at boot (config/*.php)
├── database/
│   ├── index.ts              allMigrations: the auth tables, then yours
│   ├── migrations/           generated and hand-written migrations    (database/migrations)
│   └── factories/            generated test factories
├── lang/{es,en}.json         every text a person reads                (lang/)
├── src/worker.ts             the Worker entry; nothing to write       (public/index.php)
├── tests/                    real kernel, fresh D1 per test           (tests/)
├── web/                      Vite + React + Tailwind, @solobrand/react (resources/js)
├── .solobrand/               the manifest; build output
├── wrangler.jsonc            local bindings and vars
└── .dev.vars.example         local secrets template (copy to .dev.vars)
```

Files that are only yours, and that `sb generate` never touches: `app/providers/*`,
`app/routes/api.ts`, `app/http/middleware/*`, `config/*`, `bootstrap/app.ts`, `lang/*` and
`web/src/App.tsx`. A few files, such as `tests/support.ts`, are written **once** by the
generator and belong to you from then on.

## `app.json`

`app.json` describes the app: its name, locales, how authentication behaves and every model
with its fields, relations, actions and policy. The generator reads it and nothing else.

```json
{
  "$schema": "https://solobrand.dev/schema/app.json",
  "app": "my-app",
  "framework": "^0.1.0",
  "locales": ["es", "en"],
  "auth": {
    "sessions": true,
    "api_tokens": false,
    "verify_email": false,
    "registration": "open"
  },
  "models": {}
}
```

Change it and regenerate; your huecos are kept. The full format is in
[The generator and app.json](./generator).

## `src/`

`src/` holds only the Worker entry, `src/worker.ts`. Like Laravel's `public/index.php`, it hands
each request to the HTTP kernel and nothing more:

```ts
import type { Kernel } from '@solobrand/http';
import { kernel } from '../app/kernel.js';

type Env = Readonly<Record<string, unknown>>;

// One kernel per isolate (and per env object): the app boots once, not per request.
let cached: { env: Env; kernel: Kernel } | null = null;

function kernelFor(env: Env): Kernel {
  if (cached === null || cached.env !== env) cached = { env, kernel: kernel(env) };
  return cached.kernel;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return kernelFor(env).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
```

Your application code lives in `app/`, `bootstrap/`, `config/` and `database/`. See
[Request lifecycle](./lifecycle) for what happens after `fetch`.

## `migrations/`

Migrations live in `database/migrations/`, one file per migration, named by date so they sort:
`2026_01_01_100002_create_reservas.ts`. `database/migrations/index.ts` lists the app's own
migrations, and `database/index.ts` puts the auth tables first:

```ts
import { authMigrations } from '@solobrand/auth';
import type { Migration } from '@solobrand/db';
import { migrations } from './migrations/index.js';

export const allMigrations: readonly Migration[] = [...authMigrations, ...migrations];
```

`sb migrate`, `sb build` and the tests all read `allMigrations`. The auth tables (`users`,
`sessions`, `api_tokens`, …) come from `@solobrand/auth`; the generator never writes them. See
[Migrations](./database/migrations).

## `.solobrand/`

The framework's own working directory:

| Path | What | Git-ignored by the template? |
|---|---|---|
| `.solobrand/manifest.json` | What the generator wrote: each file's hash with huecos emptied, its kind, its huecos, and the hash of `app.json` | No — `sb guard` needs it |
| `.solobrand/orphans/` | Hueco code the generator could no longer place (a renamed hueco, a removed model); never lost | No |
| `.solobrand/build/` | The deploy bundle `sb build` writes | Yes |
| `.solobrand/codemods.json` | Codemods already applied by `sb upgrade` | No |

`sb guard` compares the files on disk with the manifest. See
[The generator and app.json](./generator#the-manifest).

## Huecos

A *hueco* is a marked block inside a generated file where your code goes. The generated
FormRequests leave three per action — `<action>.before`, `<action>.handle` (preloaded with the
default implementation) and `<action>.after`:

```ts
// @hueco store.before
// @fin-hueco
// @hueco store.handle
const at = now(ctx);
const id = await Reserva.query<ReservaAttrs>(db).insert({ ...data, user_id: userOf(ctx).id, created_at: at, updated_at: at });
// ...
// @fin-hueco
// @hueco store.after
// @fin-hueco
```

Inside a hueco you write whatever you need; outside it, the file belongs to the generator.
Regenerating puts every hueco back by name, and `sb guard` refuses edits outside them. A
hand-written route, request or policy file in `app/routes`, `app/http/requests` or
`app/policies` that is not in the manifest must carry a `// @a-mano` mark, or `sb audit`
reports it. See [The generator and app.json](./generator#huecos).
