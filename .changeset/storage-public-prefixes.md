---
'@solobrand/storage': patch
---

A bucket serves to anyone only under the app's public prefixes. `storageProvider({ public: ['site/', …] })` (from app.json `storage.public`) gives `Storage.isPublic(key)`, and `servePublic` answers 404 for any key outside the list, even one that exists. A key with `..`, `//`, `\`, `%`, a control character or a leading `/` is never public, list or not. A bad prefix is a boot error. New `servePrivate(request, storage, key, { filename })` for files a route has already authorized: always a download (`filename*`, sanitized), `private, no-store`, nosniff, `sandbox; default-src 'none'`, and HTML, SVG and text as `application/octet-stream`. Without a list (an app from before 0.2.9) `servePublic` serves as before.
