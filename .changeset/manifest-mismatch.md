---
"@solobrand/generator": patch
---

`sb verify` reports `manifest_mismatch` (P24-180): a generated file listed as `once` in the manifest (it would escape guard without being adopted), or an adopted entry whose base file is missing or is not the text it records. With it, a clean `sb verify --strict` proves the manifest is the one `sb generate`, `sb adopt` and `sb resolve` wrote, so SoloBrand's push check can accept a push that changes it (a new plugin, an upgrade) instead of refusing every manifest change.
