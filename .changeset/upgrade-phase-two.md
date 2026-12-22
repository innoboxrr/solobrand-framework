---
'@solobrand/cli': patch
'@solobrand/mcp': patch
---

`sb upgrade` wires door B's OAuth, the assistant and the automations into an existing app that has the two doors: its routes, its providers, its panel and its `app.json`, next to the app's own lines. If the door for assistants (the app's own MCP) is already on, after upgrading people can also connect to it by signing in (OAuth), not only with a key. Nothing else is switched on, and what does not fit is left alone and told. `appMcp(...).wiring` gives `appAssistant` the same actions and the same team as door B.
