---
'@solobrand/platform': patch
---

P24-262 Autopost: `socialService(client)` — targets, formats, compose and post over `social.post` / `social.compose`, every answer checked and every request checked first with the contract's limits (per-field `validation_failed`). A service error now keeps its `detail` code in `params.detail` (`no_social_accounts`, `direct_posting_off`, `service_not_linked`, `not_publishable`); free text is never kept.
