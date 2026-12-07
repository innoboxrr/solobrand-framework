import { describe, expect, it } from 'vitest';
import { ApiClientError, codeForStatus, createApiClient, isApiError } from './client.js';
import { failure, fakeFetch, json, type RecordedCall } from './fake-fetch.test-helper.js';

const csrf = (token: string, status = 200): Response => json({ data: { csrfToken: 'body-is-ignored' } }, status, { 'X-CSRF-Token': token });

async function caught(p: Promise<unknown>): Promise<ApiClientError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiClientError) return e;
    throw e;
  }
  throw new Error('expected a rejection');
}

describe('createApiClient', () => {
  it('GET: same-origin credentials, Accept JSON, query string without undefined, unwraps { data }', async () => {
    const { fetch, calls } = fakeFetch(() => json({ data: { ok: 1 }, message: 'm' }));
    const api = createApiClient('/api', { fetch });
    await expect(api.get('/posts', { page: 2, q: 'a b', draft: false, skip: undefined })).resolves.toEqual({ ok: 1 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/posts?page=2&q=a+b&draft=false');
    expect(calls[0]?.credentials).toBe('same-origin');
    expect(calls[0]?.headers.get('accept')).toBe('application/json');
    // A GET never needs (or fetches) the CSRF token.
    expect(calls[0]?.headers.has('x-csrf-token')).toBe(false);
  });

  it('joins base and path with one slash and appends to an existing query', async () => {
    const { fetch, calls } = fakeFetch(() => json({ data: null }));
    const api = createApiClient('/api/', { fetch });
    await api.get('posts?sort=new', { page: 1 });
    await api.get('');
    expect(calls.map((c) => c.url)).toEqual(['/api/posts?sort=new&page=1', '/api']);
  });

  it('fetches /auth/csrf once and sends X-CSRF-Token on every unsafe method', async () => {
    const { fetch, calls } = fakeFetch((c) => (c.url === '/auth/csrf' ? csrf('tok-1') : json({ data: { id: 1 } })));
    const api = createApiClient('', { fetch });
    await Promise.all([api.post('/a', { x: 1 }), api.put('/b', {}), api.patch('/c', {}), api.delete('/d')]);
    const unsafe = calls.filter((c) => c.url !== '/auth/csrf');
    expect(calls.filter((c) => c.url === '/auth/csrf')).toHaveLength(1);
    expect(unsafe.map((c) => c.method)).toEqual(['POST', 'PUT', 'PATCH', 'DELETE']);
    for (const c of unsafe) expect(c.headers.get('x-csrf-token')).toBe('tok-1');
    expect(unsafe[0]?.headers.get('content-type')).toBe('application/json');
    expect(unsafe[0]?.body).toEqual({ x: 1 });
    expect(unsafe[3]?.headers.has('content-type')).toBe(false);
  });

  it('reads the token ONLY from the response header (not the body, not a cookie)', async () => {
    const { fetch, calls } = fakeFetch((c) =>
      c.url === '/auth/csrf' ? json({ data: { csrfToken: 'from-body' } }, 200, { 'Set-Cookie': 'XSRF-TOKEN=from-cookie' }) : json({ data: null }),
    );
    const api = createApiClient('', { fetch });
    await api.post('/x');
    expect(calls[1]?.headers.has('x-csrf-token')).toBe(false);
  });

  it('a guest (csrf 204, no token) sends no token, and does not ask again for every request', async () => {
    const { fetch, calls } = fakeFetch((c) => (c.url === '/auth/csrf' ? new Response(null, { status: 204 }) : json({ data: null })));
    const api = createApiClient('', { fetch });
    await api.post('/auth/forgot-password', { email: 'a@b.co' });
    await api.post('/auth/forgot-password', { email: 'a@b.co' });
    expect(calls.filter((c) => c.url === '/auth/csrf')).toHaveLength(1);
    expect(calls.some((c) => c.headers.has('x-csrf-token'))).toBe(false);
  });

  it('a server before 0.1.21 (csrf 401 for guests) is still a guest with no token', async () => {
    const { fetch, calls } = fakeFetch((c) => (c.url === '/auth/csrf' ? failure(401, 'nope') : json({ data: null })));
    const api = createApiClient('', { fetch });
    await api.post('/auth/forgot-password', { email: 'a@b.co' });
    await api.post('/auth/forgot-password', { email: 'a@b.co' });
    expect(calls.filter((c) => c.url === '/auth/csrf')).toHaveLength(1);
    expect(calls.some((c) => c.headers.has('x-csrf-token'))).toBe(false);
  });

  it('a failing csrf fetch (network) is treated as no token', async () => {
    let first = true;
    const { fetch, calls } = fakeFetch((c) => {
      if (c.url === '/auth/csrf' && first) {
        first = false;
        throw new TypeError('offline');
      }
      return json({ data: 1 });
    });
    const api = createApiClient('', { fetch });
    await expect(api.post('/x')).resolves.toBe(1);
    expect(calls[1]?.headers.has('x-csrf-token')).toBe(false);
  });

  it('takes the rotated token from any response header (the login rotates it)', async () => {
    const { fetch, calls } = fakeFetch((c) => {
      if (c.url === '/auth/csrf') return csrf('old');
      if (c.url === '/auth/login') return json({ data: { user: { id: 1 } } }, 200, { 'X-CSRF-Token': 'new' });
      return json({ data: null });
    });
    const api = createApiClient('', { fetch });
    await api.post('/auth/login', {});
    await api.post('/next');
    expect(calls.at(-1)?.headers.get('x-csrf-token')).toBe('new');
  });

  it('on 419 refreshes the token and retries ONCE', async () => {
    let n = 0;
    const { fetch, calls } = fakeFetch((c) => {
      if (c.url === '/auth/csrf') return csrf(`t${++n}`);
      return c.headers.get('x-csrf-token') === 't2' ? json({ data: 'ok' }) : failure(419, 'expired');
    });
    const api = createApiClient('', { fetch });
    await expect(api.post('/x', { a: 1 })).resolves.toBe('ok');
    expect(calls.map((c) => `${c.method} ${c.url} ${c.headers.get('x-csrf-token') ?? '-'}`)).toEqual([
      'GET /auth/csrf -',
      'POST /x t1',
      'GET /auth/csrf -',
      'POST /x t2',
    ]);
    expect(calls[3]?.body).toEqual({ a: 1 });
  });

  it('a second 419 is thrown, not retried forever', async () => {
    const { fetch, calls } = fakeFetch((c) => (c.url === '/auth/csrf' ? csrf('t') : failure(419, 'The page expired.')));
    const api = createApiClient('', { fetch });
    const e = await caught(api.post('/x'));
    expect(e.status).toBe(419);
    expect(e.code).toBe('csrf_mismatch');
    expect(calls.filter((c) => c.url === '/x')).toHaveLength(2);
  });

  it('a GET answered 419 is not retried', async () => {
    const { fetch, calls } = fakeFetch(() => failure(419, 'x'));
    const api = createApiClient('', { fetch });
    expect((await caught(api.get('/x'))).code).toBe('csrf_mismatch');
    expect(calls).toHaveLength(1);
  });

  it('clearCsrf forgets the token; refreshCsrf fetches now', async () => {
    let n = 0;
    const { fetch, calls } = fakeFetch((c) => (c.url === '/auth/csrf' ? csrf(`t${++n}`) : json({ data: null })));
    const api = createApiClient('', { fetch, csrfPath: '/auth/csrf' });
    await api.post('/a');
    api.clearCsrf();
    await api.post('/b');
    await api.refreshCsrf();
    await api.post('/c');
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.headers.get('x-csrf-token'))).toEqual(['t1', 't2', 't3']);
  });

  it('throws a typed ApiClientError with status, code, the server message and field errors', async () => {
    const { fetch } = fakeFetch((c) =>
      c.url === '/auth/csrf' ? csrf('t') : failure(422, 'The given data was invalid.', { email: ['Must be a valid e-mail address.'], name: ['A', 'B'] }),
    );
    const e = await caught(createApiClient('', { fetch }).post('/auth/register', {}));
    expect(isApiError(e)).toBe(true);
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('ApiClientError');
    expect(e.status).toBe(422);
    expect(e.code).toBe('validation_failed');
    expect(e.message).toBe('The given data was invalid.');
    expect(e.errors).toEqual({ email: ['Must be a valid e-mail address.'], name: ['A', 'B'] });
  });

  it('field errors: a `__proto__` field stays an own key, non-string entries are dropped', async () => {
    const { fetch } = fakeFetch(
      () =>
        new Response('{"data":null,"message":"m","errors":{"__proto__":["x"],"a":[1,"ok"],"b":"not-a-list"}}', {
          status: 422,
        }),
    );
    const e = await caught(createApiClient('', { fetch }).get('/x'));
    const errors = e.errors ?? {};
    expect(Object.getPrototypeOf(errors)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(errors, '__proto__')).toBe(true);
    expect(errors.a).toEqual(['ok']);
    expect(Object.keys(errors)).not.toContain('b');
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('a body without errors or message falls back to an errors.<code> key; Retry-After is read', async () => {
    const { fetch } = fakeFetch(() => new Response('oops <html>', { status: 429, headers: { 'Retry-After': '30' } }));
    const e = await caught(createApiClient('', { fetch }).get('/x'));
    expect(e.code).toBe('rate_limited');
    expect(e.message).toBe('errors.rate_limited');
    expect(e.errors).toBeUndefined();
    expect(e.retryAfter).toBe(30);
  });

  it('a network failure is ApiClientError status 0, code network', async () => {
    const { fetch } = fakeFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    const e = await caught(createApiClient('', { fetch }).get('/x'));
    expect(e.status).toBe(0);
    expect(e.code).toBe('network');
  });

  it('refuses absolute and protocol-relative URLs before any request (credentials never leave the origin)', async () => {
    const { fetch, calls } = fakeFetch(() => json({ data: null }));
    const api = createApiClient('', { fetch });
    for (const bad of ['https://evil.test/x', '//evil.test/x', '/\\evil.test', 'javascript:alert(1)', 'HTTP://evil.test']) {
      expect((await caught(api.post(bad))).code).toBe('invalid_request');
      expect((await caught(api.get(bad))).code).toBe('invalid_request');
    }
    expect(calls).toHaveLength(0);
    expect(() => createApiClient('https://evil.test')).toThrow(ApiClientError);
    expect(() => createApiClient('//evil.test')).toThrow(ApiClientError);
  });

  it('refuses a path or base with a control character (the URL parser strips TAB/CR/LF: SEC-018)', async () => {
    const { fetch, calls } = fakeFetch(() => json({ data: null }));
    const api = createApiClient('', { fetch });
    for (const bad of ['/\t/evil.test/x', '/\n/evil.test/x', '\r//evil.test/x', '/api/x\u0000', '/api/\u007f']) {
      expect((await caught(api.post(bad))).code).toBe('invalid_request');
    }
    expect(calls).toHaveLength(0);
    expect(() => createApiClient('/\t/evil.test')).toThrow(ApiClientError);
  });

  it('sends Accept-Language from the locale option', async () => {
    let locale: string | undefined = 'es';
    const { fetch, calls } = fakeFetch(() => json({ data: null }));
    const api = createApiClient('', { fetch, locale: () => locale });
    await api.get('/a');
    locale = undefined;
    await api.get('/b');
    expect(calls[0]?.headers.get('accept-language')).toBe('es');
    expect(calls[1]?.headers.has('accept-language')).toBe(false);
  });

  it('empty bodies (204) resolve to undefined; a JSON body without `data` is returned as is', async () => {
    const responses = [new Response(null, { status: 204 }), json([1, 2]), json(null), new Response('not json', { status: 200 })];
    const { fetch } = fakeFetch(() => responses.shift() ?? json(null));
    const api = createApiClient('', { fetch });
    await expect(api.get('/a')).resolves.toBeUndefined();
    await expect(api.get('/b')).resolves.toEqual([1, 2]);
    await expect(api.get('/c')).resolves.toBeNull();
    await expect(api.get('/d')).resolves.toBeUndefined();
  });

  it('uses the global fetch when none is given', async () => {
    const original = globalThis.fetch;
    const seen: RecordedCall[] = [];
    const { fetch, calls } = fakeFetch(() => json({ data: 7 }));
    globalThis.fetch = fetch;
    try {
      await expect(createApiClient().get('/x')).resolves.toBe(7);
      seen.push(...calls);
    } finally {
      globalThis.fetch = original;
    }
    expect(seen[0]?.url).toBe('/x');
  });
});

describe('unwrap — pagination keeps meta', () => {
  it('a paginated index comes back whole; a plain { data } (even with message) is unwrapped', async () => {
    const page = { data: [{ id: 1 }], meta: { page: 1, perPage: 15, total: 1, lastPage: 1 } };
    const bodies = [page, { data: { user: { id: 1 } }, message: 'Signed in.' }];
    const { fetch } = fakeFetch(() => json(bodies.shift()));
    const api = createApiClient('', { fetch });
    await expect(api.get('/api/posts')).resolves.toEqual(page);
    await expect(api.get('/auth/me')).resolves.toEqual({ user: { id: 1 } });
  });
});

describe('codeForStatus', () => {
  it('maps the server statuses to the stable codes', () => {
    expect(codeForStatus(401)).toBe('unauthenticated');
    expect(codeForStatus(403)).toBe('forbidden');
    expect(codeForStatus(404)).toBe('not_found');
    expect(codeForStatus(409)).toBe('conflict');
    expect(codeForStatus(413)).toBe('payload_too_large');
    expect(codeForStatus(503)).toBe('unavailable');
    expect(codeForStatus(400)).toBe('invalid_request');
    expect(codeForStatus(0)).toBe('network');
    expect(codeForStatus(500)).toBe('internal');
    expect(codeForStatus(502)).toBe('internal');
  });

  it('isApiError is false for plain errors and lookalikes', () => {
    expect(isApiError(new Error('x'))).toBe(false);
    expect(isApiError({ status: 422, code: 'validation_failed', message: 'x' })).toBe(false);
  });
});
