---
title: Actions
outline: deep
---

# Actions

In a SoloBrand app, **everything that reads or changes data is a declared action**: who may run it,
how risky it is, how it is undone, what it spends and where it may be called from. From that
declaration come the screen route, the app's own MCP, what SoloBrand (its MCP, its orb and its
flows) can do in it, and the tests that guarantee it. There is no hand-written tool list: the
catalog is the code.

## What an action is

An action has a permanent id shaped `<module>.<verb>_<noun>`, snake_case and in English
(`bookings.confirm_booking`). Recipes, flows and MCP clients store that id, so it **never changes**:
to rename one, declare a new action and deprecate the old one.

Every way of calling an action goes through **the same runner** (`@solobrand/actions`):

| Surface | Who calls | Credential |
|---|---|---|
| `ui` | The app's screen (a person pressing a button) | A session only, never a key |
| `mcp` | An app user's Claude (or any MCP client) | Their `sb_` token with its scopes, or their OAuth connection |
| `solobrand` | SoloBrand's MCP, orb and flows | A call signed with the app's key |
| `assistant` | The app's assistant, with whoever is signed in | That person's session |
| `flow` | The app's automations (phase 2) | — |

Every result has the same shape on every surface:

```json
{ "ok": false, "status": 404, "error": { "code": "not_found", "message": "Not found." } }
```

## Declaring one in app.json

What is not CRUD is declared under `actions` in `app.json`:

```json
{
  "actions": {
    "bookings.confirm_booking": {
      "label": { "es": "Confirmar reserva", "en": "Confirm booking" },
      "record": "Booking",
      "input": { "note": "string|max:200|nullable" },
      "output": { "status": "enum:pending,confirmed,cancelled" },
      "who": { "owner": true },
      "risk": "review",
      "undone_by": "bookings.update_booking",
      "route": "POST /api/bookings/:id/confirm",
      "events": "booking.confirmed"
    }
  }
}
```

`sb generate` writes `app/actions/bookings/ConfirmBookingAction.ts`. The contract and the loading of
the row (filtered by its owner) are skeleton; your code goes in the hueco:

```ts
async handle(call, input, record) {
  // @hueco bookings.confirm_booking.handle
  const db = call.context.container.make(dbTokens.database);
  await Booking.query<BookingAttrs>(db).where('id', record?.id ?? 0).update({ status: 'confirmed' });
  return { status: 'confirmed' };
  // @fin-hueco
},
```

| Field | Rule |
|---|---|
| `label` / `description` | `es` **and** `en` |
| `kind` | `read` or `change` (`read` by default when the route is a `GET`) |
| `record` | The model of the row; the action receives `id` without declaring it |
| `input` / `output` | Fields in the `fields` syntax; `secret` redacts the field in everything kept. Only the `output` fields leave |
| `who` | `user`, `owner`, `permission`, `scope`, `public`, `buyer`. Closed by default; everything declared must hold |
| `risk` | `safe`, `review` or `confirm`. Money or irreversible ⇒ `confirm` |
| `autonomy` | `manual`, `assisted` or `auto`; `confirm` is never `auto` |
| `undone_by` | The action that undoes it, `nothing` (reads) or `irreversible` |
| `credits` / `services` | `none`, `metered` or `fixed`, with the SoloBrand services it calls |
| `surfaces` | Every surface by default |
| `route` | Under `/api/`; `:id` only with a `record` |

`sb generate` refuses an incomplete declaration, a `record` that does not exist, `owner` without
`policy.owner`, a `scope` outside `auth.api_tokens.scopes` or an `undone_by` that is not declared.

## The CRUD is already actions

Every `index`/`show`/`store`/`update`/`destroy` of a model is an action with nothing to write:
`bookings.list_bookings`, `bookings.show_booking`, `bookings.create_booking`,
`bookings.update_booking` and `bookings.delete_booking`. They live in `app/actions.generated.ts`
and run the same FormRequest the route uses, with the same policy, rules and huecos. The screen
stays the same: same routes, same answers. Deleting is `confirm` even with soft deletes, until a
restore action exists.

## The gates

The runner applies these gates in order, on every surface:

1. It **exists**, and its plugin is on (`unknown_action`).
2. The **surface** is allowed (`surface_off`).
3. The **principal**: a guest runs only `public` actions (`unauthenticated`).
4. The **key's scope**: a key runs only actions that declare its `scope` (`key_scope`).
5. The **row**, filtered by its owner: someone else's is `not_found`, exactly like a missing one.
6. The **permission** (`forbidden`).
7. A valid **input** (`invalid_input`, with `fields`).
8. The **confirmation**, when it applies.
9. **Idempotency** (`idempotency_key`).
10. **Credits**, then `handle`, the checked output and the **audit**.

What `handle` throws never leaves as is: the caller gets `failed`, and the error goes to the logs.

## Risk and confirmation

A `confirm` action always asks a person for a yes. On the screen, the click is that yes. On any
other surface, the first call returns the preview and a `confirmation_id` and runs nothing; the
second, with `confirm: true` and that id, runs it. The id works **once**, is bound to whoever asked
and to exactly that input, and expires after ten minutes.

The audit (`sb_action_invocations`) keeps every call that is not a screen read, with `secret` fields
redacted. The daily cron prunes it after 90 days (`pruneActions`).

### A person's approval in the app's MCP

What is delicate and an assistant asks for through `/mcp` is approved by a person **in the app, with their session**.
The first call does nothing and returns the preview, a `confirmation_id` and `approval_url`, a link to “Your
connections” (`/auth/oauth/connections`). There the person sees what will be done, on what and with which data, and
approves or declines. The assistant then repeats the call with `confirm: true` and that id. The approval works once,
for 15 minutes, for that key, that data and that preview; what nobody answers expires in 3 days. All of it is audited.

Reading never waits. **A change always waits, unless its declaration says `approval: "none"`**: no harmless verb and no
innocent data let it go. `none` is refused with `money`, `risk: "confirm"`, the irreversible or what deletes. A model's CRUD
says it in `policy.approval` (`{ "store": "none", "update": "none" }`); deleting always waits.

A key does not go round it by the CRUD's own route (`policy.scopes`) either: if the action waits for a person, it answers
403 there, as any action's screen route does. A person's session does not change.

| `approval` | What it says |
|---|---|
| `delete`, `publish`, `write`, `purchase`, `money`, `access` | It waits for a person, and this is the reason they see |
| `generates` | It only makes a proposal with AI (`ai.*` services), within the cap: two steps, waiting for nobody |
| `none` | You looked and it runs by itself. Refused with money, `confirm`, the irreversible or what deletes |

If the action has a `preview`, it must say the same for the same thing: a clock or a random number would make what
was approved never match. The screen, the app's own assistant and SoloBrand do not change.

## Credits and caps

An action that calls SoloBrand services spends the credits of the workspace that owns the app. What
**end users** spend (MCP, assistant, flows, and buyers on any surface) needs a cap per user and per
day. **Without a cap, the action does not switch on**: it answers `credit_cap_missing` and is not
listed. Past the cap it answers `credit_cap_reached`. Guests do not spend, except through a plugin's public action that declares it
with its cap ([`public_credits`](plugins.md#a-public-action-that-spends-credits-public_credits)). The owner sets the cap from
SoloBrand's console.

## The app's doors: SoloBrand and its own MCP

`sb new` mounts two doors in `app/routes/solobrand.ts`:

- **Door A**, `POST /api/solobrand/actions`: SoloBrand runs the actions on behalf of one of the
  app's `APP_MANAGERS` **with a verified e-mail** (with open registration, someone could register a
  manager's e-mail first), with calls signed with `SOLOBRAND_ACTIONS_KEY`. SoloBrand generates that key
  per app when it deploys it. Without the key the door answers 503, and also when the key equals any
  other `SOLOBRAND_*KEY` of the app: one leaked key never opens two doors. **Never copy another app's
  key**: a clone gets its own. Every `services.call` the action makes inside that call (also what it leaves for
  `waitUntil`, and on a preview) carries `X-SoloBrand-Call` with the id SoloBrand signed: SoloBrand charges that
  spend to the call and its key's cap. Outside door A it is never sent, and the manifest announces it with
  `capabilities.actions.call_header: true`.
- **Door B**, `/mcp`: the app's own MCP, for its users' AI, with their `sb_` tokens. It is **born
  off**, and a clone is born off too. The owner switches it on from SoloBrand, first for the **team**
  and later for **customers**:
  - The **team** is whoever holds `mcp.team` in the app's gate (the app defines it with its roles) or
    has a **verified** e-mail in `APP_MANAGERS`. Having an account in the app is not enough.
  - **Customers** are every other user of the app, including those who sign themselves up (open
    registration), not only buyers. Everything they spend in credits is capped.

  - A person comes in with an `sb_` token or **by signing in** (see below).

`/.well-known/solobrand.json` announces both doors, but never says whether door B is on.

## Connecting an assistant by signing in (OAuth 2.1)

With door B on, a person adds the address `https://<your-app>/mcp` to their Claude, signs in to the app
with their account and decides what to allow. They copy no key. The app is its own authorization server:
there is nothing to register anywhere else.

It needs three things to exist:

1. `oauth: true` in `appMcp`, and its routes mounted (`sb new` already brings them in `app/routes/solobrand.ts`).
2. Scopes declared in `app.json` → `auth.api_tokens.scopes`. With `api_tokens: false` there is no OAuth.
   `npx sb scopes` shows the missing ones and `npx sb scopes --write` declares them (see below).
3. Door B on for that person (team or customers). While it is off, all these routes answer 404.

**The default scopes.** `sb scopes --write` writes `<module>:read` for reads and `<module>:write` for the rest in
app.json. They stay in plain sight: change or remove them. It leaves alone, and lists, what a person must decide:
the team and its keys, money, people's data (a model with an e-mail or a phone, or any `secret` field),
what reaches people outside (mail, messages, posts), what is for buyers, and models
with no owner, where a scope would open the action **to every signed-in user too**. `sb verify` says so while any
action is waiting for one. To keep an action away from every assistant, take `mcp` out of its `surfaces`.

If no action of the app carries a declared scope, door B refuses to turn on (`conflict`,
`no_scoped_actions`): nobody could connect. `mcp.settings.get` says in `serves` how many actions an
assistant could reach, for the team and for the buyers.

The consent page shows, under each scope, **the actions that person could run**, and where the access is
handed. They can untick scopes before allowing. Each person sees and ends their connections at
`/auth/oauth/connections`.

| Piece | Rule |
|---|---|
| Access | An `sboa_` token that lasts one hour and only opens `/mcp` on that domain: never `/api/*` |
| Refresh | A single-use `sbor_` token that changes on every refresh; using one twice ends the connection |
| Lifetime | 30 days without a refresh, and 90 in all; then permission is asked again |
| Ends by itself | When the password is changed or reset, and with `tokens.revokeAll(userId)` when someone is deactivated |
| Code | PKCE `S256` mandatory, 60 seconds, single use |
| Limits and caps | The same: 60 requests a minute per connection, and the same credit cap per person and day, added up with their `sb_` tokens |

**Where the access can go.** Anyone can register a client and call it "Claude", so the name proves nothing.
What protects the person is that the access is only ever handed to `claude.ai`, to `claude.com`, to
`chatgpt.com`, or to a program on their own computer (`localhost`). So Claude and ChatGPT connect with nothing
to configure. On `chatgpt.com` only the two paths where ChatGPT receives the permission per OpenAI's
documentation count, `/connector_platform_oauth_redirect` and `/connector/oauth/<id>`, with no query: people's
own pages live there too (shared chats, GPTs), and a code that reached one could be read by someone else. The
exact name is compared: `www.chatgpt.com`, `chat.openai.com` or `chatgpt.com:8443` do not get in.
To admit another web client, name its exact host:

```ts
const doorB = appMcp({ actions: catalog, name: spec.app, oauth: { redirectHosts: ['chat.example.com'] } });
// or only one path of that host (patterns anchored ^\/…$):
const doorB2 = appMcp({ actions: catalog, name: spec.app, oauth: { redirectHosts: [{ host: 'chat.example.com', paths: [/^\/oauth\/callback$/] }] } });
```

### Buyers connect their own

If the app uses `@solobrand/buyers`, its buyers connect their assistant the same way, with the mailed link or
the Google they already use to enter the store. There is nothing else to mount. It needs two things:

1. The owner turned door B on for **customers**.
2. Buyer actions declare their scope: `"who": { "buyer": true, "scope": "orders:read" }`, and that scope is in
   `auth.api_tokens.scopes`. Without a scope, no assistant sees them.

A buyer only sees actions with `who.buyer` (and the `public` ones), over **their** rows: in `handle` and `load`
filter by `call.principal.id`. `currentBuyer(call.context)` answers that buyer too, so an action written for the
store's screen works as it is. Their credit cap is the usual one, per buyer and per day. Blocking a buyer
(`setBuyerBlocked`) ends their connections, and unblocking revives none.

An action with `who.buyer` is **only** for buyers, also when it declares a `scope`. For the team to run it too,
declare `user` or `permission` beside it and look at `call.principal.kind`: buyer 5 and user 5 are different
people.

## The assistant inside the app

`<Assistant />` is a button on the corner of the app. The person talks to it and it uses the app's actions with
**their session**: their permissions, their rows. `sb new` already mounts it, and it is not there until the owner
turns it on.

```ts
// app/routes/solobrand.ts
const assistant = appAssistant({ ...doorB.wiring, instructions: 'We sell coffee. Never promise delivery dates.' });
router.get('/api/assistant', (ctx) => assistant.handle(ctx));
router.post('/api/assistant', (ctx) => assistant.handle(ctx));
```

```tsx
import { Assistant, useAuth } from '@solobrand/react';

<Assistant client={useAuth().client} />   // on the panel, for the users
<Assistant audience="buyer" />            // on the store, for the buyers (@solobrand/buyers)
```

**Nothing changes without a click.** Reads run by themselves. A change is shown to the person with its data and runs
only if they press "Do it". The model cannot say yes for them, even if a text in the app asks it to, and no
declaration takes that click away.

**The owner pays, with the same cap.** Each answer of the model is one run of the action `assistant.send_message`,
which spends credits (`ai.chat`). One question may take several. Without a cap per person and day it does not turn on,
and at the cap it stops. The cap is the usual one: `'*'`, or that action's own.

It needs four things to work:

1. The owner turns it on, for their **team** and later for their **customers**. It is a switch apart from door B's
   (`assistant.settings.get` and `assistant.settings.set`, through door A).
2. The credit cap.
3. The `ai.chat` service linked to the app, with tools turned on in SoloBrand.
4. The actions you want it to have, with `assistant` in `surfaces` (by default, all).

The conversation lives in the browser and is forgotten when the page closes; the audit keeps which actions ran, not
what was said. What it reads in the app (names, notes, messages) does reach the model, except `secret` fields. If a
person has more than 20 actions, the assistant searches the catalog instead of being given them all.

## Automations: when this happens, do that

Who manages the app makes automations at `/app/automations`, with no code: a trigger, optional conditions and an action
of the catalog with its values. `sb new` already brings the page and its line in `bootstrap/app.ts`; the link in the menu
shows up once the app has something to automate.

```ts
// bootstrap/app.ts → providers()
automationsProvider({ actions: [...actions, ...plugins.actions], models: spec.models, plugins: plugins.plugins, authorize: isManager }),
```

`authorize` says who manages: the same rule you give `pluginsProvider`. Without it, your gate's `automations.manage` or
`team.manage` counts. An event your app emits by hand (`crm.sale.paid`) is added in `events`.

An event of a model or an action runs right away. One a plugin emits inside the app (`app.events.emit`, those in
`events.emits`) waits for the next tick of the cron, up to 5 minutes. As a plugin does not declare its events' data, the
screen shows the names of their fields from the first one that happens.

::: v-pre
- **Trigger**: an event of the app (the `events` of its models and actions, and the ones its plugins emit) or a
  schedule, every hour or every day at an hour (UTC).
- **Conditions**: up to 5, all at once, on the event's data (`data.status` is `paid`).
- **Values**: fixed or with the event's data: `Hi {{data.name}}`, `{{contact.email}}`, `{{data.id}}`. A place alone
  keeps its type. There are no expressions: what the event brings is data, and the action validates it like anyone's.
:::

**It runs as the person who made it**, through the same runner (surface `flow`): their permissions of today, their rows,
their name in the audit. If that person is gone or no longer manages the app, the automation turns itself off. Someone
else who manages the app can turn it off or delete it, but not change it, turn it on or answer for them.

**You decide what runs alone**, in each action's declaration:

| `autonomy` | In an automation |
|---|---|
| `auto` | runs by itself |
| `assisted` (a change, by default) | is prepared and waits for its person's click, for up to 7 days |
| `manual` (`confirm`, by default) | cannot be automated |

A `confirm` action with `autonomy: "assisted"` can be automated, and each time asks for the confirmation of what was
reviewed. Reads are not offered, nor actions without `flow` in `surfaces`, nor the ones that need a `secret` field. The
generated CRUD's are `assisted`: for something to run alone, declare an action of your own with `"autonomy": "auto"`.

**Credits**: the owner pays, with the usual cap per person and day, counted to who made the automation. Without a cap
the action is not offered and does not run.

**The limits**: one run per event, 60 an hour for each automation, 100 automations per app, and chains of up to three
without repeating any, so they never go in circles. What found something unavailable is tried three times. What was cut
halfway is not repeated: it shows in the history for someone to check.

::::: v-pre
::: warning An event anyone can cause
A public form emits events too. An `auto` action that writes to `{{contact.email}}` sends mail to whoever the form says.
Leave it `assisted`, or put the limit on the form.
:::
:::::

## The lock: every route that writes is an action

Under `sb verify --strict` (the check SoloBrand runs before deploying), every
`post`/`put`/`patch`/`delete` of `app/routes`, and every one a plugin registers in `routes` or
`publicRoutes` under `plugins/<id>/app/`, must meet one of these conditions:

- be the route of an action (`screenAction(...)` imported from `@solobrand/actions`, or a
  `resource` with the generated classes);
- be listed in `actions_exempt` in `app.json`, with its reason (for example a provider's webhook);
- if it is a plugin's webhook, be listed in [its `plugin.json` `actions_exempt`](./plugins#a-plugin-s-webhook-actions-exempt);
- be listed in `.solobrand/actions-baseline.json`, if the app predates actions.

A route with a computed path never passes. The generated test `tests/actions.contract.test.ts`
checks the same at run time, plugin routes included. The routes the framework's providers mount
(`/auth/*`, the buyer routes of `@solobrand/buyers`, `/api/plugins/*`) are in neither check. A
plugin whose `routes` is a function defined elsewhere cannot be read and does not pass: write it
in the entry.

## Plugins

A plugin declares its actions in `plugin.json` (`actions`), with their code in the app entry. With
the plugin off, its actions do not exist on any surface, just as its routes answer 404.

An action's route carries the record's `:id` and, when needed, other lowercase named params
(`/variants/:variant`), each one declared in `input`: the route's param wins over the body. An action that
creates something declares `"status": 201` and its route answers 201, as before.

A plugin written for 0.1 (`"framework": "^0.1.13"`) still fits an app on 0.2: the plugin contract did not
change. A plugin that declares `actions` asks for `^0.2`.

In `app.json`, an action on a table of its own (not an `app.json` model) declares its `record` and fetches its row in
the `<id>.load` hueco (left empty it answers 404). Every action has the `<id>.authorize` hueco: it runs before the
input is validated, and `false` is a 403. An action for buyers (`who.buyer`) has its route under `/api/buyer`, with
the buyer's session. `body_limit` raises its route's body cap (up to 64 MiB). If the action calls SoloBrand's
services, it takes the client from `call.context.container`, not from the root app: only then does it carry
`X-SoloBrand-Call`.

An action that deletes and returns nothing declares `"status": 204`. Fields may be camelCase (`priceCents`). If its
route needs a limit per IP, it declares it in `"middleware": ["public-form"]`: it runs on the screen only, after the
session and the plugin's gate. A middleware that answers before the action is the app's code, not the plugin's:
review it as such. Errors
carry the app's texts (its plugins' included), not the key. A buyer action answers the buyer even when the browser
also holds a team session.

A `review` or `confirm` action also has the `<id>.preview` hueco: what whoever confirms it outside the screen (the MCP,
the assistant) sees before saying yes. Left empty it shows `{ action, input }`; fill it with what a person recognizes
(the page's name, not its id). It runs after `authorize` and after the record is loaded, and changes nothing.

`sb verify` fails when `app.json` repeats a key (a merge that leaves two `"actions"` blocks keeps only the last one)
and when `.solobrand/orphans/app/actions/` holds the code of an action that is no longer in `app.json`: declare it
again, or delete that orphan if you removed it on purpose.

## Existing apps

`sb upgrade` to 0.2.0 adds `@solobrand/actions`, the daily purge and the baseline with the routes
that write today without being actions, the app's and its plugins'. If your app was left on 0.2.0
without the baseline (the 0.2.0 codemod failed when coming from 0.1.x), `sb upgrade` to 0.2.1
writes it. The baseline **only shrinks**: each route you move to an
action leaves it, and a new route outside it fails `--strict`. Doors A and B are not mounted
automatically in an existing app, because its `app/kernel.ts` is its own: copy
`app/routes/solobrand.ts` from a new app and call `solobrandRoutes(router)` in the kernel. Add to your
`app.json` the routes that file mounts (`public.routes` and `actions_exempt`), as a new app's has them. If you
mounted the doors before OAuth existed, everything stays the same until you add `oauth: true` and its routes.

::: warning Apps created with 0.2.0 to 0.2.3
Their `app/routes/solobrand.ts` does not let SoloBrand's console turn door B on. It is one line:

```ts
const doorA = solobrandActions({ actions: catalog, actor: manager, operations: mcpSettingsOperations() });
```

`mcpSettingsOperations` is imported from `@solobrand/mcp/runtime`.
:::

**`sb upgrade` to 0.2.6 wires the rest** in an app that already has the doors: door B's OAuth, the assistant (routes,
switch and button on the panel) and the automations (provider, page and menu link), managed by whoever your
`pluginsProvider` says. Nothing turns on by itself, but OAuth goes with door B's switch: **if it is already on, after
upgrading people can also connect by signing in, not only with a key**. The assistant has a switch of its own. What does not
have the shape `sb new` writes is left as it is, and the output says what to add by hand. Afterwards:

- Check the assistant's team: it uses the same `member` as door B (`appAssistant(doorB.wiring)`).
- The assistant for buyers is not mounted: put `<Assistant audience="buyer" />` in your store.
- If a test of yours pins what `/.well-known/solobrand.json` announces, or which routes answer without a session,
  update it: `mcp.auth` now has `oauth`, and `/api/assistant` answers whether it is on.
- If your app already uses `/api/automations`, mount `automationsProvider` with another `prefix` and pass the same to
  `<Automations endpoint>`.

**`sb upgrade` to 0.2.7 puts every route under the lock.** Up to 0.2.6 the contract test mounted only
`app/routes/index.ts` and `--strict` read only `app/routes/`: a module's routes (`registerAppModule({ routes })`), a
provider's (`registry.routes(…)`) and the doors were never locked. Now `app/kernel.ts` exports `appRoutes(router)` and
mounts it (`createKernel({ routes: appRoutes })`), and the contract test mounts that same function. `--strict` fails
when the kernel mounts its routes any other way, and reads the routes of modules, of any function that takes
`router: Router`, and of `registry.routes`. The codemod:

- moves the body of your kernel's `routes: (router) => { … }` into `appRoutes`, same routes in the same order;
- adds to the baseline the write routes of modules and providers that are not actions yet (they existed unlocked; from
  now on they are listed and the list only shrinks). Those of `app/routes/` and of plugins were already locked: never added;
- tells which it cannot name (a path not written literally, like `router.post(ENDPOINT, …)`): write them literally. If
  a signed third party calls it (a webhook), exempt it in `actions_exempt` with its reason.

## Pitfalls

- **A middleware answers before the action.** A global or route middleware (`middleware: [...]`, the
  kernel's `global`) can answer a POST without the action running, and the lock does not see it: it is one
  more route. Review it as the app's code; never write data in a middleware.
- **A provider's `.routes(fn)`.** The kernel registry mounts its routes after the app's and the contract
  test never sees them: `--strict` refuses it in `app/`. Put your routes in `appRoutes` or in a module's
  `routes`.
- **`src/worker.ts` answers through the kernel.** `--strict` accepts only `return kernelFor(env).fetch(request, env, ctx);`
  or `return (await page(request, env, ctx)) ?? kernelFor(env).fetch(request, env, ctx);`, with a `page` of the app
  (or one that calls a function of the app) whose first statement is
  `if (request.method !== 'GET' && request.method !== 'HEAD') return null;`.
- **A plugin's `undone_by`.** An `app.json` action may be undone by an action of one of the app's plugins
  (`"undone_by": "catalog.delete_product"`) with the same `who`; with the plugin off, undoing it is not available.

- **A key on the screen**: an action route called with a token answers `surface_off`; keys use
  `/mcp`.
- **A `load` that does not filter by owner** shows other people's rows. The generated one filters;
  if you write it by hand, filter and return `null` (404), never 403.
- **A `who.user` action without a `scope`** cannot be run with any key (it fails closed).
- **An e-mail in `APP_MANAGERS` that is not verified gives nothing**: not door A, not `team.manage`,
  not door B's team.
- **`secret` output is redacted** by doors A and B (and in the audit and what is kept for
  idempotency); only the screen delivers it.
- **`confirm`, `confirmation_id` and `idempotency_key`** are door arguments: an action whose `input`
  uses those names is not offered over MCP.
