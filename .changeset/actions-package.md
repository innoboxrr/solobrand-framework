---
'@solobrand/actions': minor
---

New package `@solobrand/actions` (M2 of «las apps nacen con MCP»): the action as the unit of an app. `defineAction` declares who may run it, its risk, how it is undone, what it spends and where it may be called from; `createActionRunner` runs it through the same gates on every surface (screen, the app's MCP, SoloBrand, flows) and answers one envelope `{ ok, status, data, error: { code, message, fields }, preview?, confirmation_id? }`. Nothing changes in existing apps until the generator emits actions (M5).
