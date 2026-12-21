---
'@solobrand/mcp': minor
---

The app's own MCP, door B (M11): `@solobrand/mcp/runtime` (Workers, no Node) serves `POST /mcp` — stateless Streamable HTTP, JSON-RPC `initialize`, `ping`, `tools/list`, `tools/call` — with the app's registered actions as tools, through the same `ActionRunner` as the screen (owner filter, permission, validation, audit, idempotency, credits per person and day, two-step yes for `confirm`). Phase 1 credential: the app's API token `sb_<id>_…` and its scopes. Off when the app is born and in every clone (`sb_mcp_settings` in the app's D1, per audience `team`/`customers`); the owner turns it on with `setMcpAudience`. `capability(ctx)` is `capabilities.mcp` of `/.well-known/solobrand.json`.
