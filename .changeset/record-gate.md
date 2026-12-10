---
"@solobrand/generator": patch
---

`request_unauthorized` also catches an `authorize` that skips the gate (P24-180): an owned model's `show`/`update`/`destroy` request must call `authorizeRecord` (so the policy sees the row and checks the owner), any other non-public model request `allows` or `authorizeRecord`; before, only a literal `return true` was caught, and `return ctx.user !== null` let any member read another's row. Errors in adopted files and under `--strict`.
