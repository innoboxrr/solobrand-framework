---
'@solobrand/plugins': minor
'@solobrand/actions': patch
'@solobrand/generator': patch
---

`plugin.json` → `actions` (M9, CONTRACT-CHANGES A4): a plugin declares what it does as actions — who (a permission it declares), risk, undo (one of its own actions), credits (services it declares), surfaces, an optional `route` and the event it emits — and gives their code in its app entry (`defineAppPlugin({ actions: { 'orders.refund_order': pluginAction({ load, handle }) } })`); the declaration is never repeated. `definePlugins` joins both into `PluginSet.actions` and refuses missing or undeclared code. `pluginsProvider` mounts the route of each action behind `plugin:<id>`, signed-in by default, and runs it through the action runner with `screenAction` (surface `ui`; buyers through `actions.buyer`), so M7's runtime lock recognizes it. `pluginActionActive` is gate 1 for the app's runner: while a plugin is off, its actions are `unknown_action` on every surface. `sb generate` refuses a plugin action that takes the id of one of the app's. `@solobrand/actions` accepts a plugin module with `-` in `who.permission`, and `screenAction` takes who calls (`principal`, for a buyer route).
