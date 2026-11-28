/**
 * Kernel hardening from the 2026-11-28 audit (AUD-32, AUD-33, AUD-35, AUD-36, AUD-38).
 * Runs on the REAL core Application wherever the fake would hide the bug.
 */
import { describe, expect, it } from 'vitest';
import { AppError, createApplication, createLogger, type ServiceProvider } from '@solobrand/core';
import { createValidator, type RuleSet } from '@solobrand/validation';
import { createKernel } from './kernel.js';
import { execution } from './fakes.test.js';
import { FormRequest, type HttpContext, type KernelOptions, type Router } from '../contracts.js';
import { databaseLookup, validationLookupToken, validatorToken, type LookupDatabase } from './form-request.js';
import { cors, secureHeaders } from '../security/index.js';

function realKernel(routes: (r: Router) => void, extra: Partial<KernelOptions> = {}, providers: ServiceProvider[] = []) {
  const lines: string[] = [];
  const app = createApplication({ env: {}, providers, logger: createLogger({ sink: (_l, line) => lines.push(line) }) });
  const k = createKernel({ app, routes, ...extra });
  const call = (path: string, init: RequestInit = {}) => k.fetch(new Request(`https://app.test${path}`, init), {}, execution);
  return { app, k, call, lines };
}

describe('AUD-32: a 5xx says nothing but errors.internal', () => {
  const generic = (app: { i18n: { t(key: string): string } }) => ({ data: null, message: app.i18n.t('errors.internal') });

  it('an AppError("internal") with params and errors renders only the generic message; the log keeps the detail', async () => {
    const { app, call, lines } = realKernel((r) =>
      r.get('/boom', () => {
        throw new AppError('internal', 'errors.middleware_unknown', {
          params: { middleware: 'billing-secret-mw', binding: 'PRIVATE_DB' },
          errors: { STRIPE_KEY: ['Expected sk_live_..., received pk_test_123'] },
        });
      }),
    );
    const res = await call('/boom');
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(JSON.parse(text)).toEqual(generic(app));
    for (const leak of ['billing-secret-mw', 'PRIVATE_DB', 'STRIPE_KEY', 'pk_test_123', 'middleware_unknown']) expect(text).not.toContain(leak);
    const logged = lines.join('\n');
    expect(logged).toContain('billing-secret-mw');
    expect(logged).toContain('errors.middleware_unknown');
    expect(logged).toContain('STRIPE_KEY');
  });

  it('a 503 is generic too (and logged), whatever its message key says', async () => {
    const { app, call, lines } = realKernel((r) =>
      r.get('/down', () => {
        throw new AppError('unavailable', 'billing.provider_down', { params: { provider: 'acme-internal-host' } });
      }),
    );
    const res = await call('/down', { headers: { 'accept-language': 'es' } });
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ data: null, message: app.i18n.withLocale('es').t('errors.internal') });
    expect(text).not.toContain('acme-internal-host');
    expect(lines.join('\n')).toContain('acme-internal-host');
  });

  it('a boot-time configuration error names nothing in the response', async () => {
    const broken: ServiceProvider = {
      name: 'broken',
      register() {
        throw new AppError('internal', 'errors.config.invalid', { params: { key: 'mail' }, errors: { 'mail.api_key': ['Required'] } });
      },
    };
    const { app, call } = realKernel((r) => r.get('/', () => new Response('ok')), {}, [broken]);
    const text = await (await call('/')).text();
    expect(JSON.parse(text)).toEqual(generic(app));
    expect(text).not.toContain('mail');
  });

  it('a 4xx keeps its translated message and field errors', async () => {
    const { call } = realKernel((r) =>
      r.get('/v', () => {
        throw new AppError('validation_failed', 'errors.validation_failed', { errors: { email: ['validation.required'] } });
      }),
    );
    const body = (await (await call('/v')).json()) as { errors?: Record<string, string[]> };
    expect(body.errors?.email?.length).toBe(1);
  });
});

describe('AUD-33: unique / exists work through runFormRequest when a lookup is bound', () => {
  // Rows the fake database "has", by the value a rule looks up.
  const emails = new Set(['taken@example.com']);
  const servicios = new Set([7]);
  const queries: { sql: string; params: readonly unknown[] }[] = [];
  const db: LookupDatabase = {
    async first(sql, params = []) {
      queries.push({ sql, params });
      if (sql.includes('"users"')) return { 'COUNT(*)': params.filter((p) => typeof p === 'string' && emails.has(p)).length };
      return { 'COUNT(DISTINCT "id")': params.filter((p) => typeof p === 'number' && servicios.has(p)).length };
    },
  };
  class StoreReserva extends FormRequest {
    override authorize(): boolean {
      return true;
    }
    override rules(): RuleSet {
      return { email: 'required|email|unique:users,email', servicio_id: 'required|integer|exists:servicios,id' };
    }
    override status = 201;
    handle(_ctx: HttpContext, input: Readonly<Record<string, unknown>>) {
      return input;
    }
  }
  const lookupProvider: ServiceProvider = {
    name: 'test.db',
    register(app) {
      app.singleton(validationLookupToken, () => databaseLookup(db));
    },
  };
  const post = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('a fresh value passes both rules (201), with bound parameters only', async () => {
    const { call } = realKernel((r) => r.post('/reservas', StoreReserva), {}, [lookupProvider]);
    const res = await call('/reservas', post({ email: 'new@example.com', servicio_id: 7 }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ data: { email: 'new@example.com', servicio_id: 7 } });
    expect(queries.at(-2)?.params).toEqual(['new@example.com']);
    expect(queries.every((q) => !q.sql.includes('new@example.com'))).toBe(true);
  });

  it('a taken value and a missing foreign key are 422 field errors, not 500', async () => {
    const { call } = realKernel((r) => r.post('/reservas', StoreReserva), {}, [lookupProvider]);
    const res = await call('/reservas', post({ email: 'taken@example.com', servicio_id: 999 }));
    expect(res.status).toBe(422);
    const body = (await res.json()) as { errors: Record<string, string[]> };
    expect(Object.keys(body.errors).sort()).toEqual(['email', 'servicio_id']);
  });

  it('a validator bound at validatorToken gets the lookup too', async () => {
    const custom: ServiceProvider = {
      name: 'test.validator',
      register(app) {
        app.singleton(validatorToken, () => createValidator());
      },
    };
    const { call } = realKernel((r) => r.post('/reservas', StoreReserva), {}, [lookupProvider, custom]);
    expect((await call('/reservas', post({ email: 'taken@example.com', servicio_id: 7 }))).status).toBe(422);
  });

  it('databaseLookup refuses anything that is not a count', async () => {
    const bad = databaseLookup({ first: async () => ({ n: 'many' }) });
    await expect(bad('SELECT COUNT(*) FROM "t" WHERE "c" = ?', ['x'])).rejects.toMatchObject({ code: 'internal' });
    await expect(databaseLookup(db)('SELECT 1', [{ evil: true }])).rejects.toMatchObject({ code: 'internal' });
    expect(await databaseLookup({ first: async () => null })('SELECT COUNT(*) FROM "t"', [])).toBe(0);
  });
});

describe('AUD-35: a transient boot failure does not poison the isolate (real createApplication)', () => {
  it('the first request is a 500, the next one boots and is served', async () => {
    let attempts = 0;
    const flaky: ServiceProvider = {
      name: 'flaky.binding',
      register() {},
      boot() {
        attempts++;
        if (attempts === 1) throw new AppError('unavailable', 'flaky.not_ready');
      },
    };
    const { app, call } = realKernel((r) => r.get('/', () => new Response('ok')), {}, [flaky]);
    expect((await call('/')).status).toBe(503);
    expect(app.booted).toBe(false);
    const res = await call('/');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
    expect(app.booted).toBe(true);
    expect(attempts).toBe(2);
  });

  it('a provider that keeps failing keeps answering 500, and is tried on every request', async () => {
    let attempts = 0;
    const broken: ServiceProvider = {
      name: 'broken',
      register() {},
      boot() {
        attempts++;
        throw new Error('still down');
      },
    };
    const { call } = realKernel((r) => r.get('/', () => new Response('ok')), {}, [broken]);
    expect((await call('/')).status).toBe(500);
    expect((await call('/')).status).toBe(500);
    expect(attempts).toBe(2);
  });
});

describe('AUD-36: unknown verbs answer through the global pipeline', () => {
  const ORIGIN = 'https://web.app.test';
  const make = () =>
    realKernel((r) => r.get('/a', () => new Response('a')), {
      middleware: { 'secure-headers': secureHeaders(), cors: cors({ origins: [ORIGIN] }) },
      global: ['secure-headers', 'cors'],
    });

  // (Node's Request refuses TRACE/CONNECT; Workers deliver them. PURGE and a made-up verb stand in.)
  it.each(['PROPFIND', 'PURGE', 'FOO'])('%s on a known path is a 405 with security headers and CORS', async (method) => {
    const { call } = make();
    const res = await call('/a', { method, headers: { origin: ORIGIN } });
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD, OPTIONS');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });

  it('an unknown verb on an unknown path is a 404 with the same headers, and nothing is routed', async () => {
    let ran = 0;
    const { call } = realKernel((r) => r.get('/a', () => (ran++, new Response('a'))), {
      middleware: { 'secure-headers': secureHeaders(), cors: cors({ origins: [ORIGIN] }) },
      global: ['secure-headers', 'cors'],
    });
    const res = await call('/zz', { method: 'PROPFIND', headers: { origin: ORIGIN } });
    expect(res.status).toBe(404);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect((await call('/a', { method: 'PROPFIND' })).status).toBe(405);
    expect(ran).toBe(0);
  });
});

describe('AUD-38: a body in a media type the kernel does not read is 415', () => {
  class Store extends FormRequest {
    override authorize(): boolean {
      return true;
    }
    override rules(): RuleSet {
      return { nombre: 'required|string' };
    }
    handle() {
      return null;
    }
  }

  it.each(['text/xml', 'text/plain', 'application/octet-stream'])('%s → 415 with the translated message', async (type) => {
    const { call } = realKernel((r) => r.post('/x', Store));
    const res = await call('/x', { method: 'POST', headers: { 'content-type': type }, body: '<nombre>x</nombre>' });
    expect(res.status).toBe(415);
    expect(((await res.json()) as { message: string }).message).toBe('Unsupported content type.');
  });

  it('JSON, forms and an empty body are still read', async () => {
    const { call } = realKernel((r) => r.post('/x', Store));
    expect((await call('/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"nombre":"a"}' })).status).toBe(200);
    expect((await call('/x', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'nombre=a' })).status).toBe(200);
    expect((await call('/x', { method: 'POST' })).status).toBe(422);
  });
});
