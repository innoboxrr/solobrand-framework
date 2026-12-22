---
'@solobrand/actions': patch
'@solobrand/auth': patch
'@solobrand/buyers': patch
'@solobrand/generator': patch
---

Screen actions can set declared cookies and take a file as their body (P26-22-P6). `cookies: ["sb_cart"]` lets the action's code call `call.cookie(name, value, { maxAge })`; only its screen route writes it (`HttpOnly; Secure; SameSite=Lax; Path=/`), only on success, never into the audit or the idempotency store, and every other surface ignores it. A framework cookie (`FRAMEWORK_COOKIES`, now one list in @solobrand/auth that buyers re-exports), a `__Host-`/`__Secure-` name or a non-token name is refused, so opening or closing a session never becomes an action. `binary: { types, max_bytes }` with one `binary` input field makes the body the file: only `surfaces: ["ui"]`, a POST or PUT, types from `BINARY_TYPES` (what @solobrand/storage proves by the bytes: no markup, nothing executable), a cap of up to 16 MiB enforced while reading (a larger Content-Length is 413 unread), the type checked by the bytes before the code runs (`ActionFile.type`), and only its type, size and sha256 kept. Its other fields come in the query string, so none may be `secret`.
