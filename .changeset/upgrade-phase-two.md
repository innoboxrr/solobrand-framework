---
'@solobrand/cli': patch
'@solobrand/mcp': patch
---

`sb upgrade` wires door B's OAuth, the assistant and the automations into an existing app that has the two doors: its routes, its providers, its panel and its `app.json`, next to the app's own lines. Nothing is switched on, and what does not fit is left alone and told. `appMcp(...).wiring` gives `appAssistant` the same actions and the same team as door B.
