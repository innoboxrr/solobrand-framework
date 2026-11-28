---
title: Ciclo de vida de una petición
outline: deep
---

# Ciclo de vida de una petición

Entender cómo viaja una petición por el framework hace que nada parezca magia. Esta página
sigue una petición desde que llega al Worker hasta que sale la respuesta.

## Visión general

```text
Worker.fetch ─► Kernel.fetch
                 │
                 ├─ 1. arranque (una vez por isolate): register → validar config → boot
                 ├─ 2. construir rutas y middleware (una vez, después del arranque)
                 ├─ 3. contenedor de la petición: app.scope()
                 ├─ 4. middleware global  (secure-headers → cors → auth.cookies → auth.csrf)
                 │      └─ 5. router: 404 / 405 / OPTIONS
                 │             └─ 6. middleware del grupo → de la ruta → throttle
                 │                    └─ 7. acción: FormRequest (authorize → cuerpo → validar → handle)
                 └─ 8. respuesta: { data, message?, errors?, meta? }
```

Cada paso puede terminar la petición con un error; el error siempre sale renderizado como el
mismo sobre JSON, con las cabeceras de seguridad puestas y sin filtrar una traza.

## Punto de entrada

La petición entra por `src/worker.ts`, el equivalente de `public/index.php`. Lo único que hace
es construir el kernel **una vez por isolate** y pasarle la petición:

```ts
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return kernelFor(env).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
```

El kernel lo define `app/kernel.ts` con `createKernel()` de `@solobrand/http`:

```ts
import { createKernel, secureHeaders, type Kernel } from '@solobrand/http';
import { createApp } from '../bootstrap/app.js';

export function kernel(env: Record<string, unknown>): Kernel {
  const app = createApp(env);
  return createKernel({
    app,
    middleware: { 'secure-headers': secureHeaders() },
    global: ['secure-headers'],
    routes: (router) => {
      // tus rutas y las generadas
    },
  });
}
```

`KernelOptions` acepta `app`, `routes`, `middleware` (con nombre), `global` (los nombres que
corren en cada petición, en orden), `limiters` (límites con nombre) y `maxBody` (tamaño máximo
del cuerpo en bytes, 1 MiB por defecto).

## Arranque de los proveedores

En la **primera** petición el kernel llama a `app.boot()`, que hace, en este orden:

1. `register(app)` de **todos** los proveedores (pueden registrar más proveedores);
2. valida **toda** la configuración contra sus esquemas;
3. `boot(app)` de cada proveedor, en orden.

`boot()` es idempotente y seguro ante concurrencia: dos peticiones simultáneas comparten el
mismo arranque. Si el arranque falla (un binding que falta, por ejemplo), esa petición es un
500 registrado y **la siguiente lo reintenta**.

Después del arranque, el kernel construye una sola vez las rutas y el middleware: los de
`KernelOptions` más lo que los proveedores aportaron al `KernelRegistry` (así
`authProvider()` monta `/auth` y los middleware `auth`, `verified`, `guest`, `scope:*`, sin
que los conectes a mano). Un middleware o un límite desconocido, una ruta duplicada o un
nombre con dos dueños es un error de configuración: **cada** petición responde 500 y lo
registra; nada se enruta sin su protección. Ver [Contenedor y proveedores](./container).

## El kernel HTTP

Por cada petición, el kernel:

- rechaza verbos que no conoce (`TRACE`, `CONNECT`, inventados) con 405 y nunca los enruta;
- abre un **contenedor de la petición** con `app.scope()` y registra en él el contexto
  (`httpTokens.context`) y el router (`httpTokens.router`); los singletons de ese contenedor
  mueren con la petición;
- crea el `HttpContext`: `request`, `url`, `method`, `params`, `query`, `app`, `container`,
  `execution` (para `waitUntil`), `user`, `locals`, `body()` y `ip`.

::: tip `ctx.ip`
`ctx.ip` es `CF-Connecting-IP`, la dirección que vio Cloudflare. Nunca se lee
`X-Forwarded-For`, que cualquiera puede inventar.
:::

Luego el router busca la ruta:

| Resultado | Respuesta |
|---|---|
| No hay ruta | 404 `not_found` |
| Hay ruta, pero no con ese método | 405 con cabecera `Allow` |
| `OPTIONS` | 204 con `Allow` (los *preflight* de CORS los contesta antes `cors()`) |
| `HEAD` | Corre el `GET` y quita el cuerpo |

## Middleware

El middleware es una cebolla: cada capa recibe el contexto y `next()`, y puede actuar antes
y después de lo de adentro.

```ts
import type { Middleware } from '@solobrand/http';

export const timing: Middleware = async (ctx, next) => {
  const started = Date.now();
  const response = await next();
  response.headers.set('server-timing', `app;dur=${Date.now() - started}`);
  return response;
};
```

El orden es:

1. **Global**, alrededor del enrutado (así los 404, 405 y 500 también llevan las cabeceras de
   seguridad). En la plantilla: `secure-headers`, `cors` (sólo si configuraste orígenes),
   `auth.cookies` y `auth.csrf`.
2. **Del grupo**, de afuera hacia adentro.
3. **De la ruta**, y su `throttle('nombre')` si lo tiene.

`next()` corre como mucho una vez. Lo que lance una capa interior vuelve desde `next()` **ya
renderizado** como respuesta de error, así que las capas exteriores (como `secureHeaders`)
lo decoran igual. Ver [Rutas](./routing) y [Seguridad](./security).

## La respuesta

La acción de una ruta es un `FormRequest` o un *handler*. Para un `FormRequest`:

1. `authorize(ctx)` debe devolver exactamente `true`; si no, 403. **Por defecto devuelve
   `false`**: una petición que lo olvida queda cerrada, no abierta.
2. Se lee el cuerpo una vez (JSON, urlencoded o multipart), contando bytes contra `maxBody`.
3. Se valida (query + cuerpo) con `rules()`. Sólo los campos con regla pasan, congelados.
   Si algo falla, 422 con `errors`.
4. `handle(ctx, input)` devuelve datos o una `Response`.

`authorize` corre **antes** que la validación: así quien no está autorizado no puede sondear,
por ejemplo, una regla `unique`.

Lo que devuelve `handle` se envuelve en el sobre de SoloBrand con el `status` de la petición
(200 por defecto, 201 para `store`, 204 sin cuerpo). Una `Response` pasa tal cual.

```json
{ "data": { "id": 7, "email": "ana@example.com" } }
```

Un `AppError` se renderiza como `{ data: null, message, errors? }`, con el mensaje y cada error de campo traducidos
según `Accept-Language`. Cualquier otro error es un 500 `errors.internal`: la traza va al log
con `app.logger`, nunca a la respuesta.

```json
{
  "data": null,
  "message": "Los datos no son válidos.",
  "errors": { "email": ["Debe ser un correo electrónico válido."] }
}
```

Ver [Respuestas y errores](./responses) y [FormRequests y validación](./validation).
