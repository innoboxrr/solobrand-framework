---
"@solobrand/http": patch
---

`createPageSecurity({ inlineStyles: true })`: `style-src 'self' 'unsafe-inline'` without the nonce (plus any `styles` extensions), for pages whose HTML carries `style=""` attributes or runtime `<style>` (a server-rendered head, a React theme, Leaflet) that a nonce cannot cover. Scripts keep the nonce and 'strict-dynamic'. Default false.
