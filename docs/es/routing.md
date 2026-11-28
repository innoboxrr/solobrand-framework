---
title: Rutas
outline: deep
---

# Rutas

Las rutas de una app SoloBrand viven en `app/routes/`. Igual que en Laravel, una ruta une un
verbo HTTP y un patrón de ruta con una **acción**; la diferencia es que la acción normal no es
un método de controlador sino una clase [`FormRequest`](./validation), que valida, autoriza y
maneja la petición en un solo lugar. Para cosas pequeñas también puedes usar una función.

| Aquí | Laravel |
|---|---|
| `app/routes/api.ts` (tuyo, a mano) | `routes/api.php` |
| `app/routes/<modelo>.ts` (lo escribe `sb generate`) | — |
| `app/kernel.ts` | `app/Http/Kernel.php` |

## Rutas básicas

El router (`Router` de `@solobrand/http`) te llega dentro de la función `routes` del kernel.
Cada verbo tiene su método y recibe una ruta y una acción:

```ts
// app/routes/api.ts
import { respond, type Router } from '@solobrand/http';
import { StoreInvoiceRequest } from '../http/requests/StoreInvoiceRequest.js';

export function apiRoutes(router: Router): void {
  router.get('/api/health', () => respond({ status: 'ok' })).name('api.health');
  router.post('/api/invoices', StoreInvoiceRequest).name('api.invoices.store');
}
```

Los métodos disponibles son `get`, `post`, `put`, `patch` y `delete`. Todos devuelven una
`RouteDefinition`, en la que encadenas `.name()`, `.middleware()` y `.throttle()`.

Una acción (`Action`) puede ser:

- **Una clase `FormRequest`** — el caso normal. El kernel la instancia en cada petición y corre
  `authorize` → `rules` → `handle`. Ver [FormRequests y validación](./validation).
- **Un handler** `(ctx: HttpContext) => Response | Promise<Response>`. Si devuelve algo que no
  es un `Response`, el kernel lo envuelve en `{ data }` con estado 200.

```ts
router.get('/api/time', (ctx) => respond({ now: ctx.app.clock.now().toISOString() }));
```

::: warning Un handler no valida ni autoriza
Un handler suelto no tiene `authorize()`: sólo lo protege el middleware que le pongas. Para
cualquier cosa que lea datos del usuario o escriba, usa una `FormRequest` (cerrada por
defecto).
:::

### Rutas de recurso

`resource` registra las cinco rutas REST de una vez, como `Route::apiResource`:

```ts
router.resource('invoices', {
  index: IndexInvoiceRequest,
  show: ShowInvoiceRequest,
  store: StoreInvoiceRequest,
  update: UpdateInvoiceRequest,
  destroy: DestroyInvoiceRequest,
});
```

| Verbo | Ruta | Acción | Nombre |
|---|---|---|---|
| `GET` | `/invoices` | `index` | `invoices.index` |
| `POST` | `/invoices` | `store` | `invoices.store` |
| `GET` | `/invoices/:id` | `show` | `invoices.show` |
| `PUT` / `PATCH` | `/invoices/:id` | `update` | `invoices.update` |
| `DELETE` | `/invoices/:id` | `destroy` | `invoices.destroy` |

Sólo se registran las acciones que pasas (el mapa es `Partial`).

### Rutas con nombre y URLs

`.name('x')` da un nombre a la ruta; `router.url(nombre, params)` construye la URL a partir de
él. Comprueba las restricciones de los parámetros y los parámetros que sobran se van a la
query string:

```ts
router.get('/invoices/:id(\\d+)/pdf', InvoicePdfRequest).name('invoices.pdf');

router.url('invoices.pdf', { id: 42 });             // "/invoices/42/pdf"
router.url('invoices.pdf', { id: 42, dl: 1 });      // "/invoices/42/pdf?dl=1"
```

Un nombre repetido (o dos rutas iguales) es un error de configuración: el kernel no arranca y
toda petición responde 500 con el error en el log. Nada queda enrutado a medias.

### HEAD, OPTIONS y 405

- `HEAD` corre la ruta `GET` y devuelve la respuesta sin cuerpo.
- `OPTIONS` responde `204` con la cabecera `Allow` (los *preflight* de CORS los contesta antes
  el middleware `cors`, ver [Seguridad](./security#cors)).
- Una ruta que existe con otro verbo responde `405` con `Allow`; una que no existe, `404`.
- Los verbos que no están en `Method` nunca se enrutan.

## Parámetros

Un segmento `:nombre` captura un segmento de la ruta (decodificado de URI) y lo pone en
`ctx.params`:

```ts
router.get('/users/:user/posts/:post', (ctx) =>
  respond({ user: ctx.params.user, post: ctx.params.post }),
);
```

### Restricciones

Pon una expresión regular entre paréntesis después del nombre: `:id(\d+)`. La restricción se
ancla **completa**, así que `:id(\d+)` nunca acepta `12abc`. En un string de TypeScript
recuerda escapar la barra invertida:

```ts
router.get('/invoices/:id(\\d+)', ShowInvoiceRequest);
router.get('/invoices/:slug([a-z0-9-]+)', ShowBySlugRequest);
```

### Qué ruta gana

No importa el orden en que registres las rutas: **la estática gana a la restringida, y la
restringida a la libre**. `/invoices/export` siempre gana a `/invoices/:id`. La barra final se
ignora (`/invoices/` es `/invoices`).

::: tip Los parámetros son texto
`ctx.params` es `Record<string, string>`. Si necesitas un número, valídalo: en una
`FormRequest` los parámetros no entran en `input`, así que conviértelos tú
(`Number(ctx.params.id)`) después de restringirlos con `(\\d+)`.
:::

## Grupos y prefijos

`group` comparte opciones con un bloque de rutas. Las opciones se **apilan** si anidas grupos:

```ts
router.group({ prefix: '/api', middleware: ['auth'], name: 'api.' }, (api) => {
  api.resource('invoices', { index: IndexInvoiceRequest, store: StoreInvoiceRequest });
  // → GET /api/invoices, nombre "api.invoices.index", con el middleware "auth"

  api.group({ prefix: '/admin', middleware: ['verified'], name: 'admin.' }, (admin) => {
    admin.get('/stats', StatsRequest).name('stats');
    // → GET /api/admin/stats, nombre "api.admin.stats", middleware auth + verified
  });
});
```

| Opción | Qué hace |
|---|---|
| `prefix` | Se antepone a cada ruta del grupo |
| `middleware` | Nombres de middleware que corren antes que los de la ruta |
| `name` | Prefijo para los nombres de las rutas del grupo |

## Middleware

Un middleware es una función `(ctx, next) => Promise<Response>`, como en Laravel: hace algo
antes, llama a `next()` (como mucho una vez) y puede tocar la respuesta después.

```ts
// app/http/middleware/timing.ts
import type { Middleware } from '@solobrand/http';

export const timing: Middleware = async (ctx, next) => {
  const started = Date.now();
  const response = await next();
  response.headers.set('Server-Timing', `app;dur=${Date.now() - started}`);
  return response;
};
```

`sb make:middleware Nombre` escribe uno nuevo en `app/http/middleware/`.

### El orden: global → grupo → ruta

El kernel ejecuta el middleware en capas de cebolla:

1. **Global** (`KernelOptions.global`): corre en *todas* las peticiones, **alrededor** del
   enrutado, así que también decora los 404, 405 y 500 (por ejemplo, con las cabeceras de
   seguridad).
2. **De grupo**, de fuera hacia dentro.
3. **De ruta** (`.middleware(...)`).

Lo que lance una capa interna vuelve desde `next()` ya convertido en respuesta de error, así
que el middleware de fuera puede decorarla.

```ts
router.post('/api/invoices/:id(\\d+)/send', SendInvoiceRequest)
  .middleware('auth', 'verified', 'json-only')
  .name('api.invoices.send');
```

### Límites por ruta: `throttle`

`.throttle('nombre')` aplica un limitador con nombre a una ruta. Los limitadores se declaran en
el kernel (`limiters`) y los ejecuta el middleware llamado `throttle`:

```ts
import { createKernel, throttle, D1RateLimitStore } from '@solobrand/http';

createKernel({
  app,
  middleware: { throttle: throttle(new D1RateLimitStore(env.DB)) },
  limiters: { login: { max: 5, perSeconds: 60 } },
  routes: (r) => {
    r.post('/login', LoginRequest).throttle('login');
  },
});
```

Una ruta con `.throttle()` y sin middleware `throttle` registrado es un error de arranque
(se niega a servir sin límite). Detalles y cabeceras en [Seguridad](./security#limites-de-cuerpo-y-de-peticiones).

## Middleware con nombre

Igual que los `$middlewareAliases` de Laravel, las rutas se refieren al middleware **por
nombre**. Los tuyos van en `app/http/middleware/index.ts`:

```ts
// app/http/middleware/index.ts
import type { Middleware } from '@solobrand/http';
import { jsonOnly } from './jsonOnly.js';
import { timing } from './timing.js';

export const appMiddleware: Readonly<Record<string, Middleware>> = {
  'json-only': jsonOnly,
  timing,
};
```

`app/kernel.ts` los junta con los del framework y los pasa a `createKernel({ middleware, global })`.

### Los que ya vienen

| Nombre | De | Qué hace |
|---|---|---|
| `secure-headers` | `@solobrand/http` | Cabeceras de seguridad (global) |
| `cors` | `@solobrand/http` | Sólo si configuras orígenes (global) |
| `auth.cookies`, `auth.csrf` | `@solobrand/auth` | Lee la cookie de sesión y comprueba CSRF (global) |
| `auth` | `@solobrand/auth` | Exige un usuario (sesión o token) |
| `auth:session`, `auth:token` | `@solobrand/auth` | Exige ese guard en concreto |
| `verified` | `@solobrand/auth` | Exige correo verificado |
| `guest` | `@solobrand/auth` | Sólo sin sesión (registro, login) |
| `scope:<alcance>` | `@solobrand/auth` | Un token debe traer ese alcance (`scope:invoices:write`) |
| `json-only` | plantilla | Ejemplo: rechaza escrituras que no son JSON (415) |

Ver [Autenticación](./auth/) y [Tokens de API](./auth/tokens) para los de `auth`.

### Middleware que aportan los proveedores

Un proveedor de servicios puede aportar rutas y middleware sin que la app los cablee, a través
del `KernelRegistry` (así lo hace `@solobrand/auth`):

```ts
import type { Application, ServiceProvider } from '@solobrand/core';
import { kernelRegistry } from '@solobrand/http';

export const BillingProvider: ServiceProvider = {
  name: 'billing',
  register(app: Application) {
    const k = kernelRegistry(app);
    k.middleware('billing.active', billingActive);
    k.middlewareFactory('plan', (plan) => requirePlan(plan));   // → "plan:pro"
    k.limiter('billing', { max: 30, perSeconds: 60 });
    k.routes((router) => router.post('/billing/webhook', BillingWebhookRequest));
  },
};
```

| Método | Qué registra |
|---|---|
| `routes(fn)` | Rutas que se añaden después de las de la app |
| `middleware(nombre, mw)` | Un middleware con nombre |
| `middlewareFactory(prefijo, arg => mw)` | Middleware parametrizado: `prefijo:<arg>` (se construye una vez por nombre) |
| `global(nombre)` | Lo añade al final de los globales (si la app ya lo lista, gana la posición de la app) |
| `limiter(nombre, límite)` | Un limitador para `.throttle()` |

::: warning Nadie pisa a nadie
Un nombre registrado dos veces (por el registro y por `KernelOptions`) se rechaza, nunca se
sobrescribe: un proveedor no puede reemplazar el middleware de tu app. Un middleware, limitador
o prefijo desconocido es un error de arranque. El registro se sella cuando el kernel lo lee.
:::
