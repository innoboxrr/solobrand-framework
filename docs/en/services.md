---
title: SoloBrand services
---

# SoloBrand services

A SoloBrand app never holds a provider key. Mail, AI, images and measurement are **asked of SoloBrand** with the app's own token, and SoloBrand charges credits for them. That keeps secrets out of your code and your repository, and lets the same app run anywhere SoloBrand hosts it.

## What SoloBrand provides <Badge type="warning" text="under construction" />

The bridge is `@solobrand/platform`. Its contract is frozen, but `createPlatformClient` is not implemented yet: everything on this page marked as platform code describes what is coming.

The client has three parts:

```ts
interface PlatformClient {
  readonly events: { emit(event): Promise<void> };            // CRM events
  readonly services: { call<O>(service: string, input: Record<string, unknown>): Promise<Result<O>> };
  readonly mail: { send(message: { to: string; subject: string; text: string; html?: string }): Promise<Result<void>> };
}
```

It authenticates with the secret `SOLOBRAND_APP_TOKEN`, which SoloBrand sets on deploy; you never put a provider key in `.dev.vars` or `wrangler.jsonc`. It will be bound at `platformToken`.

- `events`: see [Events and the SoloBrand CRM](./events-crm).
- `mail`: transactional mail from the app (verification, reset, your own).
- `services.call`: AI, images and the rest of SoloBrand's catalogue, by name.

## Calling a service <Badge type="warning" text="under construction" />

Services return a `Result`, so a failure (no credits, the service is down) is a value you branch on, not an exception:

```ts
import { AppError } from '@solobrand/core';
import { platformToken } from '@solobrand/platform';

const platform = ctx.container.make(platformToken);

const summary = await platform.services.call<{ text: string }>('ai.summarize', { text: post.body });
if (!summary.ok) throw new AppError(summary.error.code, summary.error.messageKey);
return { summary: summary.value.text };
```

The service names and their inputs are defined by SoloBrand's catalogue, not by the framework.

### Slow services: idempotency and `wait()`

A request to SoloBrand is cut at 10 s, but some services take longer (an image, a long answer). Every
call is an **operation** on SoloBrand and its result is stored, so nothing paid for is lost:

- Pass `idempotencyKey`: the same key twice is ONE operation (one hold, one charge). A call cut by the
  timeout can simply be repeated with the same key.
- A service that does not finish in time answers `{ status: 'pending', operation_id }`. Read it later
  with `services.wait(operation_id)`, which polls the free `operations.get` until it succeeds, fails,
  or `timeoutMs` (default 20 s) passes — then it answers `platform.pending` and you try again later.

```ts
const key = `cover-${post.id}`;
const started = await platform.services.call<{ status: string; operation_id: string }>('ai.image', { prompt }, { idempotencyKey: key });
if (!started.ok) throw new AppError(started.error.code, started.error.messageKey);
const done = started.value.status === 'pending' ? await platform.services.wait(started.value.operation_id) : started;
```

### Who calls: `X-SoloBrand-Caller`

`services.call(service, input, { caller })` sends the `X-SoloBrand-Caller` header (lower-case,
digits and `:._-`, up to 140). Plugins set it themselves (`plugin:<id>`, see
[Plugins](./plugins#solobrand-services-in-a-plugin)); SoloBrand reads it to attribute the spend
inside the app. It changes neither what is authorized nor who pays: the app's token and the
workspace's credits decide that.

### Mail and the `Mailer` port

Account mails (verification, reset, "account already exists", "password changed") are sent by `@solobrand/auth` through a port, `authTokens.mailer`:

```ts
interface Mailer {
  send(message: { to: string; subject: string; text: string; html?: string }): Promise<Result<void>>;
}
```

`@solobrand/platform` will bind the real mailer. Until something binds `authTokens.mailer`, the auth provider uses `unconfiguredMailer()`: it refuses to send (`unavailable`, `auth.mailer_not_configured`) and logs a warning **without** the recipient or the body, since a body holds a live link. The account flows never fail the request because a mail could not be sent.

To use your own mailer, bind it in the `register()` of a provider listed **before** `authProvider()` (the auth provider binds its default only when `authTokens.mailer` is still unbound):

```ts
import { ok } from '@solobrand/core';
import { authTokens, type Mailer } from '@solobrand/auth';

register(app: Application): void {
  app.singleton(authTokens.mailer, (): Mailer => ({
    async send(message) {
      await deliver(message); // your transport
      return ok(undefined);
    },
  }));
}
```

Mail texts are translation keys rendered in `es` or `en`.

### Autopost: `socialService` (P24-262, since 0.1.66)

Publishing to the owner's social networks, through `social.post` and `social.compose` with the app's token. Server-side only (the token never reaches the browser): the app exposes its own routes to its panel.

```ts
import { socialService } from '@solobrand/platform';
const social = socialService(ctx.container.make(platformToken));
const targets = await social.targets();   // [{ account_id, platform, name, placements }]
const formats = await social.formats();   // per platform: caption_max, max_images, placements…
const text = await social.compose({ about: { title, price }, platforms: ['instagram'], locale: 'es' }); // metered, may be off (503)
const sent = await social.post({ targets: [{ account_id: 7, placement: 'feed' }], caption, hashtags, media, when: 'draft', ref: `listing-${id}` });
```

- Every answer is checked; a post or compose request outside the contract's limits (1–20 targets, caption ≤ 5000, ≤ 30 hashtags without `#`, ≤ 10 https media, `scheduled_at` with `schedule`, `ref` `[A-Za-z0-9:._-]{1,100}`) is refused with `validation_failed` and per-field `errors` before anything is sent.
- `when` defaults to `draft`. The same `ref` twice does not post twice.
- `error.params.detail` says which case a refusal is: `no_social_accounts` (409: «connect your networks in SoloBrand's Publishing»), `direct_posting_off` (403 for `when: 'now'`), `service_not_linked`, `not_publishable` (422, with SoloBrand's per-field messages, already worded for people; nothing is created).

## Testing with fakes

Because mail is a port, tests replace it with `memoryMailer()`, which keeps every message:

```ts
import type { ServiceProvider } from '@solobrand/core';
import { authTokens, memoryMailer } from '@solobrand/auth';

const mailer = memoryMailer();

// List it before authProvider(): the default mailer is bound only if none is.
export const fakeMail: ServiceProvider = {
  name: 'test.mail',
  register: (app) => app.instance(authTokens.mailer, mailer),
};
```

Add that provider to the application your test kernel builds (the template's `kernel(env)` does not take extra providers today, so this means a small test-only kernel factory). Then:

```ts
await t.request('/auth/forgot-password', { method: 'POST', json: { email: 'ana@example.com' } });

const mail = mailer.last('ana@example.com'); // or mailer.sent
expect(mail?.text).toContain('/auth/reset-password?token=');
```

`createTestApp` awaits `waitUntil` work before `request()` resolves, so the mail is already there.

The same approach applies to the platform client: bind a fake `PlatformClient` at `platformToken` in tests, so no request leaves the test run. See [Testing](./testing).
