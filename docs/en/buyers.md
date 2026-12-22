# Buyers (`@solobrand/buyers`)

The accounts of whoever buys or asks on an app's site, apart from the team that works in the
panel. They sign in with an e-mail link or with Google **through SoloBrand** (`identity.*`, see
`auth/identity`): no password, no OAuth client of the app's own, and SoloBrand keeps no account.
The app keeps the buyer (`buyers`) and their session (`buyer_sessions`, cookie `sb_buyer`).

## Install

```ts
import { buyerMigrations, buyersProvider } from '@solobrand/buyers';

// bootstrap/app.ts, before the AppServiceProvider (the app's own texts win)
buyersProvider({ landing: '/mi-cuenta', throttle: ['public-form'] });

// database/index.ts
export const allMigrations = [...authMigrations, ...platformMigrations, ...buyerMigrations, ...migrations];
```

It needs the platform provider (`platformProvider`) with the `identity.login` and
`identity.verify` services linked to the app. Without them `GET /api/buyer/access/options`
answers `{ google: false, email: false }` and the buyer's page says so.

An app that already had its buyer tables does not run `buyerMigrations`: it adds what it lacks
from `BUYER_COLUMNS` (`blocked_at`, say) in a migration of its own.

## Routes

| Route | What it does |
|---|---|
| `GET /api/buyer/access/options` | `{ google, email }`: whether signing in works here |
| `POST /api/buyer/access/email` `{ email, next }` | 202: SoloBrand mails the link; never says whether the address existed |
| `GET /api/buyer/access/google?next=` | 302 to Google through SoloBrand |
| `GET /api/buyer/access/callback` | redeems the code once: session cookie and 302 to `next` |
| `POST /api/buyer/logout` | ends the session |
| `GET /api/buyer/me` | the buyer (401 signed out) |
| `PUT /api/buyer/me` `{ name?, phone? }` | their name and E.164 phone |

A failure goes back to the buyer's page with `?access=failed|cancelled|unverified|blocked|unavailable`.
`next` can only be a path of this site (never another host, `/app` nor `/api`).

## The app's buyer routes

Cart, orders, favourites… go behind the `buyer` middleware (since 0.1.50), or start with `requireBuyer(ctx)`: 401 `buyers.signed_out` when signed out.

```ts
router.group({ prefix: '/api/buyer', middleware: ['buyer'] }, (r) => {
  r.get('/addresses', listAddresses);
});
```

`sb verify --strict` counts `buyer` as signed in, like `auth`; a route that only calls `requireBuyer` inside its handler looks open to it.
`currentBuyer(ctx)` answers `null` instead of 401.

## By invitation only (`admit`)

A B2B store decides who may become a buyer (P24-137, since 0.1.33):

```ts
buyersProvider({ admit: async (ctx, email) => isInvited(dbOf(ctx), email) });
```

- It is asked only for an address that **is not a buyer yet** (already normalized, lower-case). An
  existing buyer who is not blocked always gets in.
- When it says no, the e-mail link answers the usual `202` but sends nothing (it never tells which
  addresses exist), and the Google callback creates nothing and lands on `{landing}?access=closed`.
- An `admit` that throws counts as no and is logged as `buyers.admit_failed`.
- Without `admit`, anyone may (as before).

## Blocking

`setBuyerBlocked(db, id, true, at)` ends every session; a blocked buyer cannot sign in again
(`?access=blocked`) until `setBuyerBlocked(db, id, false, at)`.

It also ends their assistants' connections; unblocking revives none.

## Their assistant

With door B on for customers, a buyer connects their Claude to the app by signing in as always: see
[Actions](./actions). `buyersProvider` leaves it ready; there are no new routes to mount.

## To the CRM

The first time a buyer is created, `user.registered` goes out (id `user.registered:<id>`,
`contact { email, name }`, `data { provider, user_id }`) **only when the app turned it on**
(`events.enabled('user.registered')`, P24-120). Off, nothing about the buyer leaves the app.
