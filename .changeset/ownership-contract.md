---
"@solobrand/generator": patch
---

Contract `ownership@1` (P24-180): `@solobrand/generator/conformance/ownership.json` publishes the paths an app never changes (`.github/**`, `.solobrand/manifest.json`, `src/worker.ts`, `.dev.vars*`, `.env*`, `*.pem`) and how a file's state is read (`protected`, `app`, `generated`, `edited`, `adopted`, `merge_pending`), pinned by a test to `protectedPattern` and `ownershipState`. The manifest accepts the kind `adopted` (with `base`, the sha256 of the framework's last text), `sb generate` leaves an adopted file as the app wrote it, and `sb huecos --json` reports it as `adopted`. Nothing adopts a file yet: `sb adopt` and the three-way merge come next.
