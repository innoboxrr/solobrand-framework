---
'@solobrand/auth': minor
'@solobrand/react': minor
---

Security (SB·7.22): `POST /auth/email/verify` needs the session of the account the link belongs to. A guest gets 401 and another account 422 (`auth.token_invalid`); neither spends the link nor learns whether it exists. Registration mails the link to the address, so before this someone who registered another person's e-mail kept that account's password and, once that person clicked the link, held a verified account — and with it `team.manage` (APP_MANAGERS), door A and the MCP's team. `VerifyEmailPage` asks a guest to sign in first and posts nothing, then verifies on the way back. The verification mail now says «if you did not create this account, ignore it» (`auth.mail.verify.not_you`). `AccountService.verifyEmail(token)` still verifies without a session for code that calls it on purpose; the route never does.
