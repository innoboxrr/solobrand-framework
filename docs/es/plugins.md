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
primera vez conecta las migraciones de los plugins en `database/index.ts`.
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
| `targets` | Nombre de app (`app.json` → `app`) → rango de la versión de esa app (su `package.json`). Un plugin para otra app no entra. |
| `framework` | Rango de `@solobrand/*`. |
| `requires` | Otros plugins con su rango. Se instalan juntos; se activan en orden. |
| `permissions` | Cada una empieza con `<módulo>.`. Los roles de la app las reciben. |
| `settings` | Reglas de [validación](./validation). El token `secret` marca un secreto: se guarda cifrado y nunca se devuelve. |
| `services` | Los servicios de SoloBrand que usa, para que quien lo instala sepa qué consume. |
| `events` | Lo que emite y escucha. Un plugin habla con otro por eventos o por lo que el otro exporta, nunca importando sus archivos internos. |

Rangos aceptados: `*`, `1.2.3`, `^1.2.3`, `~1.2.3`, `>=1.2.3`, `>`, `<`, `<=`, parciales (`1`,
`1.2`, `^0.2`) y varios separados por espacio (`>=1.0.0 <2.0.0`). `||` no.

Un tema (`theme.json`) lleva sólo `id`, `version`, `name`, `description`, `publisher`, `targets` y
`framework`.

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
no escribe nada y termina con código 1. La app tiene que haberse generado una vez antes.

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

## Activar y desactivar

- **Activar** se niega (`invalid_state`, `plugins.errors.requires_inactive`) mientras un plugin que
  requiere no esté activo en una versión que encaje.
- **Desactivar** se niega (`plugins.errors.required_by`) mientras un plugin activo lo requiera.
- Un renglón de un plugin que ya no está instalado se conserva (sus datos no se borran), pero
  nunca cuenta como activo.

## Secretos

Los ajustes `secret` se cifran con AES-GCM-256. La llave se deriva de `APP_KEY` (HKDF-SHA-256), cada
valor lleva su propio IV, y el id del plugin más la clave del ajuste van como datos adicionales:
un valor copiado a otro plugin o a otro ajuste no se abre. Un secreto que se deja vacío al guardar
conserva el que había. Nunca sale al navegador: la pantalla sólo sabe si hay uno guardado.
