# @solobrand/platform

Bridge to SoloBrand: CRM events, the services layer, measurement.

Part of the [SoloBrand framework](../../README.md). Public API: `src/index.ts` (frozen types, see CONTRIBUTING.md).

An app never holds a provider key. Mail, AI, images… are asked of SoloBrand with the app's own
token, and SoloBrand charges credits. An app **is** an event source of the CRM.

## Env (Worker vars / secrets) — two independent parts

| Name | Part | What |
|---|---|---|
| `SOLOBRAND_EVENTS_URL` | events | Where events are POSTed (https; http only to `localhost`). |
| `SOLOBRAND_EVENTS_KEY` | events | The event source's signing key (secret, ≥ 16 chars). |
| `SOLOBRAND_SERVICES_URL` | services | Base of the services layer (https). |
| `SOLOBRAND_APP_TOKEN` | services | The app's token (secret), sent as `Authorization: Bearer` to services only. |

**Events** (`events.emit`, `events.sale.*`, the outbox and `flushPlatformOutbox`) need only the
two events vars. **Services** (`services.call`, `mail.send`) need only the two services vars. An
app linked only as an event source sends its events without the services vars.

A part that is missing or wrong degrades alone: an event goes to the outbox if there is one (the
cron sends it once the part is set) or is dropped with `platform.event_dropped` (type and id
only); `services.call` and `mail.send` answer `err(platform.env_missing | platform.env_invalid)`,
naming the missing vars of their part (`{ params: { missing: 'A, B' } }`, never values). Nothing
is thrown at the request. `readEventsEnv` / `readServicesEnv` read one part; `readPlatformEnv`
both. `createPlatformClient` refuses at once a var that is set but wrong (T-PL-2), and throws when neither part is set.

`platformProvider()` is lazy: the app boots without them (local dev, tests, an app not linked
yet). On first use it logs `platform.not_configured` once per unusable part (`part: 'events' |
'services'`). `platformProvider({ strict: true })` keeps the old boot check (all four).

## Use

```ts
import { platformMailer, platformProvider, platformToken } from '@solobrand/platform';
import { authTokens } from '@solobrand/auth';

// One client per container: a request scope gets its own, delivering in that request's waitUntil.
app.register(platformProvider({ ctx: (c) => c.make(httpTokens.context).execution }));
// …or bind it in the request scope: ctx.container.instance(platformExecutionToken, ctx.execution)
app.singleton(authTokens.mailer, (c) => platformMailer(c.make(platformToken))); // auth mails via SoloBrand

const platform = app.make(platformToken);
await platform.events.emit({ type: 'reserva.creada', contact: { email }, data: { seats: 2 } });
await platform.events.sale.paid({ amount_minor: 1999, currency: 'MXN', sale_id: 's_1' }); // crm.sale.paid
const r = await platform.services.call<{ text: string }>('ai.complete', { prompt });
if (!r.ok) return r; // AppError shape: e.g. 402 → { code: 'unavailable', messageKey: 'platform.no_credits' }
```

Cron (`scheduled`): `ctx.waitUntil(flushPlatformOutboxOf(createApp(env)))` retries what the
outbox holds; without an outbox or without `SOLOBRAND_*` it returns zeros.

Or directly: `createPlatformClient(env, ctx, options?)`. `events.sale.paid / refunded / failed` is part of
`PlatformClient` (emits `crm.sale.*`). `saleEvents(client)` and the type `SoloBrandPlatformClient` remain
as **deprecated** aliases from the first release.

## Events — the wire format (SoloBrand aligns to this)

`POST ${SOLOBRAND_EVENTS_URL}`, `Content-Type: application/json`, body:

```json
{ "id": "01JDZ…(ULID)", "type": "crm.sale.paid", "occurredAt": "2026-11-28T12:00:00.000Z",
  "contact": { "email": "…", "phone": "…", "name": "…" }, "data": { "amount_minor": 1999, "currency": "MXN" } }
```

Headers:

```
Idempotency-Key: <id>
X-SoloBrand-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(SOLOBRAND_EVENTS_KEY, `${t}.${rawBody}`)>
```

- Exported as constants/functions: `SIGNATURE_HEADER`, `SIGNATURE_VERSION` (`v1`),
  `SIGNATURE_TOLERANCE_SECONDS` (300), `signEvent()`, `parseSignatureHeader()`,
  `verifyEventSignature()` (constant-time, rejects stale `t`). The receiver verifies the raw body
  **before** parsing, rejects `t` outside ±300 s and dedupes on `id`.
- `id` is a ULID unless given, and is the **same** on every retry; `t` is fresh per attempt.
- Delivery runs in `ctx.waitUntil`; `emit()` resolves right away and never throws. Up to 3 retries
  on 5xx / 429 / network errors, backoff 250 ms · 2ⁿ (`retries`, `backoffMs` options). Other 4xx are
  not retried. Redirects are not followed.
- **All attempts of one event fit in 24 s** (`deliveryBudgetMs`, never above 25 s): a Worker's
  `waitUntil` is cut at 30 s, and anything still running then is lost without a log line. Each
  attempt's timeout is `min(timeoutMs, (budget − backoffs) / attempts)` — 5.5 s with the defaults —
  and retries that would not leave 1 s each are dropped (`planDelivery()` shows the plan).
- Logged on failure: `platform.event_retry` / `platform.event_failed` with `{ type, id, attempt(s),
  status | error name }` only — never contact, data, the key or the token.
- `data` and `contact` are deep-copied without secret-named keys (`password*`, `*token`, `*secret*`,
  `api_key`, `authorization`, `cookie`, `*_hash`, `cvv`, `card_number`, …) and prototype keys.
- `type` must match `^[a-z0-9][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)*$`; a bad type/id/occurredAt, or a
  sale with a non-integer/negative `amount_minor` or a non-ISO-4217 `currency`, is logged
  (`platform.event_invalid`) and not sent.

## Durable outbox — an outage never loses an event

Retries inside `waitUntil` cover a blip, not an outage: when SoloBrand is down for minutes, a
`crm.sale.paid` would be gone. With an outbox the event is written to the app's own D1 **before**
the first attempt, removed once SoloBrand takes it, and otherwise retried by the app's cron:

```ts
// database/index.ts — the table comes from a platform migration
import { platformMigrations } from '@solobrand/platform';
export const allMigrations = [...authMigrations, ...platformMigrations, ...migrations];

// bootstrap/app.ts
import { dbTokens } from '@solobrand/db';
import { databaseOutbox, platformProvider } from '@solobrand/platform';
platformProvider({ ctx: () => currentExecutionContext, outbox: (app) => databaseOutbox(app.make(dbTokens.database)) });

// src/worker.ts — and `"triggers": { "crons": ["*/5 * * * *"] }` in wrangler.jsonc
async scheduled(_controller, env, ctx) {
  const app = appFor(env); // the booted app
  ctx.waitUntil(flushPlatformOutbox(env, { outbox: databaseOutbox(app.make(dbTokens.database)), logger: app.logger }));
}
```

- Table `platform_event_outbox` (`createPlatformOutboxTable`, in `platformMigrations`): one row per
  **event id**, which is also the `Idempotency-Key` — saving the same event twice is one row, and a
  flush that overlaps a late `waitUntil` is still counted once by SoloBrand. It holds the envelope
  (contact and scrubbed data) only until it is delivered.
- After the in-request retries fail with 5xx / 429 / network, the row waits 1 min; each cron run
  tries every due row once (`limit`, default 50) and doubles the wait (at most 1 h). A 4xx, or
  `MAX_OUTBOX_ATTEMPTS` (20) attempts, marks it `failed_at` and logs `platform.event_failed`: kept to
  be looked at, never retried, never deleted silently.
- If the outbox itself fails (D1 down), the event is still sent now and `platform.outbox_failed`
  is logged. `flushPlatformOutbox()` returns `{ delivered, retried, failed }`.
- Logs while queued: `platform.event_queued` (warn) — type, id, attempts and why, never the data.

## Services

`services.call(name, input)` → `POST ${SOLOBRAND_SERVICES_URL}/${name}` with
`Authorization: Bearer ${SOLOBRAND_APP_TOKEN}`, `redirect: 'manual'`, 10 s timeout, response capped
at 1 MiB. `name` uses the same pattern as event types (no `/`, `..`, `@`, `:`, `%`, spaces).
Success: `{ ok: true, value }` (or `data`), or any other JSON body as the value.

| SoloBrand says | Result error (`code` / `messageKey`) |
|---|---|
| HTTP 402, or `reason: no_credits` | `unavailable` / `platform.no_credits` |
| `reason: rate_limited`, HTTP 429 | `rate_limited` / `platform.rate_limited` |
| `reason: invalid_input`, HTTP 400/422 | `validation_failed` / `platform.invalid_input` (+ `errors` when well-formed) |
| `reason: forbidden`, HTTP 403 | `forbidden` / `platform.forbidden` |
| HTTP 401 | `internal` / `platform.unauthorized` (the app token is wrong — not the user's fault) |
| HTTP 404, `reason: not_found` | `internal` / `platform.service_not_found` |
| 5xx, network error, timeout | `unavailable` / `platform.unavailable` |
| 3xx, non-JSON 2xx, too large | `unavailable` / `platform.bad_response` |
| `{ ok:false }` with an unknown reason | `unavailable` / `platform.service_failed` (the reason is not echoed) |
| invalid service name | `internal` / `platform.service_invalid` (no request made) |

`mail.send({ to, subject, text, html? })` calls the `mail.send` service; a bad address, a line
break in `to`/`subject`, or more than one recipient (`,` or `;` in `to`) is `validation_failed` /
`platform.mail_invalid` without calling SoloBrand.
`platformMailer(client)` implements `@solobrand/auth`'s `Mailer` port (type-only import; auth is an
optional peer dependency).

Messages: `platformMessages` (es, en), added by `platformProvider()`.

### `@solobrand/platform/owner-access`

`ownerAccess(team)` is the app's side of owner-access@1 (`docs/es/owner-access.md`, P24-167):
`manifest(ctx)` for `GET /.well-known/solobrand.json` and `handle(ctx)` for
`POST /api/solobrand/owner-access` — key, signature on the raw body, body limit, `v`, `id`, op
dispatch, error codes and `owners.access_link` (through `@solobrand/auth`'s
`issuePasswordResetLink`). The app gives `listOwners`, `createInvitation`, `listInvitations`,
`revokeInvitation` and `auditAccessLink`. A subpath because it imports `@solobrand/auth` at runtime.

`ownerAccess(team, { capabilities })` lists the app's other capabilities in the same manifest
(`{ actions: door.capability(ctx) }` from `@solobrand/actions`, actions@1); they cannot replace
`owner-access`. `claimSignedCall(db, table, id, now)` (main entry) is the one-use ledger every signed
door shares: one `INSERT … ON CONFLICT DO NOTHING` per call id, each door its own `sb_…` table.

## Status

**TERMINADO** — F8 platform, 2026-11-28.

- **Implemented**: `createPlatformClient` (events with HMAC signature, ULID ids, waitUntil
  delivery, 3 retries with backoff, PII-free logs, secret-key scrubbing; services with error
  mapping incl. `platform.no_credits`; mail), `events.sale.paid/refunded/failed` on the
  `PlatformClient` contract (accepted change, 2nd round), `platformMailer`, `platformProvider()`
  (binds `platformToken`, adds messages, checks env at boot), `readPlatformEnv`, signature helpers
  (`signEvent` / `verifyEventSignature`), `ulid`; `ownerAccess` (subpath `./owner-access`, P24-167,
  `src/owner-access.test.ts`: every op and error code of owner-access@1). Deprecated aliases: `saleEvents()`,
  `SoloBrandPlatformClient` (still referenced by `docs/es`).
- **Tested** (`src/platform.test.ts`, fetch mock, 57 tests, ~99 % lines): signature verifiable and
  checked against an independent HMAC vector; tampered/stale/wrong-key rejected; retries and
  backoff; idempotency id and body stable across retries; no retry on 4xx; no PII / key / token in
  logs; T-PL-1 (service names), T-PL-2 (no redirects, token only to the configured origin),
  T-PL-4 (oversized / non-JSON responses), T-PL-5 (secret keys never forwarded); every error
  mapping; missing/invalid env; provider boot; `events.sale` through the contract type.
- **Left (outside F8)**: the SoloBrand receiver adopts the signature format (integrator, in
  brandai); `docs/es` can drop `saleEvents` / `SoloBrandPlatformClient` for `events.sale` / `PlatformClient`
  (F7 docs); measurement is not in the contract yet.
