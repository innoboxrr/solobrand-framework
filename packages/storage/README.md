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
```

## Rules

| Rule | Where |
|---|---|
| Keys: no `..` / `.` / empty segments, no leading `/`, no `\`, no `%`, no C0/C1 controls, U+2028/2029 or BOM, ≤ 512 chars, NFC-normalized. Checked on `put`, `get`, `delete`, `signedUrl` and on the decoded path of a signed URL. | `keys.ts` |
| `userKey(id, name)` → `users/<id>/<name>`; `name` is validated, so it cannot leave the folder. `list('')` (and any invalid prefix) throws. | `keys.ts`, `storage.ts` |
| Size: counted on the bytes that arrive (a `Content-Length` is never trusted); one byte over `maxBytes` (default 10 MiB, hard cap 100 MiB) cancels the source and returns `payload_too_large`. The body is buffered because R2 needs a known length. | `storage.ts` |
| MIME: the declared type must be in `accept` (default: png, jpeg, gif, webp, pdf, text/plain). `image/*` never matches SVG/HTML/XML/JS; those pass only when named exactly. Declared png/jpeg/gif/webp/pdf must carry their magic bytes; markup under any non-markup type (e.g. SVG as `text/plain`) is refused. | `mime.ts` |
| Signed URLs: `HMAC-SHA256(APP_KEY, "sb-storage-v1\n" + key + "\n" + expires)`, base64url; verified with `crypto.subtle.verify` (constant time) before the expiry is looked at; TTL 1 s – 7 days; duplicated/odd parameters refused. | `signing.ts` |
| Serving: `inline` only for png/jpeg/gif/webp, everything else `attachment` as `application/octet-stream` (text as `text/plain`); always `X-Content-Type-Options: nosniff`, `Content-Security-Policy: …; sandbox`, `Cross-Origin-Resource-Policy: same-origin`, `Referrer-Policy: no-referrer`, `Cache-Control: private, no-store`. Bad/expired links throw `forbidden`, a missing object `not_found`. | `serve.ts` |
| Secret: `createStorage` / `storageProvider` refuse an `APP_KEY` under 32 chars, containing `change-me` (SEC-012) or with fewer than 8 distinct characters. | `storage.ts` |

Messages: `storageMessages` (es, en), added by `storageProvider()`.

## Status (F8, 2026-11-28)

- **Implemented**: `createStorage` (+ `createStorageWith(bucket, secret, { basePath, origin, now })`), `put` / `get` / `delete` / `list` / `signedUrl`, `normalizeKey`, `normalizePrefix`, `userKey`, `userPrefix`, `verifySignedUrl`, `serveSigned`, `signedFileHandler`, `storageProvider`, `isR2Bucket`, `isStrongSecret`, MIME helpers, es/en messages.
- **Tested** (117 tests, in-memory R2 fake `src/memory-r2.test-helper.ts`; 100 % lines): traversal (`..`, `%2e%2e`, `%2F`, `\`, NUL, controls, leading `/`) on every method and on the signed path; spoofed MIME (HTML as png, SVG as text, SVG via `image/*`); oversized and endless streams (cancelled), lying `Content-Length`; tampered key / expiry / signature, foreign secret, expired links, TTL cap, duplicate params; serving headers for images, SVG, text, HEAD, 405; `list('')`; provider bindings and weak `APP_KEY`.
- **Left**:
  - The security suite's `it.todo` for T-ST-1..4 / T-RC-6 (`security/tests/pending.test.ts`) belongs to the security front to turn into attack tests.
  - The app template's `DatabaseServiceProvider` builds storage itself with a length-only `APP_KEY` check; it could register `storageProvider()` instead (F5).
  - No multipart uploads, no `Range` requests, no streaming put for files above the 100 MiB cap.
