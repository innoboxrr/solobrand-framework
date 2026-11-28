/**
 * Small fakes of the core Application and of the validator (excluded from
 * the build: `*.test.ts`). The real ones are other fronts' work.
 */
import { describe, expect, it } from 'vitest';
import { AppError, createTranslator, err, ok } from '@solobrand/core';
import type { Application, Container, Factory, Logger, ServiceProvider, Token } from '@solobrand/core';
import type { Input, RuleSet, Validator } from '@solobrand/validation';

class FakeContainer implements Container {
  protected readonly factories = new Map<symbol, { factory: Factory<unknown>; shared: boolean }>();
  private readonly instances = new Map<symbol, unknown>();
  constructor(private readonly parent: FakeContainer | null = null) {}
  bind<T>(t: Token<T>, factory: Factory<T>): void {
    this.factories.set(t, { factory, shared: false });
  }
  singleton<T>(t: Token<T>, factory: Factory<T>): void {
    this.factories.set(t, { factory, shared: true });
  }
  instance<T>(t: Token<T>, value: T): void {
    this.instances.set(t, value);
  }
  has(t: Token<unknown>): boolean {
    return this.instances.has(t) || this.factories.has(t) || (this.parent?.has(t) ?? false);
  }
  make<T>(t: Token<T>): T {
    if (this.instances.has(t)) return this.instances.get(t) as T;
    const def = this.lookup(t);
    if (!def && this.parent?.has(t)) return this.parent.make(t);
    if (!def) throw new AppError('internal', 'errors.unbound', { params: { token: String(t.description) } });
    const value = def.factory(this) as T;
    if (def.shared) this.instances.set(t, value);
    return value;
  }
  scope(): Container {
    return new FakeContainer(this);
  }
  private lookup(t: symbol): { factory: Factory<unknown>; shared: boolean } | undefined {
    return this.factories.get(t) ?? this.parent?.lookup(t);
  }
}

export interface FakeApp extends Application {
  readonly logs: { level: string; message: string; context?: Record<string, unknown> }[];
  bootCount: number;
}

export function fakeApp(opts: { locale?: string; failBoot?: boolean } = {}): FakeApp {
  const logs: FakeApp['logs'] = [];
  const log =
    (level: string) =>
    (message: string, context?: Record<string, unknown>): void => {
      logs.push(context ? { level, message, context } : { level, message });
    };
  const logger: Logger = { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
  const container = new FakeContainer();
  let booted = false;
  const app: FakeApp = {
    logs,
    bootCount: 0,
    config: { get: () => undefined as never, section: () => undefined as never, has: () => false },
    env: {},
    events: { on: () => () => undefined, emit: async () => undefined },
    i18n: createTranslator(opts.locale ?? 'en'),
    clock: { now: () => new Date(0) },
    logger,
    register(_p: ServiceProvider): void {},
    async boot(): Promise<void> {
      app.bootCount++;
      if (opts.failBoot) throw new Error('boot exploded at /secret/path');
      booted = true;
    },
    get booted() {
      return booted;
    },
    bind: (t, f) => container.bind(t, f),
    singleton: (t, f) => container.singleton(t, f),
    instance: (t, v) => container.instance(t, v),
    make: (t) => container.make(t),
    has: (t) => container.has(t),
    scope: () => container.scope(),
  };
  return app;
}

/**
 * A validator that understands a tiny subset: `required`, `integer`, `email`,
 * `max:n`. Only fields with rules pass through.
 */
export function fakeValidator(): Validator & { calls: { input: Input; rules: RuleSet }[] } {
  const calls: { input: Input; rules: RuleSet }[] = [];
  return {
    calls,
    extend() {},
    async validate(input, rules) {
      calls.push({ input, rules });
      const data: Record<string, unknown> = {};
      const errors: Record<string, string[]> = {};
      for (const [field, spec] of Object.entries(rules)) {
        const names = typeof spec === 'string' ? spec.split('|') : spec.filter((r): r is string => typeof r === 'string');
        let value = input[field];
        for (const rule of names) {
          const [name, arg] = rule.split(':');
          if (name === 'required' && (value === undefined || value === '')) (errors[field] ??= []).push('validation.required');
          if (value === undefined) continue;
          if (name === 'integer') {
            const n = Number(value);
            if (!Number.isInteger(n)) (errors[field] ??= []).push('validation.integer');
            else value = n;
          }
          if (name === 'email' && !/^[^@\s]+@[^@\s]+$/.test(String(value))) (errors[field] ??= []).push('validation.email');
          if (name === 'max' && String(value).length > Number(arg)) (errors[field] ??= []).push('validation.max');
        }
        if (value !== undefined) data[field] = value;
      }
      if (Object.keys(errors).length > 0) return err(new AppError('validation_failed', 'errors.validation_failed', { errors }));
      return ok({ data });
    },
  };
}

export const execution = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

describe('test fakes', () => {
  it('scope singletons per child container', () => {
    const app = fakeApp();
    const tok = Symbol('x') as Token<number>;
    let n = 0;
    app.singleton(tok, () => ++n);
    const a = app.scope();
    const b = app.scope();
    expect(a.make(tok)).toBe(a.make(tok));
    expect(a.make(tok)).not.toBe(b.make(tok));
  });
});
