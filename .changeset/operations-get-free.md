---
"@solobrand/plugins": patch
"@solobrand/cli": patch
---

`operations.get` is free for a plugin that declares any SoloBrand service (`PLUGIN_FREE_SERVICES`): `pluginServices(…).call('operations.get', …)` goes through without declaring it, it never counts in `servicesMissing` (SoloBrand does not link it), and `sb verify --plugins` does not flag it.
