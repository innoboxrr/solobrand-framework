import { describe, expect, it } from 'vitest';
import { createRouter } from './router.js';
import type { Handler } from '../contracts.js';

const h: Handler = () => new Response('ok');
const h2: Handler = () => new Response('two');

describe('router', () => {
  it('matches by method and reports allowed methods', () => {
    const r = createRouter();
    r.get('/a', h);
    r.post('/a', h2);
    r.delete('/b/:id', h);
    const m = r.match('GET', '/a');
    expect(m.kind).toBe('found');
    if (m.kind === 'found') expect(m.allowed).toEqual(['GET', 'HEAD', 'POST', 'OPTIONS']);
    expect(r.match('PUT', '/a')).toEqual({ kind: 'method_not_allowed', allowed: ['GET', 'HEAD', 'POST', 'OPTIONS'] });
    expect(r.match('GET', '/zzz')).toEqual({ kind: 'not_found' });
  });

  it('HEAD runs the GET route', () => {
    const r = createRouter();
    r.get('/a', h);
    const m = r.match('HEAD', '/a');
    expect(m.kind === 'found' && m.route.action).toBe(h);
  });

  it('ignores a trailing slash', () => {
    const r = createRouter();
    r.get('/a', h);
    expect(r.match('GET', '/a/').kind).toBe('found');
  });

  it('prefers static over params whatever the registration order', () => {
    const r = createRouter();
    r.get('/r/:id', h);
    r.get('/r/create', h2);
    const m = r.match('GET', '/r/create');
    expect(m.kind === 'found' && m.route.action).toBe(h2);
    const m2 = r.match('GET', '/r/9');
    expect(m2.kind === 'found' && m2.params).toEqual({ id: '9' });
  });

  it('groups stack prefix, middleware and name prefix', () => {
    const r = createRouter();
    r.group({ prefix: '/api', middleware: ['auth'], name: 'api.' }, (g) => {
      g.group({ prefix: 'admin', middleware: ['admin'], name: 'admin.' }, (a) => {
        a.get('/users/:id', h).name('users.show').middleware('audit').throttle('api');
      });
      g.get('/ping', h).name('ping');
    });
    r.get('/out', h).name('out');
    const m = r.match('GET', '/api/admin/users/3');
    expect(m.kind).toBe('found');
    if (m.kind === 'found') {
      expect(m.route.name).toBe('api.admin.users.show');
      expect(m.route.steps).toEqual([
        { kind: 'middleware', name: 'auth' },
        { kind: 'middleware', name: 'admin' },
        { kind: 'middleware', name: 'audit' },
        { kind: 'throttle', limiter: 'api' },
      ]);
    }
    const out = r.match('GET', '/out');
    expect(out.kind === 'found' && out.route.steps).toEqual([]);
    expect(r.url('api.ping')).toBe('/api/ping');
    expect(r.url('api.admin.users.show', { id: 3 })).toBe('/api/admin/users/3');
  });

  it('a throwing group callback does not leak its scope', () => {
    const r = createRouter();
    expect(() =>
      r.group({ prefix: '/x', middleware: ['m'] }, () => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    r.get('/y', h);
    const m = r.match('GET', '/y');
    expect(m.kind === 'found' && m.route.steps).toEqual([]);
  });

  it('resources expand to the REST routes with names', () => {
    const r = createRouter();
    const [index, show, store, update, destroy] = [h, h, h, h2, h];
    r.group({ prefix: '/api', name: 'api.' }, (g) => g.resource('bookings', { index, show, store, update, destroy }));
    expect(r.url('api.bookings.index')).toBe('/api/bookings');
    expect(r.url('api.bookings.show', { id: 4 })).toBe('/api/bookings/4');
    expect(r.url('api.bookings.store')).toBe('/api/bookings');
    expect(r.url('api.bookings.update', { id: 4 })).toBe('/api/bookings/4');
    expect(r.url('api.bookings.destroy', { id: 4 })).toBe('/api/bookings/4');
    const patch = r.match('PATCH', '/api/bookings/4');
    expect(patch.kind === 'found' && patch.route.action).toBe(h2);
    const m = r.match('GET', '/api/bookings/4');
    if (m.kind === 'found') expect(m.allowed).toEqual(['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
  });

  it('partial resources only register what is given', () => {
    const r = createRouter();
    r.resource('photos', { index: h });
    expect(r.match('POST', '/photos').kind).toBe('method_not_allowed');
    expect(() => r.url('photos.show', { id: 1 })).toThrow();
  });

  it('rejects duplicates, unknown names, late registration and non-function actions', () => {
    const r = createRouter();
    r.get('/a', h).name('a');
    expect(() => r.get('/a/', h)).toThrow();
    expect(() => r.get('/b', h).name('a')).toThrow();
    expect(() => r.url('nope')).toThrow();
    expect(() => r.post('/c', 'x' as unknown as Handler)).toThrow();
    r.freeze();
    expect(() => r.get('/late', h)).toThrow();
    expect(() => r.group({}, () => undefined)).toThrow();
  });

  it('renaming a route frees the old name', () => {
    const r = createRouter();
    r.get('/a', h).name('first').name('second');
    expect(r.url('second')).toBe('/a');
    expect(() => r.url('first')).toThrow();
  });
});

describe('routes() (CONTRACT-CHANGES A3)', () => {
  it('lists every route with its full path, middleware and the action it is marked with', () => {
    const router = createRouter();
    const marked = Object.assign(async () => new Response(), { action: 'notes.pin_note' });
    const plain = async () => new Response();
    router.group({ prefix: '/api', middleware: ['auth'] }, (r) => {
      r.post('/notes/:id/pin', marked).middleware('verified');
      // Taken out of the router: still registered, still listed.
      const { delete: del } = { delete: r.delete.bind(r) };
      del('/cache', plain);
    });
    expect(router.routes()).toEqual([
      { method: 'POST', path: '/api/notes/:id/pin', name: null, middleware: ['auth', 'verified'], handler: marked, action: 'notes.pin_note' },
      { method: 'DELETE', path: '/api/cache', name: null, middleware: ['auth'], handler: plain, action: null },
    ]);
  });
});
