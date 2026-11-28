---
title: Estructura de una app
outline: deep
---

# Estructura de una app

Una app de SoloBrand tiene la forma de una app de Laravel. Si sabes dónde va algo en Laravel,
sabes dónde va aquí. Esta página recorre la estructura que deja `sb new`.

## El árbol

```text
mi-app/
├── app.json                 La fuente de verdad: modelos, campos, acciones, políticas, auth
├── app/
│   ├── kernel.ts            Middleware global y con nombre, rutas
│   ├── providers/           AppServiceProvider (tuyo), AuthServiceProvider, DatabaseServiceProvider
│   ├── routes/
│   │   ├── api.ts           Rutas escritas a mano
│   │   ├── index.ts         Registra las rutas generadas
│   │   └── <modelo>.ts      Rutas que escribe sb generate
│   ├── http/
│   │   ├── requests/        FormRequests: rules, authorize, handle
│   │   └── middleware/      Tu middleware
│   ├── models/              Modelos generados, con huecos
│   ├── policies/            Políticas generadas, con huecos
│   └── services/            Tus servicios
├── bootstrap/app.ts         La aplicación y sus proveedores
├── config/                  app, auth, cors, database — validados al arrancar
├── database/
│   ├── index.ts             allMigrations: las de auth primero, luego las tuyas
│   └── migrations/          Las migraciones de la app
├── lang/{es,en}.json        Todo texto que lee una persona
├── src/worker.ts            La entrada del Worker; nada que escribir
├── tests/                   Kernel real, D1 nueva por prueba
├── web/                     Vite + React + Tailwind, @solobrand/react
├── .solobrand/              Manifiesto del generador, huérfanos, paquete de despliegue
├── wrangler.jsonc           Bindings locales (DB, FILES, ASSETS) y variables
└── .dev.vars                Secretos locales (no se commitea)
```

La equivalencia con Laravel:

| Aquí | Laravel | Qué |
|---|---|---|
| `app.json` | — | **La fuente de verdad.** Modelos, campos, acciones, políticas, auth |
| `bootstrap/app.ts` | `bootstrap/app.php` | La aplicación y sus proveedores |
| `config/*.ts` | `config/*.php` | Validados al arrancar (`app`, `auth`, `cors`, `database`) |
| `app/kernel.ts` | `app/Http/Kernel.php` | Middleware global y con nombre, rutas |
| `app/providers/` | `app/Providers/` | `AppServiceProvider` es tuyo |
| `app/routes/api.ts` | `routes/api.php` | Rutas que escribes a mano |
| `app/http/requests/` | `app/Http/Requests/` | FormRequests |
| `app/models/`, `app/policies/` | `app/Models/`, `app/Policies/` | Generados, con huecos |
| `database/migrations/` | `database/migrations/` | Las tablas de auth vienen de `@solobrand/auth` |
| `lang/{es,en}.json` | `lang/` | Traducciones |
| `web/` | `resources/js` | El frontend |
| `src/worker.ts` | `public/index.php` | La entrada |

## `app.json`

`app.json` describe la app: su nombre, la versión del framework, los idiomas, cómo funciona
la autenticación y los modelos. Recién creada se ve así:

```json
{
  "$schema": "https://solobrand.dev/schema/app.json",
  "app": "mi-app",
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

Cuando cambias `app.json`, corres `npx sb generate` y el generador reescribe las piezas que
salen de él, conservando tu código. Todos los campos están en
[El generador y app.json](./generator).

## `src/`

`src/worker.ts` es la entrada del Worker, como `public/index.php` en Laravel: sólo entrega la
petición al kernel HTTP. Construye el kernel **una vez por isolate**, así que la app arranca
una vez y no en cada petición.

```ts
import type { Kernel } from '@solobrand/http';
import { kernel } from '../app/kernel.js';

type Env = Readonly<Record<string, unknown>>;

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

No escribes nada aquí. Tu código va en `app/`, `config/` y `web/`.

## Migraciones (`database/migrations/`)

Las migraciones viven en `database/migrations/` y se juntan en `database/index.ts`:

```ts
import { authMigrations } from '@solobrand/auth';
import type { Migration } from '@solobrand/db';
import { migrations } from './migrations/index.js';

export const allMigrations: readonly Migration[] = [...authMigrations, ...migrations];
```

Las tablas de autenticación (`users`, `sessions`, `api_tokens`, …) vienen de `@solobrand/auth`
y siempre van primero. Las tuyas las escribe `sb generate` desde `app.json` o las añades con
`sb make:migration`. `sb migrate`, `sb build` y las pruebas leen esta lista. Ver
[Migraciones](./database/migrations).

## `.solobrand/`

La carpeta del framework. No la edites a mano.

| Ruta | Qué | ¿Se commitea? |
|---|---|---|
| `.solobrand/manifest.json` | El manifiesto del generador: hash de cada archivo generado (con los huecos vacíos), los huecos que tiene, el hash de `app.json` y la versión del generador | Sí |
| `.solobrand/orphans/` | Código de huecos que ya no existen; nunca se pierde | Sí |
| `.solobrand/migrations/` | El SQL de las migraciones para la D1 local de `wrangler` | Sí |
| `.solobrand/build/` | El paquete de despliegue que escribe `sb build` | No |

## Huecos

Un **hueco** es un bloque de un archivo generado donde va tu lógica. El generador lo marca con
un comentario de apertura y uno de cierre:

```ts
// @hueco store.handle
const reserva = await Reserva.create(db, input);
await notificarAlNegocio(reserva);
return reserva;
// @fin-hueco
```

Las reglas son simples:

- **Todo lo que escribes dentro de un hueco se conserva** cuando regeneras, por nombre.
- **Todo lo de fuera es del generador.** Si lo editas, `sb guard` lo detecta y te dice la línea.
- Si un hueco desaparece porque cambiaste `app.json`, su código se guarda en
  `.solobrand/orphans/<ruta>/<hueco>.txt` y se reporta. Nunca se borra.
- Los archivos que son sólo tuyos (los proveedores, `app/routes/api.ts`, `config/`,
  `web/src/App.tsx`) nunca se sobrescriben. Un archivo escrito a mano en `app/routes`,
  `app/http/requests` o `app/policies` lleva el comentario `// @a-mano` para que `sb audit`
  sepa que es tuyo.

```bash
npx sb verify && npx sb guard   # antes de cada commit: nada viejo, nada editado fuera de un hueco
```

Todo el detalle en [El generador y app.json](./generator).
