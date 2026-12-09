---
"@solobrand/buyers": patch
---

P24-137 (framework part): `buyersProvider({ admit })` decides who may become a buyer (a B2B store open only by invitation). It is asked, with the normalized address, only when the address has no buyer yet; refused, the e-mail link answers the usual 202 and sends nothing, and the Google callback creates nothing and lands on `{landing}?access=closed`; a throw counts as no. Existing buyers always get in. `buyerByEmail` is exported.
