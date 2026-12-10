---
"@solobrand/cli": patch
"@solobrand/generator": patch
---

`sb verify --strict` and `sb guard --strict` (P24-180): a check that could not run (`semantic_unchecked`) fails instead of passing, for SoloBrand's own verifier, and the `--json` data carries `framework`, the generator version that judged.

`conformance/ownership.json` adds `manifest_entries`: how a manifest entry is read (an `adopted` entry needs `base`; an unknown kind or a refused entry refuses the whole manifest), so SoloBrand's FileOwnership reads `adopted` exactly as `parseManifest`.
