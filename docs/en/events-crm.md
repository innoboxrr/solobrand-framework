---
title: Events and the SoloBrand CRM
---

# Events and the SoloBrand CRM

SoloBrand has two kinds of events. **App events** live inside one request of your Worker: the framework (and your code) emits them, and your listeners react. **CRM events** leave the app: every SoloBrand app is an event source of the SoloBrand CRM, so "a booking was created" or "a sale was paid" can feed contacts, automations and measurement on the platform.

## Events

The application's event bus is `app.events` (also bound at `tokens.events`):

```ts
await app.events.emit('post.published', { postId: 42 });
```

`emit()` runs every listener of that event **in order** and awaits each one. A listener that throws or rejects is logged as `events.listener_failed` and the others still run, so one broken listener never breaks the request. Events are plain strings; there are no wildcards.

The framework emits these, all with ids only, never secrets:

| Event | Payload | When |
|---|---|---|
| `auth.registered` | `{ userId }` | A new account was created |
| `auth.login` | `{ userId }` | A successful login |
| `auth.failed` | `{ userId: number \| null }` | A failed login (`null` for an unknown e-mail) |
| `auth.lockout` | `{ seconds }` | The e-mail + IP counter reached its limit |
| `auth.verified` | `{ userId }` | An e-mail address was verified |
| `auth.password_reset` | `{ userId }` | A password was reset by link |
| `auth.password_changed` | `{ userId }` | A signed-in user changed their password |

The names are also exported as `accountEvents` from `@solobrand/auth`.

## Listeners

Register listeners in a service provider's `boot()`:

```ts
// app/providers/AppServiceProvider.ts
import type { Application, ServiceProvider } from '@solobrand/core';
import { accountEvents } from '@solobrand/auth';

export class AppServiceProvider implements ServiceProvider {
  readonly name = 'app';

  register(_app: Application): void {}

  boot(app: Application): void {
    app.events.on<{ userId: number }>(accountEvents.registered, async ({ userId }, app) => {
      app.logger.info('welcome', { userId });
    });
  }
}
```

A listener receives the payload and the application. `on()` returns a function that unsubscribes it (calling it twice is harmless).

Listeners run inside the request that emitted the event. Keep them short; for slow work, hand it to `ctx.execution.waitUntil()` from the code that emits.

## CRM events <Badge type="warning" text="under construction" />

`@solobrand/platform` (the client that posts events to SoloBrand) is not implemented yet: `createPlatformClient` still throws. What follows is its frozen contract.

An app declares which CRM events it sends, and posts them through the platform client, which signs them with the event source's key (secret `SOLOBRAND_EVENTS_KEY`, posted to `SOLOBRAND_EVENTS_URL`; these two are all events need):

```ts
import { platformToken } from '@solobrand/platform';

const platform = ctx.container.make(platformToken);

await platform.events.emit({
  type: 'booking.created',
  contact: { email: 'ana@example.com', name: 'Ana' },
  data: { bookingId: 42, total_cents: 12000 },
});
```

| Field | |
|---|---|
| `type` | Declared in the app's event source, e.g. `booking.created`, `crm.sale.paid` |
| `id` | Idempotency key: the same id twice is counted once (generated when omitted) |
| `occurredAt` | ISO time (now when omitted) |
| `contact` | Optional `email`, `phone`, `name`: who the event is about |
| `data` | The event's own fields |

`emit()` is **fire-and-keep**: the event is queued with `waitUntil` and retried; a failure is logged, never thrown at the user.

### Events that did not go out at once

An event SoloBrand did not take stays in the app's outbox, and the cron tries again every 5 minutes. The ones of the last
**72 hours** are sent: an older one could set off the CRM's messages for something long gone, or bring back someone who
asked to be forgotten. That one is not sent: its contact and data are erased, its type, id and dates stay with
`last_error = 'expired'`, and the app's owners get an e-mail that says how many there were.

The same limit holds for what SoloBrand refused and for an app not linked to the CRM yet: nothing is sent nor mailed,
but its data does not stay either. With `null` it would, for ever, and `sb verify` says so.

```ts
platformProvider({
  outbox: (a) => databaseOutbox(a.make(dbTokens.database)),
  outboxMaxAgeDays: 7,                        // in days; default 3; null, no limit
  owners: async (app) => ownerEmails(app),    // default, the addresses in APP_MANAGERS
}),
```

Your app hears of it too: `app.events.on('platform.events_expired', ({ count, oldest, days }) => …)`.

### Events from `app.json`

Generated models declare CRM events per action:

```json
"Booking": {
  "fields": { "starts_at": "datetime", "total": "money" },
  "actions": ["index", "show", "store", "update", "destroy"],
  "events": { "store": "booking.created", "update": "booking.updated" }
}
```

The generated FormRequest emits the event **after** the action succeeds, after the `store.after` hueco, with the serialized row as `data`. A failure to emit never fails the request, and while no platform client is bound the event is dropped with a logged warning. See [The generator and app.json](./generator).

## Measurement <Badge type="warning" text="under construction" />

Measurement is one of the services SoloBrand provides to apps through `@solobrand/platform`, alongside mail, AI and images. The platform client does not expose a measurement API yet; until it does, CRM events are the way to tell SoloBrand what happened in your app.
