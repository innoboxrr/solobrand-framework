---
'@solobrand/cli': minor
'@solobrand/actions': minor
'@solobrand/generator': minor
---

`sb upgrade` to 0.2.0 joins an existing app to the actions without changing what it does (codemod `0.2.0-actions`): it adds `@solobrand/actions` to package.json, makes the daily cron prune the action tables (`pruneActions`, as `sb new` now does) and writes `.solobrand/actions-baseline.json` with every route that writes and is not an action yet, so `sb verify --strict` fails only if that list grows. An existing baseline is never touched; a route whose path is computed cannot be baselined and is reported. `sb new` starts with an empty baseline. The app's own MCP is not switched on.
