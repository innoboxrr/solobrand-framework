# @solobrand/storage

Files in the app R2 bucket with signed URLs and limits.

Part of the [SoloBrand framework](../../README.md). Public API: the frozen types in `src/index.ts` (see CONTRIBUTING.md).

## Use

```ts
import { storageProvider, storageToken, userKey, userPrefix, signedFileHandler } from '@solobrand/storage';

app.register(storageProvider()); // env.FILES (R2) + env.APP_KEY (32+ random chars)

const storage = app.make(storageToken);
const put = await storage.put(userKey(user.id, 'avatar.png'), request.body!, {
  contentType: request.headers.get('content-type') ?? '',
  accept: ['image/png', 'image/jpeg'],
  maxBytes: 2 * 1024 * 1024,
});
if (!put.ok) return put; // validation_failed / payload_too_large, with errors.file

const url = await storage.signedUrl(put.value.key, 300); // /files/users/7/avatar.png?expires=…&signature=…
await storage.list(userPrefix(user.id));

router.get('/files/{key...}', signedFileHandler()); // verifies and serves

// A file the app decided is public (a published listing's photo): cacheable, same safe headers.
return servePublic(ctx.request, storage, key, { cache: 'public, max-age=3600' });
```

## Rules

| Rule | Where |
|---|---|
| Keys: no `..` / `.` / empty segments, no leading `/`, no `\`, no `%`, no C0/C1 controls, U+2028/2029 or BOM, ≤ 512 chars, NFC-normalized. Checked on `put`, `get`, `delete`, `signedUrl` and on the decoded path of a signed URL. | `keys.ts` |
| `userKey(id, name)` → `users/<id>/<name>`; `name` is validated, so it cannot leave the folder. `list('')`, a prefix without a trailing `/` (`users/1` would match `users/10/`, AUD-08) and any invalid prefix throw. | `keys.ts`, `storage.ts` |
| Size: counted on the bytes that arrive (a `Content-Length` is never trusted); one byte over `maxBytes` (default 10 MiB, hard cap 25 MiB for a body in memory or a stream of unknown length) cancels the source and returns `payload_too_large`. A `ReadableStream` with its exact `length` (the request's `Content-Length`) may go up to `maxBytes` as far as `STREAM_MAX_BYTES` (100 MiB, Cloudflare's request body limit on Free and Pro): only its first 512 bytes are kept (to check the type) and the rest goes to R2 as it arrives through `FixedLengthStream`; a stream that brings more or fewer bytes than `length` returns `storage.errors.length_mismatch` and nothing is stored (#18). The upload is held in memory once (R2 needs a known length): an in-memory body goes to R2 as is, a streamed one as its chunks through `FixedLengthStream` — never a second concatenated copy (AUD-07). Magic bytes are sniffed from the first 512 bytes only. | `storage.ts` |
| MIME: the declared type must be in `accept` (default: png, jpeg, gif, webp, pdf, text/plain). `image/*` never matches SVG/HTML/XML/JS; those pass only when named exactly. Declared png/jpeg/gif/webp/pdf/avif/mp4/webm must carry their magic bytes (AVIF and MP4 by their `ftyp` brands, never a HEIF still; WebM by its EBML DocType); markup under any non-markup type (e.g. SVG as `text/plain`) is refused. | `mime.ts` |
| Signed URLs: `HMAC-SHA256(APP_KEY, "sb-storage-v1\n" + key + "\n" + expires)`, base64url; verified with `crypto.subtle.verify` (constant time) before the expiry is looked at; TTL 1 s – 7 days; duplicated/odd parameters refused. | `signing.ts` |
| Serving: `inline` (with their own `Content-Type`) only for png/jpeg/gif/webp/avif and mp4/webm video, everything else `attachment` as `application/octet-stream` (text as `text/plain`); always `X-Content-Type-Options: nosniff`, `Content-Security-Policy: …; sandbox`, `Cross-Origin-Resource-Policy: same-origin`, `Referrer-Policy: no-referrer`, `Cache-Control: private, no-store`. Bad/expired links throw `forbidden`, a missing object `not_found`. `Range: bytes=a-b` / `a-` / `-n` answers 206 with `Content-Range`, read from R2 as a range (Safari plays no `<video>` without it); a start past the end is 416; several ranges, another unit, a malformed range or an `If-Range` that is not the current ETag serve the whole file; every answer says `Accept-Ranges: bytes` (#18). | `serve.ts` |
| Public serving: `servePublic(request, storage, key, { cache, download, crossOrigin })` checks no signature (the app's own rule decides what is public). Same `inline`/`attachment` and safe headers as `serveSigned`; `Cache-Control` defaults to `public, max-age=3600` and must start with `public` (no line breaks); `ETag` + `If-None-Match` answer 304; `Cross-Origin-Resource-Policy: same-origin` unless `crossOrigin`. An invalid key or a missing object throws `not_found` (the bucket is not asked). | `serve.ts` |
| Secret: `createStorage` / `storageProvider` accept only the shape of ≥ 32 random bytes (64+ hex, or 43+ base64/base64url chars), ≥ 8 distinct, not periodic, no placeholder word once separators are dropped (`CHANGE_ME_…`) — http's `testKeyAcceptable` criterion (SEC-012, SEC-017). | `storage.ts` |

Messages: `storageMessages` (es, en), added by `storageProvider()`.

## Status — TERMINADO (F8, 2026-11-28)

- **Implemented**: `createStorage` (+ `createStorageWith(bucket, secret, { basePath, origin, now })`), `put` / `get` / `delete` / `list` / `signedUrl`, `normalizeKey`, `normalizePrefix`, `userKey`, `userPrefix`, `verifySignedUrl`, `serveSigned`, `servePublic`, `signedFileHandler`, `storageProvider`, `isR2Bucket`, `isStrongSecret`, MIME helpers, es/en messages.
- **Tested** (in-memory R2 fake `src/memory-r2.test-helper.ts`; 100 % lines): traversal (`..`, `%2e%2e`, `%2F`, `\`, NUL, controls, leading `/`) on every method and on the signed path; spoofed MIME (HTML as png, SVG as text, SVG via `image/*`, markup split over tiny chunks); oversized and endless streams (cancelled), lying `Content-Length`; tampered key / expiry / signature, foreign secret, expired links, TTL cap, duplicate params; serving headers for images, SVG, text, HEAD, 405; `list('')` and `list('users/1')`; typed secrets refused, random 32-byte keys accepted; single-copy uploads; provider bindings.
- **Fixed after review**: SEC-017, AUD-07, AUD-08 — `765020e`.
- **0.1.3 (#18)**: AVIF/MP4/WebM magic bytes and inline serving, `Range` (206/416) in `serveSigned` and `servePublic`, streamed puts up to `STREAM_MAX_BYTES` (`src/video.test.ts`).
- **Left**: R2 multipart uploads (files above 100 MiB), multi-range (`multipart/byteranges`) responses.
