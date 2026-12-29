---
'@solobrand/actions': patch
'@solobrand/mcp': patch
'@solobrand/generator': patch
'@solobrand/http': patch
---

A person's approval in the app's MCP: a change an assistant asks for is approved in the app, on “Your connections”, and then the assistant runs it. What needs nobody says so: `approval: "none"` in the action, or `policy.approval` in the model. An API token that writes through a model's own route gets 403 until then; the assistant uses the app's MCP.
