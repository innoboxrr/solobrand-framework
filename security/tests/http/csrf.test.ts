/** T-BR-1, T-BR-2, T-BR-8 — CSRF against the public `csrf()` middleware. */
import { describe, expect, it } from 'vitest';
import { csrf } from '../targets.js';
import { APP, ctx, run } from '../helpers/context.js';

const TOKEN = 'k'.repeat(43);
const mw = csrf({ tokens: { token: (c) => (c.request.headers.get('Cookie')?.includes('__Host-sb_session=') ? TOKEN : null) } });
const cookie = { Cookie: '__Host-sb_session=victim' };

describe('CSRF (T-BR-1)', () => {
  it.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)('%s with the session cookie and no token → 419', async (method) => {
    expect((await run(mw, ctx({ method, headers: cookie }))).status).toBe(419);
  });

  it('a classic cross-site form post (Origin evil, cookie attached) → 419', async () => {
    const r = await run(mw, ctx({ method: 'POST', headers: { ...cookie, Origin: 'https://evil.example', 'Content-Type': 'application/x-www-form-urlencoded' } }));
    expect(r.code).toBe('csrf_mismatch');
  });

  it('the right token from a foreign origin is still refused (token leaked ≠ origin trusted)', async () => {
    const r = await run(mw, ctx({ method: 'POST', headers: { ...cookie, 'X-CSRF-Token': TOKEN, Origin: 'https://evil.example' } }));
    expect(r.status).toBe(419);
  });

  it.each([
    `${APP}.evil.example`,
    `${APP}:443.evil.example`,
    APP.replace('https', 'http'),
    `${APP}:8443`,
    APP.toUpperCase(),
    `${APP}/`,
    'null',
    '',
  ])('look-alike Origin %j is refused', async (origin) => {
    const r = await run(mw, ctx({ method: 'POST', headers: { ...cookie, 'X-CSRF-Token': TOKEN, Origin: origin } }));
    expect(r.status).toBe(419);
  });

  it('token compared exactly: prefix, suffix, case and padding variants fail', async () => {
    for (const t of [TOKEN.slice(0, -1), `${TOKEN}k`, TOKEN.toUpperCase(), `${TOKEN}=`, `${TOKEN},${TOKEN}`]) {
      const r = await run(mw, ctx({ method: 'POST', headers: { ...cookie, 'X-CSRF-Token': t, Origin: APP } }));
      expect(r.status, t).toBe(419);
    }
  });

  it('same-origin request with the right token passes', async () => {
    const r = await run(mw, ctx({ method: 'POST', headers: { ...cookie, 'X-CSRF-Token': TOKEN, Origin: APP, 'Sec-Fetch-Site': 'same-origin' } }));
    expect(r.status).toBe(200);
  });

  it('method override tricks do not downgrade to a safe method', async () => {
    const r = await run(mw, ctx({ method: 'POST', url: `${APP}/api/things?_method=GET`, headers: { ...cookie, 'X-HTTP-Method-Override': 'GET' } }));
    expect(r.status).toBe(419);
  });
});

describe('same-site sibling tenant (T-BR-2)', () => {
  it('another app on the same parent domain is same-site, and refused', async () => {
    const r = await run(
      mw,
      ctx({ method: 'POST', headers: { ...cookie, 'X-CSRF-Token': TOKEN, Origin: 'https://attacker.solobrand.app', 'Sec-Fetch-Site': 'same-site' } }),
    );
    expect(r.status).toBe(419);
  });

  it('Sec-Fetch-Site same-site without Origin is refused too', async () => {
    const r = await run(mw, ctx({ method: 'POST', headers: { ...cookie, 'X-CSRF-Token': TOKEN, 'Sec-Fetch-Site': 'same-site' } }));
    expect(r.status).toBe(419);
  });
});

describe('login CSRF (T-BR-8)', () => {
  it('an unauthenticated cross-site POST (no cookie) is refused by the origin check', async () => {
    const r = await run(mw, ctx({ method: 'POST', url: `${APP}/auth/login`, headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' } }));
    expect(r.status).toBe(419);
  });
});

describe('Bearer exemption (T-BR-3)', () => {
  it('only a well-formed Bearer header is exempt: Basic, empty, or junk schemes are not', async () => {
    for (const auth of ['Basic dTpw', 'Bearer', 'Bearer ', 'Token abc', 'Bearerabc', 'Bearer a b']) {
      const r = await run(mw, ctx({ method: 'POST', headers: { ...cookie, Authorization: auth } }));
      expect(r.status, auth).toBe(419);
    }
  });

  // The exemption is only safe if the `auth` guard then authenticates by the token ALONE.
  it.todo('T-BR-3: Bearer junk + valid session cookie on an `auth` route → 401, never the cookie user (needs combined auth middleware)');
});
