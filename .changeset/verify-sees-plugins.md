---
"@solobrand/generator": patch
---

`sb verify` and `sb guard` now compose the app's plugins and themes like `sb generate` does: an app with `plugins/` no longer gets its `plugins.generated.ts` files reported as obsolete, and a hand edit to them is caught. Nothing to change in your app.
