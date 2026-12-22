---
'@solobrand/actions': patch
'@solobrand/plugins': patch
'@solobrand/generator': patch
---

More of what migrating a real store showed (P6). The runner answers with the app's texts (`requestRunnerOptions` passes the app's translator; a key it does not know falls back to the runner's own), so a plugin's 409 keeps its sentence instead of its key. `status: 204` answers no body. Field names may be camelCase. `middleware` (the app's named middleware, up to 8) also runs on an action's screen route — a limit per IP — for plugin and app.json actions. A buyer action's route answers the request's buyer even with a team session open in the same browser.
