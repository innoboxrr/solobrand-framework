---
'@solobrand/cli': patch
---

P24-240: `sb build --worker-sha256 <hex>` builds only when the entry is src/worker.ts and its sha256 (LF line ends) is the approved one given by SoloBrand's verdict or the clean build job; otherwise exit 1 (`cli.build.worker_mismatch`) and nothing is built. Without the flag, as before.
