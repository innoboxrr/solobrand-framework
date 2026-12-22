---
'@solobrand/generator': patch
---

ownership@1 gains `except`: file names never protected whatever pattern they match. `.dev.vars.example`, the template's public example of the variables (no value in it), is no longer caught by `.dev.vars*`; `.dev.vars` and every other `.dev.vars.*` stay protected. `PROTECTED_EXCEPT` is exported and `conformance/ownership.json` lists it.
