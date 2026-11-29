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
| Size: counted on the bytes that arrive (a `Content-Length` is never trusted); one byte over `maxBytes` (default 10 MiB, hard cap 25 MiB) cancels the source and returns `payload_too_large`. The upload is held in memory once (R2 needs a known length): an in-memory body goes to R2 as is, a streamed one as its chunks through `FixedLengthStream` — never a second concatenated copy (AUD-07). Magic bytes are sniffed from the first 512 bytes only. | `storage.ts` |
| MIME: the declared type must be in `accept` (default: png, jpeg, gif, webp, pdf, text/plain). `image/*` never matches SVG/HTML/XML/JS; those pass only when named exactly. Declared png/jpeg/gif/webp/pdf must carry their magic bytes; markup under any non-markup type (e.g. SVG as `text/plain`) is refused. | `mime.ts` |
| Signed URLs: `HMAC-SHA256(APP_KEY, "sb-storage-v1\n" + key + "\n" + expires)`, base64url; verified with `crypto.subtle.verify` (constant time) before the expiry is looked at; TTL 1 s – 7 days; duplicated/odd parameters refused. | `signing.ts` |
| Serving: `inline` only for png/jpeg/gif/webp, everything else `attachment` as `application/octet-stream` (text as `text/plain`); always `X-Content-Type-Options: nosniff`, `Content-Security-Policy: …; sandbox`, `Cross-Origin-Resource-Policy: same-origin`, `Referrer-Policy: no-referrer`, `Cache-Control: private, no-store`. Bad/expired links throw `forbidden`, a missing object `not_found`. | `serve.ts` |
| Public serving: `servePublic(request, storage, key, { cache, download, crossOrigin })` checks no signature (the app's own rule decides what is public). Same `inline`/`attachment` and safe headers as `serveSigned`; `Cache-Control` defaults to `public, max-age=3600` and must start with `public` (no line breaks); `ETag` + `If-None-Match` answer 304; `Cross-Origin-Resource-Policy: same-origin` unless `crossOrigin`. An invalid key or a missing object throws `not_found` (the bucket is not asked). | `serve.ts` |
| Secret: `createStorage` / `storageProvider` accept only the shape of ≥ 32 random bytes (64+ hex, or 43+ base64/base64url chars), ≥ 8 distinct, not periodic, no placeholder word once separators are dropped (`CHANGE_ME_…`) — http's `testKeyAcceptable` criterion (SEC-012, SEC-017). | `storage.ts` |

Messages: `storageMessages` (es, en), added by `storageProvider()`.

## Status — TERMINADO (F8, 2026-11-28)

- **Implemented**: `createStorage` (+ `createStorageWith(bucket, secret, { basePath, origin, now })`), `put` / `get` / `delete` / `list` / `signedUrl`, `normalizeKey`, `normalizePrefix`, `userKey`, `userPrefix`, `verifySignedUrl`, `serveSigned`, `servePublic`, `signedFileHandler`, `storageProvider`, `isR2Bucket`, `isStrongSecret`, MIME helpers, es/en messages.
- **Tested** (in-memory R2 fake `src/memory-r2.test-helper.ts`; 100 % lines): traversal (`..`, `%2e%2e`, `%2F`, `\`, NUL, controls, leading `/`) on every method and on the signed path; spoofed MIME (HTML as png, SVG as text, SVG via `image/*`, markup split over tiny chunks); oversized and endless streams (cancelled), lying `Content-Length`; tampered key / expiry / signature, foreign secret, expired links, TTL cap, duplicate params; serving headers for images, SVG, text, HEAD, 405; `list('')` and `list('users/1')`; typed secrets refused, random 32-byte keys accepted; single-copy uploads; provider bindings.
- **Fixed after review**: SEC-017, AUD-07, AUD-08 — `765020e`.
- **Left** (out of scope for v1): multipart uploads, `Range` requests, puts above 25 MiB.
