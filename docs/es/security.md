---
title: Seguridad (CSRF, CORS, cabeceras, límites)
outline: deep
---

# Seguridad: CSRF, CORS, cabeceras y límites

Una app SoloBrand nace **cerrada**: cabeceras de seguridad en cada respuesta, sin CORS,
protección CSRF para las sesiones con cookie, límite de tamaño del cuerpo y FormRequests que
responden 403 si nadie dice lo contrario. Todo vive en `@solobrand/http` como middleware normal,
y cada regla tiene la prueba que la rompería.

Para la autenticación y los permisos, ver [Autenticación](./auth/) y
[Autorización](./authorization).

## Lo que viene por defecto

`app/kernel.ts` de la plantilla monta los middleware globales en este orden:

```ts
const global = ['secure-headers'];
if (corsSettings.origins.length > 0) global.push('cors'); // sólo si configuras orígenes
global.push('auth.cookies', 'auth.csrf');                 // sesión y su comprobación CSRF
```

| Protección | Por defecto | Dónde se cambia |
|---|---|---|
| Cabeceras de seguridad | CSP con *nonce*, HSTS 2 años, `nosniff`, `DENY` en marcos… | `secureHeaders(options)` en `app/kernel.ts` |
| CORS | **Desactivado**: sólo el mismo origen | `config/cors.ts` / `CORS_ORIGINS` |
| CSRF | Activo en métodos que escriben con cookie de sesión | `@solobrand/auth` (`auth.csrf`) |
| Tamaño del cuerpo | 1 MiB (`413`) | `KernelOptions.maxBody` |
| Límite de peticiones | Por ruta, con `.throttle()` | `KernelOptions.limiters` |
| `authorize` | `false` (`403`) | Cada [FormRequest](./validation#autorizar) |
| IP del cliente | `CF-Connecting-IP`, nunca `X-Forwarded-For` | — |
| Secretos en logs | Ocultos (`[REDACTED]`), no se puede desactivar | `createLogger({ redact })` sólo amplía |

El orden importa: las cabeceras de seguridad envuelven todo (también los errores), CORS contesta
los *preflight* antes de que corra nada más, y la comprobación CSRF va después de leer la sesión.

## CSRF

Las peticiones que **escriben** (`POST`, `PUT`, `PATCH`, `DELETE`) y se autentican **con
cookie** necesitan un token CSRF. El middleware `csrf()` hace dos comprobaciones:

1. **Origen** (siempre, en métodos que escriben): `Origin` debe ser el de la app o uno de
   `trustedOrigins`. `Origin: null` se rechaza. `Sec-Fetch-Site: cross-site` o `same-site` se
   rechazan salvo que el origen sea de confianza.
2. **Token** (si la petición trae cookie): la cabecera `X-CSRF-Token` debe ser igual, comparada
   en tiempo constante, al token guardado con la sesión. Sin la cabecera, se lee el campo
   `_token` de un formulario clásico (`urlencoded` o `multipart`), como en Laravel.

Si falla: `AppError('csrf_mismatch')`, **419**.

::: tip Los tokens de API no necesitan CSRF
Una petición con `Authorization: Bearer …` está exenta: no la manda el navegador por su cuenta.
Por eso, cuando viene un Bearer, el guard de `@solobrand/auth` autentica **sólo** por el token,
nunca por una cookie de la misma petición.
:::

### En tu frontend

La SPA pide el token a la ruta de auth (`/auth/csrf`) y lo devuelve en cada escritura. El kit de
[`@solobrand/react`](./frontend) lo hace por ti; a mano sería:

```ts
const { data } = await fetch('/auth/csrf', { credentials: 'same-origin' }).then((r) => r.json());

await fetch('/api/invoices', {
  method: 'POST',
  credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': data.csrfToken },
  body: JSON.stringify({ total: 1999 }),
});
```

En un formulario HTML clásico:

```html
<form method="post" action="/api/invoices">
  <input type="hidden" name="_token" value="…" />
</form>
```

### Usar `csrf()` directamente

`@solobrand/auth` ya lo monta como `auth.csrf`. Si construyes tu propio kernel:

```ts
import { csrf, generateCsrfToken, type CsrfTokenSource } from '@solobrand/http';

const tokens: CsrfTokenSource = {
  token: (ctx) => /* el token guardado con la sesión actual, o null */ null,
};

csrf({
  tokens,
  trustedOrigins: ['https://admin.example.com'],
  header: 'X-CSRF-Token',   // por defecto
  field: '_token',          // por defecto; false = sólo cabecera
  maxFormBytes: 1_048_576,  // por defecto; más grande → 413
});

generateCsrfToken(); // 256 bits aleatorios en base64url, para una sesión nueva
```

| Opción | Por defecto | Qué hace |
|---|---|---|
| `tokens` | — (obligatoria) | De dónde sale el token de la sesión (`CsrfTokenSource`) |
| `header` | `X-CSRF-Token` | Cabecera que trae el token |
| `field` | `_token` | Campo de formulario si no viene la cabecera; `false` lo apaga |
| `maxFormBytes` | 1 MiB | Lo máximo que se lee de un formulario para buscar el campo |
| `trustedOrigins` | `[]` | Orígenes exactos de confianza además del propio |
| `isCookieAuthenticated` | trae cabecera `Cookie` | Qué peticiones necesitan el token |

## CORS

El frontend lo sirve el mismo Worker, así que **no hace falta CORS** y está apagado: la lista de
orígenes está vacía y los navegadores de otros orígenes no reciben permiso. Actívalo sólo si
otro sitio debe llamar a tu API:

```ts
// config/cors.ts (de la plantilla)
export const corsConfig = defineConfig('cors', schema, (env) => ({
  origins: typeof env['CORS_ORIGINS'] === 'string'
    ? env['CORS_ORIGINS'].split(',').map((o) => o.trim()).filter((o) => o !== '')
    : [],
  credentials: true,
  maxAge: 600,
}));
```

```bash
# .dev.vars o una variable del Worker
CORS_ORIGINS=https://admin.example.com,https://partner.example.com
```

Con al menos un origen, `app/kernel.ts` añade `cors()` a los globales.

### Las reglas de `cors()`

```ts
import { cors } from '@solobrand/http';

cors({
  origins: ['https://admin.example.com'],
  credentials: true,
  methods: ['GET', 'POST'],
  allowHeaders: ['Content-Type', 'X-CSRF-Token'],
  exposeHeaders: ['Retry-After'],
  maxAge: 600, // segundos de caché del preflight (por defecto 600)
});
```

- **Orígenes exactos**, comparados byte a byte: `scheme://host[:puerto]` sin nada más. Ni
  patrones, ni sufijos, ni `null`. Un origen mal escrito falla al arrancar.
- **`'*'` sólo sin credenciales**: `origins: ['*']` con `credentials: true` falla al arrancar.
- **Preflight**: lo contesta `cors()` mismo (`204`). Un preflight de un origen no permitido es
  `403`; un método o cabecera no permitidos no reciben permiso.
- Si un handler añade cabeceras CORS para un origen ajeno, se quitan.
- Siempre manda `Vary: Origin`.

## Cabeceras de seguridad

`secureHeaders()` añade a **cada** respuesta (también 404, 405 y 500):

| Cabecera | Valor por defecto |
|---|---|
| `Content-Security-Policy` | Ver abajo (con un *nonce* por petición) |
| `Strict-Transport-Security` | `max-age=63072000` (2 años), **sin** `includeSubDomains` ni `preload` desde 0.1.41: una app también responde en el dominio propio de un cliente, y cualquiera de los dos ataría a https todos sus subdominios. `hsts: { includeSubDomainsFor: ['solobrand.site'] }` lo pide sólo bajo un dominio de la plataforma; `includeSubDomains: true` lo fuerza en todos (no lo uses si la app tiene dominio propio) |
| `X-Content-Type-Options` | `nosniff` (siempre, no se puede quitar) |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()` |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Cross-Origin-Resource-Policy` | `same-origin` |
| `X-DNS-Prefetch-Control` | `off` |
| `Server`, `X-Powered-By` | Se quitan |

Una cabecera que el handler ya puso (por ejemplo, una CSP propia de una ruta) se respeta,
salvo `X-Content-Type-Options`.

### La CSP por defecto

```text
default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; style-src 'self' 'nonce-…';
img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none';
base-uri 'none'; form-action 'self'; frame-ancestors 'none'
```

Cada petición tiene su *nonce* (128 bits aleatorios). Si sirves HTML desde el Worker, ponlo en
tus `<script>` y `<style>`:

```ts
import { cspNonce } from '@solobrand/http';

const nonce = cspNonce(ctx);
return new Response(`<script nonce="${nonce}" src="/app.js"></script>`, {
  headers: { 'Content-Type': 'text/html; charset=utf-8' },
});
```

### Cambiar las opciones

```ts
import { secureHeaders, NONCE_SOURCE } from '@solobrand/http';

secureHeaders({
  // Las directivas que des reemplazan a las del mismo nombre; las demás se quedan.
  csp: {
    'img-src': ["'self'", 'data:', 'https://images.example.com'],
    'script-src': ["'self'", NONCE_SOURCE, "'strict-dynamic'"],
  },
  hsts: { maxAge: 63072000, includeSubDomainsFor: ['solobrand.site'] },
  referrerPolicy: 'no-referrer',
  permissionsPolicy: { camera: ['self'], microphone: [] },
  crossOriginOpenerPolicy: 'same-origin-allow-popups',
});
```

`NONCE_SOURCE` (`"'nonce'"`) marca dónde va el *nonce* de la petición. Las fuentes se validan al
arrancar: un `;`, una `,` o un salto de línea en una fuente es un error, así que nadie inyecta
directivas por configuración. `csp: false` o `hsts: false` las apagan (no recomendado).

### Las páginas HTML que sirve el Worker: `createPageSecurity`

`web/public/_headers` sólo aplica a lo que Cloudflare sirve sin el Worker, y `secureHeaders()` sólo a lo
que pasa por el kernel. Una app que sirve `index.html` desde `env.ASSETS` en su Worker (con
`run_worker_first`, para escribir el `<head>` de cada página) debe pasarlo por `createPageSecurity`
(desde 0.1.37). Es una sola política, la misma del kernel:

```ts
import { createPageSecurity } from '@solobrand/http';

const pages = createPageSecurity({
  extensions: { frames: ['https://www.google.com'], images: ['https://maps.gstatic.com'] }, // mapas
  framedBySelf: ['/preview/'], // la vista previa del editor, enmarcada por la propia app
});

const res = await pages.apply(await env.ASSETS.fetch(request), request); // fuera del kernel
// dentro del kernel: pages.apply(res, ctx.request, cspNonce(ctx)) — el mismo nonce que el kernel
```

- **CSP con nonce y `'strict-dynamic'`** (la `DEFAULT_CSP`). El nonce se escribe en los archivos
  propios de la página construida: `<script src>` y `<link rel="stylesheet|modulepreload" href>` del
  mismo origen. Así corre la SPA de Vite y cada chunk que importa queda confiado por
  `'strict-dynamic'`. Un `<script>` o `<style>` en línea **nunca** recibe el nonce: aplica
  `pages.apply` a la respuesta de `env.ASSETS` **antes** de escribir un `<head>` con datos, y lo que la
  app escriba ella misma lleva el nonce explícito (el JSON-LD no lo necesita: no se ejecuta). Se
  prefirió a `'self'`: con `'self'` cualquier script del propio origen, incluido uno inyectado, correría.
- Además: `X-Frame-Options: DENY` (o `SAMEORIGIN` en las rutas `framedBySelf`), `nosniff`,
  `Referrer-Policy`, COOP y CORP `same-origin`, la `Permissions-Policy` por defecto y HSTS en https. HSTS: 2 años, sin `includeSubDomains` ni `preload` (igual que el kernel; `hsts: { includeSubDomainsFor }` como arriba).
- **Extensiones:** `frames`, `images`, `media`, `connect`, `scripts`, `styles`, `fonts`, `workers`
  (`worker-src`). Cada entrada es un origen https exacto, sin comodines; además `images` y `media`
  aceptan el esquema `https:` (un servidor de mosaicos de cualquier host), `connect` orígenes `wss://`
  exactos, `scripts` prefijos de ruta https terminados en `/` (`https://cdn.jsdelivr.net/npm/`) y
  `blob:`, y `workers` `blob:`. Una inválida falla al arrancar, no en cada página. Con
  `'strict-dynamic'`, lo que cargan los scripts con nonce ya es de confianza (un `import()` de
  jsDelivr, un worklet o worker de `blob:`, probado en Chromium); `scripts` y `workers` sólo cuentan
  para navegadores viejos.
- **`permissions`:** funciones que la página puede usar, sobre la `Permissions-Policy` por defecto
  (que las niega): `{ microphone: ['self'] }` para un agente de voz; `self` u orígenes https exactos.
- **`inlineStyles: true`** (desde 0.1.39): `style-src 'self' 'unsafe-inline'` sin nonce, para una
  página cuyo HTML trae atributos `style=""` (lo que pinta `renderToString`, Leaflet) o un `<style>`
  que crea el cliente (un tema de React): un nonce no los cubre, y con nonce `'unsafe-inline'` se
  ignora. Los scripts siguen con nonce y `'strict-dynamic'`. Un estilo en línea no ejecuta código; el
  riesgo es exfiltrar por CSS, acotado por `connect-src` e `img-src`. Por defecto `false`. `sb verify`
  la lista siempre (`page_inline_styles`, aviso que no falla) para que no pase desapercibida.
- Páginas con políticas distintas (el sitio con voz, el panel sin ella): un `createPageSecurity` para
  cada una y la app elige por ruta.
- **`framedBySelf`:** prefijos de ruta (`/preview/` cubre `/preview` y todo lo de debajo, no
  `/previews`) donde `frame-ancestors 'self'`.
- El beacon de Cloudflare Web Analytics, que la plataforma inyecta sin nonce, no corre: la medición
  de SoloBrand es su propio script.
- `web/public/_headers` de la plantilla sale de la misma política (`staticHeadersFile()`; un archivo
  estático no puede llevar nonce, así que su CSP no lo tiene). `sb verify` avisa (`page_unprotected`,
  sin fallar) si una app sirve HTML por `env.ASSETS` y nunca usa `createPageSecurity`.

## Lo que `sb verify` revisa en el código (desde 0.1.48; el dueño desde 0.1.53)

Una ruta, request o modelo generado conserva sus garantías porque no cambia fuera de sus huecos.
Como una app puede quedarse con un archivo generado (`adopted`, ownership@1), `sb verify` también
revisa esas garantías en el código, con el `typescript` de la app:

| Hallazgo | Qué significa |
|---|---|
| `route_unauthenticated` | Un resource de un modelo de app.json fuera de un grupo con el middleware `auth` (o `buyer`), para una acción que app.json no declara pública. En un archivo de rutas adoptado, y en todo con `--strict`, también cualquier ruta a mano fuera de `auth`/`buyer` que `public.routes` de app.json no liste. |
| `request_unauthorized` | Un FormRequest cuyo `authorize` devuelve `true` sin más (siempre en una acción no pública de un modelo; con `--strict`, cualquier request que `public.requests` de app.json no liste), o, desde 0.1.56, una acción no pública de un modelo cuyo `authorize` se salta el gate: `show`/`update`/`destroy` de un modelo con dueño debe llamar `authorizeRecord` (la policy ve la fila y comprueba el dueño), cualquier otra `allows` o `authorizeRecord`. |
| `mass_assignment` | Un FormRequest que escribe su entrada cruda (`input`, `ctx.body()`) en `insert`/`update` sin `pick(…fillable)`, o un modelo con su columna dueña en `fillable`. |
| `policy_permissive` | La policy de un modelo con dueño cuya habilidad `show`/`update`/`destroy` no comprueba el dueño (`owns(user, row)` o la columna dueña). |
| `fk_unscoped` | Un request de alta o edición cuya regla para una llave a un modelo con dueño no lleva `ownedBy(…)`: la fila podría apuntar a la de otro usuario. |
| `query_unscoped` | Un request de un modelo con dueño que lista sin `.ownedBy(dueño, …)`, edita o borra sin él, o inserta sin tomar el dueño de la sesión. |
| `security_tests_missing` | Un archivo de pruebas adoptado que perdió una prueba de seguridad que escribe el generador (401 a un invitado, 404 a otro usuario, dueño desde la sesión, llaves a filas del mismo usuario). |
| `manifest_mismatch` | Desde 0.1.57: el manifiesto dice lo que la generación no — un archivo generado listado como `once` (que se saltaría guard) o una entrada adoptada cuya base falta o no es el texto que registra. Con esto, un `sb verify --strict` limpio prueba que el manifiesto es el que escribieron `sb generate`, `sb adopt` y `sb resolve`, y SoloBrand puede aceptar un push que lo cambie. |
| `semantic_unchecked` | No pudieron correr (no hay `typescript`): aviso. |

Son error en un archivo adoptado, y en todo con `--strict` (desde 0.1.50: lo que corre SoloBrand antes de desplegar un push, para que un push o el chat del Estudio no abra una ruta ni se salte `authorize` por accidente). Sin `--strict`, el código propio de la app recibe avisos y sus rutas a mano no se juzgan.

## Límites de cuerpo y de peticiones

### Tamaño del cuerpo

`ctx.body()` corta en `maxBody` bytes (por defecto **1 MiB**, `DEFAULT_MAX_BODY`). Se comprueba
el `Content-Length` antes de leer y además se cuentan los bytes reales del *stream*, así que un
cuerpo *chunked* o con un `Content-Length` falso tampoco pasa. Por encima: `413
payload_too_large`.

```ts
createKernel({ app, routes, maxBody: 5 * 1024 * 1024 }); // 5 MiB para toda la app
```

Para un límite distinto en un middleware, `bodyLimit(bytes)` hace lo mismo sin consumir el
cuerpo (lo cuenta sobre un clon), y `readLimited(stream, max)` lee un *stream* con tope.

### Límite de peticiones

`rateLimit()` es una ventana fija: cuenta las peticiones de cada usuario (o de su IP, si no ha
iniciado sesión) y, al pasar el límite, responde **429** con `Retry-After`. Lo normal es usarlo
por ruta con `.throttle()`:

```ts
import { createKernel, throttle, D1RateLimitStore } from '@solobrand/http';

createKernel({
  app,
  middleware: { throttle: throttle(new D1RateLimitStore(env.DB)) },
  limiters: {
    login: { max: 5, perSeconds: 60 },
    exports: { max: 10, perSeconds: 3600, key: (ctx) => `team:${ctx.params.team}` },
  },
  routes: (r) => {
    r.post('/api/reports/:team/export', ExportRequest).throttle('exports');
  },
});
```

| `RateLimit` | Qué es |
|---|---|
| `max` | Peticiones permitidas por ventana |
| `perSeconds` | Duración de la ventana |
| `key(ctx)` | Opcional: por qué se cuenta (por defecto, id de usuario; si no, IP) |

Cada respuesta lleva `X-RateLimit-Limit`, `X-RateLimit-Remaining` y `X-RateLimit-Reset`; al pasar
el límite, `RateLimitError` (`AppError('rate_limited')`) con `Retry-After`.

| Almacén | Para |
|---|---|
| `MemoryRateLimitStore` | Pruebas y desarrollo (memoria de un solo isolate) |
| `D1RateLimitStore` | Producción: un solo `INSERT … ON CONFLICT DO UPDATE … RETURNING` atómico |

`D1RateLimitStore` usa la tabla `sb_rate_limits` (`RATE_LIMIT_MIGRATION`, o `ensureTable()`), y
`prune()` borra las ventanas viejas.

::: warning Falla cerrado
Una ruta con `.throttle()` sin el middleware `throttle` registrado, o un limitador que no
existe, es un error de arranque: la app no sirve esa ruta sin límite. El middleware `throttle`
usado sin `.throttle()` en la ruta también se niega.
:::

También puedes usarlo directamente como middleware, con uno o varios límites:

```ts
import { rateLimit, MemoryRateLimitStore } from '@solobrand/http';

const burst = rateLimit(
  [{ max: 10, perSeconds: 1 }, { max: 300, perSeconds: 3600 }],
  new MemoryRateLimitStore(),
  { name: 'api' },
);
```

Las claves se separan por nombre de limitador, índice y límite, codificadas, así que el usuario
`1` y la IP `1` nunca comparten contador. Las peticiones sin IP comparten uno.

<Badge type="warning" text="en construcción" /> Sólo hay ventana fija; la ventana deslizante
está pendiente.

## Reportar una vulnerabilidad

**No abras un issue público.** Repórtala en privado en GitHub: **Security → Report a
vulnerability** en
[innoboxrr/solobrand-framework](https://github.com/innoboxrr/solobrand-framework/security/advisories/new).
Incluye el paquete y la versión, qué puede hacer un atacante y qué necesita antes, una
reproducción mínima y si crees que se está explotando. Puedes escribir en español o en inglés.

| Cuándo | Qué |
|---|---|
| ≤ 2 días hábiles | Acusamos recibo |
| ≤ 7 días | Confirmamos (o no), con severidad (CVSS) y un plan |
| ≤ 30 días (alta/crítica), ≤ 90 (resto) | Una versión corregida en cada línea soportada |
| Al publicar | Un GitHub Security Advisory, con crédito para ti si lo quieres |

La política completa está en `SECURITY.md` del repositorio, y el modelo de amenazas en
`security/THREAT-MODEL.md`.
