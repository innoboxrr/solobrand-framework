---
'@solobrand/actions': patch
'@solobrand/auth': patch
'@solobrand/buyers': patch
'@solobrand/mcp': patch
---

An app's buyers can connect their own assistant to its MCP by OAuth, signing in with the mailed link or Google they already use; they only see buyer actions that declare a scope, over their own rows and with their own credit cap. Nothing to mount: `buyersProvider` and `appMcp({ oauth: true })` find each other. Behaviour change: an action with `who: { buyer: true, scope }` is now for buyers only; if your team runs it too, add `user: true` (or a `permission`) and check `call.principal.kind`. Blocking a buyer also ends their connections.
