// Test-only helper: a minimal HttpContext over a Request. Not exported from index.
import type { HttpContext, Method, Principal } from '../contracts.js';

export function fakeContext(request: Request, extra: { user?: Principal | null; ip?: string | null } = {}): HttpContext {
  const url = new URL(request.url);
  const locals = new Map<string | symbol, unknown>();
  const ctx = {
    request,
    url,
    method: request.method.toUpperCase() as Method,
    params: {},
    query: url.searchParams,
    app: undefined as unknown as HttpContext['app'],
    container: undefined as unknown as HttpContext['container'],
    execution: undefined as unknown as HttpContext['execution'],
    user: extra.user ?? null,
    locals,
    body: () => Promise.reject(new Error('not used')),
    ip: extra.ip === undefined ? '203.0.113.7' : extra.ip,
  } satisfies HttpContext;
  return ctx;
}

export const ok = (): Promise<Response> => Promise.resolve(new Response('ok'));

export function user(id: number): Principal {
  return { id, email: `u${id}@example.com`, emailVerifiedAt: null, via: 'session', scopes: '*' };
}
