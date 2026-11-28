import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError, ConfigRepository, deepMerge, defineConfig } from './index.js';

const mail = defineConfig(
  'mail',
  z.object({ host: z.string().min(1), port: z.number().int().positive(), tls: z.boolean().default(true) }),
  (env) => ({ host: String(env['MAIL_HOST'] ?? 'localhost'), port: 25 }),
);

function caught(fn: () => unknown): AppError {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('did not throw');
}

describe('defineConfig', () => {
  it('accepts plain default values or a function of env', () => {
    const s = defineConfig('a', z.object({ x: z.number() }), { x: 1 });
    expect(s.defaults({})).toEqual({ x: 1 });
    expect(mail.defaults({ MAIL_HOST: 'smtp' })).toEqual({ host: 'smtp', port: 25 });
    expect(Object.isFrozen(s)).toBe(true);
  });

  it('rejects empty keys', () => {
    expect(caught(() => defineConfig('', z.object({}), {})).messageKey).toBe('errors.config.bad_key');
    expect(caught(() => defineConfig('a..b', z.object({}), {})).messageKey).toBe('errors.config.bad_key');
  });
});

describe('deepMerge', () => {
  it('merges plain objects and replaces arrays and scalars', () => {
    expect(deepMerge({ a: { b: 1, c: 2 }, l: [1, 2] }, { a: { c: 3 }, l: [9] })).toEqual({ a: { b: 1, c: 3 }, l: [9] });
    expect(deepMerge({ a: 1 }, undefined)).toEqual({ a: 1 });
  });
});

describe('ConfigRepository', () => {
  it('validates sections, merging raw values over defaults, applying schema defaults', () => {
    const c = new ConfigRepository({ mail: { port: 587 } }, { MAIL_HOST: 'smtp.x' });
    c.define(mail);
    c.validate();
    expect(c.section(mail)).toEqual({ host: 'smtp.x', port: 587, tls: true });
    expect(c.get('mail.port')).toBe(587);
    expect(c.get('mail.tls')).toBe(true);
    expect(c.get<{ host: string }>('mail').host).toBe('smtp.x');
  });

  it('a bad value fails validation with the full path', () => {
    const c = new ConfigRepository({ mail: { port: -1 } }, {});
    c.define(mail);
    const e = caught(() => c.validate());
    expect(e.code).toBe('internal');
    expect(e.messageKey).toBe('errors.config.invalid');
    expect(e.params?.['path']).toBe('mail.port');
    expect(e.message).toContain('mail.port');
    expect(Object.keys(e.errors ?? {})).toEqual(['mail.port']);
  });

  it('reports every invalid path in errors', () => {
    const c = new ConfigRepository({ mail: { host: '', port: 'x' } }, {});
    c.define(mail);
    const e = caught(() => c.validate());
    expect(Object.keys(e.errors ?? {}).sort()).toEqual(['mail.host', 'mail.port']);
  });

  it('get reads raw values without a section via dot paths', () => {
    const c = new ConfigRepository({ app: { name: 'Shop', nested: { deep: 0 } } }, {});
    expect(c.get('app.name')).toBe('Shop');
    expect(c.get('app.nested.deep')).toBe(0);
  });

  it('get of a missing path throws naming the path; has says false', () => {
    const c = new ConfigRepository({ app: { name: 'Shop' } }, {});
    expect(c.has('app.name')).toBe(true);
    expect(c.has('app.nope')).toBe(false);
    expect(c.has('app.name.length')).toBe(false);
    expect(c.has('nope')).toBe(false);
    const e = caught(() => c.get('app.nope'));
    expect(e.messageKey).toBe('errors.config.missing');
    expect(e.params).toEqual({ path: 'app.nope' });
  });

  it('has sees null and falsy values as set', () => {
    const c = new ConfigRepository({ a: { n: null, z: 0, f: false } }, {});
    expect(c.has('a.n')).toBe(true);
    expect(c.get('a.f')).toBe(false);
  });

  it('does not see through to Object.prototype', () => {
    const c = new ConfigRepository({}, {});
    expect(c.has('constructor')).toBe(false);
    expect(c.has('toString')).toBe(false);
  });

  it('validated values are frozen and the raw input is not shared', () => {
    const raw = { mail: { port: 26 } };
    const c = new ConfigRepository(raw, {});
    c.define(mail);
    c.validate();
    const v = c.section(mail);
    expect(Object.isFrozen(v)).toBe(true);
    raw.mail.port = 99;
    expect(c.get('mail.port')).toBe(26);
  });

  it('section() on an undefined section defines and validates it lazily', () => {
    const c = new ConfigRepository({}, {});
    expect(c.section(mail).port).toBe(25);
    const bad = new ConfigRepository({ mail: { port: 0 } }, {});
    expect(caught(() => bad.section(mail)).params?.['path']).toBe('mail.port');
  });

  it('a section defined after validate() is validated right away', () => {
    const c = new ConfigRepository({ mail: { port: 0 } }, {});
    c.validate();
    expect(caught(() => c.define(mail)).params?.['path']).toBe('mail.port');
  });

  it('supports dotted section keys', () => {
    const s = defineConfig('services.stripe', z.object({ key: z.string() }), { key: 'sk' });
    const c = new ConfigRepository({ services: { stripe: { key: 'live' }, other: 1 } }, {});
    c.define(s);
    c.validate();
    expect(c.get('services.stripe.key')).toBe('live');
    expect(c.get('services.other')).toBe(1);
  });

  it('defining the same section twice is fine; two schemas for one key is not', () => {
    const c = new ConfigRepository({}, {});
    c.define(mail);
    c.define(mail);
    const other = defineConfig('mail', z.object({}), {});
    expect(caught(() => c.define(other)).messageKey).toBe('errors.config.duplicate_section');
  });

  it('reports a whole-section type error at the section key', () => {
    const c = new ConfigRepository({ mail: 'nope' }, {});
    c.define(mail);
    expect(caught(() => c.validate()).params?.['path']).toBe('mail');
  });
});

describe('deepMerge on untrusted JSON (SEC-002)', () => {
  const hostile = () => JSON.parse('{"__proto__":{"isAdmin":true},"constructor":{"prototype":{"polluted":true}},"ok":1}') as unknown;

  it('drops __proto__/constructor/prototype at every depth and keeps a plain prototype', () => {
    const merged = deepMerge({ role: 'user' }, hostile()) as Record<string, unknown>;
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(merged['isAdmin']).toBeUndefined();
    expect(Object.keys(merged).sort()).toEqual(['ok', 'role']);
    const nested = deepMerge({ a: { b: 1 } }, { a: hostile() }) as { a: Record<string, unknown> };
    expect(Object.getPrototypeOf(nested.a)).toBe(Object.prototype);
    expect(nested.a['isAdmin']).toBeUndefined();
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('sanitizes the base too and never reads inherited base keys', () => {
    const base = JSON.parse('{"__proto__":{"x":1},"y":2}') as unknown;
    expect(deepMerge(base, undefined)).toEqual({ y: 2 });
    const inherited = Object.create({ secret: { a: 1 } }) as Record<string, unknown>;
    expect(deepMerge(inherited, { secret: { b: 2 } })).toEqual({ secret: { b: 2 } });
  });

  it('a hostile config value cannot reach a section through the prototype', () => {
    const flags = defineConfig('flags', z.object({ admin: z.boolean().default(false) }), {});
    const c = new ConfigRepository(JSON.parse('{"flags":{"__proto__":{"admin":true}}}') as Record<string, unknown>, {});
    expect(c.section(flags).admin).toBe(false);
  });

  it('section keys cannot name a prototype', () => {
    for (const key of ['__proto__', 'a.constructor', 'prototype.x']) {
      expect(caught(() => defineConfig(key, z.object({}), {})).messageKey).toBe('errors.config.bad_key');
    }
  });

  it('config error entries are message keys in the key?param=value format', () => {
    const c = new ConfigRepository({ mail: { port: -1 } }, {});
    c.define(mail);
    const entry = caught(() => c.validate()).errors?.['mail.port']?.[0] ?? '';
    expect(entry.startsWith('errors.config.invalid?path=mail.port&issue=')).toBe(true);
  });
});
