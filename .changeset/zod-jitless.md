---
'@solobrand/cli': patch
---

sb new writes web/src/zod-config.ts (zod `jitless`), imported first by web/src/main.tsx: zod 4's `new Function('')` probe no longer trips the page's CSP in the browser. Codemod 0.1.61 adds it to existing apps, unless main.tsx already sets `jitless`.
