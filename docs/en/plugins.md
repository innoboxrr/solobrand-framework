---
title: Plugins and themes (plugin@1, theme@1)
outline: deep
---

# Plugins and themes (`plugin@1`, `theme@1`)

A **plugin** is a whole module of the app (coupons, shipping, reviews…) living in its own folder,
`plugins/<id>/`. A **theme** is a site template in `themes/<id>/`. It is the WordPress, PrestaShop
or Moodle model, with one difference that comes from Cloudflare: a Worker does not load code at
runtime. That is why **installing** and **activating** are different things.

| | What it does | How long |
|---|---|---|
| **Install** | Copy the plugin folder into the app, `sb generate`, build and deploy | One build |
| **Activate / deactivate** | A row in the app's D1 (`_plugin_states`) | Immediate, no build |
| **Uninstall** | Deactivate, remove the folder, `sb generate`, build. Its tables **stay** | One build |

A deactivated plugin is gone end to end: its routes answer 404, its event listeners do not run,
the app does not draw it. Activating it again loses nothing.

The package is `@solobrand/plugins`. Do not mix up app plugins with **SoloBrand services**
([Services](./services)): a service belongs to the platform and is paid by the workspace that hosts
the app; a plugin is app code.

## A plugin folder

```
plugins/acme.shop.coupons/
  plugin.json          the manifest (plugin@1)
  app/index.ts         Worker routes, listeners and bindings  (optional)
  migrations/index.ts  its tables                             (optional)
  web/index.ts(x)      what it adds to the browser            (optional)
  shared/index.ts      what Worker and browser share          (optional)
  lang/es.json, en.json
```

`sb make:plugin acme.shop.coupons` creates it with a manifest targeting **this** app, and the first
time wires the plugin migrations into `database/index.ts`. `sb make:theme acme.shop.aurora` creates
a theme.

## The manifest (`plugin.json`)

```json
{
  "$schema": "https://solobrand.ai/schemas/plugin@1.json",
  "id": "acme.shop.coupons",
  "version": "1.0.0",
  "name": { "es": "Cupones", "en": "Coupons" },
  "description": { "es": "Códigos promocionales.", "en": "Promo codes." },
  "publisher": "acme",
  "targets": { "shop": "^1.0" },
  "framework": "^0.1",
  "requires": { "acme.shop.orders": "^1.0" },
  "permissions": ["coupons.view", "coupons.manage"],
  "settings": { "max_per_order": "integer|min:1|max:10", "api_key": "secret|required|string|max:200" },
  "services": ["ai.search"],
  "events": { "emits": ["coupon.applied"], "listens": ["order.paid"] }
}
```

| Field | Rule |
|---|---|
| `id` | `<publisher>.<app>.<module>`, three or more lowercase segments. Never changes. The folder has the same name. The **module** is the last segment. |
| `version` | Exact semver (`1.2.3`). |
| `name`, `description` | In `es` **and** `en`. |
| `targets` | App name (`app.json` → `app`) → range of that app's version (its `package.json`). A plugin for another app does not get in. |
| `framework` | Range of `@solobrand/*`. |
| `requires` | Other plugins with their range. Installed together; activated in order. |
| `permissions` | Each starts with `<module>.`. The app's roles receive them. |
| `settings` | [Validation](./validation) rules. The `secret` token marks a secret: stored encrypted, never returned. |
| `services` | The SoloBrand services it uses, so whoever installs it knows what it consumes. |
| `events` | What it emits and listens to. A plugin talks to another through events or what the other exports, never by importing its internal files. |

Accepted ranges: `*`, `1.2.3`, `^1.2.3`, `~1.2.3`, `>=1.2.3`, `>`, `<`, `<=`, partials (`1`, `1.2`,
`^0.2`) and several separated by a space (`>=1.0.0 <2.0.0`). Not `||`.

A theme (`theme.json`) carries only `id`, `version`, `name`, `description`, `publisher`, `targets`
and `framework`.

## A plugin's migrations

A plugin only creates **its own** tables, prefixed with its module (`coupons_…`; a dash becomes `_`),
and its migrations are named `<date>_<module>_…`:

```ts
// plugins/acme.shop.coupons/migrations/index.ts
import type { Migration } from '@solobrand/db';

export const migrations: readonly Migration[] = [
  {
    name: '2026_12_01_100000_coupons_create_coupons_table',
    up: (schema) => schema.create('coupons', (t) => { t.id(); t.string('code', 40).unique(); t.timestamps(); }),
    down: (schema) => schema.dropIfExists('coupons'),
  },
];
```

A migration with another prefix, or with another migration's name, fails the boot.

## The composition: `sb generate` writes it

`sb generate` reads `plugins/*/plugin.json` and `themes/*/theme.json`, checks that everything fits
(valid manifests, for this app and this version, dependencies present and without cycles) and
writes:

| File | What it exports |
|---|---|
| `app/plugins.generated.ts` | `plugins` (the set, in dependency order) and `pluginMigrations` |
| `web/src/plugins.generated.ts` | `webPlugins`: `[{ id, kind, entry }]` for what has a `web` layer |
| `shared/plugins.generated.ts` | `sharedPlugins`, the same for the `shared` layer |

### Its texts

Each plugin's (or theme's) `lang/es.json` and `lang/en.json` go into the composition by themselves:
the Worker's in `plugins.messages` (registered by `pluginsProvider`) and the browser's in each
`webPlugins` entry (`messages`). The app wires nothing. Rules: both languages with the same keys,
none empty, and every key starts with `<module>.` (a plugin cannot overwrite the app's or another
plugin's texts). **The app wins:** a key the app already has in its own `lang/` is not overwritten,
so an agency rewords a plugin without touching its folder and an update does not take it away.

They are **generated** files: `sb guard` refuses a hand edit. When something does not fit,
`sb generate` writes nothing and names every problem. At boot, `definePlugins` checks it all again.

### Only the composition: `sb generate --plugins`

After a plugin folder is copied in or taken out (SoloBrand's marketplace does exactly that),
`sb generate --plugins` writes **only** the composition and its entries in
`.solobrand/manifest.json`. It touches no other generated file, not even one edited outside its
huecos: `sb guard` keeps reporting that, this command never "fixes" it. It runs the same checks as
`sb generate` (manifest, texts, migration prefixes, imports between plugins) and, when one fails,
writes nothing and exits 1. The app must have been generated once before.

## Wiring it into the app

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
      // Who configures plugins: the app's administrators. Without it there are no admin routes.
      authorize: (ctx) => ctx.user !== null && isAdministrator(ctx.user),
      adminMiddleware: ['auth'],
    }),
  ];
}
```

```ts
// database/index.ts — sb make:plugin adds it the first time
import { pluginMigrations } from '../app/plugins.generated.js';
export const allMigrations: readonly Migration[] = [...authMigrations, /* … */ ...migrations, ...pluginMigrations];
```

`pluginsProvider`:

- mounts every plugin's routes behind `plugin:<id>` (a plugin cannot forget it);
- registers its listeners and only calls them while it is active;
- exposes `GET /api/plugins/active` (public: which plugins are on, nothing else), so the frontend
  hides what is off;
- with `authorize`: `GET /api/plugins` (each plugin with its state, its `settings` —each setting's
  rule, to draw the form; the label is the text `<module>.settings.<key>`— and its `services`), `POST /api/plugins/:id/activate`,
  `POST /api/plugins/:id/deactivate`, `GET` and `PUT /api/plugins/:id/settings`.

The `plugin:<id>` middleware also works on the app's own routes:
`router.get('/reports/coupons', h).middleware('plugin:acme.shop.coupons')`.

## Inside a plugin

```ts
// plugins/acme.shop.coupons/app/index.ts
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

Its settings, from the Worker:

```ts
const registry = ctx.container.make(pluginsToken);
const max = await registry.setting('acme.shop.coupons', 'max_per_order');
const key = await registry.secret('acme.shop.coupons', 'api_key'); // server only
```

## A plugin using another

A plugin talks to another through events or through what the other **exports**: its
`app/exports.ts` (the Worker side: functions, types), its `web/index` and its `shared/index`.
Nothing else; its other files are internal and an update may move them. And only from a plugin it
names in `requires`, so it is installed, in a fitting version, and activated first.

```ts
// plugins/acme.shop.orders/app/index.ts
import { currentPrice } from '../../acme.shop.catalog/app/exports.js';
```

`sb generate` (and `sb verify`) reads every plugin's imports and refuses those that reach another
plugin's internal file (`plugins.compose.internal_import`) or a plugin missing from `requires`
(`plugins.compose.undeclared_import`).

## Contracts: `provides` and `consumes`

`requires` ties a plugin to another **specific** one. A contract ties it to a **capability**:
"something that charges" (`payments.gateway`), whether it is Mercado Pago or Stripe. So a plugin
depends neither on the app's inside nor on another plugin, and works the same in any app its
`targets` names (one of SoloBrand's or one built from scratch).

```jsonc
// plugins/solobrand.payments.stripe/plugin.json
"provides": { "payments.gateway": "1.0.0" }
// plugins/solobrand.ecommerce.orders/plugin.json
"consumes": { "payments.gateway": "^1", "shipping.rates": { "range": "^1", "optional": true } }
```

Whoever uses the contract **defines** it and exports it from its public entry; whoever implements
it hands it over in its `app/index.ts`; whoever consumes it asks the registry:

```ts
// the one that defines it (e.g. solobrand.payments, app/exports.ts)
export const gatewayContract = defineContract<PaymentGateway>('payments.gateway', '1.0.0');
// a provider (app/index.ts)
export default defineAppPlugin({ provides: [provide(gatewayContract, stripeGateway)] });
// a consumer
const gateways = await ctx.container.make(contractsToken).implementations(gatewayContract);
```

- Only **active** plugins answer, and only those of the same **major** as the version the consumer
  was written against (semver: a new major is a different shape).
- `sb generate` and the boot fail when a required contract has no provider in its range
  (`plugins.resolve.no_provider`, `plugins.resolve.contract_version`); an `optional` one may be missing.
- What the code hands over must be what `plugin.json` says, version included
  (`plugins.compose.undeclared_provision`, `provision_version`, `missing_provision`).
- The app can provide contracts to its plugins too (`pluginsProvider({ provides })`, always on):
  its side of what a plugin must not touch from inside.

## Activating and deactivating

- **Activate** is refused (`invalid_state`, `plugins.errors.requires_inactive`) while a plugin it
  requires is not active in a fitting version.
- **Deactivate** is refused (`plugins.errors.required_by`) while an active plugin requires it.
- The row of a plugin that is no longer installed is kept (its data is not deleted), but it never
  counts as active.

## Secrets

`secret` settings are encrypted with AES-GCM-256. The key is derived from `APP_KEY` (HKDF-SHA-256),
each value has its own IV, and the plugin id plus the setting key go in as additional data: a value
copied into another plugin or another setting does not open. A secret left empty when saving keeps
the stored one. It never reaches the browser: the screen only knows whether one is stored.
