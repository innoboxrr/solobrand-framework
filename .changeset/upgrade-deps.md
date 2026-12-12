---
"@solobrand/cli": patch
---

`@solobrand/cli/upgrade-deps.json` (contract `upgrade-deps@1`): per framework version, the app dependencies (outside @solobrand/*) an upgrade `requires` (and writes) and `allows`, with exact ranges, so SoloBrand's push check accepts those changes and only those in that upgrade's push. 0.1.59: requires `zod ^4.6.7`, allows `react-router-dom ^7.18.7`. A test pins it to the codemod and to what `sb new` writes.
