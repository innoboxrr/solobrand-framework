---
"@solobrand/generator": patch
---

`sb generate` quotes a host part whose name is not an identifier in the composition's context (`'media-server': '1.0.0'`): 0.1.43 wrote it bare, and `app/plugins.generated.ts` did not compile (TS1005) in an app declaring `media-server`.
