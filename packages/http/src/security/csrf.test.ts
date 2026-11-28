import { describe, expect, it } from 'vitest';
import type { HttpContext } from '../contracts.js';
import { cookieNames, csrf, generateCsrfToken, timingSafeEqual, type CsrfTokenSource } from './index.js';
import { fakeContext, ok } from './fake-context.test-helper.js';

// Two sessions, each with its own server-side token.
const TOKENS: Record<string, string> = { alice: generateCsrfToken(), bob: generateCsrfToken() };
const source: CsrfTokenSource = {
  token(ctx: HttpContext) {
    const sid = /sid=(\w+)/.exec(ctx.request.headers.get('Cookie') ?? '')?.[1];
    return sid ? (TOKENS[sid] ?? null) : null;
  },
};
const mw = csrf({ tokens: source, sessionCookie: 'sid', trustedOrigins: ['https://admin.example.com'] });
const APP = 'https://app.example.com';

function post(headers: Record<string, string>, method = 'POST') {
  return fakeContext(new Request(`${APP}/posts`, { method, headers }));
}
const expect419 = (p: Promise<Response>) => expect(p).rejects.toMatchObject({ code: 'csrf_mismatch', status: 419 });

describe('csrf', () => {
  it('lets a same-origin cookie request with the session token through', async () => {
    const res = await mw(post({ Cookie: 'sid=alice', Origin: APP, 'Sec-Fetch-Site': 'same-origin', 'X-CSRF-Token': TOKENS.alice! }), ok);
    expect(res.status).toBe(200);
  });

  it('blocks a cross-origin form post even with a valid token (Origin)', async () => {
    await expect419(mw(post({ Cookie: 'sid=alice', Origin: 'https://evil.com', 'X-CSRF-Token': TOKENS.alice! }), ok));
  });

  it('blocks by Sec-Fetch-Site cross-site / same-site when Origin is absent', async () => {
    await expect419(mw(post({ Cookie: 'sid=alice', 'Sec-Fetch-Site': 'cross-site', 'X-CSRF-Token': TOKENS.alice! }), ok));
    await expect419(mw(post({ Cookie: 'sid=alice', 'Sec-Fetch-Site': 'same-site', 'X-CSRF-Token': TOKENS.alice! }), ok));
    await expect419(mw(post({ Cookie: 'sid=alice', 'Sec-Fetch-Site': 'CROSS-SITE', 'X-CSRF-Token': TOKENS.alice! }), ok));
  });

  it('blocks the opaque "null" origin (sandboxed iframe, data: URL) and look-alike origins', async () => {
    for (const origin of ['null', 'https://app.example.com.evil.com', 'http://app.example.com', 'https://app.example.com:444']) {
      await expect419(mw(post({ Cookie: 'sid=alice', Origin: origin, 'X-CSRF-Token': TOKENS.alice! }), ok));
    }
  });

  it('accepts an explicitly trusted origin', async () => {
    const res = await mw(
      post({ Cookie: 'sid=alice', Origin: 'https://admin.example.com', 'Sec-Fetch-Site': 'same-site', 'X-CSRF-Token': TOKENS.alice! }),
      ok,
    );
    expect(res.status).toBe(200);
  });

  it('rejects a missing, empty or wrong token', async () => {
    await expect419(mw(post({ Cookie: 'sid=alice', Origin: APP }), ok));
    await expect419(mw(post({ Cookie: 'sid=alice', Origin: APP, 'X-CSRF-Token': '' }), ok));
    await expect419(mw(post({ Cookie: 'sid=alice', Origin: APP, 'X-CSRF-Token': 'x'.repeat(43) }), ok));
  });

  it("rejects replaying one session's token in another session", async () => {
    await expect419(mw(post({ Cookie: 'sid=bob', Origin: APP, 'X-CSRF-Token': TOKENS.alice! }), ok));
  });

  it('rejects when the session has no token (e.g. expired session)', async () => {
    await expect419(mw(post({ Cookie: 'sid=ghost', Origin: APP, 'X-CSRF-Token': TOKENS.alice! }), ok));
  });

  it('header tricks: name case is irrelevant; duplicated header values never match', async () => {
    const lower = await mw(post({ cookie: 'sid=alice', origin: APP, 'x-csrf-token': TOKENS.alice! }), ok);
    expect(lower.status).toBe(200);
    const h = new Headers({ Cookie: 'sid=alice', Origin: APP });
    h.append('X-CSRF-Token', 'garbage');
    h.append('X-CSRF-Token', TOKENS.alice!);
    await expect419(mw(fakeContext(new Request(`${APP}/posts`, { method: 'POST', headers: h })), ok));
    // A token with different case is a different token.
    await expect419(mw(post({ Cookie: 'sid=alice', Origin: APP, 'X-CSRF-Token': TOKENS.alice!.toUpperCase() + 'A' }), ok));
  });

  it('protects every unsafe method, not only POST', async () => {
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      await expect419(mw(post({ Cookie: 'sid=alice', Origin: APP }, method), ok));
    }
  });

  it('does not check safe methods', async () => {
    const res = await mw(fakeContext(new Request(`${APP}/posts`, { headers: { Cookie: 'sid=alice', Origin: 'https://evil.com' } })), ok);
    expect(res.status).toBe(200);
  });

  it('exempts Bearer-token requests (any scheme case), but not an empty or malformed Bearer', async () => {
    for (const auth of ['Bearer abc.def-123', 'bearer abc', 'BEARER abc']) {
      const res = await mw(post({ Authorization: auth }), ok);
      expect(res.status).toBe(200);
    }
    for (const auth of ['Bearer', 'Bearer ', 'Basic dXNlcjpwYXNz', 'Bearer a b']) {
      await expect419(mw(post({ Authorization: auth, Cookie: 'sid=alice', Origin: APP }), ok));
    }
  });

  it('still runs the origin check on cookie-less requests (login CSRF from another site)', async () => {
    await expect419(mw(post({ Origin: 'https://evil.com' }), ok));
    const res = await mw(post({ Origin: APP }), ok);
    expect(res.status).toBe(200);
  });

  it('compares in constant time semantics', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
    expect(timingSafeEqual('', 'a')).toBe(false);
    expect(timingSafeEqual('ñ', 'n')).toBe(false);
  });

  it('generates 256-bit url-safe tokens', () => {
    const t = generateCsrfToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateCsrfToken()).not.toBe(t);
  });

  describe('_token form field fallback', () => {
    const form = (body: BodyInit, headers: Record<string, string> = {}) =>
      fakeContext(new Request(`${APP}/posts`, { method: 'POST', body, headers: { Cookie: 'sid=alice', Origin: APP, ...headers } }));
    const urlencoded = (body: string, headers: Record<string, string> = {}) =>
      form(body, { 'Content-Type': 'application/x-www-form-urlencoded', ...headers });

    it('accepts the token in an urlencoded form and leaves the body readable', async () => {
      const ctx = urlencoded(`title=hi&_token=${TOKENS.alice!}`);
      const res = await mw(ctx, async () => new Response(await ctx.request.text()));
      expect(await res.text()).toBe(`title=hi&_token=${TOKENS.alice!}`);
    });

    it('accepts the token in a multipart form', async () => {
      const fd = new FormData();
      fd.append('title', 'hi');
      fd.append('_token', TOKENS.alice!);
      const ctx = form(fd);
      const res = await mw(ctx, async () => new Response(String((await ctx.request.formData()).get('title'))));
      expect(await res.text()).toBe('hi');
    });

    it('accepts a Content-Type with parameters and any case', async () => {
      const res = await mw(urlencoded(`_token=${TOKENS.alice!}`, { 'Content-Type': 'Application/X-WWW-Form-URLEncoded; charset=UTF-8' }), ok);
      expect(res.status).toBe(200);
    });

    it("rejects another session's token, a missing field and an empty field", async () => {
      await expect419(mw(urlencoded(`_token=${TOKENS.bob!}`), ok));
      await expect419(mw(urlencoded('title=hi'), ok));
      await expect419(mw(urlencoded('_token='), ok));
    });

    it('rejects a repeated field (parameter pollution), even if one copy is right', async () => {
      await expect419(mw(urlencoded(`_token=x&_token=${TOKENS.alice!}`), ok));
      await expect419(mw(urlencoded(`_token=${TOKENS.alice!}&_token=x`), ok));
    });

    it('rejects a file upload named _token', async () => {
      const fd = new FormData();
      fd.append('_token', new Blob([TOKENS.alice!]), 'token.txt');
      await expect419(mw(form(fd), ok));
    });

    it('never reads the field from JSON, text or query string', async () => {
      await expect419(mw(form(JSON.stringify({ _token: TOKENS.alice! }), { 'Content-Type': 'application/json' }), ok));
      await expect419(mw(form(`_token=${TOKENS.alice!}`, { 'Content-Type': 'text/plain' }), ok));
      await expect419(mw(fakeContext(new Request(`${APP}/posts?_token=${TOKENS.alice!}`, { method: 'POST', headers: { Cookie: 'sid=alice', Origin: APP } })), ok));
    });

    it('a wrong header is not rescued by a right field', async () => {
      await expect419(mw(urlencoded(`_token=${TOKENS.alice!}`, { 'X-CSRF-Token': 'wrong' }), ok));
    });

    it('a cross-origin form with the right field is still blocked by the origin check', async () => {
      await expect419(mw(urlencoded(`_token=${TOKENS.alice!}`, { Origin: 'https://evil.com' }), ok));
    });

    it('reads at most maxFormBytes: an oversized form is 413, not buffered', async () => {
      const small = csrf({ tokens: source, sessionCookie: 'sid', maxFormBytes: 64 });
      await expect(small(urlencoded(`pad=${'a'.repeat(10_000)}&_token=${TOKENS.alice!}`), ok)).rejects.toMatchObject({
        code: 'payload_too_large',
        status: 413,
      });
    });

    it('field: false accepts the header only', async () => {
      const headerOnly = csrf({ tokens: source, sessionCookie: 'sid', field: false });
      await expect419(headerOnly(urlencoded(`_token=${TOKENS.alice!}`), ok));
    });

    it('honours a custom field name', async () => {
      const custom = csrf({ tokens: source, sessionCookie: 'sid', field: 'csrf' });
      expect((await custom(urlencoded(`csrf=${TOKENS.alice!}`), ok)).status).toBe(200);
      await expect419(custom(urlencoded(`_token=${TOKENS.alice!}`), ok));
    });
  });
});

describe('AUD-38: only the configured session cookie makes a request cookie-authenticated', () => {
  const sessions: CsrfTokenSource = { token: (ctx) => (cookieNames(ctx.request.headers.get('Cookie')).has('__Host-sb_session') ? TOKENS.alice! : null) };
  const byDefault = csrf({ tokens: sessions });

  it('an unrelated cookie does not demand the token', async () => {
    const res = await byDefault(post({ Cookie: '_ga=GA1.2.3; theme=dark', Origin: APP }), ok);
    expect(res.status).toBe(200);
  });

  it('the default session cookie does, among others', async () => {
    await expect419(byDefault(post({ Cookie: '_ga=1; __Host-sb_session=abc', Origin: APP }), ok));
    expect((await byDefault(post({ Cookie: '_ga=1; __Host-sb_session=abc', Origin: APP, 'X-CSRF-Token': TOKENS.alice! }), ok)).status).toBe(200);
  });

  it('a name that only contains the session name is not it', async () => {
    expect((await byDefault(post({ Cookie: 'x__Host-sb_session=abc; __Host-sb_session_old=1', Origin: APP }), ok)).status).toBe(200);
  });

  it('a configured list of names', async () => {
    const mw2 = csrf({ tokens: source, sessionCookie: ['sid', 'legacy_sid'] });
    await expect419(mw2(post({ Cookie: 'legacy_sid=alice', Origin: APP }), ok));
  });

  it('cookieNames reads names only', () => {
    expect([...cookieNames('a=1; b = 2;c;  =x; d=')]).toEqual(['a', 'b', 'd']);
    expect(cookieNames(null).size).toBe(0);
  });
});
