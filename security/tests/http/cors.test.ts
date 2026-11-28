/** T-BR-4 — CORS misconfiguration and reflection. */
import { describe, expect, it } from 'vitest';
import { cors } from '../targets.js';
import { APP, ctx, run } from '../helpers/context.js';

const mw = cors({ origins: ['https://admin.example.com'], credentials: true });

describe('CORS (T-BR-4)', () => {
  it('never reflects an arbitrary origin with credentials', async () => {
    const r = await run(mw, ctx({ headers: { Origin: 'https://evil.example' } }));
    expect(r.response?.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(r.response?.headers.get('Access-Control-Allow-Credentials')).toBeNull();
  });

  it.each(['https://admin.example.com.evil.example', 'https://evil-admin.example.com', 'https://xadmin.example.com', 'http://admin.example.com', 'null'])(
    'look-alike %s gets no grant',
    async (origin) => {
      const r = await run(mw, ctx({ headers: { Origin: origin } }));
      expect(r.response?.headers.get('Access-Control-Allow-Origin')).toBeNull();
    },
  );

  it('foreign preflight is refused, so a Bearer/CSRF header can never be sent cross-site', async () => {
    const r = await run(
      mw,
      ctx({ method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization' } }),
    );
    expect(r.status).toBe(403);
  });

  it('a handler cannot grant CORS to a foreign origin', async () => {
    const r = await run(mw, ctx({ headers: { Origin: 'https://evil.example' } }), async () =>
      new Response('x', { headers: { 'Access-Control-Allow-Origin': 'https://evil.example', 'Access-Control-Allow-Credentials': 'true' } }),
    );
    expect(r.response?.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(r.response?.headers.get('Access-Control-Allow-Credentials')).toBeNull();
  });

  it('refuses at boot: wildcard + credentials, patterns, paths', () => {
    expect(() => cors({ origins: ['*'], credentials: true })).toThrow();
    expect(() => cors({ origins: [`${APP}/path`] })).toThrow();
    expect(() => cors({ origins: ['null'] })).toThrow();
  });

  it('a pattern-looking origin is matched literally, never as a wildcard', async () => {
    const r = await run(cors({ origins: ['https://*.example.com'] }), ctx({ headers: { Origin: 'https://evil.example.com' } }));
    expect(r.response?.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('Vary: Origin so a cache never serves one origin’s grant to another', async () => {
    const r = await run(mw, ctx({ headers: { Origin: 'https://admin.example.com' } }));
    expect(r.response?.headers.get('Vary')).toMatch(/origin/i);
  });
});
