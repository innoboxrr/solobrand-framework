---
'@solobrand/cli': patch
'@solobrand/generator': patch
'@solobrand/mcp': patch
---

Default scopes, so an app's own MCP is never on with nothing behind it (P26-22-F2). `sb scopes [--write]` and the 0.2.14 codemod declare `<module>:read` / `<module>:write` in app.json for the actions an assistant could use, and list what a person must decide (the team, money, people's data, buyers, models with no owner). `mcp.settings.get` answers `serves`, and `mcp.settings.set` refuses to turn the door on with no scoped action (`conflict`, `no_scoped_actions`). `sb verify` says when actions are waiting for a scope, and `--strict` refuses a hand route with `auth:token` and no `scope:<x>`.
