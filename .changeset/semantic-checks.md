---
"@solobrand/generator": patch
---

`sb verify` checks the security a generated file promises on the code itself, so it holds once the app adopts the file (P24-180): `route_unauthenticated` (a model's resource outside `auth` for a non-public action; in an adopted routes file, any route added outside `auth` without `// @public`), `request_unauthorized` (a model's non-public FormRequest whose `authorize` returns `true`), `mass_assignment` (raw input written without `pick(…fillable)`, or a fillable with the owner column). Errors in an adopted file, advisory in the app's own code; the app's hand routes and requests of no model are not judged. It reads the code with the app's `typescript` (optional peer); without it, an advisory `semantic_unchecked`.
