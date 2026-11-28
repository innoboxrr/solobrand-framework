/**
 * Kernel hardening from the 2026-11-28 audit (AUD-32, AUD-33, AUD-35, AUD-36, AUD-38).
 * Runs on the REAL core Application wherever the fake would hide the bug.
 */
import { describe, expect, it } from 'vitest';
import { AppError, createApplication, createLogger, type ServiceProvider } from '@solobrand/core';
import { createKernel } from './kernel.js';
import { execution } from './fakes.test.js';
import type { KernelOptions, Router } from '../contracts.js';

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
