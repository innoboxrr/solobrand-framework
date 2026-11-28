import { AppError } from '@solobrand/core';
import { describe, expect, it } from 'vitest';
import { cors } from './index.js';
import { fakeContext, ok } from './fake-context.test-helper.js';

const ALLOWED = 'https://app.example.com';
const mw = cors({ origins: [ALLOWED], credentials: true });

const get = (origin: string | null) =>
  fakeContext(new Request('https://api.example.com/x', { headers: origin ? { Origin: origin } : {} }));
const preflight = (origin: string, method = 'POST', headers = 'content-type') =>
  fakeContext(
    new Request('https://api.example.com/x', {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': headers },
    }),
  );

describe('cors', () => {
  it('refuses credentials with a wildcard, and invalid/null/path origins at boot', () => {
    expect(() => cors({ origins: ['*'], credentials: true })).toThrow(TypeError);
    expect(() => cors({ origins: ['null'] })).toThrow(TypeError);
    expect(() => cors({ origins: ['https://app.example.com/'] })).toThrow(TypeError);
    expect(() => cors({ origins: ['*.example.com'] })).toThrow(TypeError);
    expect(() => cors({ origins: [] })).toThrow(TypeError);
  });

  it('grants an allowed origin, echoing it (never *) with credentials', async () => {
    const res = await mw(get(ALLOWED), ok);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ALLOWED);
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    expect(res.headers.get('Vary')).toContain('Origin');
  });

  it.each([
    'https://evil.com',
    'https://app.example.com.evil.com',
    'https://evilapp.example.com',
    'http://app.example.com',
    'https://app.example.com:8443',
    'HTTPS://APP.EXAMPLE.COM',
    'null',
  ])('gives no grant to look-alike origin %s', async (origin) => {
    const res = await mw(get(origin), ok);
    expect(res.headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect(res.headers.has('Access-Control-Allow-Credentials')).toBe(false);
  });

  it('strips a CORS grant a handler tried to add for a foreign origin', async () => {
    const res = await mw(get('https://evil.com'), async () =>
      new Response('x', { headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Credentials': 'true' } }),
    );
    expect(res.headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect(res.headers.has('Access-Control-Allow-Credentials')).toBe(false);
  });

  it('answers an allowed preflight without reaching the handler', async () => {
    let reached = false;
    const res = await mw(preflight(ALLOWED, 'PUT', 'Content-Type, X-CSRF-Token'), async () => {
      reached = true;
      return new Response();
    });
    expect(reached).toBe(false);
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ALLOWED);
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('PUT');
    expect(res.headers.get('Access-Control-Allow-Headers')).toBe('content-type, x-csrf-token');
    expect(res.headers.get('Access-Control-Max-Age')).toBe('600');
  });

  it('refuses a preflight from a foreign origin (403) and one asking for an unlisted header or method', async () => {
    await expect(mw(preflight('https://evil.com'), ok)).rejects.toMatchObject({ code: 'forbidden', status: 403 });
    await expect(mw(preflight('https://evil.com'), ok)).rejects.toBeInstanceOf(AppError);
    const badHeader = await mw(preflight(ALLOWED, 'POST', 'x-admin-override'), ok);
    expect(badHeader.headers.has('Access-Control-Allow-Origin')).toBe(false);
    const badMethod = await mw(preflight(ALLOWED, 'TRACE'), ok);
    expect(badMethod.headers.has('Access-Control-Allow-Origin')).toBe(false);
  });

  it('leaves same-origin / non-browser requests alone', async () => {
    const res = await mw(get(null), ok);
    expect(await res.text()).toBe('ok');
    expect(res.headers.has('Access-Control-Allow-Origin')).toBe(false);
  });

  it('public wildcard mode sends * and no credentials', async () => {
    const res = await cors({ origins: ['*'] })(get('https://anyone.dev'), ok);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res.headers.has('Access-Control-Allow-Credentials')).toBe(false);
  });
});
