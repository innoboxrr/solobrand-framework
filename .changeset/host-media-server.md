---
"@solobrand/plugins": patch
---

Host contract 1.3: the optional `media-server` part (`@solobrand/host/media-server`, Worker) with `importMedia(ctx, url, { kind: 'image' | 'video', alt? })` → `{ id }`, so a plugin stores a file from an https URL (an AI service's result) in the app's media library (P24-114). Its signature is `HostMediaServer` (with `HostLocalized`), for `hostCheck<HostMediaServer>(…)`; the app enforces its size limits and the bytes' real type.
