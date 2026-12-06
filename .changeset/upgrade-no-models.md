---
'@solobrand/cli': patch
---

`sb upgrade` on an app with no model yet (as `sb new` leaves it) no longer fails at the end: there
is nothing to regenerate, so it says so and finishes.
