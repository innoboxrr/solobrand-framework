---
'@solobrand/cli': patch
---

`sb upgrade` regenerates with the NEW `sb` once `@solobrand/cli` moved: the process running the
upgrade is the version installed before it, and its generator stamped the old framework version
on what it wrote (the plugin composition then read as stale in `sb verify`). From this version on,
upgrades no longer need a separate `sb generate`.
