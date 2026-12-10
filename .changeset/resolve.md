---
"@solobrand/generator": patch
"@solobrand/cli": patch
---

`sb resolve <file…>` and `resolve(fs, root, paths)` (P24-180, found by A.4): the person resolved a merge, so the file as it is becomes the answer, its base moves to what the framework generates now, its entry follows and the waiting merge is deleted; before, a resolution that kept the app's own change on the same lines conflicted again on every `sb generate`. It refuses a file with conflict markers left, one not adopted, or one with no waiting merge. The `merge_pending` and conflict messages point to it.
