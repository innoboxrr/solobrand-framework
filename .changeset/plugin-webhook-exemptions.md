---
'@solobrand/plugins': patch
'@solobrand/generator': patch
'@solobrand/cli': patch
---

A plugin exempts its own signed webhook from the action lock: `plugin.json` takes `actions_exempt` (`"POST /api/public/<its module>/webhook…": "<reason>"`), so installing a payments plugin no longer asks you to edit `app.json`. Only a webhook that plugin registers without a session; `sb verify` lists each one with its reason and fails on any other. After `sb upgrade`, run `sb generate`: the generated contract test reads them. A line you had already added to `app.json` keeps working. If you publish a plugin that uses it, its `framework` must start at `^0.2.18`.
