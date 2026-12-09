---
"@solobrand/plugins": patch
"@solobrand/cli": patch
---

A plugin whose SoloBrand services are not linked to the app is not turned on (P24-114): with `pluginsProvider({ linkedServices: platformLinkedServices })` (from `@solobrand/plugins/services`) activation asks `services.linked` and answers 409 `plugins.errors.service_unlinked` naming the missing service, and `GET /api/plugins` carries per plugin `servicesLinked` (null when it could not be told), `servicesMissing` and `serviceQuotas` (`calls_per_month`, `calls_used`, `credits_per_month`, `credits_used`), cached a minute per isolate. When SoloBrand cannot be asked it does not block: SoloBrand still refuses an unlinked call. The template wires it; codemod 0.1.42 adds it to an existing app's `bootstrap/app.ts`.
