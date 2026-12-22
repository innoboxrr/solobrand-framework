---
'@solobrand/actions': patch
'@solobrand/plugins': patch
'@solobrand/generator': patch
'@solobrand/cli': patch
---

What the last routes of a real store need (P6). An app.json action may name in `record` a table of its own (not an app.json model): its row comes from the `<id>.load` hueco, a 404 until filled. Every app.json action gets an `<id>.authorize` hueco, run before the input is validated (`false` is a 403). An app.json action for buyers has its route under `/api/buyer`, mounted with the buyers' session and called by the request's buyer (`buyerOrSession`). `body_limit` raises an action route's body cap (up to 64 MiB), for app.json and plugins. The generated contract test expects `forbidden` when a team key calls a buyers-only action. `sb new`'s door A mounts `mcpSettingsOperations()` (found by 7.32), and the 0.2.5 codemod adds it to existing apps whose `app/routes/solobrand.ts` is the shape `sb new` wrote.
