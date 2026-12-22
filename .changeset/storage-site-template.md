---
'@solobrand/cli': patch
---

`sb upgrade` declares `storage.public` for an app of the site template: when every file that calls `servePublic` is one of that template's, exactly as it wrote it (the legal plugin's `legal.ts` → `legal/`; the media library's `public.ts`, with `mediaKey` writing `site/…` and its variants `variants/media/…` → `site/`, `variants/media/`), it writes those prefixes and nothing else. Any other file that serves, or a template file that changed, and it writes nothing and says where to declare them by hand, as before. The step also runs for an app that already went through 0.2.9 without a list.
