---
"@solobrand/generator": patch
"@solobrand/cli": patch
---

`sb verify` lists every `createPageSecurity({ inlineStyles: true })` as an advisory (`page_inline_styles`, with its line), so the choice of `style-src 'unsafe-inline'` never goes unnoticed. It never fails the check.
