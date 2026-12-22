import { describe, expect, it } from 'vitest';
import { AppError, err } from '@solobrand/core';
import type { RuleSet } from '@solobrand/validation';
import { FormRequest, type HttpContext, type KernelOptions, type Middleware, type Router } from '../contracts.js';
import { createKernel } from './kernel.js';
import { routeKey, throttleKey, type RouteInfo, type ThrottleInfo } from './keys.js';
import { validatorToken } from './form-request.js';
import { httpTokens } from './tokens.js';
import { createRouter } from '../router/router.js';
import { MAX_ROUTE_BODY } from '../context/context.js';
import { execution, fakeApp, fakeValidator, type FakeApp } from './fakes.test.js';

function kernel(routes: (r: Router) => void, extra: Partial<KernelOptions> = {}, app: FakeApp = fakeApp()) {
  const k = createKernel({ app, routes, ...extra });
  const call = (path: string, init: RequestInit = {}) => k.fetch(new Request(`https://app.test${path}`, init), {}, execution);
  return { k, app, call };
}

const json = async (res: Response): Promise<Record<string, unknown>> => (await res.json()) as Record<string, unknown>;

class ShowBooking extends FormRequest<{ id: string }> {
  override authorize(): boolean {
    return true;
  }
  handle(ctx: HttpContext) {
    return { id: ctx.params.id as string };
  }
}

describe('kernel: routing', () => {
  it('routes to a handler and to a FormRequest with params', async () => {
    const { call } = kernel((r) => {
      r.get('/', () => new Response('home'));
      r.get('/bookings/:id(\\d+)', ShowBooking);
    });
    expect(await (await call('/')).text()).toBe('home');
    const res = await call('/bookings/42');
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ data: { id: '42' } });
    expect((await call('/bookings/abc')).status).toBe(404);
  });

  it('404 renders the translated envelope', async () => {
    const { call } = kernel(() => undefined);
    const res = await call('/missing', { headers: { 'accept-language': 'es-MX,es;q=0.9' } });
    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({ data: null, message: 'No encontramos lo que buscas.' });
    const en = await call('/missing', { headers: { 'accept-language': 'fr, en;q=0.5' } });
    expect((await json(en)).message).toBe('We could not find what you are looking for.');
  });

  it('405 carries Allow', async () => {
    const { call } = kernel((r) => {
      r.get('/a', () => new Response('a'));
      r.post('/a', () => new Response('b'));
    });
    const res = await call('/a', { method: 'DELETE' });
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD, POST, OPTIONS');
    expect(await json(res)).toEqual({ data: null, message: 'This method is not allowed here.' });
  });

  it('a method outside the contract is 405 (or 404 when nothing is there), never routed', async () => {
    const { call } = kernel((r) => r.get('/a', () => new Response('a')));
    const res = await call('/a', { method: 'PROPFIND' });
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD, OPTIONS');
    expect((await call('/zz', { method: 'PROPFIND' })).status).toBe(404);
  });

  it('HEAD runs GET and drops the body', async () => {
    let ran = 0;
    const { call } = kernel((r) =>
      r.get('/a', () => {
        ran++;
        return new Response('body', { headers: { 'x-a': '1' } });
      }),
    );
    const res = await call('/a', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-a')).toBe('1');
    expect(await res.text()).toBe('');
    expect(ran).toBe(1);
    expect(await (await call('/zz', { method: 'HEAD' })).text()).toBe('');
  });

  it('OPTIONS answers 204 with Allow, and 404 when nothing is there', async () => {
    const { call } = kernel((r) => r.put('/a', () => new Response('a')));
    const res = await call('/a', { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('allow')).toBe('PUT, OPTIONS');
    expect((await call('/b', { method: 'OPTIONS' })).status).toBe(404);
  });

  it('exposes the matched route and the router; url() works', async () => {
    const { call } = kernel((r) =>
      r.group({ prefix: '/api', name: 'api.' }, (g) =>
        g
          .get('/r/:id', (ctx) => {
            const info = ctx.locals.get(routeKey) as RouteInfo;
            const router = ctx.container.make(httpTokens.router);
            return Response.json({ info, url: router.url('api.r', { id: 9 }), same: ctx.container.make(httpTokens.context) === ctx });
          })
          .name('r'),
      ),
    );
    expect(await json(await call('/api/r/1'))).toEqual({ info: { name: 'api.r', pattern: '/api/r/:id', method: 'GET', middleware: [] }, url: '/api/r/9', same: true });
  });
});

describe('kernel: middleware', () => {
  const tag =
    (name: string, log: string[]): Middleware =>
    async (_ctx, next) => {
      log.push(`>${name}`);
      const res = await next();
      log.push(`<${name}`);
      res.headers.append('x-chain', name);
      return res;
    };

  it('runs global, then group, then route middleware, onion-style', async () => {
    const log: string[] = [];
    const { call } = kernel(
      (r) =>
        r.group({ middleware: ['group'] }, (g) =>
          g.get('/a', () => {
            log.push('handler');
            return new Response('ok');
          }).middleware('route'),
        ),
      { middleware: { global: tag('global', log), group: tag('group', log), route: tag('route', log) }, global: ['global'] },
    );
    const res = await call('/a');
    expect(log).toEqual(['>global', '>group', '>route', 'handler', '<route', '<group', '<global']);
    expect(res.headers.get('x-chain')).toBe('route, group, global');
  });

  it('global middleware wraps 404s and errors too (so security headers always apply)', async () => {
    const { call } = kernel(
      (r) =>
        r.get('/boom', () => {
          throw new Error('kaput');
        }),
      {
        middleware: {
          headers: async (_c, next) => {
            const res = await next();
            res.headers.set('x-frame-options', 'DENY');
            return res;
          },
        },
        global: ['headers'],
      },
    );
    expect((await call('/nope')).headers.get('x-frame-options')).toBe('DENY');
    const boom = await call('/boom');
    expect(boom.status).toBe(500);
    expect(boom.headers.get('x-frame-options')).toBe('DENY');
  });

  it('middleware can short-circuit', async () => {
    let ran = false;
    const { call } = kernel(
      (r) =>
        r.get('/a', () => {
          ran = true;
          return new Response('ok');
        }).middleware('deny'),
      { middleware: { deny: async () => new Response('no', { status: 401 }) } },
    );
    expect((await call('/a')).status).toBe(401);
    expect(ran).toBe(false);
  });

  it('a thrown AppError from global middleware is rendered', async () => {
    const { call } = kernel(() => undefined, {
      middleware: {
        csrf: async () => {
          throw new AppError('csrf_mismatch');
        },
      },
      global: ['csrf'],
    });
    const res = await call('/x', { method: 'POST' });
    expect(res.status).toBe(419);
    expect(await json(res)).toEqual({ data: null, message: 'Your session expired. Reload the page.' });
  });

  it('calling next() twice is an internal error, not a double run', async () => {
    let runs = 0;
    const { call } = kernel(
      (r) =>
        r.get('/a', () => {
          runs++;
          return new Response('ok');
        }).middleware('twice'),
      {
        middleware: {
          twice: async (_c, next) => {
            await next();
            return next();
          },
        },
      },
    );
    expect((await call('/a')).status).toBe(500);
    expect(runs).toBe(1);
  });

  it('middleware that returns no Response is a 500', async () => {
    const { call } = kernel((r) => r.get('/a', () => new Response('ok')).middleware('bad'), {
      middleware: { bad: (async () => 'nope') as unknown as Middleware },
    });
    expect((await call('/a')).status).toBe(500);
  });

  it('unknown middleware names fail at boot: every request is a 500, logged, never routed unguarded', async () => {
    for (const opts of [
      { routes: (r: Router) => void r.get('/a', () => new Response('open')).middleware('ghost') },
      { routes: (r: Router) => void r.get('/a', () => new Response('open')), global: ['ghost'] },
      { routes: (r: Router) => r.group({ middleware: ['ghost'] }, (g) => void g.get('/a', () => new Response('open'))) },
    ]) {
      const app = fakeApp();
      const k = createKernel({ app, ...opts });
      const res = await k.fetch(new Request('https://app.test/a'), {}, execution);
      expect(res.status).toBe(500);
      expect(await res.text()).not.toContain('open');
      expect(app.logs.some((l) => l.level === 'error')).toBe(true);
      expect((await k.fetch(new Request('https://app.test/a'), {}, execution)).status).toBe(500);
    }
  });

});

describe('kernel: throttle wiring', () => {
  const login = { max: 5, perSeconds: 60 };

  it('hands the named limiter to the throttle middleware, right before it runs', async () => {
    const seen: ThrottleInfo[] = [];
    const { call } = kernel((r) => r.post('/login', () => new Response('ok')).throttle('login'), {
      limiters: { login },
      middleware: {
        throttle: async (ctx, next) => {
          seen.push(ctx.locals.get(throttleKey) as ThrottleInfo);
          return seen.length > 1 ? new Response('slow', { status: 429 }) : next();
        },
      },
    });
    expect((await call('/login', { method: 'POST' })).status).toBe(200);
    expect((await call('/login', { method: 'POST' })).status).toBe(429);
    expect(seen[0]).toEqual({ name: 'login', limit: login });
  });

  it('fails closed: an unknown limiter or a missing throttle middleware is a boot error', async () => {
    const routes = (r: Router) => void r.post('/login', () => new Response('ok')).throttle('login');
    const first = (k: ReturnType<typeof createKernel>) => k.fetch(new Request('https://app.test/login', { method: 'POST' }), {}, execution);
    const a = fakeApp();
    expect((await first(createKernel({ app: a, routes, middleware: { throttle: async (_c, n) => n() } }))).status).toBe(500);
    expect(JSON.stringify(a.logs)).toContain('limiter_unknown');
    const b = fakeApp();
    expect((await first(createKernel({ app: b, routes, limiters: { login } }))).status).toBe(500);
    expect(JSON.stringify(b.logs)).toContain('throttle_middleware_missing');
  });

});

describe('kernel: FormRequest pipeline', () => {
  class StoreBooking extends FormRequest {
    override readonly status = 201;
    override rules(): RuleSet {
      return { email: 'required|email', guests: 'required|integer' };
    }
    override authorize(): boolean {
      return true;
    }
    handle(_ctx: HttpContext, input: Readonly<Record<string, unknown>>): unknown {
      return { saved: input };
    }
  }

  function withValidator(routes: (r: Router) => void, extra: Partial<KernelOptions> = {}) {
    const app = fakeApp();
    const validator = fakeValidator();
    app.instance(validatorToken, validator);
    return { ...kernel(routes, extra, app), validator };
  }

  const postJson = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...headers },
  });

  it('validates, then handles with only the validated (and cast) fields, honouring status', async () => {
    const { call } = withValidator((r) => r.post('/bookings', StoreBooking));
    const res = await call('/bookings', postJson({ email: 'a@b.c', guests: '3', isAdmin: true }));
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ data: { saved: { email: 'a@b.c', guests: 3 } } });
  });

  it('validation failure is 422 with translated field errors', async () => {
    const { call, app } = withValidator((r) => r.post('/bookings', StoreBooking));
    app.i18n.add('en', { 'validation.required': 'The {attribute} field is required.' });
    const res = await call('/bookings', postJson({ email: 'nope' }));
    expect(res.status).toBe(422);
    const body = await json(res);
    expect(body.message).toBe('Please check the data you sent.');
    const errors = body.errors as Record<string, string[]>;
    expect(errors.guests).toEqual(['The guests field is required.']);
    // validation.* defaults come from @solobrand/validation's catalog.
    expect(errors.email?.[0]).toMatch(/email/i);
    expect(errors.email?.[0]).not.toBe('validation.email');
  });

  it('merges query and body (body wins) for validation', async () => {
    const { call, validator } = withValidator((r) => r.post('/bookings', StoreBooking));
    await call('/bookings?guests=2&email=q@q.q', postJson({ email: 'b@b.b' }));
    expect(validator.calls[0]?.input).toEqual({ guests: '2', email: 'b@b.b' });
  });

  it('authorize defaults to false: 403', async () => {
    class Forgot extends FormRequest {
      handle() {
        return 'never';
      }
    }
    const { call } = withValidator((r) => r.get('/x', Forgot));
    const res = await call('/x', { headers: { 'accept-language': 'es' } });
    expect(res.status).toBe(403);
    expect(await json(res)).toEqual({ data: null, message: 'No tienes permiso para hacer esto.' });
  });

  it('authorize must return exactly true (a truthy non-boolean is denied)', async () => {
    class Sloppy extends FormRequest {
      override authorize(): boolean {
        return 'yes' as unknown as boolean;
      }
      handle() {
        return 'never';
      }
    }
    const { call } = withValidator((r) => r.get('/x', Sloppy));
    expect((await call('/x')).status).toBe(403);
  });

  it('authorizes BEFORE validating: an unauthorized caller learns nothing from the rules', async () => {
    class Closed extends FormRequest {
      override rules(): RuleSet {
        return { email: 'required|email' };
      }
      override async authorize(): Promise<boolean> {
        return false;
      }
      handle() {
        return 'never';
      }
    }
    const { call, validator } = withValidator((r) => r.post('/x', Closed));
    const res = await call('/x', postJson({ email: 'bad' }));
    expect(res.status).toBe(403);
    expect(validator.calls).toHaveLength(0);
  });

  it('a returned Response passes through untouched', async () => {
    class Redirect extends FormRequest {
      override authorize(): boolean {
        return true;
      }
      handle() {
        return Response.redirect('https://app.test/next', 303);
      }
    }
    const { call } = withValidator((r) => r.get('/x', Redirect));
    const res = await call('/x', { redirect: 'manual' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://app.test/next');
  });

  it('undefined data becomes null; 204 has no body', async () => {
    class Nothing extends FormRequest {
      override authorize(): boolean {
        return true;
      }
      handle() {
        return undefined;
      }
    }
    class NoContent extends Nothing {
      override readonly status = 204;
    }
    const { call } = withValidator((r) => {
      r.get('/n', Nothing);
      r.delete('/n', NoContent);
    });
    expect(await json(await call('/n'))).toEqual({ data: null });
    const del = await call('/n', { method: 'DELETE' });
    expect(del.status).toBe(204);
    expect(await del.text()).toBe('');
  });

  it('a body past maxBody is 413', async () => {
    const { call } = withValidator((r) => r.post('/bookings', StoreBooking), { maxBody: 16 });
    const res = await call('/bookings', postJson({ email: 'a@b.c', guests: 1, pad: 'x'.repeat(100) }));
    expect(res.status).toBe(413);
    expect((await json(res)).message).toBe('The content you sent is too large.');
  });

  it('the default cap is 1 MiB', async () => {
    const { call } = withValidator((r) => r.post('/bookings', StoreBooking));
    const res = await call('/bookings', postJson({ email: 'a@b.c', guests: 1, pad: 'x'.repeat(1024 * 1024) }));
    expect(res.status).toBe(413);
  });

  it('a route raises its own body cap with .bodyLimit() and every other route keeps the global one (#19)', async () => {
    const big = { email: 'a@b.c', guests: 1, pad: 'x'.repeat(1024 * 1024 + 10) };
    const { call } = withValidator((r) => {
      r.post('/import', StoreBooking).bodyLimit(2 * 1024 * 1024);
      r.post('/bookings', StoreBooking);
    });
    expect((await call('/import', postJson(big))).status).not.toBe(413);
    expect((await call('/bookings', postJson(big))).status).toBe(413);
    // The raised cap is still a cap.
    const past = await call('/import', postJson({ ...big, pad: 'x'.repeat(2 * 1024 * 1024) }));
    expect(past.status).toBe(413);
  });

  it('a route may also lower its cap below the global one', async () => {
    const { call } = withValidator((r) => r.post('/tiny', StoreBooking).bodyLimit(16));
    expect((await call('/tiny', postJson({ email: 'a@b.c', guests: 1, pad: 'x'.repeat(100) }))).status).toBe(413);
  });

  it('.bodyLimit() refuses a cap that is not a byte count or passes MAX_ROUTE_BODY', () => {
    for (const bad of [-1, 1.5, Number.NaN, MAX_ROUTE_BODY + 1]) {
      expect(() => createRouter().post('/x', StoreBooking).bodyLimit(bad)).toThrow();
    }
    expect(() => createRouter().post('/x', StoreBooking).bodyLimit(MAX_ROUTE_BODY)).not.toThrow();
    expect(MAX_ROUTE_BODY).toBe(16 * 1024 * 1024);
  });

  it('invalid JSON is 422, not 500', async () => {
    const { call } = withValidator((r) => r.post('/bookings', StoreBooking));
    const res = await call('/bookings', { method: 'POST', body: '{', headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(422);
  });

  it('without a bound validator, the stock @solobrand/validation one runs (never skipped)', async () => {
    const { call } = kernel((r) => r.post('/bookings', StoreBooking));
    const bad = await call('/bookings', postJson({ email: 'nope', guests: 'x' }));
    expect(bad.status).toBe(422);
    const body = await json(bad);
    expect(Object.keys(body.errors as object).sort()).toEqual(['email', 'guests']);
    const good = await call('/bookings', postJson({ email: 'a@b.co', guests: '2', extra: 1 }));
    expect(good.status).toBe(201);
    expect(await json(good)).toEqual({ data: { saved: { email: 'a@b.co', guests: 2 } } });
  });

  it('renders validation params encoded in the message key', async () => {
    const app = fakeApp();
    app.instance(validatorToken, {
      extend() {},
      async validate() {
        return err(new AppError('validation_failed', 'validation.failed', { errors: { name: ['validation.max.string?max=5'] } }));
      },
    });
    const { call } = kernel((r) => r.post('/x', StoreBooking), {}, app);
    const res = await call('/x', { ...postJson({}), headers: { 'content-type': 'application/json', 'accept-language': 'en' } });
    const body = await json(res);
    expect((body.errors as Record<string, string[]>).name?.[0]).toContain('5');
    expect((body.errors as Record<string, string[]>).name?.[0]).not.toContain('{');
  });

  it('no rules means no validator needed and no input fields', async () => {
    class Echo extends FormRequest {
      override authorize(): boolean {
        return true;
      }
      handle(_c: HttpContext, input: Readonly<Record<string, unknown>>) {
        return input;
      }
    }
    const { call } = kernel((r) => r.post('/e', Echo));
    expect(await json(await call('/e', postJson({ a: 1 })))).toEqual({ data: {} });
  });

  it('the validated input handed to handle is frozen', async () => {
    let frozen = false;
    class Check extends StoreBooking {
      override handle(_c: HttpContext, input: Readonly<Record<string, unknown>>) {
        frozen = Object.isFrozen(input);
        return null;
      }
    }
    const { call } = withValidator((r) => r.post('/c', Check));
    await call('/c', postJson({ email: 'a@b.c', guests: 1 }));
    expect(frozen).toBe(true);
  });

  it('handle may read ctx.body() again: parsed once, cached', async () => {
    class Again extends StoreBooking {
      override async handle(ctx: HttpContext) {
        return { raw: await ctx.body() };
      }
    }
    const { call } = withValidator((r) => r.post('/a', Again));
    expect(await json(await call('/a', postJson({ email: 'a@b.c', guests: 1 })))).toEqual({ data: { raw: { email: 'a@b.c', guests: 1 } } });
  });
});

describe('kernel: errors never leak', () => {
  it('maps any thrown AppError to its status and translated message, with params', async () => {
    const { call, app } = kernel((r) =>
      r.get('/c', () => {
        throw new AppError('conflict', 'bookings.taken', { params: { day: 'lunes' } });
      }),
    );
    app.i18n.add('en', { 'bookings.taken': 'Already taken on {day}.' });
    const res = await call('/c');
    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({ data: null, message: 'Already taken on lunes.' });
  });

  it('a plain throw is a 500 with no stack, no message, logged server-side', async () => {
    const { call, app } = kernel((r) =>
      r.get('/boom', () => {
        throw new Error('db password is hunter2 at /src/secret.ts:12');
      }),
    );
    const res = await call('/boom');
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ data: null, message: 'Something went wrong. Please try again.' });
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('secret.ts');
    expect(text).not.toContain('at ');
    expect(app.logs[0]?.context?.error).toContain('hunter2');
  });

  it('a thrown non-Error value is a 500 too', async () => {
    const { call } = kernel((r) =>
      r.get('/s', () => {
        throw 'a string';
      }),
    );
    expect((await call('/s')).status).toBe(500);
  });

  it('a lookalike object with an unknown code is not trusted as an AppError', async () => {
    const { call } = kernel((r) =>
      r.get('/fake', () => {
        throw { code: 'teapot', status: 200, messageKey: 'x' };
      }),
    );
    expect((await call('/fake')).status).toBe(500);
  });

  it('a failing boot is a leak-free 500 and is retried on the next request', async () => {
    const app = fakeApp({ failBoot: true });
    const { call } = kernel((r) => r.get('/', () => new Response('ok')), {}, app);
    const res = await call('/');
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret');
    await call('/');
    expect(app.bootCount).toBe(2);
  });

  it('boots once across concurrent requests', async () => {
    const { call, app } = kernel((r) => r.get('/', () => new Response('ok')));
    await Promise.all([call('/'), call('/'), call('/')]);
    expect(app.bootCount).toBe(1);
  });

  it('a broken translator still yields a fixed 500', async () => {
    const app = fakeApp();
    const { call } = kernel(
      (r) =>
        r.get('/x', () => {
          throw new Error('x');
        }),
      {},
      app,
    );
    app.i18n.withLocale = () => {
      throw new Error('i18n down');
    };
    (app.i18n as { t: unknown }).t = () => {
      throw new Error('i18n down');
    };
    const res = await call('/x');
    expect(res.status).toBe(500);
    expect(await json(res)).toEqual({ data: null, message: 'errors.internal' });
  });

  it("an app's own translations win over the kernel defaults", async () => {
    const app = fakeApp();
    app.i18n.add('en', { 'errors.not_found': 'Nothing here, friend.' });
    const { call } = kernel(() => undefined, {}, app);
    expect((await json(await call('/x'))).message).toBe('Nothing here, friend.');
  });

  it('a rate_limited error carries Retry-After', async () => {
    const { call } = kernel((r) =>
      r.get('/x', () => {
        throw new AppError('rate_limited', 'errors.rate_limited', { params: { retryAfter: 30 } });
      }),
    );
    const res = await call('/x');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('30');
  });
});

describe('kernel: request scope', () => {
  it('each request gets its own container; request singletons die with it', async () => {
    const app = fakeApp();
    const counter = Symbol('counter') as unknown as import('@solobrand/core').Token<{ n: number }>;
    app.singleton(counter, () => ({ n: 0 }));
    const { call } = kernel((r) => r.get('/', (ctx) => Response.json(++ctx.container.make(counter).n)), {}, app);
    expect(await (await call('/')).json()).toBe(1);
    expect(await (await call('/')).json()).toBe(1);
  });

  it('ip comes from CF-Connecting-IP only', async () => {
    const { call } = kernel((r) => r.get('/', (ctx) => Response.json({ ip: ctx.ip })));
    expect(await json(await call('/', { headers: { 'x-forwarded-for': '1.2.3.4' } }))).toEqual({ ip: null });
    expect(await json(await call('/', { headers: { 'cf-connecting-ip': '198.51.100.1' } }))).toEqual({ ip: '198.51.100.1' });
  });

  it('a plain handler returning data is wrapped in the envelope', async () => {
    const { call } = kernel((r) => r.get('/', (() => ({ a: 1 })) as unknown as () => Response));
    expect(await json(await call('/'))).toEqual({ data: { a: 1 } });
  });
});

describe('kernel: throttle() over the security rateLimit', () => {
  it('limits per named limiter, sends X-RateLimit-* and Retry-After on 429', async () => {
    const { MemoryRateLimitStore } = await import('../security/index.js');
    const { throttle } = await import('./throttle.js');
    const store = new MemoryRateLimitStore();
    const { call } = kernel(
      (r) => {
        r.post('/login', () => new Response('ok')).throttle('login');
        r.post('/other', () => new Response('ok')).throttle('api');
      },
      { limiters: { login: { max: 2, perSeconds: 60 }, api: { max: 100, perSeconds: 60 } }, middleware: { throttle: throttle(store, { now: () => 1_000_000 }) } },
    );
    const ip = { 'cf-connecting-ip': '203.0.113.5' };
    const first = await call('/login', { method: 'POST', headers: ip });
    expect(first.status).toBe(200);
    expect(first.headers.get('x-ratelimit-remaining')).toBe('1');
    expect((await call('/login', { method: 'POST', headers: ip })).status).toBe(200);
    const third = await call('/login', { method: 'POST', headers: { ...ip, 'accept-language': 'es' } });
    expect(third.status).toBe(429);
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(third.headers.get('x-ratelimit-remaining')).toBe('0');
    expect((await json(third)).message).toMatch(/Demasiadas solicitudes/);
    // Another limiter keeps its own bucket; another IP its own too.
    expect((await call('/other', { method: 'POST', headers: ip })).status).toBe(200);
    expect((await call('/login', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.6' } })).status).toBe(200);
  });

  it('the throttle middleware used by name without a limiter refuses (fails closed)', async () => {
    const { MemoryRateLimitStore } = await import('../security/index.js');
    const { throttle } = await import('./throttle.js');
    const { call } = kernel((r) => r.get('/x', () => new Response('ok')).middleware('throttle'), {
      middleware: { throttle: throttle(new MemoryRateLimitStore()) },
    });
    expect((await call('/x')).status).toBe(500);
  });
});

describe('kernel: with the real core Application', () => {
  it('boots providers, translates, scopes the container', async () => {
    const { createApplication } = await import('@solobrand/core');
    const app = createApplication({ env: {} });
    const k = createKernel({ app, routes: (r) => r.get('/hi/:name', (ctx) => Response.json({ hi: ctx.params.name })) });
    const ok = await k.fetch(new Request('https://app.test/hi/ana'), {}, execution);
    expect(await ok.json()).toEqual({ hi: 'ana' });
    expect(app.booted).toBe(true);
    const missing = await k.fetch(new Request('https://app.test/nope', { headers: { 'accept-language': 'es' } }), {}, execution);
    expect(missing.status).toBe(404);
    const body = (await missing.json()) as { message: string };
    expect(body.message).not.toBe('errors.not_found');
  });
});

describe('kernel: errors inside the pipeline are decorated by outer middleware (SEC-008)', () => {
  const headers: Middleware = async (_ctx, next) => {
    const res = await next();
    res.headers.set('x-content-type-options', 'nosniff');
    return res;
  };

  it('an AppError thrown by an inner GLOBAL middleware still gets the outer headers', async () => {
    const { call } = kernel((r) => r.post('/x', () => new Response('ok')), {
      middleware: {
        headers,
        csrf: async () => {
          throw new AppError('csrf_mismatch');
        },
      },
      global: ['headers', 'csrf'],
    });
    const res = await call('/x', { method: 'POST' });
    expect(res.status).toBe(419);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('an error from a ROUTE middleware is rendered before outer route and global middleware see it', async () => {
    const seen: number[] = [];
    const { call } = kernel((r) => r.get('/x', () => new Response('ok')).middleware('outer', 'boom'), {
      middleware: {
        headers,
        outer: async (_c, next) => {
          const res = await next();
          seen.push(res.status);
          return res;
        },
        boom: async () => {
          throw new Error('secret');
        },
      },
      global: ['headers'],
    });
    const res = await call('/x');
    expect(res.status).toBe(500);
    expect(seen).toEqual([500]);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await res.text()).not.toContain('secret');
  });

  it('a boot-time configuration error is still a 500 (no middleware to decorate it)', async () => {
    const app = fakeApp();
    const k = createKernel({ app, routes: (r) => void r.get('/', () => new Response('')).middleware('ghost'), middleware: { headers }, global: ['headers'] });
    expect((await k.fetch(new Request('https://app.test/'), {}, execution)).status).toBe(500);
  });
});

describe('kernel: validator token', () => {
  it('validatorToken is the same symbol as validationTokens.validator', async () => {
    const { validationTokens } = await import('@solobrand/validation');
    expect(validatorToken).toBe(validationTokens.validator);
  });
});

describe('kernel: actingAs() flag warning at boot (SEC-013)', () => {
  it('warns once when SOLOBRAND_TESTING is on outside a local origin, without the key', async () => {
    const { generateTestKey } = await import('../context/test-principal.js');
    const key = generateTestKey();
    const app = fakeApp();
    (app as { env: Record<string, unknown> }).env = { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: key };
    const k = createKernel({ app, routes: (r) => void r.get('/', () => new Response('ok')) });
    await k.fetch(new Request('https://bookings.example.com/'), {}, execution);
    await k.fetch(new Request('https://bookings.example.com/'), {}, execution);
    const warns = app.logs.filter((l) => l.message === 'http.test_hook_enabled');
    expect(warns).toHaveLength(1);
    expect(warns[0]?.level).toBe('warn');
    expect(JSON.stringify(app.logs)).not.toContain(key);
  });

  it('stays quiet on a local origin with a good key, and when the flag is off', async () => {
    const { generateTestKey } = await import('../context/test-principal.js');
    for (const [env, url] of [
      [{ SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: generateTestKey() }, 'https://app.test/'],
      [{}, 'https://bookings.example.com/'],
    ] as const) {
      const app = fakeApp();
      (app as { env: Record<string, unknown> }).env = env;
      const k = createKernel({ app, routes: (r) => void r.get('/', () => new Response('ok')) });
      await k.fetch(new Request(url), {}, execution);
      expect(app.logs.filter((l) => l.message === 'http.test_hook_enabled')).toHaveLength(0);
    }
  });
});

describe('kernel: a signed-in response is private (P24-249)', () => {
  const signIn: Middleware = async (ctx, next) => {
    (ctx as { user: unknown }).user = { id: 1, via: 'session' };
    return next();
  };
  it('gets Cache-Control: private, no-store with a user, nothing without one, and a handler’s own wins', async () => {
    const { call } = kernel(
      (r) => {
        r.get('/me', () => Response.json({ data: 1 })).middleware('signin');
        r.get('/open', () => Response.json({ data: 1 }));
        r.get('/own', () => new Response('x', { headers: { 'Cache-Control': 'private, max-age=60' } })).middleware('signin');
        r.get('/fail', () => {
          throw new AppError('not_found');
        }).middleware('signin');
      },
      { middleware: { signin: signIn } },
    );
    expect((await call('/me')).headers.get('cache-control')).toBe('private, no-store');
    expect((await call('/open')).headers.get('cache-control')).toBeNull();
    expect((await call('/own')).headers.get('cache-control')).toBe('private, max-age=60');
    expect((await call('/fail')).headers.get('cache-control')).toBe('private, no-store');
  });
});
