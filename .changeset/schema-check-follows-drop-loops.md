---
'@solobrand/generator': patch
'@solobrand/cli': patch
---

`sb verify`: the English-schema check follows a `drop`/`dropIfExists` in a loop over a literal array (`for (const t of [...])`, a `const TABLES = [...]` of the file, `.forEach`). A drop it cannot follow is one advisory (`schema_unverifiable`, a warning that never fails `verify`, `fix` or `doctor`) instead of a finding per name it could no longer judge.
