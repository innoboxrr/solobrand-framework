---
'@solobrand/http': patch
'@solobrand/plugins': patch
'@solobrand/generator': patch
'@solobrand/cli': patch
---

A plugin that asks for middleware your app does not have no longer takes the whole app down with a 500: that plugin does not start (404, and 409 when you turn it on, naming what is missing) and the rest serves. `sb generate` and `sb verify --plugins` now refuse such a plugin before it ships. A plugin brings its own rate limits in `plugin.json` (`limits`) and uses them as `limit:<name>`; its `framework` must then start at `^0.2.18`. Nothing to change in your app.
