---
'@solobrand/react': patch
---

`ResetPasswordPage` and `VerifyEmailPage` no longer call a good link invalid after a remount. They
remove `?token=` from the address bar on mount, so a remount (the template's router is keyed by the
locale, which can resolve after the first render) found no token: the reset page opened on
"invalid link" without sending anything, and the verify page dropped to "check your inbox". The
token now stays in memory for the page load (never in storage), and a verification is posted once
per token whatever remounts.
