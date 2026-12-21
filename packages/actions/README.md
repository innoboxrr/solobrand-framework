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
for a single-use `confirmation_id` bound to the caller and the input) → idempotency → credits (a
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
- **Credits (M4)**: `d1CreditGate(db)` — what END USERS spend (surfaces `mcp`, `assistant`, `flow`)
  is the app owner's, with a cap per principal and UTC day (`sb_action_credit_caps`: the action's own
  or `'*'`, daily and per call; `sb_action_credit_spend`). No cap ⇒ `credit_cap_missing` and not
  listed; the hold is one conditional `UPDATE`, so simultaneous calls cannot pass the cap together;
  a failed run gives it back; a replay holds nothing. One counter per principal and day for every
  action (an action's own cap bounds that total, not a separate budget); guests never spend. `setCreditCap`, `creditCaps`,
  `creditsSpentToday` for the owner's console (P4).
- **HTTP (M5)**: `formRequestAction(id, spec, Request, { method, record?, query? })` — an action whose
  code is a FormRequest (the generated CRUD, `app/actions.generated.ts`), run through the same
  `runFormRequest` as its route with a derived context (`deriveContext`): same policy (someone
  else's row is 404 before any confirmation), same rules with the app's lookup, same huecos;
  `principalOf(ctx)` gives the runner its principal (a session `'*'`, a token its scopes). Proven end
  to end on the generated app (real tokens, sessions, D1).
- **Left**: charging the actual spend SoloBrand reports (today the hold is the per-call estimate the
  owner sets), wiring the purge into the app's cron (M12), the actions of `app.json` → `actions` (M6), the
  signed door for SoloBrand (M10) and the app's MCP (M11).
