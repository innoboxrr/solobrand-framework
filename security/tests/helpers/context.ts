/** A minimal HttpContext over a Request: enough to drive any public Middleware black-box. */
import type { Application, Container } from '@solobrand/core';
import type { HttpContext, Method, Principal } from '@solobrand/http';

export interface CtxInit {
  readonly method?: Method;
  readonly url?: string;
  readonly headers?: Record<string, string>;
  readonly body?: BodyInit | null;
  readonly user?: Principal | null;
  readonly ip?: string | null;
}

export const APP = 'https://victim.solobrand.app';

export function ctx(init: CtxInit = {}): HttpContext {
  const url = new URL(init.url ?? `${APP}/api/things`);
  const method = init.method ?? 'GET';
  const request = new Request(url, {
    method,
    headers: init.headers ?? {},
    ...(init.body !== undefined && init.body !== null ? { body: init.body, duplex: 'half' } : {}),
  } as RequestInit);
  return {
    request,
    url,
    method,
    params: {},
    query: url.searchParams,
    app: {} as Application,
    container: {} as Container,
    execution: { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext,
    user: init.user ?? null,
    locals: new Map(),
    body: async () => ({}),
    ip: init.ip === undefined ? '203.0.113.7' : init.ip,
  };
}

export const okNext = async (): Promise<Response> => new Response('ok');

export function sessionUser(id: number): Principal {
  return { id, email: `u${id}@example.test`, emailVerifiedAt: '2026-01-01T00:00:00.000Z', via: 'session', scopes: '*' };
}

/** Runs a middleware; returns the Response or the thrown error's `code` (AppError) / message. */
export async function run(
  mw: (c: HttpContext, n: () => Promise<Response>) => Promise<Response>,
  c: HttpContext,
  next: () => Promise<Response> = okNext,
): Promise<{ status: number; code: string | null; response: Response | null }> {
  try {
    const response = await mw(c, next);
    return { status: response.status, code: null, response };
  } catch (error) {
    const e = error as { code?: unknown; status?: unknown; message?: unknown };
    return {
      status: typeof e.status === 'number' ? e.status : 500,
      code: typeof e.code === 'string' ? e.code : String(e.message),
      response: null,
    };
  }
}
