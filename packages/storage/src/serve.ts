/**
 * `serveSigned()` — answers a signed URL (T-ST-2, T-ST-3). Verifies the HMAC in
 * constant time, refuses expired links, and serves with `X-Content-Type-Options:
 * nosniff`, a sandboxing CSP, and `Content-Disposition: attachment` for everything
 * but raster images, so an uploaded HTML/SVG never runs on the app's origin.
 * `servePublic()` serves a file the app made public with the same headers, cacheable.
 */
import { AppError, type Application } from '@solobrand/core';
import { normalizeKey } from './keys.js';
import { INLINE_TYPES, normalizeMime } from './mime.js';
import { verifySignedUrl, type SignOptions } from './signing.js';
import { storageToken, type Storage } from './index.js';

export interface ServeOptions extends SignOptions {
  /** Always `attachment`, even for images. */
  readonly download?: boolean;
}

/** `filename="ascii"; filename*=UTF-8''utf8` for the key's last segment. */
export function contentDisposition(kind: 'inline' | 'attachment', key: string): string {
  const name = key.slice(key.lastIndexOf('/') + 1);
  const fallback = name.replace(/[^\x20-\x7e]|["\\;]/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * The response for a signed `request`, or throws `AppError`: `forbidden` for a bad or
 * expired link, `not_found` when the object is gone. Use it as a route handler body;
 * the kernel renders the error.
 */
export async function serveSigned(request: Request, storage: Storage, secret: string, options: ServeOptions = {}): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const verified = await verifySignedUrl(new URL(request.url), secret, options);
  if (!verified.ok) throw verified.error;
  const key = verified.value;
  const object = await storage.get(key);
  if (!object) throw new AppError('not_found', 'storage.errors.not_found');

  const headers = safeHeaders(object, key, options.download === true, 'private, no-store', 'same-origin');
  if (request.method === 'HEAD') {
    await object.body.cancel().catch(() => undefined);
    return new Response(null, { status: 200, headers });
  }
  return new Response(object.body, { status: 200, headers });
}

/** The headers both serving paths share: inline only for raster images, nosniff, sandboxing CSP. */
function safeHeaders(object: R2Object, key: string, download: boolean, cache: string, corp: 'same-origin' | 'cross-origin'): Headers {
  const stored = normalizeMime(object.httpMetadata?.contentType ?? '') ?? 'application/octet-stream';
  const inline = !download && INLINE_TYPES.includes(stored);
  const headers = new Headers({
    'Content-Type': inline ? stored : stored.startsWith('text/') ? 'text/plain; charset=utf-8' : 'application/octet-stream',
    'Content-Length': String(object.size),
    'Content-Disposition': contentDisposition(inline ? 'inline' : 'attachment', key),
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    'Cross-Origin-Resource-Policy': corp,
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': cache,
  });
  if (object.httpEtag) headers.set('ETag', object.httpEtag);
  return headers;
}

export const DEFAULT_PUBLIC_CACHE = 'public, max-age=3600';

export interface PublicServeOptions {
  /** `Cache-Control`. Default `public, max-age=3600`. Must start with `public`. */
  readonly cache?: string;
  /** Always `attachment`, even for images. */
  readonly download?: boolean;
  /** `Cross-Origin-Resource-Policy: cross-origin`, so other sites may embed it (default `same-origin`). */
  readonly crossOrigin?: boolean;
}

/**
 * Serves `key` to anyone, cacheable: for files the app has decided are public (a published
 * listing's photo, a logo). No signature is checked, so call it only after the app's own
 * rule says the file is public. Same safe headers as `serveSigned` (inline only for raster
 * images, nosniff, sandboxing CSP); `If-None-Match` with the object's ETag answers 304.
 * Throws `not_found` when the object is missing and for an invalid key.
 */
export async function servePublic(request: Request, storage: Storage, key: string, options: PublicServeOptions = {}): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const cache = options.cache ?? DEFAULT_PUBLIC_CACHE;
  if (!/^public(,|$)/.test(cache.trim()) || /[\r\n]/.test(cache)) throw new AppError('internal', 'storage.errors.public_cache_invalid');
  const valid = normalizeKey(key);
  if (!valid.ok) throw new AppError('not_found', 'storage.errors.not_found');
  const object = await storage.get(valid.value);
  if (!object) throw new AppError('not_found', 'storage.errors.not_found');
  const headers = safeHeaders(object, valid.value, options.download === true, cache.trim(), options.crossOrigin === true ? 'cross-origin' : 'same-origin');
  headers.set('Vary', 'Accept-Encoding');
  const etag = object.httpEtag;
  const ifNoneMatch = request.headers.get('If-None-Match');
  if (etag && ifNoneMatch !== null && matchesEtag(ifNoneMatch, etag)) {
    await object.body.cancel().catch(() => undefined);
    headers.delete('Content-Length');
    return new Response(null, { status: 304, headers });
  }
  if (request.method === 'HEAD') {
    await object.body.cancel().catch(() => undefined);
    return new Response(null, { status: 200, headers });
  }
  return new Response(object.body, { status: 200, headers });
}

/** `If-None-Match`: `*`, or a list of (weak or strong) tags compared weakly. */
function matchesEtag(header: string, etag: string): boolean {
  const bare = (t: string): string => t.trim().replace(/^W\//, '');
  if (header.trim() === '*') return true;
  return header.split(',').some((t) => bare(t) === bare(etag));
}

/** The slice of `HttpContext` `signedFileHandler` needs (keeps storage free of http). */
export interface SignedFileContext {
  readonly request: Request;
  readonly app: Pick<Application, 'make' | 'env'>;
}

/**
 * A route handler: `router.get('/files/{key...}', signedFileHandler())`. Takes the
 * `Storage` from the container and the secret from `env.APP_KEY`.
 */
export function signedFileHandler(options: ServeOptions & { readonly secretBinding?: string } = {}): (ctx: SignedFileContext) => Promise<Response> {
  return async (ctx) => {
    const secret = ctx.app.env[options.secretBinding ?? 'APP_KEY'];
    if (typeof secret !== 'string') throw new AppError('internal', 'storage.errors.app_key_missing');
    return serveSigned(ctx.request, ctx.app.make(storageToken), secret, options);
  };
}
