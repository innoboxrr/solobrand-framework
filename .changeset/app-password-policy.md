---
'@solobrand/auth': patch
'@solobrand/cli': patch
---

Each app sets its own password policy in `config/auth.ts` → `passwords`: `minLength` (never below 8)
and the new `rejectCommon` (default `true`, so nothing changes unless you say so). With
`passwords: { minLength: 8, rejectCommon: false }` any password of 8 or more characters is accepted
(still not the e-mail itself). Register, reset, change and owner setup links all follow it.
`sb upgrade` adds `rejectCommon` to your `config/auth.ts` schema (its zod schema drops keys it does
not declare); if it cannot, it writes `UPGRADE-0.1.21.md` with the two lines to add.
