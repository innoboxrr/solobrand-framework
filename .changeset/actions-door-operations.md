---
'@solobrand/actions': minor
---

Door A takes other signed operations: `solobrandActions({ actions, actor, operations })` adds named operations (`mcp.settings.get` / `mcp.settings.set` for SoloBrand's console) to the same signed endpoint. The door signs, dedupes, requires the actor as an active owner, audits every call and answers `{ v, id, result }`; the operation only does its job.
