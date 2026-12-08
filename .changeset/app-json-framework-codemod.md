---
"@solobrand/cli": patch
---

Codemod 0.1.31: `app.json`'s `"framework"` becomes `"^<target>"` when its range fell behind. `sb upgrade` already did it since 0.1.28, but the `sb` that runs an upgrade is the one installed before it, so an app coming from 0.1.27 or older kept `"^0.1.3"`; codemods load from the newly installed package, so this one covers every upgrade that starts below 0.1.31.
