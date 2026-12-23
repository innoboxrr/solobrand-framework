---
'@solobrand/actions': patch
---

An output field declared `json` takes any JSON value, `[]` and `{}` included: before, it was checked as `required` and an empty list or object made the action answer `output_invalid`. Missing still fails unless `sometimes`, and `null` only passes with `nullable`. Nothing to change in the app; a `json|nullable` written to work around it keeps working.
