---
'@solobrand/http': patch
'@solobrand/cli': patch
---

No page stays blank while a version is being published. A built file the running version does not have answered `index.html` with a 200; now it is an uncached 404, and every page starts with a small script, added by `sb build`, that loads it again when one of its files fails. `sb build` sends `/assets/*` through the Worker for this, whatever `wrangler.jsonc` says. If your `src/worker.ts` answers pages before the kernel, make it leave paths under `/assets/` to the kernel; otherwise there is nothing to do.
