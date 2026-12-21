---
'@solobrand/mcp': minor
---

The owner's console for the app's MCP (P4): `mcpSettingsOperations()` gives door A two signed operations, `mcp.settings.get` (the switch, the credit caps and what still needs one) and `mcp.settings.set` (caps and switch in one call, checked whole before anything is written, never turning an audience on while an MCP action that spends credits has no cap, and never customers without the team). `capabilities.mcp` in `/.well-known/solobrand.json` no longer announces whether the door is on: `mcpCapability()` is synchronous and stateless, `{ version, endpoint, auth }`.
