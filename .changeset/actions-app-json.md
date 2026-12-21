---
'@solobrand/generator': minor
'@solobrand/actions': minor
---

`app.json` → `actions` (M6): declare what the app does that is not CRUD — `"bookings.confirm_booking": { label, record, input, output, who, risk, undone_by, route?, events? }` — and `sb generate` writes its class (`app/actions/bookings/ConfirmBookingAction.ts`: the contract and the owner-filtered `load` are generated, the code goes in the `bookings.confirm_booking.handle` hueco), registers it in `app/actions.generated.ts` and, with a `route`, its screen route (`screenAction`, session only). The spec refuses declarations that name a missing model, owner column, token scope or action. `@solobrand/actions` adds `screenAction`, `actionResponse`, `gateCan`, `requestRunnerOptions` and emits the declared CRM event after a successful run.
