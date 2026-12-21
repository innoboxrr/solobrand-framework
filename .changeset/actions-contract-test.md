---
'@solobrand/generator': minor
'@solobrand/actions': minor
'@solobrand/http': minor
---

The contract test of every action (M7): `sb generate` writes `tests/actions.contract.test.ts`, which checks the catalog is whole, that every registered route that writes adapts a registered action (by identity: `adaptedAction` from `@solobrand/actions`) unless app.json exempts it or the baseline lists it — the lock at run time, which catches what the static one cannot see — and, for each action, that guests, keys without its scope, sessions on the MCP and unsigned SoloBrand calls are refused before its code runs. `@solobrand/http`'s router adds `routes()` (CONTRACT-CHANGES A3).
