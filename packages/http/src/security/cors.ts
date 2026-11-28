import { AppError } from '@solobrand/core';
import type { Middleware } from '../contracts.js';
import { appendVary, mutable } from './util.js';

export interface CorsOptions {
  /**
   * Exact origins allowed (`https://app.example.com`), compared byte for
   * byte. `'*'` is allowed only without credentials. No patterns, no suffixes.
   */
  readonly origins: readonly string[];
  readonly methods?: readonly string[];
  /** Request headers a browser may send (preflight `Access-Control-Request-Headers`). */
  readonly allowHeaders?: readonly string[];
  readonly exposeHeaders?: readonly string[];
  /** Send `Access-Control-Allow-Credentials: true`. Requires explicit origins. */
  readonly credentials?: boolean;
  /** Preflight cache, seconds (default 600). */
  readonly maxAge?: number;
}

function validateOrigin(origin: string): void {
  if (origin === '*') return;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new TypeError(`cors: invalid origin ${origin}`);
  }
  if (parsed.origin === 'null' || parsed.origin !== origin) {
    throw new TypeError(`cors: origin must be scheme://host[:port] with nothing else, got ${origin}`);
  }
}

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

export function cors(options: CorsOptions): Middleware {
  if (options.origins.length === 0) throw new TypeError('cors: at least one origin is required');
  options.origins.forEach(validateOrigin);
  const wildcard = options.origins.includes('*');
  if (wildcard && options.credentials) {
    throw new TypeError('cors: credentials require explicit origins, never "*"');
  }
  const allowed = new Set(options.origins);
  const methods = (options.methods ?? ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']).map((m) => m.toUpperCase());
  const allowHeaders = (options.allowHeaders ?? ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Requested-With']).map((h) =>
    h.toLowerCase(),
  );
  for (const name of [...methods, ...allowHeaders, ...(options.exposeHeaders ?? [])]) {
    if (!TOKEN.test(name)) throw new TypeError(`cors: invalid token ${name}`);
  }
  const allowHeaderSet = new Set(allowHeaders);
  const maxAge = String(Math.max(0, Math.floor(options.maxAge ?? 600)));

  const isAllowed = (origin: string): boolean => origin !== 'null' && (wildcard || allowed.has(origin));

  const decorate = (headers: Headers, origin: string): void => {
    headers.set('Access-Control-Allow-Origin', wildcard && !options.credentials ? '*' : origin);
    if (options.credentials) headers.set('Access-Control-Allow-Credentials', 'true');
  };

  return async (ctx, next) => {
    const origin = ctx.request.headers.get('Origin');
    const isPreflight = ctx.method === 'OPTIONS' && ctx.request.headers.has('Access-Control-Request-Method');

    if (isPreflight) {
      if (!origin || !isAllowed(origin)) throw new AppError('forbidden', 'security.cors_forbidden');
      const requestedMethod = (ctx.request.headers.get('Access-Control-Request-Method') ?? '').toUpperCase();
      const requestedHeaders = (ctx.request.headers.get('Access-Control-Request-Headers') ?? '')
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
      const headers = new Headers();
      appendVary(headers, 'Origin');
      appendVary(headers, 'Access-Control-Request-Method');
      appendVary(headers, 'Access-Control-Request-Headers');
      if (!methods.includes(requestedMethod) || requestedHeaders.some((h) => !allowHeaderSet.has(h))) {
        // No CORS grant: the browser refuses the real request.
        return new Response(null, { status: 204, headers });
      }
      decorate(headers, origin);
      headers.set('Access-Control-Allow-Methods', methods.join(', '));
      if (requestedHeaders.length) headers.set('Access-Control-Allow-Headers', requestedHeaders.join(', '));
      headers.set('Access-Control-Max-Age', maxAge);
      return new Response(null, { status: 204, headers });
    }

    const response = mutable(await next());
    if (response.status === 101) return response;
    if (!wildcard || options.credentials) appendVary(response.headers, 'Origin');
    if (origin && isAllowed(origin)) {
      decorate(response.headers, origin);
      if (options.exposeHeaders?.length) {
        response.headers.set('Access-Control-Expose-Headers', options.exposeHeaders.join(', '));
      }
    } else {
      // Never let a handler grant CORS to an origin outside the allowlist.
      response.headers.delete('Access-Control-Allow-Origin');
      response.headers.delete('Access-Control-Allow-Credentials');
    }
    return response;
  };
}
