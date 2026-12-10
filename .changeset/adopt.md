---
"@solobrand/generator": patch
"@solobrand/cli": patch
---

`sb adopt <file…>` / `sb adopt --edited` and `adopt(fs, root, paths)` (P24-180): the app takes a generated file over. It writes the framework's text to `.solobrand/base/<file>` and turns the manifest entry into `adopted` with `base`; guard stops reporting the file and verify judges it as errors. All or nothing: a protected path, a file the generator does not write, a missing file or an app.json that changed since `sb generate` refuses the call. `sb guard`'s hint mentions it.
