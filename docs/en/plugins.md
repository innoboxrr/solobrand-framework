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
time wires the plugin migrations into `database/index.ts`. Its web entry is `web/index.tsx` (ready
for JSX), and `sb new`'s `tailwind.config.ts` scans `plugins/*/web` and `themes/*/web`, so the
classes of a plugin's screens reach the CSS (since 0.1.27; `sb upgrade`'s codemod adds it to an
older app). `sb make:theme acme.shop.aurora` creates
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
| `targets` | App name (`app.json` → `app`) → range of that app's version (its `package.json`). A plugin for another app does not get in. `"*": "*"` serves any app. |
| `host` | The parts of the [host contract](#the-host-contract-solobrand-host-host-1-x) it uses, with their range. |
| `framework` | Range of `@solobrand/*`. |
| `requires` | Other plugins with their range. Installed together; activated in order. |
| `permissions` | Each starts with `<module>.`. The app's roles receive them. |
| `settings` | [Validation](./validation) rules. The `secret` token marks a secret: stored encrypted, never returned. |
| `services` | The SoloBrand services it uses, so whoever installs it knows what it consumes. |
| `limits` | Its rate limits, used as `limit:<name>`. See [A plugin's limits](#a-plugin-s-limits-limits). |
| `actions_exempt` | Its webhooks that are not actions, each with its reason. See [A plugin's webhook](#a-plugin-s-webhook-actions-exempt). |
| `events` | What it emits and listens to. A plugin talks to another through events or what the other exports, never by importing its internal files. |

Accepted ranges: `*`, `1.2.3`, `^1.2.3`, `~1.2.3`, `>=1.2.3`, `>`, `<`, `<=`, partials (`1`, `1.2`,
`^0.2`) and several separated by a space (`>=1.0.0 <2.0.0`). Not `||`.

A theme (`theme.json`) carries only `id`, `version`, `name`, `description`, `publisher`, `targets`,
`framework` and `host`.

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
writes nothing and exits 1. The app must have been generated once before (a fresh `sb new` app
counts, even with no model yet).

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
      // The SoloBrand services linked to the app (since 0.1.42).
      linkedServices: platformLinkedServices,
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
- makes them signed-in by default (P24-249, since 0.1.62): every route outside `/api/public/…` and
  `/api/buyer/…` that its group does not already sign in (`auth`, `auth:<guard>`, `buyer`) gets `auth`,
  after `plugin:<id>` (inactive is still 404, not 401). A route that must answer without a session
  elsewhere (a file at the site's root) goes in the entry's `publicRoutes`,
  mounted as written: `defineAppPlugin({ routes, publicRoutes: (r) => r.get('/feed.xml', feed) })`;
- reads the plugins' states and settings once per request: routes, actions, contracts and listeners see the same, and what is
  turned on or off shows on the next request (`ctx.app` is the application as seen from that request);
  a listener is handed that same view, with the context and the person who caused the event: **it is no permission**. That the
  event happened does not say that person may do what the listener does;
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

### Scheduled tasks

A plugin adds no crons to `wrangler.jsonc`: it declares tasks in `scheduled` and they ride the app's
two crons (every 5 minutes and the daily one). The cron in `src/worker.ts` calls
`runPluginTasks(app, plugins, controller, { dailyCron: PRUNE_CRON })` on every tick, and a task runs
only when it is due **and** its plugin is active (P24-127, since 0.1.29; `sb upgrade` adds it with
codemod 0.1.29):

```ts
export default defineAppPlugin({
  scheduled: [
    { name: 'abandoned-carts', every: 'hourly', run: (app, at) => remindAbandonedCarts(app, at) },
    { name: 'low-stock', every: 'daily', run: (app) => alertLowStock(app) },
  ],
});
```

- `every`: `every_5_minutes` (each 5-minute tick), `hourly` (the first tick of each hour, UTC) or
  `daily` (the daily cron).
- `name` is kebab-case and unique within the plugin; the composition refuses a bad task.
- They run one after another, in dependency order, with the app booted. One that throws is logged as
  `plugins.task_failed` (`<id>:<name>`) and stops neither the others nor the rest of the cron.
- A task must be safe to repeat (a tick may be retried): mark what it already did.

## A plugin's actions (`plugin.json` → `actions`)

What a plugin **does** with data is declared as actions, exactly like `app.json` → `actions`
(proposal «apps are born with MCP», §3.2): who may, the risk, how it is undone, what it spends and
where it is called from. Its screen route, the app's MCP, SoloBrand's door and the audit all come
from that declaration. Optional: a `plugin.json` without `actions` is still valid.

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

Besides the rules of every action (`label` in both languages, money or irreversible ⇒ `confirm`,
`confirm` ⇒ never `auto`, credits with their services…), a plugin's:

- the id starts with its **module** (the id's last segment, `-` → `_`:
  `solobrand.ecommerce.ai-search` → `ai_search.search_products`);
- `who.permission` is one of its `permissions`, every `services` one of its `services` and `events`
  one of its `events.emits`; `undone_by` is another action **of the same plugin**;
- its `route` (optional) is under `/api/`, never a `GET` that writes, and where its `who` can reach
  it: under `/api/public/…` exactly when it is `public`, under `/api/buyer/…` exactly when it is for
  buyers, and with `:id` when it works on a record (`record`), its only param;
- a `public` action spends no credits (a guest never spends);
- its id cannot be one of the app's actions (`sb generate` refuses it) nor another plugin's.

**The code** goes in the plugin's entry, by id; the declaration is not repeated:

```ts
// plugins/solobrand.ecommerce.orders/app/index.ts
import { defineAppPlugin, pluginAction } from '@solobrand/plugins';

export default defineAppPlugin({
  actions: {
    'orders.refund_order': pluginAction<Order>({
      // The row, filtered by its owner: someone else's is «not found» (404), never 403.
      load: (call, id) => findOrder(call.context, Number(id), call.principal.id),
      handle: (call, input, order) => refund(call.context, order!, input['reason']),
    }),
  },
});
```

The composition joins both halves (`plugins.actions`, each with its `plugin`) and fails when a
declared action has no code, when code comes for an undeclared one, or when a `record` action has
no `load`.

**Its route goes through the runner.** When the action declares `route`, `pluginsProvider` mounts it
behind `plugin:<id>` and signed-in by default, like the plugin's other routes, and runs it through
the runner (surface `ui`): the same gates (permission, scope, validation, audit) as the MCP and
SoloBrand. The route has no logic of its own any more: the plugin does not write it in `routes`. The
input is the body (or the query for `GET`/`DELETE`); `:id` is the record and an `id` in the body
never picks it. A key (token) on a screen route is `surface_off`: keys use the
app's MCP. On the screen, the click is the «yes» of a `confirm` action.

For buyer actions, pass who the request's buyer is:

```ts
import { currentBuyer } from '@solobrand/buyers';

pluginsProvider({ set: plugins, actions: { buyer: currentBuyer } });
```

What a buyer or a guest spends on the screen is paid by the app's owner: an action whose `credits`
is not `none`, run by a buyer, takes from their daily cap (no cap: `credit_cap_missing`; over it:
`credit_cap_reached`), and a guest never spends (`forbidden`), exactly as through the MCP, except in an action
with [`public_credits`](#a-public-action-that-spends-credits-public_credits). Only the
app's own team on its screen spends without that cap.

**Off = no actions.** While the plugin is off its routes are a 404 and its actions do not exist on
any surface (`unknown_action`). The app's runner (its MCP, SoloBrand's door) gets the plugins'
actions along with its own, and the `pluginActionActive` gate:

```ts
import { createActionRunner, requestRunnerOptions } from '@solobrand/actions';
import { pluginActionActive } from '@solobrand/plugins';
import { actions } from '../app/actions.generated.js';
import { plugins } from '../app/plugins.generated.js';

const runner = createActionRunner({ ...requestRunnerOptions(ctx), actions: [...actions, ...plugins.actions], active: pluginActionActive });
```

Migrating a plugin means moving the code of each route that writes into its action and deleting the
route from `routes`: every app that uses it lowers its baseline of routes without an action at once
(start with the store's: orders, coupons, catalog).

## A plugin's limits (`limits`)

An app's named middleware (`cart`, `public-form`…) is that app's: another may not have it. A plugin that needs a rate limit
brings it (since 0.2.18):

```json
"framework": "^0.2.18",
"limits": { "cart": [{ "max": 120, "perSeconds": 60 }, { "max": 2000, "perSeconds": 3600 }] }
```

```ts
router.group({ prefix: '/api/public/cart', middleware: ['limit:cart'] }, (r) => { /* … */ });
```

In an action, `"middleware": ["limit:cart"]`. One to four windows, and all of them hold. It counts per signed-in person and,
without a session, per IP, in the app's database; past it, 429. The daily cron deletes the counters that ended. `limit:cart` is always that plugin's own: it never meets
the app's `cart` nor another plugin's.

Anything else its routes name must come from the framework (`auth`, `auth:…`, `scope:…`, `verified`, `guest`, `plugin:…`, and
`buyer` in an app with buyers) or from the app. Otherwise `sb generate` and `sb verify --plugins` fail and say what is
missing and where. If it still reaches an app that lacks it, **that plugin does not start and the app goes on**: its routes
answer 404; its actions, listeners and contracts are off, like the plugins that require it; turning it on answers 409, and
the log says `plugins.not_started` with what is missing. `GET /api/plugins` carries it in `missingMiddleware`. Its
scheduled tasks do not run either.

## A plugin's webhook (`actions_exempt`)

Every route that writes is an action, a plugin's too. The exception is a provider's signed notification: a machine calls
it, not a person. The plugin declares it in its `plugin.json`, and the app that installs it leaves its `app.json` alone
(since 0.2.18):

```json
"framework": "^0.2.18",
"actions_exempt": {
  "POST /api/public/payments/webhook/:gateway": "The gateway calls it, not a person: each one checks its signature or answers 401."
}
```

- Only `POST /api/public/<module>/webhook…` (or `webhooks`), with the plugin's own module. A route of the app, of another
  plugin, of the panel or of a buyer makes the manifest invalid. The reason has 10 to 300 characters.
- `framework` may not admit 0.2.17 or earlier: they do not know the field and would refuse the plugin.
- The plugin must register it in its `routes`, written literally and with no middleware, on it or on its group,
  but [its own limits](#a-plugin-s-limits-limits) (`limit:…`); no `.throttle(…)` either. With a session, a person makes the change: it is an action.
- It holds only for the route that plugin registers: the same route in the app or in another plugin stays locked.
- With the plugin off, the route answers 404, like the rest.

`sb verify` lists every exemption with its reason (an advisory) and fails when one does not comply; the app's contract test
checks it at run time. **No check can tell from the code that it refuses an unsigned call:** write that test in your
plugin.

## SoloBrand services in a plugin

A plugin that uses AI or another SoloBrand service (P24-113, since 0.1.34) declares it in its
`plugin.json` and calls it with its own client, never the app's:

```jsonc
// plugins/solobrand.ecommerce.ai-search/plugin.json
"services": ["ai.chat"]
```

```ts
import { pluginServices } from '@solobrand/plugins/services';

const ai = pluginServices(ctx.container, 'solobrand.ecommerce.ai-search');
const r = await ai.call<{ text: string }>('ai.chat', { messages }, { idempotencyKey });
```

- It only calls a service in its `services`, and only while the plugin is **active**.
  `operations.get` (reading an async service's result) needs no declaring: any plugin with a
  service may call it, and it never counts as unlinked (since 0.1.45). Otherwise it
  answers an error (`plugins.errors.service_undeclared` or `service_inactive`) without reaching
  SoloBrand.
- Every call carries **`X-SoloBrand-Caller: plugin:<id>`**: the metadata SoloBrand uses to attribute
  the spend to a plugin inside the app and show it in the app's usage. It is informative: it
  authorizes nothing.
- `sb verify --plugins` (rule `services`) flags a plugin that uses `platformToken` or
  `createPlatformClient` directly, or calls a literal service it did not declare.

**This enforcement is on the app's side.** The app's code, or a plugin that skips this client, can
call any service with the app's token. The real spending boundary stays SoloBrand's: the per-app
token and `CreditService`, which hold and charge the workspace's credits whoever called.

### A public action that spends credits (`public_credits`)

A guest does not spend the owner's credits, with one exception (since 0.2.19): a plugin's public read that declares it, such as
a store's AI search.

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
  // The only place that may call SoloBrand, and once.
  paid: async (call, input) => {
    const r = await pluginServices(call.context.container, ID).call('ai.search', { query: input['query'], catalog });
    return r.ok ? toFilters(r.value) : null;
  },
  // Always runs. With no answer (`data: null`) the store goes on without AI.
  handle: (call) => (call.paid?.data as Filters | null) ?? { category: null, q: null },
}),
```

**The framework enforces the cap, not the plugin**:

- `daily` is **credits** per (UTC) day for the whole store, not calls; `per_run` is what each run holds before calling. It is held
  in one statement: many runs at once cannot pass the cap. The hold then becomes the `credits` SoloBrand answers (all of it when it
  does not say; none when it did not run it). If the database cannot count, nothing is spent.
- Fixed ceilings nothing raises: 5 credits per run and **300 a day across every public action of the app**.
- `per_run` is what is held, not a limit in SoloBrand: if a run charges more, the day counts it whole, over the cap too, the rest
  of the day goes on without AI, and it is logged. Declare it above the real cost.
- Outside `paid()` that request's SoloBrand client refuses (`actions.error.public_service`), and sends no mail either.
- The same question (ignoring case and spacing) is answered from memory for 24 hours, uncharged. Its hash is kept, not its text;
  what `paid()` returns is kept: let it say **what** came out (filters or ids), never its price or stock, nor anything about the
  person asking. `handle()` always runs and reads price, stock and visibility at that moment, so an answer from memory never shows
  something hidden.
- `call.paid.status` says what happened: `answered`, `remembered`, `off`, `capped` or `unavailable`. None is an error.

**It is born off.** Whoever administers plugins turns it on, accepting a daily maximum:

| Route | What it does |
|---|---|
| `GET /api/plugins/:id/public-credits` | Each action: `active`, `daily`, `dailyMax`, `perRun`, `spentToday`, `refusedToday`, `reachedAt` |
| `PUT /api/plugins/:id/public-credits/:action` | `{ "active": true, "daily": 500 }`, or `{ "active": false }` |

Each action also carries `cost`: the most it may cost per day and per month, in credits and in dollars (`perCredit` is a credit's
nominal value; packs are cheaper). The screen shows `dailyMax` and `cost` before turning it on and sends the number the person saw. It may be lower, never higher. What was
accepted stays: when an update of the plugin raises its `daily`, the store's does not rise.

**When the cap is reached**, `actions.public_credits_reached` is emitted on `app.events` once a day per action
(`{ action, plugin, day, cap, by }`; `by: 'app'` when it was the app's ceiling). The framework does not know who the owners are:
the app listens and writes to them.

**A plugin that already spent in public** with a route and a cap of its own moves to the action without going off where it was on.
`continuePublicCredits` goes in its migration: it only turns on where the plugin **is already active**, with the cap that `SELECT`
reads, in credits per day (`NULL` leaves it off).

```ts
up: (schema) => continuePublicCredits(schema, ID, 'ai_search.find_products', 'SELECT … * 5 FROM …'),
```

`plugin.json` is refused unless the action is exactly that: `who: { public: true }`, `kind: read`, `risk: safe`,
`surfaces: ["ui"]` (never MCP, flow or assistant), `POST /api/public/…`, no `record`, `events` or `cookies`; only the services
`ai.search` and `ai.recommend`; a `limit:` of its own with a window of a minute or more and at most 60 requests; up to 8 input
fields, texts of `max:500` or less; and a declared `output` with no e-mail, phone, `json` or `secret`. The text arrives clean (no
control or invisible characters). `sb verify` **always lists** it with its caps, and the migration that keeps it on too: without
blocking, for whoever reviews. `app.json` cannot declare it.

Like the rest of this section it holds on the app's side: a `fetch` of its own skips it. What stops such an app is SoloBrand:
a cap per app and **month** across all its services (2,000 credits unless changed), its switches and the balance. It has no cap per
app and day.

### Linked services and quotas (since 0.1.42)

With `pluginsProvider({ …, linkedServices: platformLinkedServices })` (from
`@solobrand/plugins/services`; the template has it and codemod 0.1.42 adds it to
`bootstrap/app.ts`), the registry asks SoloBrand which services are linked to the app
(`services.linked`, P24-114):

- A plugin is **not turned on** while any of its `services` is not linked: 409
  `plugins.errors.service_unlinked`. Activation asks without cache. The text names services for
  people, never by id (since 0.1.58): it uses `plugins.service.<id with _>` from the app's `lang/`
  in es and en (`"plugins.service.ai_listing_copy": "Textos con IA"`); when a name is missing it
  says `plugins.errors.service_unlinked_unnamed` (how many, no ids). `params.services` keeps the ids
  for a screen.
- `GET /api/plugins` (`states()`) carries per plugin `servicesLinked` (`true`, `false`, or `null`
  when it could not be told), `servicesMissing` and `serviceQuotas`: per service
  `{ calls_per_month, calls_used, credits_per_month, credits_used }` (a `null` limit is no limit),
  or `null` when SoloBrand sends no quota. Cached a minute per isolate.
- When SoloBrand does not answer or the app is not linked yet, it does not block
  (`servicesLinked: null`): SoloBrand still refuses an unlinked service's call and spend.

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

## The host contract (`@solobrand/host/*`, host 1.x)

A plugin is **agnostic to the app**: it imports nothing of it except the **host contract**, the
part every app exposes the same way. So it installs in any app (a fresh `sb new` one too) by
copying its folder only.

What a plugin may import:

- `@solobrand/*` (`@solobrand/host/<module>` included), `react`, `react-dom`, `react-router-dom`, `zod`;
- its own files;
- the public entry of a plugin in its `requires` (`app/exports.ts`, `web/index`, `shared/index`).

| Part | Module | Side | What it exports |
|---|---|---|---|
| `team` | `@solobrand/host/team` | Worker | `requireManager(ctx)`: 401 without a session, 403 when not a manager of the app. **1.1:** `requirePermission(ctx, permission)` (401 without a session, 403 when the member's role lacks it) and `can(ctx, permission)` |
| `http` | `@solobrand/host/http` | Worker | `bodyOf`, `dbOf`, `nowIso`, `idParam`, `invalid`, `fieldError`, `parseJson` (implemented by `@solobrand/plugins`) |
| `i18n` | `@solobrand/host/i18n` | browser | `t`, `currentLocale`, `useLocale` |
| `api` | `@solobrand/host/api` | browser | `api`, `useFailure`, `errorsOf`, `translate`, `Page`, `Errors` |
| `plugins` | `@solobrand/host/plugins` | browser | `WebPluginEntry`, `webModules` |
| `media` | `@solobrand/host/media` | browser | `uploadMedia`, `UploadError` |
| `media-server` | `@solobrand/host/media-server` | Worker | `importMedia(ctx, url, { kind: 'image' \| 'video', alt? })` → `{ id }`: stores a file from an https URL (an AI service's result) in the app's media library; the app enforces its size limits and the bytes' type (422 otherwise). **Optional, host 1.3** |
| `currency` | `@solobrand/host/currency` | Worker | `currencies(container)`: `{ base, display }` or `null`. **Optional, host 1.1.** When the app has it, it wins over app.json's `currency` |
| `site` | `@solobrand/host/site` | browser | `SiteFrame`, `SectionFrame`, `reader`, `SectionProps`, `setPageMeta`, `useAgency`, `agencyName`, `useSiteEnv`, `useText`, `SiteField`, `SiteNotFound`, `COUNTRIES`, `toE164`, `CtaButton`, `SectionHead`, `cx` |
| `site` | `@solobrand/host/site-shared` | both | `SiteModule`, `Localized`, `FactoryTemplate`, `DemoSource`, `validateLocalized`, `L`, `sec`, `page`, `cta`, `slot`, `demoImage` |

`HOST_PARTS` and `HOST_VERSION` (`@solobrand/plugins`) are the official list. Changing a signature
is a major change of the host.

**The plugin declares** the parts it uses in its manifest, like `consumes`:

```json
"targets": { "*": "*" },
"host": { "team": "^1", "http": "^1", "i18n": "^1", "site": { "range": "^1", "optional": true } }
```

`"targets": { "*": "*" }` says it serves any app. `sb generate` and the boot refuse a plugin that
needs a part the app does not provide, or provides in another major (`plugins.resolve.host_missing`,
`host_version`), and a plugin that imports a host module without declaring its part
(`plugins.compose.undeclared_host`).

**The app provides** the host in its `host/` folder, linked as a package (`"@solobrand/host":
"file:./host"` in its `package.json`; `npm install` links it and TypeScript, Vite, esbuild and
Vitest resolve it with no configuration):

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

Each `host/<module>.ts` is a facade that re-exports the app's own and checks itself against its
signature (`hostCheck<HostTeam>({ requireManager })`). `sb generate` checks that every declared part
has its files and exports everything it promises.

An `sb new` app comes with `team`, `http`, `i18n`, `api` and `plugins`. `team` asks the
`team.manage` ability, which `AuthServiceProvider` grants to the e-mails in `APP_MANAGERS`
(comma-separated): without it nobody manages the app. `media` and `site` come from an app with a
media library and a public site (the ecommerce base).

**`team` 1.1, permissions (P24-129, since 0.1.35).** A plugin that guards its routes with its
manifest's `permissions` (`catalog.view`, `catalog.manage`…) declares `"host": { "team": "^1.1" }` and
calls `requirePermission(ctx, 'catalog.manage')` instead of `requireManager`. The app decides which
role holds which permission (a role → permission table, editable on its team screen) and declares
`"team": "1.1.0"` in `host/package.json`; the generator and `sb verify --plugins` then require
`host/team.ts` to export `requirePermission` and `can` too. An app still on `team` 1.0.0 does not
change, and a plugin asking `^1.1` does not install in it. `sb new`'s template comes with 1.1:
managers hold every permission, anyone else holds one when the gate allows it under that same name
(defined in `AuthServiceProvider`).

## Verifying the plugins: `sb verify --plugins`

Checks every plugin and theme of the app against the rules that let it install in any app:

| Rule | What it checks |
|---|---|
| `manifest` | valid `plugin.json`/`theme.json`, `id` = folder, fit with this app (`targets`, `framework`, `requires`, contracts) |
| `lang` | `es` and `en` with the same keys, none empty, all under its module |
| `imports` | only what is allowed (above); nothing of the app by relative path |
| `host` | every imported `@solobrand/host/*` has its part in `host`; the app provides it; `host/package.json` and its facades are complete |
| `contracts` | every `provide(x)` is in `provides` at the contract's version; every `implementations(x)` of someone else's, in `consumes`; every `provides` has its `defineContract` |
| `middleware` | what its routes and actions name exists here: the framework's, the app's, or its own (`limit:<name>` in `limits`), and is written as text |
| `events` | what it emits is in `events.emits`; what it listens to, in `events.listens` |
| `tokens` | its web half only uses the theme's tokens (no fixed colours nor `dark:`); an exception says why with `token-exempt:` |
| `texts` | every `t('key')` of its web half exists in `es` and `en` (its own or the app's) |

It exits 1 on any finding. A new app's `npm run verify` already runs it.

## Activating and deactivating

- **Activate** is refused (`invalid_state`, `plugins.errors.requires_inactive`) while a plugin it
  requires is not active in a fitting version.
- **Deactivate** is refused (`plugins.errors.required_by`) while an active plugin requires it.
- **Contracts** count the same (since 0.1.32, P24-141.1): activate is refused
  (`plugins.errors.contract_inactive`) when a contract it consumes, not `optional`, has no **active**
  provider in range; deactivate is refused (`plugins.errors.provides_required`) when it is the last
  active provider of a contract an active plugin requires. A contract the app provides
  (`pluginsProvider({ provides })`) always counts.
- The messages name plugins by their `name` in the request's language ("Orders cannot be turned on
  yet: first turn on Catalog"); their `params` also carry the ids (`missing`, `dependents`,
  `providers`) and the names (`*_es`, `*_en`). `states()` exposes `requires`, `consumes` and
  `provides`, so the Modules screen can say what is missing before trying.
- The row of a plugin that is no longer installed is kept (its data is not deleted), but it never
  counts as active.

## Secrets

`secret` settings are encrypted with AES-GCM-256. The key is derived from `APP_KEY` (HKDF-SHA-256),
each value has its own IV, and the plugin id plus the setting key go in as additional data: a value
copied into another plugin or another setting does not open. A secret left empty when saving keeps
the stored one. It never reaches the browser: the screen only knows whether one is stored.
