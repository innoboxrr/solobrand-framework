---
"@solobrand/http": patch
---

`createPageSecurity` takes what a real app needs (sb-app-1: maps, video, a voice agent): `images` and `media` also accept the scheme `https:`, `connect` exact `wss://` origins, `scripts` https path prefixes ending in `/` and `blob:`, a new `workers` extension (`worker-src`, `blob:`), and `permissions` over the default Permissions-Policy (`{ microphone: ['self'] }`); each checked at creation. Pages with different policies use one instance each.
