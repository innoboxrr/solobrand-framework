import { describe, expect, it } from 'vitest';
import { execution, fakeApp } from './fakes.test.js';
import { staticHeaders } from '../security/pages.js';
import { createKernel } from './kernel.js';

const PAGE = '<!doctype html><div id="root"></div>';
/** Cloudflare's assets with `single-page-application`: what is not there is the page, with a 200. */
const ASSETS = {
  asked: 0,
  async fetch(request: Request): Promise<Response> {
    ASSETS.asked++;
    const path = new URL(request.url).pathname;
    if (path === '/assets/index-abc.js') return new Response('export {}', { headers: { 'Content-Type': 'text/javascript', ETag: '"1"' } });
    if (path === '/assets/cached.js') return new Response(null, { status: 304 });
    if (path === '/assets/broken.js') throw new Error('internal');
    return new Response(PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  },
};
const kernel = () => {
  const app = fakeApp();
  let boots = 0;
  const boot = app.boot.bind(app);
  app.boot = async () => (boots++, boot());
  return { k: createKernel({ app, routes: (r) => void (r.get('/', () => new Response('home')), r.post('/assets/upload', () => new Response('posted'))) }), boots: () => boots };
};
const ask = (k: ReturnType<typeof kernel>['k'], path: string, env: Record<string, unknown> = { ASSETS }, init: RequestInit = {}) => k.fetch(new Request(`https://app.test${path}`, init), env, execution);

describe('built files', () => {
  it('one that is there goes out as it is, without booting the app', async () => {
    const { k, boots } = kernel();
    const res = await ask(k, '/assets/index-abc.js');
    expect([res.status, res.headers.get('Content-Type'), res.headers.get('ETag'), await res.text()]).toEqual([200, 'text/javascript', '"1"', 'export {}']);
    expect((await ask(k, '/assets/cached.js')).status).toBe(304);
    expect(boots()).toBe(0);
  });

  it('goes out with the headers of _headers, and what it already says stays', async () => {
    const { k } = kernel();
    for (const path of ['/assets/index-abc.js', '/assets/cached.js']) {
      const { headers } = await ask(k, path);
      for (const [name, value] of staticHeaders()) expect(headers.get(name), `${path} ${name}`).toBe(value);
    }
    const own = { fetch: async () => new Response('x', { headers: { 'Content-Type': 'image/svg+xml', 'X-Frame-Options': 'SAMEORIGIN', 'Cache-Control': 'max-age=9' } }) };
    const { headers } = await ask(k, '/assets/logo.svg', { ASSETS: own });
    expect([headers.get('X-Frame-Options'), headers.get('Cache-Control')]).toEqual(['SAMEORIGIN', 'max-age=9']);
  });

  it('one that is not in this version is a 404 nobody keeps, never the page with a 200', async () => {
    const { k } = kernel();
    for (const init of [{}, { method: 'HEAD' }, { headers: { 'Sec-Fetch-Mode': 'navigate' } }]) {
      const res = await ask(k, '/assets/index-old.js', { ASSETS }, init);
      expect([res.status, res.headers.get('Cache-Control'), await res.text()]).toEqual([404, 'no-store', '']);
      expect(res.headers.get('Content-Type') ?? '').not.toContain('html');
    }
    expect([(await ask(k, '/assets/broken.js')).status]).toEqual([503]);
  });

  it('anything else is the app\'s: its routes, a POST, and an app with no built frontend', async () => {
    const { k } = kernel();
    ASSETS.asked = 0;
    expect(await (await ask(k, '/')).text()).toBe('home');
    expect(await (await ask(k, '/assets/upload', { ASSETS }, { method: 'POST' })).text()).toBe('posted');
    expect((await ask(k, '/assetsx/a.js')).status).toBe(404);
    expect((await ask(k, '/assets/a.js', {})).status).toBe(404);
    expect(ASSETS.asked).toBe(0);
  });
});
