---
"@solobrand/http": patch
---

HSTS no longer binds a client's whole domain: `secureHeaders` and `createPageSecurity` send `max-age=63072000` without `includeSubDomains` (and never `preload`) by default, because an app also answers on a client's own domain (`hildeyasociados.com`), where includeSubDomains would force https on every subdomain of it for two years. `hsts: { includeSubDomainsFor: ['solobrand.site'] }` adds it only under host suffixes the platform owns; `secureHeaders({ hsts: { includeSubDomains: true } })` still forces it everywhere when an app asks. Browsers that cached the old policy replace it on their next visit (a new header without includeSubDomains updates it).
