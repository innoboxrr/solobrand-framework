/**
 * `serveSigned()` — answers a signed URL (T-ST-2, T-ST-3). Verifies the HMAC in
 * constant time, refuses expired links, and serves with `X-Content-Type-Options:
 * nosniff`, a sandboxing CSP, and `Content-Disposition: attachment` for everything
 * but raster images, so an uploaded HTML/SVG never runs on the app's origin.
 * `servePublic()` serves a file the app made public with the same headers, cacheable.
 * Both answer `Range: bytes=…` with 206 (one range; Safari will not play a `<video>`
 * without it), and 416 for a range past the end (#18).
 */
import { AppError, type Application } from '@solobrand/core';
import { normalizeKey, oddKey } from './keys.js';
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
  const read = await readFor(request, storage, key);
  if (read === null) throw new AppError('not_found', 'storage.errors.not_found');
  if ('unsatisfiable' in read) return unsatisfiable(read.unsatisfiable);
  const { object, part } = read;

  const headers = safeHeaders(object, key, options.download === true, 'private, no-store', 'same-origin');
  if (request.method === 'HEAD') {
    await object.body.cancel().catch(() => undefined);
    return new Response(null, { status: 200, headers });
  }
  return withBody(object, part, headers);
}

/** One byte range as R2 reads it. */
export type ByteRange = { readonly offset: number; readonly length?: number } | { readonly suffix: number };

/**
 * `Range: bytes=a-b`, `bytes=a-` or `bytes=-n` → one R2 range. `null` (serve the whole file,
 * as RFC 9110 allows) for no header, another unit, several ranges, or a malformed one;
 * `'unsatisfiable'` for `bytes=-0`.
 */
export function parseRange(header: string | null): ByteRange | 'unsatisfiable' | null {
  if (header === null) return null;
  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header);
  if (!m) return null;
  const a = m[1] ?? '';
  const b = m[2] ?? '';
  if (a === '' && b === '') return null;
  if (a === '') {
    const n = Number(b);
    if (!Number.isSafeInteger(n)) return null;
    return n > 0 ? { suffix: n } : 'unsatisfiable';
  }
  const start = Number(a);
  if (!Number.isSafeInteger(start)) return null;
  if (b === '') return { offset: start };
  const end = Number(b);
  if (!Number.isSafeInteger(end) || end < start) return null;
  return { offset: start, length: end - start + 1 };
}

type Read = { readonly object: R2ObjectBody; readonly part: { readonly start: number; readonly end: number } | null } | { readonly unsatisfiable: number };

/** The object, read whole or (for a GET with a valid `Range`, honouring `If-Range`) in part. */
async function readFor(request: Request, storage: Storage, key: string): Promise<Read | null> {
  const range = request.method === 'GET' ? parseRange(request.headers.get('Range')) : null;
  if (range === null) {
    const object = await storage.get(key);
    return object ? { object, part: null } : null;
  }
  const sizeOnly = async (): Promise<Read | null> => {
    const whole = await storage.get(key);
    if (!whole) return null;
    await whole.body.cancel().catch(() => undefined);
    return { unsatisfiable: whole.size };
  };
  if (range === 'unsatisfiable') return sizeOnly();
  let object: R2ObjectBody | null;
  try {
    object = await storage.get(key, { range });
  } catch {
    // R2 refuses a range that starts past the end.
    return sizeOnly();
  }
  if (!object) return null;
  const ifRange = request.headers.get('If-Range');
  if (ifRange !== null && (!object.httpEtag || ifRange.trim() !== object.httpEtag)) {
    // The file changed since the client's first part: send it whole.
    await object.body.cancel().catch(() => undefined);
    const whole = await storage.get(key);
    return whole ? { object: whole, part: null } : null;
  }
  const size = object.size;
  const start = 'suffix' in range ? Math.max(0, size - range.suffix) : range.offset;
  const end = 'suffix' in range || range.length === undefined ? size - 1 : Math.min(size - 1, range.offset + range.length - 1);
  if (size === 0 || start >= size) {
    await object.body.cancel().catch(() => undefined);
    return { unsatisfiable: size };
  }
  return { object, part: { start, end } };
}

function withBody(object: R2ObjectBody, part: { readonly start: number; readonly end: number } | null, headers: Headers): Response {
  if (part === null) return new Response(object.body, { status: 200, headers });
  headers.set('Content-Range', `bytes ${part.start}-${part.end}/${object.size}`);
  headers.set('Content-Length', String(part.end - part.start + 1));
  return new Response(object.body, { status: 206, headers });
}

function unsatisfiable(size: number): Response {
  return new Response(null, {
    status: 416,
    headers: { 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
  });
}

/** The headers both serving paths share: inline only for `INLINE_TYPES`, nosniff, sandboxing CSP. */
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
    'Accept-Ranges': 'bytes',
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
 * images and web video, nosniff, sandboxing CSP); `If-None-Match` with the object's ETag answers 304.
 * Throws `not_found` when the object is missing and for an invalid key.
 */
export async function servePublic(request: Request, storage: Storage, key: string, options: PublicServeOptions = {}): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const cache = options.cache ?? DEFAULT_PUBLIC_CACHE;
  if (!/^public(,|$)/.test(cache.trim()) || /[\r\n]/.test(cache)) throw new AppError('internal', 'storage.errors.public_cache_invalid');
  const valid = normalizeKey(key);
  if (!valid.ok || oddKey(key)) throw new AppError('not_found', 'storage.errors.not_found');
  // Only the app's public prefixes (app.json `storage.public`, 0.2.9): any other key is not there.
  if (storage.isPublic !== undefined && !storage.isPublic(valid.value)) throw new AppError('not_found', 'storage.errors.not_found');
  const read = await readFor(request, storage, valid.value);
  if (read === null) throw new AppError('not_found', 'storage.errors.not_found');
  if ('unsatisfiable' in read) return unsatisfiable(read.unsatisfiable);
  const { object, part } = read;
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
  return withBody(object, part, headers);
}

export interface PrivateServeOptions {
  /** The name the download gets (sanitized: letters, digits, `.`, `-`, `_`; the rest becomes `_`). */
  readonly filename?: string;
}

/** A download name with nothing that could break the header (SB·6): no quotes, no line breaks, no paths. */
function downloadName(name: string | undefined, key: string): string {
  const base = (name ?? key.split('/').pop() ?? 'file').normalize('NFC').slice(0, 120);
  const safe = base.replace(/[^\p{L}\p{N}._-]/gu, '_').replace(/^\.+/, '_');
  return safe === '' ? 'file' : safe;
}

/**
 * A private file, to a person the route has ALREADY authorized (0.2.9, SB·6): always a download
 * (`attachment`, the name sanitized as RFC 5987 `filename*`), never cached (`private, no-store`),
 * nosniff, sandboxed, and never served as HTML or SVG (`application/octet-stream` then). Use it
 * instead of `new Response(object.body)`: `sb verify --strict` refuses that.
 */
export async function servePrivate(request: Request, storage: Storage, key: string, options: PrivateServeOptions = {}): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const valid = normalizeKey(key);
  if (!valid.ok || oddKey(key)) throw new AppError('not_found', 'storage.errors.not_found');
  const object = await storage.get(valid.value);
  if (object === null) throw new AppError('not_found', 'storage.errors.not_found');
  const stored = normalizeMime(object.httpMetadata?.contentType ?? '') ?? 'application/octet-stream';
  const type = /^text\/html|^image\/svg|xml|javascript|^text\//.test(stored) ? 'application/octet-stream' : stored;
  const name = downloadName(options.filename, valid.value);
  const ascii = name.replace(/[^\x20-\x7e]/g, '_');
  const headers = new Headers({
    'Content-Type': type,
    'Content-Length': String(object.size),
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "sandbox; default-src 'none'",
    'Referrer-Policy': 'no-referrer',
  });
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
