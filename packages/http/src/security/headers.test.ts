import { describe, expect, it } from 'vitest';
import { buildCsp, cspNonce, secureHeaders } from './index.js';
import { fakeContext, ok } from './fake-context.test-helper.js';

const req = () => new Request('https://app.example.com/');

describe('secureHeaders', () => {
  it('sends the hardened defaults', async () => {
    const res = await secureHeaders()(fakeContext(req()), ok);
    const h = res.headers;
    // Without includeSubDomains: the app may answer on a client's own domain.
    expect(h.get('Strict-Transport-Security')).toBe('max-age=63072000');
    expect(h.get('X-Content-Type-Options')).toBe('nosniff');
    expect(h.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(h.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(h.get('X-Frame-Options')).toBe('DENY');
    expect(h.get('Permissions-Policy')).toContain('camera=()');
    const csp = h.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
  });

  it('puts the request nonce (the one handlers read) in the CSP, fresh per request', async () => {
    const mw = secureHeaders();
    const seen: string[] = [];
    const run = async () => {
      const ctx = fakeContext(req());
      const res = await mw(ctx, async () => {
        seen.push(cspNonce(ctx));
        return new Response(`<script nonce="${cspNonce(ctx)}"></script>`);
      });
      return res.headers.get('Content-Security-Policy') ?? '';
    };
    const a = await run();
    const b = await run();
    expect(a).toContain(`'nonce-${seen[0]}'`);
    expect(b).toContain(`'nonce-${seen[1]}'`);
    expect(seen[0]).not.toBe(seen[1]);
    expect(seen[0]).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('works on immutable responses (from fetch) and always forces nosniff', async () => {
    const immutable = Response.redirect('https://app.example.com/x', 302);
    const res = await secureHeaders()(fakeContext(req()), async () => {
      const r = new Response('x', { headers: { 'X-Content-Type-Options': 'sniff-me', Server: 'leaky/1.0' } });
      return r;
    });
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.has('Server')).toBe(false);
    const res2 = await secureHeaders()(fakeContext(req()), async () => immutable);
    expect(res2.status).toBe(302);
    expect(res2.headers.get('X-Frame-Options')).toBe('DENY');
  });

  it('refuses CSP injection through configured sources (header splitting / directive smuggling)', () => {
    expect(() => secureHeaders({ csp: { 'script-src': ["'self'; script-src *"] } })).toThrow(TypeError);
    expect(() => secureHeaders({ csp: { 'script-src': ["'self'\r\nSet-Cookie: x=1"] } })).toThrow(TypeError);
    expect(() => buildCsp({ 'bad name': [] }, 'n')).toThrow(TypeError);
  });

  it('keeps a per-route CSP the handler set, and can disable HSTS', async () => {
    const res = await secureHeaders({ hsts: false })(fakeContext(req()), async () =>
      new Response('x', { headers: { 'Content-Security-Policy': "default-src 'none'" } }),
    );
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'");
    expect(res.headers.has('Strict-Transport-Security')).toBe(false);
  });
});

describe('secureHeaders HSTS on a client’s own domain', () => {
  it('includeSubDomains only where asked: always (explicit) or under a platform suffix', async () => {
    const at = async (mw: ReturnType<typeof secureHeaders>, url: string) => (await mw(fakeContext(new Request(url)), ok)).headers.get('Strict-Transport-Security');
    const platform = secureHeaders({ hsts: { includeSubDomainsFor: ['solobrand.site'] } });
    expect(await at(platform, 'https://sbapp-9.solobrand.site/api/health')).toBe('max-age=63072000; includeSubDomains');
    expect(await at(platform, 'https://hildeyasociados.com/api/health')).toBe('max-age=63072000');
    expect(await at(secureHeaders({ hsts: { includeSubDomains: true, preload: true } }), 'https://a.example.com/')).toBe('max-age=63072000; includeSubDomains; preload');
    expect(await at(secureHeaders({ hsts: false }), 'https://a.example.com/')).toBeNull();
  });
});
