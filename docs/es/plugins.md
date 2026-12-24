---
title: Plugins y temas (plugin@1, theme@1)
outline: deep
---

# Plugins y temas (`plugin@1`, `theme@1`)

Un **plugin** es un módulo completo de la app (cupones, envíos, reseñas…) que vive en su propia
carpeta, `plugins/<id>/`. Un **tema** es una plantilla de sitio en `themes/<id>/`. Es el modelo de
WordPress, PrestaShop o Moodle, con una diferencia que viene de Cloudflare: un Worker no carga
código en caliente. Por eso **instalar** y **activar** son cosas distintas.

| | Qué hace | Cuánto tarda |
|---|---|---|
| **Instalar** | Copiar la carpeta del plugin a la app, `sb generate`, compilar y desplegar | Una compilación |
| **Activar / desactivar** | Un renglón en la D1 de la app (`_plugin_states`) | Inmediato, sin compilar |
| **Desinstalar** | Desactivar, quitar la carpeta, `sb generate`, compilar. Sus tablas **se quedan** | Una compilación |

Un plugin desactivado desaparece de punta a punta: sus rutas contestan 404, sus oyentes de
eventos no corren, la app no lo pinta. Activarlo de nuevo no pierde nada.

El paquete es `@solobrand/plugins`. No confundas los plugins de la app con los **servicios de
SoloBrand** ([Servicios](./services)): un servicio es de la plataforma y lo paga el workspace que
aloja la app; un plugin es código de la app.

## La carpeta de un plugin

```
plugins/acme.store.coupons/
  plugin.json          el manifiesto (plugin@1)
  app/index.ts         rutas, oyentes y enlaces del Worker  (opcional)
  migrations/index.ts  sus tablas                            (opcional)
  web/index.ts(x)      lo que aporta al navegador           (opcional)
  shared/index.ts      lo que comparten Worker y navegador   (opcional)
  lang/es.json, en.json
```

`sb make:plugin acme.store.coupons` la crea con un manifiesto que apunta a **esta** app, y la
primera vez conecta las migraciones de los plugins en `database/index.ts`. Su entrada web es
`web/index.tsx` (lista para JSX), y el `tailwind.config.ts` de `sb new` escanea `plugins/*/web` y
`themes/*/web`, así que las clases de las pantallas de un plugin entran al CSS (desde 0.1.27; el
codemod de `sb upgrade` lo agrega a una app anterior).
`sb make:theme acme.store.aurora` crea un tema.

## El manifiesto (`plugin.json`)

```json
{
  "$schema": "https://solobrand.ai/schemas/plugin@1.json",
  "id": "acme.store.coupons",
  "version": "1.0.0",
  "name": { "es": "Cupones", "en": "Coupons" },
  "description": { "es": "Códigos promocionales.", "en": "Promo codes." },
  "publisher": "acme",
  "targets": { "store": "^1.0" },
  "framework": "^0.1",
  "requires": { "acme.store.orders": "^1.0" },
  "permissions": ["coupons.view", "coupons.manage"],
  "settings": { "max_per_order": "integer|min:1|max:10", "api_key": "secret|required|string|max:200" },
  "services": ["ai.search"],
  "events": { "emits": ["coupon.applied"], "listens": ["order.paid"] }
}
```

| Campo | Regla |
|---|---|
| `id` | `<publicador>.<app>.<módulo>`, tres o más segmentos en minúsculas. Nunca cambia. La carpeta se llama igual. El **módulo** es el último segmento. |
| `version` | Semver exacto (`1.2.3`). |
| `name`, `description` | En `es` **y** `en`. |
| `targets` | Nombre de app (`app.json` → `app`) → rango de la versión de esa app (su `package.json`). Un plugin para otra app no entra. `"*": "*"` sirve a cualquier app. |
| `host` | Las partes del [contrato host](#el-contrato-host-solobrand-host-host-1-x) que usa, con su rango. |
| `framework` | Rango de `@solobrand/*`. |
| `requires` | Otros plugins con su rango. Se instalan juntos; se activan en orden. |
| `permissions` | Cada una empieza con `<módulo>.`. Los roles de la app las reciben. |
| `settings` | Reglas de [validación](./validation). El token `secret` marca un secreto: se guarda cifrado y nunca se devuelve. |
| `services` | Los servicios de SoloBrand que usa, para que quien lo instala sepa qué consume. |
| `limits` | Sus límites de velocidad, que usa como `limit:<nombre>`. Ver [Los límites de un plugin](#los-limites-de-un-plugin-limits). |
| `actions_exempt` | Sus webhooks que no son acciones, cada uno con su razón. Ver [El webhook de un plugin](#el-webhook-de-un-plugin-actions-exempt). |
| `events` | Lo que emite y escucha. Un plugin habla con otro por eventos o por lo que el otro exporta, nunca importando sus archivos internos. |

Rangos aceptados: `*`, `1.2.3`, `^1.2.3`, `~1.2.3`, `>=1.2.3`, `>`, `<`, `<=`, parciales (`1`,
`1.2`, `^0.2`) y varios separados por espacio (`>=1.0.0 <2.0.0`). `||` no.

Un tema (`theme.json`) lleva sólo `id`, `version`, `name`, `description`, `publisher`, `targets`,
`framework` y `host`.

## Las migraciones de un plugin

Un plugin sólo crea **sus** tablas, con el prefijo de su módulo (`coupons_…`; un guion se vuelve
`_`), y sus migraciones se llaman `<fecha>_<módulo>_…`:

```ts
// plugins/acme.store.coupons/migrations/index.ts
import type { Migration } from '@solobrand/db';

export const migrations: readonly Migration[] = [
  {
    name: '2026_12_01_100000_coupons_create_coupons_table',
    up: (schema) => schema.create('coupons', (t) => { t.id(); t.string('code', 40).unique(); t.timestamps(); }),
    down: (schema) => schema.dropIfExists('coupons'),
  },
];
```

Una migración con otro prefijo, o con el nombre de otra, hace fallar el arranque.

## La composición: la escribe `sb generate`

`sb generate` lee `plugins/*/plugin.json` y `themes/*/theme.json`, comprueba que todo encaja
(manifiestos válidos, para esta app y esta versión, dependencias presentes y sin ciclos) y escribe:

| Archivo | Qué exporta |
|---|---|
| `app/plugins.generated.ts` | `plugins` (el conjunto, en orden de dependencias) y `pluginMigrations` |
| `web/src/plugins.generated.ts` | `webPlugins`: `[{ id, kind, entry }]` de lo que tiene capa `web` |
| `shared/plugins.generated.ts` | `sharedPlugins`, igual, para la capa `shared` |

### Sus textos

El `lang/es.json` y `lang/en.json` de cada plugin (o tema) entran solos en la composición: los del
Worker en `plugins.messages` (los registra `pluginsProvider`) y los del navegador en cada entrada de
`webPlugins` (`messages`). La app no cablea nada. Reglas: los dos idiomas con las mismas claves,
ninguna vacía, y cada clave empieza con `<módulo>.` (un plugin no puede pisar textos de la app ni de
otro plugin). **La app gana:** una clave que la app ya tiene en su propio `lang/` no se sobrescribe,
así una agencia cambia la redacción de un plugin sin tocar su carpeta y la actualización no se la
lleva.

Son archivos **generados**: `sb guard` rechaza una edición a mano. Si algo no encaja, `sb generate`
no escribe nada y dice cada problema. Al arrancar, `definePlugins` vuelve a comprobarlo todo.

### Sólo la composición: `sb generate --plugins`

Tras copiar o quitar la carpeta de un plugin (el marketplace de SoloBrand lo hace así),
`sb generate --plugins` escribe **sólo** la composición y sus entradas en `.solobrand/manifest.json`.
No toca ningún otro archivo generado, ni siquiera uno editado fuera de sus huecos: eso lo sigue
reportando `sb guard`, nunca lo «arregla» este comando. Hace las mismas comprobaciones que
`sb generate` (manifiesto, textos, prefijos de migraciones, imports entre plugins) y, si algo falla,
no escribe nada y termina con código 1. La app tiene que haberse generado una vez antes (una app
recién creada con `sb new` cuenta, aunque aún no tenga modelos).

## Conectarlo en la app

```ts
// bootstrap/app.ts
import { pluginsProvider } from '@solobrand/plugins';
import { plugins } from '../app/plugins.generated.js';

export function providers(): ServiceProvider[] {
  return [
    new DatabaseServiceProvider(),
    // …
    pluginsProvider({
      set: plugins,
      // Quién configura los plugins: el rol Administración de la app. Sin esto no hay rutas de administración.
      authorize: (ctx) => ctx.user !== null && esAdministracion(ctx.user),
      adminMiddleware: ['auth'],
      // Los servicios de SoloBrand vinculados a la app (desde 0.1.42).
      linkedServices: platformLinkedServices,
    }),
  ];
}
```

```ts
// database/index.ts — sb make:plugin lo agrega la primera vez
import { pluginMigrations } from '../app/plugins.generated.js';
export const allMigrations: readonly Migration[] = [...authMigrations, /* … */ ...migrations, ...pluginMigrations];
```

`pluginsProvider`:

- monta las rutas de cada plugin detrás de `plugin:<id>` (un plugin no puede olvidarlo);
- las hace con sesión por omisión (P24-249, desde 0.1.62): toda ruta fuera de `/api/public/…` y
  `/api/buyer/…` cuyo grupo no pida ya sesión (`auth`, `auth:<guard>`, `buyer`) recibe `auth`, después
  de `plugin:<id>` (apagado sigue siendo 404, no 401). Una ruta que deba responder sin sesión en otro
  lugar (un archivo en la raíz del sitio) va en `publicRoutes` de la
  entrada, que se monta tal cual: `defineAppPlugin({ routes, publicRoutes: (r) => r.get('/feed.xml', feed) })`;
- lee el estado y los ajustes de los plugins una vez por petición: rutas, acciones, contratos y oyentes ven lo mismo, y lo que
  se active o desactive se ve en la petición siguiente (`ctx.app` es la app vista desde esa petición);
  un oyente recibe esa misma vista, con el contexto y la persona de quien provocó el evento: **no es un permiso**. Que el evento
  haya ocurrido no dice que esa persona pueda hacer lo que hace el oyente;
- registra sus oyentes y sólo los llama mientras está activo;
- expone `GET /api/plugins/active` (público: qué plugins están encendidos, nada más), para que el
  frontend esconda lo apagado;
- con `authorize`: `GET /api/plugins` (cada plugin con su estado, sus `settings` —la regla de cada
  ajuste, para dibujar el formulario; la etiqueta es el texto `<módulo>.settings.<clave>`— y sus
  `services`), `POST /api/plugins/:id/activate`,
  `POST /api/plugins/:id/deactivate`, `GET` y `PUT /api/plugins/:id/settings`.

El middleware `plugin:<id>` sirve también para rutas propias de la app:
`router.get('/reports/coupons', h).middleware('plugin:acme.store.coupons')`.

## Un plugin por dentro

```ts
// plugins/acme.store.coupons/app/index.ts
import { defineAppPlugin } from '@solobrand/plugins';
import { respond } from '@solobrand/http';

export default defineAppPlugin({
  routes: (router) => {
    router.get('/api/coupons', ListCouponsRequest);
  },
  listeners: {
    'order.paid': async (order, app) => { /* … */ },
  },
});
```

Sus ajustes, desde el Worker:

```ts
const registry = ctx.container.make(pluginsToken);
const max = await registry.setting('acme.store.coupons', 'max_per_order');
const key = await registry.secret('acme.store.coupons', 'api_key'); // sólo en el servidor
```

### Tareas programadas

Un plugin no agrega crons a `wrangler.jsonc`: declara tareas en `scheduled` y viajan en los dos crons
de la app (cada 5 minutos y el diario). El cron de `src/worker.ts` llama a
`runPluginTasks(app, plugins, controller, { dailyCron: PRUNE_CRON })` en cada tick, y una tarea corre
sólo si le toca **y** su plugin está activo (P24-127, desde 0.1.29; `sb upgrade` lo agrega con el
codemod 0.1.29):

```ts
export default defineAppPlugin({
  scheduled: [
    { name: 'abandoned-carts', every: 'hourly', run: (app, at) => remindAbandonedCarts(app, at) },
    { name: 'low-stock', every: 'daily', run: (app) => alertLowStock(app) },
  ],
});
```

- `every`: `every_5_minutes` (cada tick de 5 minutos), `hourly` (el primer tick de cada hora, UTC) o
  `daily` (el cron diario).
- `name` en kebab-case, único en el plugin; la composición rechaza una tarea mal declarada.
- Corren una tras otra, en orden de dependencias, con la app ya arrancada. Una que falla se registra
  como `plugins.task_failed` (`<id>:<name>`) y no detiene a las demás ni al resto del cron.
- Una tarea debe poder repetirse sin daño (un tick puede reintentarse): marca lo que ya hizo.

## Las acciones de un plugin (`plugin.json` → `actions`)

Lo que un plugin **hace** con los datos se declara como acciones, igual que `app.json` → `actions`
(propuesta «las apps nacen con MCP», §3.2): quién puede, el riesgo, cómo se deshace, lo que gasta y
desde dónde se llama. De esa declaración salen su ruta de pantalla, el MCP de la app, la puerta de
SoloBrand y la auditoría. Es opcional: un `plugin.json` sin `actions` vale igual.

```json
{
  "id": "solobrand.ecommerce.orders",
  "permissions": ["orders.refund"],
  "events": { "emits": ["order.refunded"] },
  "actions": {
    "orders.refund_order": {
      "label": { "es": "Reembolsar pedido", "en": "Refund order" },
      "record": "Order",
      "input": { "reason": "string|max:200|nullable" },
      "who": { "permission": "orders.refund" },
      "risk": "confirm",
      "money": true,
      "undone_by": "irreversible",
      "route": "POST /api/orders/:id/refund",
      "events": "order.refunded"
    }
  }
}
```

Además de las reglas de toda acción (`label` en los dos idiomas, dinero o irreversible ⇒ `confirm`,
`confirm` ⇒ nunca `auto`, créditos con sus servicios…), las de un plugin:

- el id empieza por su **módulo** (el último segmento del id, con `-` → `_`:
  `solobrand.ecommerce.ai-search` → `ai_search.search_products`);
- `who.permission` está en sus `permissions`, cada `services` en sus `services` y `events` en sus
  `events.emits`; `undone_by` es otra acción **del mismo plugin**;
- su `route` (opcional) va bajo `/api/`, nunca es un `GET` que escribe, y está donde su `who` la
  alcanza: bajo `/api/public/…` justo cuando es `public`, bajo `/api/buyer/…` justo cuando es de
  compradores, y con `:id` si trabaja sobre un registro (`record`), que es su único parámetro;
- una acción `public` no gasta créditos (un invitado nunca gasta);
- su id no puede ser el de una acción de la app (`sb generate` lo rechaza) ni el de otro plugin.

**El código** va en la entrada del plugin, por id; la declaración no se repite:

```ts
// plugins/solobrand.ecommerce.orders/app/index.ts
import { defineAppPlugin, pluginAction } from '@solobrand/plugins';

export default defineAppPlugin({
  actions: {
    'orders.refund_order': pluginAction<Order>({
      // La fila, filtrada por su dueño: la de otro es «no encontrada» (404), nunca 403.
      load: (call, id) => findOrder(call.context, Number(id), call.principal.id),
      handle: (call, input, order) => refund(call.context, order!, input['reason']),
    }),
  },
});
```

La composición une las dos mitades (`plugins.actions`, cada una con su `plugin`) y falla si falta
código para una acción declarada, si hay código de una que no se declara, o si una con `record` no
trae `load`.

**Su ruta pasa por el ejecutor.** Si la acción declara `route`, `pluginsProvider` la monta detrás de
`plugin:<id>` y con sesión por omisión, como el resto de las rutas del plugin, y la corre con el
ejecutor (superficie `ui`): las mismas puertas (permiso, alcance, validación, auditoría) que el MCP y
SoloBrand. La ruta ya no tiene lógica propia: el plugin no la escribe en `routes`. La entrada es el
cuerpo (o la consulta en `GET`/`DELETE`); `:id` es el registro y un `id` en el cuerpo nunca lo elige. Una llave (token) en una ruta de pantalla es `surface_off`: las
llaves usan el MCP de la app. En la pantalla, el clic es el «sí» de una acción `confirm`.

Para las acciones de compradores, pasa quién es el comprador de la petición:

```ts
import { currentBuyer } from '@solobrand/buyers';

pluginsProvider({ set: plugins, actions: { buyer: currentBuyer } });
```

Lo que gasta un comprador o un invitado en pantalla lo paga el dueño de la app: una acción con
`credits` distinto de `none` corrida por un comprador pasa por su tope diario (sin tope,
`credit_cap_missing`; pasado, `credit_cap_reached`), y un invitado no gasta (`forbidden`), igual que
por el MCP, salvo en una acción con [`public_credits`](#una-acción-pública-que-gasta-créditos-public_credits). Sólo el equipo de la app en su pantalla gasta sin ese tope.

**Apagado = sin acciones.** Mientras el plugin está apagado sus rutas dan 404 y sus acciones no
existen en ninguna superficie (`unknown_action`). El ejecutor de la app (su MCP, la puerta de
SoloBrand) recibe las del plugin junto con las suyas y la puerta `pluginActionActive`:

```ts
import { createActionRunner, requestRunnerOptions } from '@solobrand/actions';
import { pluginActionActive } from '@solobrand/plugins';
import { actions } from '../app/actions.generated.js';
import { plugins } from '../app/plugins.generated.js';

const runner = createActionRunner({ ...requestRunnerOptions(ctx), actions: [...actions, ...plugins.actions], active: pluginActionActive });
```

Migrar un plugin es mover el código de cada ruta que escribe a la acción y borrar la ruta de `routes`:
las apps que lo usan bajan su lista base de rutas sin acción a la vez (empieza por los de comercio:
pedidos, cupones, catálogo).

## Los límites de un plugin (`limits`)

El middleware con nombre de una app (`cart`, `public-form`…) es de esa app: otra puede no tenerlo. Un plugin que necesita un
límite de velocidad lo trae él mismo (desde 0.2.18):

```json
"framework": "^0.2.18",
"limits": { "cart": [{ "max": 120, "perSeconds": 60 }, { "max": 2000, "perSeconds": 3600 }] }
```

```ts
router.group({ prefix: '/api/public/cart', middleware: ['limit:cart'] }, (r) => { /* … */ });
```

En una acción, `"middleware": ["limit:cart"]`. De una a cuatro ventanas, y se cumplen todas. Cuenta por persona con sesión y,
sin sesión, por IP, en la base de la app; al pasarse responde 429. El cron diario borra los contadores vencidos. `limit:cart` es siempre el de ese plugin: no choca con el
`cart` de la app ni con el de otro plugin.

Lo demás que nombren sus rutas tiene que traerlo el framework (`auth`, `auth:…`, `scope:…`, `verified`, `guest`, `plugin:…`,
y `buyer` en una app con compradores) o la app. Si no, `sb generate` y `sb verify --plugins` fallan y dicen cuál falta y
dónde. Si aun así llega a una app que no lo tiene, **ese plugin no arranca y la app sigue**: sus rutas dan 404; sus acciones,
oyentes y contratos quedan apagados, igual que los plugins que lo requieren; activarlo responde 409, y el registro dice
`plugins.not_started` con lo que falta. `GET /api/plugins` lo trae en `missingMiddleware`. Sus tareas programadas
tampoco corren.

## El webhook de un plugin (`actions_exempt`)

Toda ruta que escribe es una acción, también las de un plugin. La excepción es el aviso firmado de un proveedor: lo llama
una máquina y no una persona. El plugin la declara en su `plugin.json` y la app que lo instala no toca su `app.json`
(desde 0.2.18):

```json
"framework": "^0.2.18",
"actions_exempt": {
  "POST /api/public/payments/webhook/:gateway": "Lo llama la pasarela, no una persona: cada una verifica su firma o responde 401."
}
```

- Sólo `POST /api/public/<módulo>/webhook…` (o `webhooks`), con el módulo del propio plugin. Una ruta de la app, de otro
  plugin, del panel o de un comprador hace inválido el manifiesto. La razón lleva de 10 a 300 caracteres.
- `framework` no puede admitir 0.2.17 ni anteriores: no conocen el campo y rechazarían el plugin.
- El plugin tiene que registrarla en sus `routes`, escrita literal y sin más middleware, en ella o en su
  grupo, que [sus propios límites](#los-limites-de-un-plugin-limits) (`limit:…`); ni `.throttle(…)`. Con sesión, la hace una persona: es una acción.
- Vale sólo para la ruta que registra ese plugin: la misma ruta en la app o en otro plugin sigue bajo el candado.
- Apagado el plugin, la ruta responde 404, como las demás.

`sb verify` lista cada exención con su razón (es un aviso) y falla si alguna no cumple; la prueba de contrato de la app lo
comprueba en ejecución. **Que tu código rechace una llamada sin firma no lo puede comprobar nadie leyéndolo:** escribe esa
prueba en tu plugin.

## Servicios de SoloBrand en un plugin

Un plugin que usa IA u otro servicio de SoloBrand (P24-113, desde 0.1.34) los declara en su
`plugin.json` y los llama con su propio cliente, nunca con el de la app:

```jsonc
// plugins/solobrand.ecommerce.ai-search/plugin.json
"services": ["ai.chat"]
```

```ts
import { pluginServices } from '@solobrand/plugins/services';

const ai = pluginServices(ctx.container, 'solobrand.ecommerce.ai-search');
const r = await ai.call<{ text: string }>('ai.chat', { messages }, { idempotencyKey });
```

- Sólo llama un servicio que está en su `services`, y sólo con el plugin **activo**. `operations.get`
  (leer el resultado de un servicio asíncrono) no se declara: lo puede llamar todo plugin con algún
  servicio, y nunca cuenta como no vinculado (desde 0.1.45). Si no, responde
  un error (`plugins.errors.service_undeclared` o `service_inactive`) sin llegar a SoloBrand.
- Cada llamada lleva la cabecera **`X-SoloBrand-Caller: plugin:<id>`**: es el metadato con el que
  SoloBrand atribuye el gasto a un plugin dentro de la app y lo muestra en el uso por app. Es
  informativo: no autoriza nada.
- `sb verify --plugins` (regla `services`) marca un plugin que usa `platformToken` o
  `createPlatformClient` directo, o que llama un servicio literal que no declaró.

**Este cumplimiento es del lado de la app.** El código de la app, o un plugin que se salte este
cliente, puede llamar cualquier servicio con el token de la app. La frontera real del gasto sigue
siendo SoloBrand: el token por app y `CreditService`, que reservan y cobran créditos del workspace
sin importar quién llamó.

### Una acción pública que gasta créditos (`public_credits`)

Un invitado no gasta los créditos del dueño, con una sola excepción (desde 0.2.19): una lectura pública de un plugin que lo
declara, como el buscador con IA de una tienda.

```jsonc
// plugin.json
"framework": "^0.2.19",
"services": ["ai.search"],
"limits": { "search": [{ "max": 10, "perSeconds": 60 }] },
"actions": {
  "ai_search.find_products": {
    "label": { "es": "Buscar con IA", "en": "Search with AI" },
    "kind": "read", "risk": "safe", "undone_by": "nothing",
    "who": { "public": true }, "surfaces": ["ui"],
    "route": "POST /api/public/ai-search", "middleware": ["limit:search"],
    "input": { "query": "string|max:200" },
    "output": { "category": "string|nullable", "q": "string|nullable" },
    "credits": "metered", "services": ["ai.search"],
    "public_credits": { "daily": 300, "per_run": 5 }
  }
}
```

```ts
'ai_search.find_products': pluginAction({
  // Lo único que puede llamar a SoloBrand, y una sola vez.
  paid: async (call, input) => {
    const r = await pluginServices(call.context.container, ID).call('ai.search', { query: input['query'], catalog });
    return r.ok ? toFilters(r.value) : null;
  },
  // Siempre corre. Sin respuesta (`data: null`), la tienda sigue sin IA.
  handle: (call) => (call.paid?.data as Filters | null) ?? { category: null, q: null },
}),
```

**El tope lo cumple el framework, no el plugin**:

- `daily` son **créditos** al día (UTC) de toda la tienda, no llamadas; `per_run`, lo que cada corrida aparta antes de llamar.
  Se aparta en una sola sentencia: muchas corridas a la vez no pasan el tope. Después el apartado se ajusta a los `credits`
  que contesta SoloBrand (si no los dice, cuenta entero; si no la corrió, se devuelve). Si la base no puede contar, no se gasta.
- Techos fijos que nada sube: 5 créditos por corrida y **300 al día entre todas las acciones públicas de la app**.
- `per_run` es lo que se aparta, no un límite en SoloBrand: si una corrida cobra más, el día lo cuenta completo aunque pase el
  tope, el resto del día sigue sin IA y queda en el registro. Decláralo por encima de lo que cuesta de verdad.
- Fuera de `paid()`, el cliente de SoloBrand de esa petición se niega (`actions.error.public_service`), y tampoco manda correo.
- La misma pregunta (sin contar mayúsculas ni espacios) se contesta de memoria 24 horas sin cobrar. Se guarda su huella, no el
  texto; la respuesta de `paid()` sí se guarda: que diga **qué** salió (filtros o ids), nunca su precio ni existencias, ni nada de quien
  pregunta. `handle()` corre siempre y lee al momento precio, existencias y si el producto se ve: así una respuesta de memoria no
  enseña algo oculto.
- `call.paid.status` dice qué pasó: `answered`, `remembered`, `off`, `capped` o `unavailable`. Ninguno es un error.

**Nace apagada.** Quien administra los plugins la enciende y acepta un máximo diario:

| Ruta | Qué hace |
|---|---|
| `GET /api/plugins/:id/public-credits` | Cada acción: `active`, `daily`, `dailyMax`, `perRun`, `spentToday`, `refusedToday`, `reachedAt` |
| `PUT /api/plugins/:id/public-credits/:action` | `{ "active": true, "daily": 200 }`, o `{ "active": false }` |

Cada acción trae además `cost`: lo más que puede costar al día y al mes, en créditos y en dólares (`perCredit` es el valor nominal
de un crédito; los paquetes salen más baratos). La pantalla enseña `dailyMax` y `cost` antes de encender y manda el número que la persona vio. Puede ser menor, nunca mayor. Lo aceptado
se queda: si el plugin sube su `daily` en una actualización, el de la tienda no sube.

**Al llegar al tope** se emite una vez al día, por acción, `actions.public_credits_reached` en `app.events`
(`{ action, plugin, day, cap, by }`; `by: 'app'` si fue el techo de la app). El framework no sabe quiénes son los dueños: la app
lo escucha y les escribe.

**Un plugin que ya gastaba en público** con su propia ruta y su propio tope pasa a la acción sin apagársele a quien ya lo tenía
encendido. `continuePublicCredits` va en su migración: sólo enciende donde el plugin **ya está activo** y con el tope que lea ese
`SELECT`, en créditos al día (`NULL` la deja apagada).

```ts
up: (schema) => continuePublicCredits(schema, ID, 'ai_search.find_products', 'SELECT … * 5 FROM …'),
```

`plugin.json` se rechaza si la acción no es exactamente eso: `who: { public: true }`, `kind: read`, `risk: safe`, `surfaces: ["ui"]`
(nunca MCP, flujo ni asistente), `POST /api/public/…`, sin `record`, `events` ni `cookies`; sólo los servicios `ai.search` y
`ai.recommend`; un `limit:` propio con una ventana de un minuto o más y 60 peticiones como mucho; hasta 8 campos de entrada, con
los textos de `max:500` o menos; y un `output` declarado, sin correo, teléfono, `json` ni `secret`. El texto llega limpio
(sin caracteres de control ni invisibles). `sb verify` la **lista siempre** con sus topes, y también la migración que la deja
encendida: sin bloquear, para quien revisa. En `app.json` no se puede declarar.

Como lo demás de esta sección, se cumple del lado de la app: un `fetch` propio se lo salta. A una app que lo haga la frena
SoloBrand: un tope al **mes** por app sumando todos sus servicios (2 000 créditos si nadie lo cambió), sus interruptores y el
saldo. No tiene un tope por app y día.

### Servicios vinculados y cuotas (desde 0.1.42)

Con `pluginsProvider({ …, linkedServices: platformLinkedServices })` (de
`@solobrand/plugins/services`; la plantilla lo trae y el codemod 0.1.42 lo agrega a
`bootstrap/app.ts`), el registro pregunta a SoloBrand qué servicios están vinculados a la app
(`services.linked`, P24-114):

- **No se enciende** un plugin si alguno de sus `services` no está vinculado: 409
  `plugins.errors.service_unlinked`. Al activar pregunta sin caché. El texto nombra los servicios
  para personas, nunca por id (desde 0.1.58): usa `plugins.service.<id con _>` del `lang/` de la
  app en es y en (`"plugins.service.ai_listing_copy": "Textos con IA"`); si falta un nombre dice
  `plugins.errors.service_unlinked_unnamed` (cuántos, sin ids). `params.services` conserva los ids
  para una pantalla.
- `GET /api/plugins` (`states()`) trae por plugin `servicesLinked` (`true`, `false`, o `null` si no
  se pudo saber), `servicesMissing` y `serviceQuotas`: por servicio
  `{ calls_per_month, calls_used, credits_per_month, credits_used }` (límite `null` = sin límite), o
  `null` si SoloBrand no manda cuota. Caché de un minuto por isolate.
- Si SoloBrand no responde o la app aún no está vinculada, no bloquea (`servicesLinked: null`):
  SoloBrand rechaza igual la llamada y el gasto de un servicio no vinculado.

## Un plugin usa otro

Un plugin habla con otro por eventos o por lo que el otro **exporta**: su `app/exports.ts` (lo del
Worker: funciones, tipos), su `web/index` y su `shared/index`. Nada más; sus demás archivos son
internos y una actualización puede moverlos. Y sólo de un plugin que nombra en `requires`, así está
instalado, en una versión que encaja, y se activa antes.

```ts
// plugins/acme.store.orders/app/index.ts
import { currentPrice } from '../../acme.store.catalog/app/exports.js';
```

`sb generate` (y `sb verify`) lee los imports de cada plugin y rechaza los que van a un archivo
interno de otro (`plugins.compose.internal_import`) o a uno que no está en `requires`
(`plugins.compose.undeclared_import`).

## Contratos: `provides` y `consumes`

`requires` ata un plugin a otro **concreto**. Un contrato lo ata a una **capacidad**: «alguien que
cobre» (`payments.gateway`), sin saber si es Mercado Pago o Stripe. Así un plugin no depende del
interior de la app ni de otro plugin, y sirve igual en cualquier app que nombre en `targets` (una de
SoloBrand o una hecha desde cero).

```jsonc
// plugins/solobrand.payments.stripe/plugin.json
"provides": { "payments.gateway": "1.0.0" }
// plugins/solobrand.ecommerce.orders/plugin.json
"consumes": { "payments.gateway": "^1", "shipping.rates": { "range": "^1", "optional": true } }
```

Quien usa el contrato lo **define** y lo exporta de su entrada pública; quien lo implementa lo
entrega en su `app/index.ts`; quien lo consume lo pide al registro:

```ts
// el que lo define (p. ej. solobrand.payments, app/exports.ts)
export const gatewayContract = defineContract<PaymentGateway>('payments.gateway', '1.0.0');
// el que lo provee (app/index.ts)
export default defineAppPlugin({ provides: [provide(gatewayContract, stripeGateway)] });
// el que lo consume
const gateways = await ctx.container.make(contractsToken).implementations(gatewayContract);
```

- Sólo contestan los plugins **activos**, y sólo los del mismo **major** que la versión con la que
  se escribió el consumidor (semver: un major nuevo es otra forma).
- `sb generate` y el arranque fallan si un contrato requerido no tiene quien lo provea en su rango
  (`plugins.resolve.no_provider`, `plugins.resolve.contract_version`); uno `optional` puede faltar.
- Lo que el código entrega tiene que ser lo que dice `plugin.json`, versión incluida
  (`plugins.compose.undeclared_provision`, `provision_version`, `missing_provision`).
- La app también puede proveer contratos a sus plugins (`pluginsProvider({ provides })`, siempre
  activos): su lado de lo que un plugin no debe tocar por dentro.

## El contrato host (`@solobrand/host/*`, host 1.x)

Un plugin es **agnóstico a la app**: no importa nada de ella salvo el **contrato host**, la parte
de la app que toda app expone igual. Así se instala en cualquier app (también una recién creada
con `sb new`) copiando sólo su carpeta.

Lo que un plugin puede importar:

- `@solobrand/*` (incluido `@solobrand/host/<módulo>`), `react`, `react-dom`, `react-router-dom`, `zod`;
- sus propios archivos;
- la entrada pública de un plugin que tenga en `requires` (`app/exports.ts`, `web/index`, `shared/index`).

| Parte | Módulo | Lado | Qué exporta |
|---|---|---|---|
| `team` | `@solobrand/host/team` | Worker | `requireManager(ctx)`: 401 sin sesión, 403 si no administra la app. **1.1:** `requirePermission(ctx, permiso)` (401 sin sesión, 403 si su rol no lo tiene) y `can(ctx, permiso)` |
| `http` | `@solobrand/host/http` | Worker | `bodyOf`, `dbOf`, `nowIso`, `idParam`, `invalid`, `fieldError`, `parseJson` (los implementa `@solobrand/plugins`) |
| `i18n` | `@solobrand/host/i18n` | navegador | `t`, `currentLocale`, `useLocale` |
| `api` | `@solobrand/host/api` | navegador | `api`, `useFailure`, `errorsOf`, `translate`, `Page`, `Errors` |
| `plugins` | `@solobrand/host/plugins` | navegador | `WebPluginEntry`, `webModules` |
| `media` | `@solobrand/host/media` | navegador | `uploadMedia`, `UploadError` |
| `media-server` | `@solobrand/host/media-server` | Worker | `importMedia(ctx, url, { kind: 'image' \| 'video', alt? })` → `{ id }`: guarda en la biblioteca de medios de la app un archivo de una URL https (el resultado de un servicio de IA); la app aplica sus topes de tamaño y el tipo real de los bytes (si no, 422). **Opcional, host 1.3** |
| `currency` | `@solobrand/host/currency` | Worker | `currencies(container)`: `{ base, display }` o `null`. **Opcional, host 1.1.** Si la app la tiene, manda sobre `currency` de `app.json` |
| `site` | `@solobrand/host/site` | navegador | `SiteFrame`, `SectionFrame`, `reader`, `SectionProps`, `setPageMeta`, `useAgency`, `agencyName`, `useSiteEnv`, `useText`, `SiteField`, `SiteNotFound`, `COUNTRIES`, `toE164`, `CtaButton`, `SectionHead`, `cx` |
| `site` | `@solobrand/host/site-shared` | ambos | `SiteModule`, `Localized`, `FactoryTemplate`, `DemoSource`, `validateLocalized`, `L`, `sec`, `page`, `cta`, `slot`, `demoImage` |

`HOST_PARTS` y `HOST_VERSION` (`@solobrand/plugins`) son la lista oficial. Cambiar una firma es un
cambio mayor del host.

**El plugin declara** en su manifiesto las partes que usa, como `consumes`:

```json
"targets": { "*": "*" },
"host": { "team": "^1", "http": "^1", "i18n": "^1", "site": { "range": "^1", "optional": true } }
```

`"targets": { "*": "*" }` dice que sirve a cualquier app. `sb generate` y el arranque rechazan un
plugin que pide una parte que la app no provee o provee en otra versión mayor
(`plugins.resolve.host_missing`, `host_version`), y un plugin que importa un módulo del host sin
declarar su parte (`plugins.compose.undeclared_host`).

**La app provee** el host en su carpeta `host/`, enlazada como paquete (`"@solobrand/host": "file:./host"`
en su `package.json`; `npm install` la enlaza y TypeScript, Vite, esbuild y Vitest la resuelven sin
configurar nada):

```json
// host/package.json
{
  "name": "@solobrand/host",
  "private": true,
  "type": "module",
  "host": { "team": "1.1.0", "http": "1.0.0", "i18n": "1.0.0", "api": "1.0.0", "plugins": "1.0.0" },
  "exports": { "./team": "./team.ts", "./http": "./http.ts", "./i18n": "./i18n.ts", "./api": "./api.ts", "./plugins": "./plugins.ts" }
}
```

Cada `host/<módulo>.ts` es una fachada que reexporta lo de la app y se comprueba contra su firma
(`hostCheck<HostTeam>({ requireManager })`). `sb generate` comprueba que cada parte declarada tiene
sus archivos y exporta todo lo que promete.

Una app de `sb new` trae `team`, `http`, `i18n`, `api` y `plugins`. `team` pregunta la habilidad
`team.manage`, que `AuthServiceProvider` da a los correos de `APP_MANAGERS` (separados por comas):
sin esa variable nadie administra la app. `media` y `site` los provee una app con biblioteca de
medios y sitio público (la base de ecommerce).

**`team` 1.1, permisos (P24-129, desde 0.1.35).** Un plugin que protege sus rutas con los
`permissions` de su manifiesto (`catalog.view`, `catalog.manage`…) declara `"host": { "team": "^1.1" }`
y usa `requirePermission(ctx, 'catalog.manage')` en vez de `requireManager`. La app decide qué rol
tiene qué permiso (una tabla rol → permiso, editable en su pantalla de equipo) y declara
`"team": "1.1.0"` en `host/package.json`; el generador y `sb verify --plugins` exigen entonces que
`host/team.ts` exporte también `requirePermission` y `can`. Una app que sigue en `team` 1.0.0 no
cambia, y un plugin que pide `^1.1` no se instala en ella. La plantilla de `sb new` ya trae 1.1:
quien administra tiene todos los permisos, y cualquier otro tiene un permiso cuando el gate lo
permite con ese mismo nombre (se define en `AuthServiceProvider`).

## Verificar los plugins: `sb verify --plugins`

Revisa cada plugin y tema de la app con las reglas que le permiten instalarse en cualquier app:

| Regla | Qué revisa |
|---|---|
| `manifest` | `plugin.json`/`theme.json` válidos, `id` = carpeta, que encaje con esta app (`targets`, `framework`, `requires`, contratos) |
| `lang` | `es` y `en` con las mismas claves, ninguna vacía, todas bajo su módulo |
| `imports` | sólo lo permitido (arriba); nada de la app por ruta relativa |
| `host` | cada `@solobrand/host/*` importado tiene su parte en `host`; la app la provee; `host/package.json` y sus fachadas están completos |
| `contracts` | cada `provide(x)` está en `provides` con la versión del contrato; cada `implementations(x)` ajeno, en `consumes`; cada `provides` tiene su `defineContract` |
| `middleware` | lo que nombran sus rutas y acciones existe aquí: del framework, de la app, o suyo (`limit:<nombre>` en `limits`), y está escrito como texto |
| `events` | lo que emite está en `events.emits`; lo que escucha, en `events.listens` |
| `tokens` | su mitad web sólo usa los tokens del tema (nada de colores fijos ni `dark:`); una excepción se justifica con `token-exempt:` |
| `texts` | cada `t('clave')` de su mitad web existe en `es` y `en` (suya o de la app) |

Termina con código 1 si encuentra algo. `npm run verify` de una app nueva ya lo corre.

## Activar y desactivar

- **Activar** se niega (`invalid_state`, `plugins.errors.requires_inactive`) mientras un plugin que
  requiere no esté activo en una versión que encaje.
- **Desactivar** se niega (`plugins.errors.required_by`) mientras un plugin activo lo requiera.
- Los **contratos** cuentan igual (desde 0.1.32, P24-141.1): activar se niega
  (`plugins.errors.contract_inactive`) si un contrato que consume, no `optional`, no tiene un
  proveedor **activo** en su rango; desactivar se niega (`plugins.errors.provides_required`) si es el
  último proveedor activo de un contrato que un plugin activo requiere. Un contrato que provee la app
  (`pluginsProvider({ provides })`) siempre cuenta.
- Los mensajes nombran los plugins por su `name` en el idioma de la petición («Pedidos todavía no se
  puede encender: antes enciende Catálogo»), y sus `params` traen también los ids (`missing`,
  `dependents`, `providers`) y los nombres (`*_es`, `*_en`). `states()` expone `requires`,
  `consumes` y `provides`, para que la pantalla de Módulos diga qué falta antes de intentarlo.
- Un renglón de un plugin que ya no está instalado se conserva (sus datos no se borran), pero
  nunca cuenta como activo.

## Secretos

Los ajustes `secret` se cifran con AES-GCM-256. La llave se deriva de `APP_KEY` (HKDF-SHA-256), cada
valor lleva su propio IV, y el id del plugin más la clave del ajuste van como datos adicionales:
un valor copiado a otro plugin o a otro ajuste no se abre. Un secreto que se deja vacío al guardar
conserva el que había. Nunca sale al navegador: la pantalla sólo sabe si hay uno guardado.
