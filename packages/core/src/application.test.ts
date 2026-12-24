import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { Application, Logger, ServiceProvider } from './index.js';
import { AppError, applicationIn, createApplication, defineConfig, fakeClock, registerConfig, token, tokens } from './index.js';

const silent = (): Logger => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

const db = defineConfig('db', z.object({ binding: z.string().min(1), pool: z.number().int().min(1) }), (env) => ({
  binding: String(env['DB_BINDING'] ?? 'DB'),
  pool: 1,
}));

describe('createApplication', () => {
  it('binds core services under tokens', () => {
    const clock = fakeClock('2026-01-01T00:00:00Z');
    const logger = silent();
    const app = createApplication({ env: { X: 1 }, clock, logger, locale: 'es' });
    expect(app.make(tokens.app)).toBe(app);
    expect(app.make(tokens.config)).toBe(app.config);
    expect(app.make(tokens.events)).toBe(app.events);
    expect(app.make(tokens.i18n)).toBe(app.i18n);
    expect(app.make(tokens.clock)).toBe(clock);
    expect(app.make(tokens.logger)).toBe(logger);
    expect(app.env).toEqual({ X: 1 });
    expect(Object.isFrozen(app.env)).toBe(true);
    expect(app.i18n.locale).toBe('es');
    expect(app.booted).toBe(false);
  });

  it('ships core messages and accepts more', () => {
    const app = createApplication({ env: {}, locale: 'es', messages: { es: { 'shop.hi': 'Hola' } } });
    expect(app.i18n.t('errors.not_found')).toBe('No encontrado.');
    expect(app.i18n.t('shop.hi')).toBe('Hola');
    expect(app.i18n.withLocale('en').t('errors.container.unbound', { token: 'x' })).toBe('Nothing is bound for "x".');
  });

  it('defaults to the system clock, a console JSON logger and en', () => {
    const app = createApplication({ env: {} });
    expect(app.i18n.locale).toBe('en');
    expect(Math.abs(app.clock.now().getTime() - Date.now())).toBeLessThan(1000);
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    app.logger.info('hello');
    expect(JSON.parse(String(spy.mock.calls[0]?.[0]))).toMatchObject({ level: 'info', message: 'hello' });
    spy.mockRestore();
  });

  it('is a container with scopes', () => {
    const app = createApplication({ env: {} });
    const T = token<string>('t');
    app.singleton(T, () => 'shared');
    const req = app.scope();
    expect(req.make(T)).toBe('shared');
    expect(req.make(tokens.app)).toBe(app);
    expect(app.has(T)).toBe(true);
  });
});

describe('Application lifecycle', () => {
  it('runs register for all providers, then boot for all, in order', async () => {
    const calls: string[] = [];
    const mk = (name: string): ServiceProvider => ({
      name,
      register: async () => {
        await Promise.resolve();
        calls.push(`register:${name}`);
      },
      boot: () => {
        calls.push(`boot:${name}`);
      },
    });
    const app = createApplication({ env: {}, providers: [mk('a'), mk('b')], logger: silent() });
    app.register(mk('c'));
    await app.boot();
    expect(calls).toEqual(['register:a', 'register:b', 'register:c', 'boot:a', 'boot:b', 'boot:c']);
    expect(app.booted).toBe(true);
  });

  it('boot may use what a later provider registered', async () => {
    const T = token<string>('later');
    let seen = '';
    const app = createApplication({
      env: {},
      providers: [
        { name: 'uses', register: () => {}, boot: (a) => void (seen = a.make(T)) },
        { name: 'binds', register: (a) => a.instance(T, 'value') },
      ],
    });
    await app.boot();
    expect(seen).toBe('value');
  });

  it('boot is idempotent and concurrent calls share one run', async () => {
    const register = vi.fn();
    const boot = vi.fn();
    const app = createApplication({ env: {}, providers: [{ name: 'p', register, boot }] });
    const [p1, p2] = [app.boot(), app.boot()];
    expect(p1).toBe(p2);
    await p1;
    await app.boot();
    expect(register).toHaveBeenCalledTimes(1);
    expect(boot).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith(app);
  });

  it('booted stays false until every boot finished', async () => {
    let during: boolean | undefined;
    const app: Application = createApplication({
      env: {},
      providers: [{ name: 'p', register: () => {}, boot: () => void (during = app.booted) }],
    });
    await app.boot();
    expect(during).toBe(false);
    expect(app.booted).toBe(true);
  });

  it('registering the same provider (or name) twice is a no-op', async () => {
    const register = vi.fn();
    const p: ServiceProvider = { name: 'p', register };
    const app = createApplication({ env: {}, providers: [p, p] });
    app.register({ name: 'p', register });
    await app.boot();
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('providers can register providers during register and boot', async () => {
    const calls: string[] = [];
    const inner: ServiceProvider = { name: 'inner', register: () => void calls.push('register:inner'), boot: () => void calls.push('boot:inner') };
    const late: ServiceProvider = { name: 'late', register: () => void calls.push('register:late'), boot: () => void calls.push('boot:late') };
    const app = createApplication({
      env: {},
      providers: [
        {
          name: 'outer',
          register: (a) => {
            calls.push('register:outer');
            a.register(inner);
          },
          boot: (a) => {
            calls.push('boot:outer');
            a.register(late);
          },
        },
      ],
    });
    await app.boot();
    expect(calls).toEqual(['register:outer', 'register:inner', 'boot:outer', 'boot:inner', 'register:late', 'boot:late']);
  });

  it('registering after boot is refused', async () => {
    const app = createApplication({ env: {} });
    await app.boot();
    let caught: unknown;
    try {
      app.register({ name: 'late', register: () => {} });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).code).toBe('invalid_state');
    expect((caught as AppError).params).toEqual({ provider: 'late' });
  });

  it('a provider that keeps failing fails every boot, is logged, and nothing after it boots', async () => {
    const logger = silent();
    const boom = new AppError('unavailable');
    const second = vi.fn();
    const app = createApplication({
      env: {},
      logger,
      providers: [
        { name: 'bad', register: () => {}, boot: () => Promise.reject(boom) },
        { name: 'second', register: () => {}, boot: second },
      ],
    });
    await expect(app.boot()).rejects.toBe(boom);
    await expect(app.boot()).rejects.toBe(boom);
    expect(app.booted).toBe(false);
    expect(second).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith('app.boot_failed', expect.objectContaining({ provider: 'bad', phase: 'boot' }));
  });

  it('a transient boot failure is retried on the next boot, resuming where it stopped (AUD-35)', async () => {
    let attempts = 0;
    const firstBoot = vi.fn();
    const firstRegister = vi.fn();
    const afterBoot = vi.fn();
    const app = createApplication({
      env: {},
      logger: silent(),
      providers: [
        { name: 'first', register: firstRegister, boot: (a) => void (firstBoot(), a.events.on('ping', () => afterBoot())) },
        {
          name: 'flaky',
          register: () => {},
          boot: () => {
            attempts++;
            if (attempts === 1) throw new AppError('unavailable');
          },
        },
      ],
    });
    await expect(app.boot()).rejects.toMatchObject({ code: 'unavailable' });
    expect(app.booted).toBe(false);
    await app.boot();
    expect(app.booted).toBe(true);
    expect(attempts).toBe(2);
    // What already succeeded is not run twice: one registration, one boot, one listener.
    expect(firstRegister).toHaveBeenCalledTimes(1);
    expect(firstBoot).toHaveBeenCalledTimes(1);
    await app.events.emit('ping', {});
    expect(afterBoot).toHaveBeenCalledTimes(1);
  });

  it('a transient register failure is retried too, and the failed provider registers again', async () => {
    let attempts = 0;
    const T = token<string>('flaky.value');
    const app = createApplication({
      env: {},
      logger: silent(),
      providers: [
        {
          name: 'flaky',
          register: (a) => {
            attempts++;
            if (attempts === 1) throw new Error('binding not ready');
            a.instance(T, 'ready');
          },
        },
      ],
    });
    await expect(app.boot()).rejects.toThrow('binding not ready');
    await app.boot();
    expect(app.make(T)).toBe('ready');
  });

  it('a failing register stops before any boot', async () => {
    const boot = vi.fn();
    const app = createApplication({
      env: {},
      logger: silent(),
      providers: [
        { name: 'a', register: () => {}, boot },
        {
          name: 'b',
          register: () => {
            throw new Error('nope');
          },
        },
      ],
    });
    await expect(app.boot()).rejects.toThrow('nope');
    expect(boot).not.toHaveBeenCalled();
  });
});

describe('Application config', () => {
  it('validates sections at boot and serves them', async () => {
    const app = createApplication({ env: { DB_BINDING: 'MAIN' }, sections: [db], config: { db: { pool: 4 }, app: { name: 'Shop' } } });
    await app.boot();
    expect(app.config.section(db)).toEqual({ binding: 'MAIN', pool: 4 });
    expect(app.config.get('db.binding')).toBe('MAIN');
    expect(app.config.get('app.name')).toBe('Shop');
    expect(app.config.has('db.pool')).toBe(true);
  });

  it('a bad value fails boot with the path, before any provider boots', async () => {
    const boot = vi.fn();
    const app = createApplication({
      env: {},
      sections: [db],
      config: { db: { pool: 0 } },
      providers: [{ name: 'p', register: () => {}, boot }],
    });
    const e = await app.boot().then(
      () => undefined,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).messageKey).toBe('errors.config.invalid');
    expect((e as AppError).params?.['path']).toBe('db.pool');
    expect(boot).not.toHaveBeenCalled();
    expect(app.booted).toBe(false);
  });

  it('providers declare sections in register() with registerConfig', async () => {
    const app = createApplication({
      env: {},
      config: { db: { binding: '' } },
      providers: [{ name: 'db', register: (a) => registerConfig(a, db) }],
    });
    await expect(app.boot()).rejects.toMatchObject({ params: { path: 'db.binding' } });
  });

  it('registerConfig refuses an application it does not know', () => {
    const foreign = { config: { get: () => 1, has: () => true, section: () => ({}) } } as unknown as Application;
    expect(() => registerConfig(foreign, db)).toThrow(AppError);
  });
});

describe('Application events', () => {
  it('listeners receive the app and failures go to the app logger', async () => {
    const logger = silent();
    const app = createApplication({ env: {}, logger });
    const seen: unknown[] = [];
    app.events.on('x', () => {
      throw new Error('bad');
    });
    app.events.on<number>('x', (p, a) => void seen.push(p, a));
    await app.events.emit('x', 5);
    expect(seen).toEqual([5, app]);
    expect(logger.error).toHaveBeenCalledWith('events.listener_failed', expect.objectContaining({ event: 'x' }));
  });
});

describe('applicationIn', () => {
  it('is the same application, making from the container, and hands that view to the listeners of what it tells', async () => {
    const app = createApplication({ env: { A: 1 } });
    await app.boot();
    const t = token<string>('t');
    app.instance(t, 'app');
    const handed: string[] = [];
    app.events.on('one', async (_p, a) => {
      handed.push(a.make(t));
      await a.events.emit('two', null);
    });
    app.events.on('two', (_p, a) => void handed.push(a.make(t)));
    const view = (name: string) => {
      const container = app.scope();
      container.instance(t, name);
      return applicationIn(app, container);
    };
    const first = view('first');
    expect([first.env, first.booted, first.has(t), first.make(t), app.make(t)]).toEqual([{ A: 1 }, true, true, 'first', 'app']);
    await first.events.emit('one', null);
    await app.events.emit('one', null);
    // A view of a view is of the application: nothing of the first is left in it.
    const container = app.scope();
    container.instance(t, 'second');
    await applicationIn(first, container).events.emit('one', null);
    expect(handed).toEqual(['first', 'first', 'app', 'app', 'second', 'second']);
    // A scope made from it is the application's, and what is bound on it is bound on the application.
    expect(first.scope().make(t)).toBe('app');
    const u = token<number>('u');
    first.instance(u, 1);
    expect(app.make(u)).toBe(1);
  });
});
