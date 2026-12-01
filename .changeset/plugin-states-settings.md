---
"@solobrand/plugins": patch
---

`GET /api/plugins` (and `registry.states()`) now include each plugin's `settings` rules and `services`, so an administration screen can draw the settings form. Label convention: the plugin's text `<module>.settings.<key>`.
