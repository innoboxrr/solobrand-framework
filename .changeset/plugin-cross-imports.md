---
"@solobrand/plugins": patch
"@solobrand/generator": patch
---

A plugin may import another plugin only through its public entries (`app/exports.ts`, `web/index`, `shared/index`) and only one it names in `requires`. `sb generate` and `sb verify` refuse the rest (`plugins.compose.internal_import`, `plugins.compose.undeclared_import`).
