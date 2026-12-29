# @solobrand/actions

The action as the unit of an app: everything that reads or changes the app's data is **one declared
action** — who may run it, how risky it is, how it is undone, what it spends and where it may be
called from — and every way of calling it (the app's screens, the app's own MCP, SoloBrand, the
app's flows) goes through **one runner with the same gates**.

Design: `docs/propuestas/apps-nacen-con-mcp.md` (approved 2026-12-21). Contract: `src/contracts.ts`
(CONTRACT-CHANGES.md A1).

```ts
import { createActionRunner, defineAction } from '@solobrand/actions';

const confirmBooking = defineAction<HttpContext, Booking>('bookings.confirm_booking', {
  label: { es: 'Confirmar reserva', en: 'Confirm booking' },
  record: 'Booking',
  input: { note: 'string|max:200|nullable' },
  output: { status: 'enum:pending,confirmed,cancelled' },
  who: { owner: true, scope: 'bookings:write' },
  risk: 'review',
  undone_by: 'bookings.cancel_booking',
}, {
  load: (call, id) => Booking.query(db).where('user_id', call.principal.id).find(id),
  handle: (call, input, booking) => booking.update({ status: 'confirmed', ...input }),
});

const actions = createActionRunner({ actions: [confirmBooking], can, confirmations, idempotency, audit });
const result = await actions.run('bookings.confirm_booking', { id: 3 }, { principal, surface: 'mcp', context: ctx });
// { ok, status, data?, error?: { code, message, fields? }, preview?, confirmation_id? }
```

The gates, in order: exists (and its plugin is on) → surface → principal → the key's scope → the
record filtered by its owner (404, never 403) → permission → input → risk (`confirm` asks a human
for a single-use `confirmation_id` bound to the caller and the input; with a key, what `approval.ts` says
is delicate waits for a person's approval in the app) → idempotency → credits (a
daily cap per principal is mandatory for what end users spend) → `handle` → output checked against
its declaration → audit (redacted).

## Status

- **Implemented**: the declaration (`ActionSpec` → `ActionDeclaration` with the design's defaults),
  `declarationProblems` / `catalogProblems` (id shape, labels in es and en, money and irreversible ⇒
  `confirm`, `confirm` ⇒ never `auto`, credits ⇔ services, closed `who`, undo declared and existing),
  `defineAction` (refuses a broken contract at boot), the runner with its gates and the canonical
  envelope, previews, the output check (only declared fields leave), redaction of `secret` fields and
  secret-looking keys, and the ports for confirmations, idempotency, audit and credits.
- **Tested**: every gate with the call that would break it — unknown and switched-off actions,
  surfaces (only a signed call is `solobrand`; the MCP needs a key; the screen is a session, never a key), guests, buyers, key scopes
  failing closed, someone else's row answering exactly like a missing one, permissions, input,
  previews that change nothing, confirmations (single use, bound to caller and input, expiring,
  impossible without a store), idempotency per principal (kept redacted; none for guests), credit caps, thrown errors never leaking,
  output stripping, audit redaction and denials.
- **D1 (M3)**: `d1ActionStores(db)` — the audit `sb_action_invocations` (redacted, each value cut at
  16 KiB), confirmations `sb_action_confirmations` (only the SHA-256 of the id is kept; the claim is
  one `UPDATE`, so two concurrent uses cannot both win; a wrong try spends it) and idempotency
  `sb_action_idempotency` (24 h, per action + principal + key, the stored answer redacted; the key is
  reserved with an atomic put-if-absent right before running, so of two simultaneous calls only one
  runs, and a failed or abandoned run frees it).
  Tables are created on first use. `pruneActionTables(db, { now })` for the daily cron (audit 90 days).
- **Credits (M4)**: `d1CreditGate(db)` — what END USERS spend (surfaces `mcp`, `assistant`, `flow`; and door A, `solobrand`, M10)
  is the app owner's, with a cap per principal and UTC day (`sb_action_credit_caps`: the action's own
  or `'*'`, daily and per call; `sb_action_credit_spend`). No cap ⇒ `credit_cap_missing` and not
  listed; the hold is one conditional `UPDATE`, so simultaneous calls cannot pass the cap together;
  a failed run gives it back; a replay holds nothing. One counter per principal and day for every
  action (an action's own cap bounds that total, not a separate budget); guests never spend, but for a plugin's action with `public_credits` (`public-credits.ts`: born off, its own daily cap, one paid call in `paid()`). `setCreditCap`, `creditCaps`,
  `creditsSpentToday` for the owner's console (P4).
- **HTTP (M5)**: `formRequestAction(id, spec, Request, { method, record?, query? })` — an action whose
  code is a FormRequest (the generated CRUD, `app/actions.generated.ts`), run through the same
  `runFormRequest` as its route with a derived context (`deriveContext`): same policy (someone
  else's row is 404 before any confirmation), same rules with the app's lookup, same huecos;
  `principalOf(ctx)` gives the runner its principal (a session `'*'`, a token its scopes). Proven end
  to end on the generated app (real tokens, sessions, D1).
- **Door A (M10)**: `solobrandActions({ actions, actor })` — the signed endpoint through which
  SoloBrand's MCP, orb and flows list and run the app's actions (below). Same runner, same gates.
- **Automations (P26-22-F2)**: `@solobrand/actions/automations` — `automationsProvider({ actions, models, plugins, authorize })`
  listens to `platform.event_emitted` and `schedule.tick` and mounts `/api/automations`; the events offered are the ones
  the app already declares (`automationEvents`). A run is the runner on
  surface `flow`, as the person who made the automation. Threats and proofs: `security/THREAT-MODEL.md` §2.14.
- **Left**: charging the actual spend SoloBrand reports (today the hold is the per-call estimate the
  owner sets), wiring the purge, the door and the manifest into the template (M12) and the app's MCP (M11).

## Door A: `actions@1` (SoloBrand → the app)

```ts
import { actorAmongOwners, solobrandActions } from '@solobrand/actions';
import { ownerAccess } from '@solobrand/platform/owner-access';

const door = solobrandActions({ actions, actor: actorAmongOwners(team.listOwners) });
const oa = ownerAccess(team, { capabilities: (ctx) => ({ actions: door.capability(ctx) }) });
router.get('/.well-known/solobrand.json', (ctx) => oa.manifest(ctx)); // capabilities.actions = { version: 1, endpoint, configured }
router.post(door.endpoint, (ctx) => door.handle(ctx));               // POST /api/solobrand/actions
```

**The wire.** Signed like owner-access@1: `X-SoloBrand-Signature: t=<unix s>,v1=<hex HMAC-SHA256(key, "t.body")>`
over the exact UTF-8 body, `t` within ±300 s, with the app's own key **`SOLOBRAND_ACTIONS_KEY`**
(≥ 32 characters; SoloBrand generates it per app, also for a clone, and never copies it). A key equal
to any other `SOLOBRAND_*KEY` of the app counts as none: not the owner-access one (one leaked key opens
one door), not `SOLOBRAND_EVENTS_KEY` (it signs the app's outgoing events in this same format). The body is read up
to 64 KiB and no further. Every call carries `v: 1` and a fresh `id` (`[0-9A-Za-z_-]{10,64}`, a ULID)
that runs **once** (`sb_actions_calls`); a retry signs a new `id` and, for a change, repeats its
`idempotency_key`.

```json
{ "v": 1, "id": "01JF…", "op": "actions.list", "actor": { "email": "ana@ejemplo.mx", "role": "owner" } }
{ "v": 1, "id": "01JF…", "op": "actions.run", "action": "bookings.confirm_booking", "input": { "id": 3 },
  "actor": { "email": "ana@ejemplo.mx", "role": "owner" }, "locale": "es",
  "preview": false, "confirm": true, "confirmation_id": "cf_…", "idempotency_key": "sb-…" }
```

- `actions.list` → `200 { v: 1, id, hash, actions }`. Without `actor`: the catalog (each declaration
  with `solobrand` in `surfaces` whose plugin is on, as `catalogEntry(decl)`: plain data, no code) —
  what SoloBrand reads after each deploy; `hash` is the SHA-256 of its canonical JSON (re-read only
  when it moves). With `actor`: only what that person may run (an actor who is not the app's:
  `{ v, id, result }` with `forbidden`, no `actions`). Plugin actions join with the app's:
  `solobrandActions({ actions: [...actions, ...plugins.actions], actor })`; `requestRunnerOptions` takes
  the plugin gate from the container (`actionActiveToken`). Without it, plugin actions are neither listed
  nor run (fail closed, the runner's own rule).
- `actions.run`: runs as **the app's owner via SoloBrand**: `actor(ctx, { email, role })` must answer
  the app's ACTIVE owner or administrator with that e-mail (`actorAmongOwners` finds active owners);
  anyone else is `forbidden`, nothing runs, and the refusal is audited. The action then sees that user
  as from a session (its policy, its permissions, the owner filter: never more), never the signed body.
  The runner's gates all apply on the surface `solobrand`: an action without it is `unknown_action`;
  `confirm` is two steps (the `confirmation_id` is bound to that person and that input, single use);
  `idempotency_key` replays; an action that spends credits needs its daily cap per person (without one,
  `credit_cap_missing`); the audit row says `via: { kind: 'solobrand', actor, call: <id> }`.
- **Answers.** The door's own refusals (nothing ran) are `{ error: { code, errors? } }`: 503
  `actions.not_configured`, 401 `actions.bad_signature`, 409 `actions.version`, 409 `actions.replayed`,
  413 `actions.too_large`, 404 `actions.unknown_op`, 422 `actions.invalid` (`errors` names the field).
  Anything the runner answered is `200 { v: 1, id, result }` with the canonical envelope `{ ok, status,
  data?, error?, preview?, confirmation_id?, replayed? }` — `result.status` is the action's, not the HTTP one.
- **Secrets never leave**: what goes out through door A ends in a model (the orb, SoloBrand's MCP), so
  a `secret` output field — and any secret-looking key — is `[REDACTED]` in `result.data` (SB·6). A
  reveal-once to the person, when SoloBrand has one, will open with an explicit mark.
- Nothing is logged: not the body, the key, the signature, the actor or the input.
- **Other signed operations** (`operations`): `solobrandActions({ actions, actor, operations: mcpSettingsOperations() })`
  adds named operations to the same door (`mcp.settings.get` / `mcp.settings.set` for SoloBrand's
  console, P4). The door signs, dedupes, requires the actor and resolves it to an active owner (anyone
  else: `forbidden`, the operation never runs), audits every call (`action` = the operation's name,
  input and output redacted) and answers `200 { v: 1, id, result }`; the operation gets
  `{ id, input, actor, user, principal, locale, context, runner, declarations }` and answers the A1
  envelope (a throw or anything else is `failed`). Names are `a.b` or `a.b.c` in snake_case, never
  `actions.*`, checked at boot; an unknown one is `404 actions.unknown_op`.
