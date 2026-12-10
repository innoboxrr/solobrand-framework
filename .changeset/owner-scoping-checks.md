---
"@solobrand/generator": patch
---

`sb verify` checks owner scoping on the code (P24-180, C3, C5, C6, C7): `policy_permissive` (an owned model's show/update/destroy ability that does not check the owner), `fk_unscoped` (a key to an owned model validated without `ownedBy`), `query_unscoped` (listing, updating or deleting without `.ownedBy(owner, …)`, or inserting without the owner from the session) and `security_tests_missing` (an adopted test file that lost a generated security test). Errors in adopted files and under `--strict`, advisory in the app's own code; generated code has none, and sb-app-1 and sb-app-9 report none.
