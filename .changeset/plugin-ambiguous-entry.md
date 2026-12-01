---
"@solobrand/plugins": patch
"@solobrand/generator": patch
---

`sb generate` refuses a plugin or theme with two entries for one layer (`web/index.ts` and `web/index.tsx`), naming both: before, the `.ts` one won silently.
