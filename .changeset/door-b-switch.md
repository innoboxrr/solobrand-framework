---
'@solobrand/cli': patch
---

New apps let SoloBrand's console turn the app's MCP (door B) on and set its credit caps: `app/routes/solobrand.ts` now passes `operations: mcpSettingsOperations()` to door A. Apps created with 0.2.0–0.2.3 answered `unknown_op` and could not be turned on: add that option (and its import from `@solobrand/mcp/runtime`) in `app/routes/solobrand.ts`.
