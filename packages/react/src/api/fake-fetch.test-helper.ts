/** A recording `fetch` for tests: each call goes to `handler`, which returns a Response. */
export interface RecordedCall {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
  readonly body: unknown;
  readonly credentials: RequestCredentials | undefined;
}

export type Handler = (call: RecordedCall) => Response | Promise<Response>;

export function fakeFetch(handler: Handler): { fetch: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fn = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const raw = typeof init.body === 'string' ? init.body : undefined;
    const call: RecordedCall = {
      method: init.method ?? 'GET',
      url: typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
      headers: new Headers(init.headers),
      body: raw === undefined ? undefined : (JSON.parse(raw) as unknown),
      credentials: init.credentials,
    };
    calls.push(call);
    return handler(call);
  };
  return { fetch: fn as typeof fetch, calls };
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

/** The server's error envelope: `{ data: null, message, errors? }`. */
export function failure(status: number, message: string, errors?: Record<string, string[]>, headers: Record<string, string> = {}): Response {
  return json(errors ? { data: null, message, errors } : { data: null, message }, status, headers);
}
