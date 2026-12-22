---
title: File storage
---

# File storage <Badge type="warning" text="under construction" />

Each SoloBrand app has one R2 bucket, bound as `FILES`, for the files its users upload. `@solobrand/storage` puts a small `Storage` interface in front of it: put a file with a size cap and a MIME allowlist, read it back, delete it, list by prefix, and hand out URLs that expire.

The contract below is frozen, but `createStorage` is still a stub (`notImplemented('F8 storage')`), so every call throws `AppError('internal')` today. This page describes the API as the contract defines it.

## Configuration <Badge type="warning" text="under construction" />

The app template binds storage in `DatabaseServiceProvider`. It reads the bucket from the binding named in `config/database.ts` (`files: 'FILES'`) and the signing secret from `APP_KEY`:

```ts
import { createStorage, storageToken } from '@solobrand/storage';

const { files } = app.config.section(databaseConfig); // 'FILES' by default

app.singleton(storageToken, () => {
  const bucket = app.env[files];
  const secret = app.env['APP_KEY'];
  if (typeof secret !== 'string' || secret.length < 32) throw new AppError('internal', 'app.errors.app_key_missing');
  return createStorage(bucket as R2Bucket, secret);
});
```

Locally, `wrangler.jsonc` declares the bucket and `APP_KEY` lives in `.dev.vars`. On deploy, SoloBrand creates the app's own bucket and binds it under the same name. Set a long random `APP_KEY` as a secret in the app's settings.

::: danger Use a random APP_KEY
`APP_KEY` signs file URLs. Anyone who knows it can mint a valid URL for any file in the bucket. Never reuse the example value from `.dev.vars.example` (see [Known pitfalls](./pitfalls)).
:::

Resolve the storage inside a request like any other binding:

```ts
const files = ctx.container.make(storageToken);
```

## Storing files <Badge type="warning" text="under construction" />

`put(key, body, options)` stores a `ReadableStream`, an `ArrayBuffer` or a string, and returns a `Result<StoredFile>`:

```ts
const result = await files.put(`users/${ctx.user!.id}/avatar.png`, body, {
  contentType: 'image/png',
  accept: ['image/png', 'image/jpeg'],
  maxBytes: 2 * 1024 * 1024,
});
if (!result.ok) throw result.error;
result.value; // { key, size, contentType, uploadedAt }
```

| `PutOptions` | |
|---|---|
| `contentType` | required: the MIME type to store the object with |
| `accept` | an allowlist of MIME types; anything else is refused |
| `maxBytes` | refuse larger bodies (default **10 MiB**) |

Build keys from data you control, such as the user's id, never from a raw file name the client sent.

::: warning Keys and path traversal
Route parameters are URI-decoded, so `GET /files/..%2F..%2Fusers%2F2%2Fx` hands your handler `"../../users/2/x"`. The storage implementation is meant to refuse `..` segments, leading `/`, `\` and control characters in keys. Until it ships, validate keys yourself and scope them under the owner's id.
:::

## Reading and deleting <Badge type="warning" text="under construction" />

```ts
const object = await files.get(key);          // R2ObjectBody | null
if (object === null) throw new AppError('not_found');
return new Response(object.body, { headers: { 'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream' } });

await files.delete(key);
const list = await files.list(`users/${ctx.user!.id}/`, 50);   // StoredFile[]
```

`get` returns R2's own `R2ObjectBody`, so you can stream it straight into a response. `list(prefix, limit?)` returns `StoredFile` entries: `key`, `size`, `contentType`, `uploadedAt`.

Check ownership before you read or delete. The storage layer has no notion of users; your policy and your key layout do (see [Authorization](./authorization)).

## Signed URLs <Badge type="warning" text="under construction" />

`signedUrl(key, ttlSeconds)` returns a URL **served by your app** that stops working after `ttlSeconds`. It's signed with HMAC using the app secret (`APP_KEY`):

```ts
const url = await files.signedUrl(key, 300); // valid for five minutes
return { download: url };
```

Use it to let a browser download a private file without exposing the bucket. Issue it only after the gate allowed the user to see the file, and keep the TTL short.

## Public and private

Nothing in the bucket is public unless you declare it. In `app.json`, `storage.public` lists the key prefixes
served to anyone, as narrow as possible; `sb new` starts with none:

```json
"storage": { "public": ["site/", "variants/media/"] }
```

- `servePublic(request, storage, key)` answers 404 for any key outside that list, even one that exists, and for
  any odd key (`..`, `//`, `\`, `%`, control characters, a leading `/`). The route still decides what is
  published (only what is): the list is one more layer, not the rule.
- A private file, for someone the route has already authorized, goes out with
  `servePrivate(request, storage, key, { filename })`: always a download, never cached, never run as HTML or SVG.
  Keep it under a prefix that is not public.
- `sb verify --strict` fails (`storage_exposed`) when `servePublic` is used without the list, when the bucket
  binding is read from the environment (`env.FILES`) or with a name it cannot read (`env[x]`), when a
  `storage.get(…)` is streamed raw (`new Response(object.body)`), or when `servePrivate` serves a key under a
  public prefix.
- Whether the bucket has a public address of its own (r2.dev or a domain) is a bucket setting in Cloudflare:
  SoloBrand keeps it off. Never turn it on to serve files.

## Limits <Badge type="warning" text="under construction" />

- **Upload size**: `put` refuses bodies above `maxBytes`, 10 MiB by default.
- **Request body**: the kernel's `maxBody` (1 MiB by default) applies before your code sees a multipart upload. Raise it in `createKernel({ maxBody })` if you accept larger uploads, and cap other routes lower with `bodyLimit()` (see [Security](./security)).
- **Types**: with `accept`, only the listed MIME types are stored.
- **One bucket per app**: all of an app's files live in its own bucket, `FILES`. There's no cross-app access.
