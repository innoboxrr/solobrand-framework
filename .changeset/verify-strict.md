---
"@solobrand/cli": patch
---

`sb verify --strict` and `sb guard --strict` (P24-180): a check that could not run (`semantic_unchecked`) fails instead of passing, for SoloBrand's own verifier, and the `--json` data carries `framework`, the generator version that judged.
