---
"@solobrand/http": patch
"@solobrand/generator": patch
"@solobrand/cli": patch
---

One security policy for the HTML pages a Worker serves from `env.ASSETS` (which `_headers` does not cover): `createPageSecurity({ extensions, framedBySelf }).apply(response, request, nonce?)` in `@solobrand/http` sets the kernel's own headers — CSP with a nonce and 'strict-dynamic' (the nonce is written into the built page's same-origin `<script src>` and stylesheet / modulepreload links, never into inline scripts or styles), X-Frame-Options, nosniff, Referrer-Policy, COOP/CORP, Permissions-Policy, HSTS on https. Extensions add exact https origins per directive (maps, embeds); `framedBySelf` path prefixes get `frame-ancestors 'self'` / SAMEORIGIN. The template's `web/public/_headers` is generated from the same policy (`staticHeadersFile()`), and `sb verify` warns (`page_unprotected`, advisory) when an app serves HTML from `env.ASSETS` without it.
