/**
 * `serveSigned()` — answers a signed URL (T-ST-2, T-ST-3). Verifies the HMAC in
 * constant time, refuses expired links, and serves with `X-Content-Type-Options:
 * nosniff`, a sandboxing CSP, and `Content-Disposition: attachment` for everything
 * but raster images, so an uploaded HTML/SVG never runs on the app's origin.
 */
import { AppError, type Application } from '@solobrand/core';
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

  const stored = normalizeMime(object.httpMetadata?.contentType ?? '') ?? 'application/octet-stream';
  const inline = !options.download && INLINE_TYPES.includes(stored);
  const headers = new Headers({
    'Content-Type': inline ? stored : stored.startsWith('text/') ? 'text/plain; charset=utf-8' : 'application/octet-stream',
    'Content-Length': String(object.size),
    'Content-Disposition': contentDisposition(inline ? 'inline' : 'attachment', key),
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'private, no-store',
  });
  if (object.httpEtag) headers.set('ETag', object.httpEtag);
  if (request.method === 'HEAD') {
    await object.body.cancel().catch(() => undefined);
    return new Response(null, { status: 200, headers });
  }
  return new Response(object.body, { status: 200, headers });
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
