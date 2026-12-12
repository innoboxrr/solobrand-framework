---
title: Owner access (owner-access@1)
outline: deep
---

# Owner access (`owner-access@1`)

`owner-access@1` is an **optional capability** an app exposes so SoloBrand can give it owners
without anyone copying a secret code. SoloBrand asks the app for an owner invitation, signed with a
key only the two of them know. The app creates it with its own invitation system and returns the
link once, and SoloBrand delivers it to the person.

This page is the contract, and SoloBrand consumes it as written. Since 0.1.27 the framework ships
the handler (`@solobrand/platform/owner-access`, see [In the app](#in-the-app-solobrand-platform-owner-access)):
the app only brings its team, its invitations and its audit.

## What it is

| | |
|---|---|
| **Name and version** | `owner-access`, version `1` (written `owner-access@1`) |
| **Who calls** | SoloBrand (the app's console), server to server |
| **Who answers** | The app, in its own Worker |
| **What for** | Add one or **several** owners by link, see who they are, see and revoke pending invitations |
| **What it does not do** | It never signs anyone in: the owner sets their own password in the app. SoloBrand never sees passwords or sessions |

The app has a **set of owners**, not a single one. Any active owner can edit everything and invite
other owners from inside the app. One of them is the **titular**: the first one in. Records nobody
is assigned to go to them, and they cannot be deactivated or demoted.

## Declaring it

The app declares its capabilities in a public manifest, at a fixed path:

```http
GET /.well-known/solobrand.json
```

```json
{
  "app_url": "https://my-app.example.com",
  "capabilities": {
    "owner-access": {
      "version": 1,
      "endpoint": "/api/solobrand/owner-access",
      "configured": true
    }
  }
}
```

- `app_url` (optional, added within version 1): the origin the app builds its links on (the
  resolved `APP_URL`, `config('auth').appUrl`), or `null` when `APP_URL` is unset. Not a secret: it
  is the app's public address. SoloBrand uses it to check, without sending any mail, that links will
  open: a `null` or `localhost` value means `owners.access_link` and «Forgot my password» answer 503.
- `version`: the major contract version the app speaks. Only `1` exists today.
- `endpoint`: the operations path (always relative to the app's domain).
- `configured`: `true` when the app has the key `SOLOBRAND_OWNER_ACCESS_KEY`; `false` when it
  declares the capability but has not received the key yet.

The manifest carries no secrets and no personal data. SoloBrand reads it after every deploy and,
when needed, when it opens the app's console. A manifest that does not answer 200 with valid JSON
counts as "no capabilities".

`app.json`'s schema has no `capabilities` key yet. The runtime manifest is the official declaration
for version 1. If the framework adds it to the deploy bundle, it will be a copy of this same object,
not a different contract.

## The key and the signature

SoloBrand generates the key and sets it on the app as a secret, like `APP_KEY`:

| Variable | Who sets it | Format |
|---|---|---|
| `SOLOBRAND_OWNER_ACCESS_KEY` | SoloBrand, when it turns the capability on | 32+ characters, random, per app. Never reused across apps |

Every call is a `POST` with a JSON body and SoloBrand's signature header. It is **the same format**
that already signs CRM events (`@solobrand/platform`, `signEvent` / `verifyEventSignature`), in the
other direction:

```http
POST /api/solobrand/owner-access
Content-Type: application/json
X-SoloBrand-Signature: t=1795000000,v1=<hex HMAC-SHA256(key, `${t}.${body}`)>

{"v":1,"op":"owners.list","id":"01JDXQ7Z8R6K3M2N4P5Q6R7S8T"}
```

- The signature covers the exact body. The app verifies it **before** parsing the JSON, in constant
  time, and rejects a `t` more than 300 s off.
- The body always carries `v` (the version, `1`), `op` (the operation) and `id`, a ULID SoloBrand
  generates per call. The app echoes it in the response and writes it to its audit log.
- Each `id` runs once (since 0.1.62): the app keeps every call's `id` for 600 s (twice the
  signature window) and answers a call whose `id` it has already seen with `409
  owner_access.replayed`, without running it. A signed call captured and sent again can no longer
  get a fresh sign-in link from `owners.access_link`. To retry, SoloBrand signs a new call with a
  new `id`; the operations stay harmless to repeat that way: reads change nothing, creating an
  invitation for the same email replaces the previous one, revoking twice gives the same result.

Error responses (body `{ "error": { "code": "…" } }`):

| Status | `code` | When |
|---|---|---|
| 401 | `owner_access.bad_signature` | The signature is missing or invalid, or `t` is outside the window |
| 404 | `owner_access.unknown_op` | `op` does not exist in this version |
| 409 | `owner_access.version` | `v` is not a version the app speaks |
| 409 | `owner_access.replayed` | The app already ran a call with this `id` (a replay); nothing ran |
| 422 | `owner_access.invalid` | A field is missing or invalid (`errors` says which) |
| 503 | `owner_access.not_configured` | The app declares the capability but has no key |
| 503 | `owner_access.no_app_url` | The app has no public address to build a link with (`APP_URL` missing, or still `localhost` in a deployed app). Only operations that return a link |

## Operations

### `owners.list`

```json
{"v":1,"op":"owners.list","id":"…"}
```

```json
{
  "id": "…",
  "owners": [
    { "id": 1, "email": "ana@example.com", "name": "Ana", "active": true, "titular": true, "since": "2026-11-30T10:00:00.000Z" },
    { "id": 7, "email": "hilde@example.com", "name": "Hilde", "active": true, "titular": false, "since": "2026-12-01T09:30:00.000Z" }
  ]
}
```

Every owner, active and inactive; the titular first.

### `invitations.create`

```json
{"v":1,"op":"invitations.create","id":"…","email":"hilde@example.com","name":"Hilde","role":"owner"}
```

```json
{
  "id": "…",
  "invitation": { "id": 12, "email": "hilde@example.com", "role": "owner", "expires_at": "2026-12-07T09:30:00.000Z" },
  "link": "https://my-app.example.com/invitacion/3q2…k9"
}
```

- `role` is optional and defaults to `owner`. It also takes any other role the app offers on its
  own team screen (the reference app: `admin`, `agent`). A role the app does not have answers 422.
- `link` comes **once**. The app stores only the token's SHA-256, so SoloBrand cannot ask for it
  again either: if it is lost, create another invitation.
- The invitation works once and expires after 7 days. There is one pending per email: inviting the
  same email again replaces the previous one and its link stops working.
- The person opens the link, sets their name and password in the app, and gets the invitation's
  role. If the app had no owners yet, that first owner becomes the titular and receives the records
  that were stored without an owner.
- The password follows the app's own policy (`config/auth.ts` → `passwords`: `minLength`,
  `rejectCommon`), like register, reset and change. An app's acceptance screen checks it with
  `passwordProblems(password, config, email)` (or creates the account with `accounts.register`),
  never with rules of its own. See [Passwords](./auth/registration#passwords).

### `invitations.list`

```json
{"v":1,"op":"invitations.list","id":"…"}
```

```json
{
  "id": "…",
  "invitations": [
    { "id": 12, "email": "hilde@example.com", "role": "owner", "expires_at": "2026-12-07T09:30:00.000Z", "by": "solobrand" }
  ]
}
```

Only pending, unexpired ones, without links. `by` is `"solobrand"` or the id of the user who
created it in the app.

### `invitations.revoke`

```json
{"v":1,"op":"invitations.revoke","id":"…","invitation":12}
```

```json
{ "id": "…", "revoked": true }
```

`revoked: false` when it was no longer pending (used, expired or revoked). Not an error.

### `owners.access_link`

Optional (added within version 1). An app that lacks it answers `404 owner_access.unknown_op`.

```json
{"v":1,"op":"owners.access_link","id":"…","owner":7}
```

```json
{
  "id": "…",
  "link": "https://my-app.example.com/auth/reset-password?token=Yc1…",
  "expires_at": "2026-12-07T10:30:00.000Z",
  "owner": { "id": 7, "email": "hilde@example.com", "name": "Hilde" }
}
```

Gives an owner who **already exists** a link to set a new password, for when they lost it or never
set one they remember. It is exactly the link of «Forgot my password», returned instead of mailed:

- `owner` is the `id` from `owners.list`. It must be an **active** user with the **owner** role.
  Missing, not an integer, an unknown or inactive user, or another role: `422 owner_access.invalid`
  with `errors.owner`. Never 404: SoloBrand reads 404 as `unknown_op` («update the app»).
- The response echoes the owner (`id`, `email`, `name` or `null`) so the console can say who the
  link is for. `link` is always absolute `https://` (SoloBrand treats anything else as a bad response).
- One use; it expires after the app's `auth.reset.ttlMinutes` (60 minutes by default). Asking again
  spends the previous links of that person, including any mailed by «Forgot my password».
- Using it sets the password and **closes every session and revokes every API token** of that owner,
  like any reset. Only issuing it changes nothing else: the current password keeps working until the
  link is used.
- `link` comes once; the app stores only the token's SHA-256. Lost: ask for another.
- Audited like every SoloBrand operation (empty `actor`, the call's `id`, the owner's id), **never
  with the link**.
- Built on the app's `APP_URL`. When the app does not know its public address it answers
  `503 owner_access.no_app_url` instead of a link that would not open (see below).

In the app it is one call to `@solobrand/auth`:

```ts
const result = await ctx.container.make(authTokens.accounts).issuePasswordResetLink!(owner.id, { origin: ctx.request.url });
if (!result.ok && result.error.messageKey === 'auth.app_url_missing') // → 503 owner_access.no_app_url
// result.value: { link, expires_at }
```

The role check, the signature and the audit stay in the app's handler, like the other operations.

### Links and `APP_URL`

Every link the app hands out (`invitations.create`, `owners.access_link`, and the mails of
«Forgot my password») is built on `APP_URL`, never on the host of the incoming request: a forged
`Host` header must not decide where a reset token goes. The template falls back to
`http://localhost:8787` for `sb dev`, so a deploy that never received `APP_URL` would hand out
localhost links. From `@solobrand/auth` 0.1.20 the framework refuses instead: when `APP_URL` is local
and the request is not, `owners.access_link` answers `503 owner_access.no_app_url` and
`POST /auth/forgot-password` answers `503` (`auth.app_url_missing`), the same for every address, with
nothing minted or mailed. The fix is on the deploy side: set `APP_URL` to the app's public origin.

## In the app: `@solobrand/platform/owner-access`

Since 0.1.27 the framework ships the handler (P24-167): the key, the signature on the raw body, the
8 KB limit, `v`, `id`, the op dispatch, the error codes and shape, «titular first», dropping expired
invitations, and all of `owners.access_link` (through `@solobrand/auth`, with the `https://` check
and the 503 `no_app_url`). The app gives only what is its own:

```ts
import { ownerAccess, OWNER_ACCESS_ENDPOINT } from '@solobrand/platform/owner-access';

export const oa = ownerAccess<HttpContext>({
  // Every owner (role owner), active or not: { id, email, name, active, titular, since }.
  listOwners: async (ctx) => (await listMembers(dbFrom(ctx))).filter((m) => m.role === 'owner').map(toOwner),
  // Validates email, name and role (already 'owner' when absent) with the app's rules; returns
  // { invalid: { field: code } } or { invitation, link }, and audits with via 'solobrand' and call.
  createInvitation: async (ctx, { email, name, role }, call) => { /* … */ },
  listInvitations: async (ctx) => (await pendingInvitations(dbFrom(ctx))).map(toInvitation),
  revokeInvitation: async (ctx, invitation, call) => { /* delete the pending one and audit; false if none */ },
  auditAccessLink: (ctx, owner, call, expiresAt) => recordAudit(ctx, { /* never the link */ }),
});

router.get('/.well-known/solobrand.json', (ctx) => oa.manifest(ctx));
router.post(OWNER_ACCESS_ENDPOINT, (ctx) => oa.handle(ctx));
```

An app with its own copy of the handler (those before 0.1.27) keeps working: the contract did not
change. Moving to the export means deleting the copy and keeping those five functions; the answers
are the same (`packages/platform/src/owner-access.test.ts` pins every code).

## Owners and invitations inside the app

The capability does not replace the app's team screen; it complements it. An app that declares it
also offers, inside its panel:

- **Invite by role**: any of the app's roles. Only an owner invites another owner.
- **Several owners**: an owner can demote or deactivate another owner, never the titular nor
  themselves. That way the app never ends up without an active owner.
- **Audit**: every invitation, acceptance, role change and SoloBrand operation is logged. SoloBrand
  operations have an empty `actor` and the call's `id`.

The initial sign-up link by code (`/setup#code=…`, with `APP_SETUP_CODE`) keeps working in apps
that do not declare the capability. In an app that declares it, SoloBrand prefers
`invitations.create` with `role: "owner"`, which needs no shared code.

## Without the capability

| The app… | SoloBrand… |
|---|---|
| Does not serve `/.well-known/solobrand.json`, or the manifest has no `owner-access` | Shows no owner buttons. If the app has `APP_SETUP_CODE`, it offers the `/setup#code=…` link as today |
| Declares `owner-access` with `configured: false` | Shows "Turn on owner access": generates `SOLOBRAND_OWNER_ACCESS_KEY`, sets it as a secret and reads the manifest again |
| Declares a `version` higher than SoloBrand knows | Does not call. Shows the capability as "unsupported version" |
| Answers 503 `owner_access.not_configured` | Treats the capability as keyless, like `configured: false` |

## Versions

- The version is **major**: an incompatible change (a new required field, another signature format,
  an operation that changes meaning) is `owner-access@2`, with its own `v: 2`.
- Within version 1, operations and optional response fields may be **added**. SoloBrand ignores what
  it does not know, and the app answers `owner_access.unknown_op` to what it lacks.
- An app may speak two versions at once during a migration: the manifest declares the higher one and
  the endpoint accepts both by `v`.
