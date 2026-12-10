---
"@solobrand/generator": patch
"@solobrand/cli": patch
---

Three-way merge of adopted files (P24-180): when the framework changes what it generates for an adopted file, `sb generate`/`sb upgrade` merge that change into the app's text by lines (diff3: one-sided changes merge, the same change on both sides is taken once). A clean merge updates the file, its base and its manifest entry; a conflict leaves the file as it is and writes `.solobrand/merges/<file>` with markers, `sb verify` reports `merge_pending` until it is resolved, and the next clean run deletes it. The report and `sb generate --json` carry `merged` and `conflicts`. `FileSystem` gains an optional `remove`.
