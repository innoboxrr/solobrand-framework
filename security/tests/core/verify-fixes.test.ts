/** Red-team verification of SEC-002, SEC-003 (core), SEC-014 (parseSpec) — and SEC-015 (logger, new). */
import { afterEach, describe, expect, it } from 'vitest';
import { parseSpec } from '@solobrand/generator';
import { createLogger, deepMerge } from '../targets.js';

afterEach(() => {
  for (const k of ['isAdmin', 'polluted']) delete (Object.prototype as Record<string, unknown>)[k];
});

describe('SEC-002 verify: deepMerge', () => {
  it.each([
    '{"__proto__":{"isAdmin":true}}',
    '{"constructor":{"prototype":{"isAdmin":true}}}',
    '{"a":{"__proto__":{"isAdmin":true}}}',
    '{"a":[{"__proto__":{"isAdmin":true}}]}',
  ])('%s inherits nothing and pollutes nothing', (json) => {
    const merged = deepMerge({ a: { b: 1 } }, JSON.parse(json)) as Record<string, Record<string, unknown>>;
    expect(merged['isAdmin']).toBeUndefined();
    expect(merged['a']?.['isAdmin']).toBeUndefined();
    expect(({} as Record<string, unknown>)['isAdmin']).toBeUndefined();
  });

  it('a hostile BASE (not just override) is not copied through either', () => {
    const merged = deepMerge(JSON.parse('{"__proto__":{"isAdmin":true}}'), { x: 1 }) as Record<string, unknown>;
    expect(merged['isAdmin']).toBeUndefined();
  });
});

describe('SEC-003 verify: logger redaction', () => {
  const SECRET = 'S3cr3t-V4lue-zz';
  const line = (ctx: Record<string, unknown>, message = 'm') => {
    const out: string[] = [];
    createLogger({ sink: (_l, l) => out.push(l) }).info(message, ctx);
    return out[0] ?? '';
  };

  it.each([
    ['Password', { Password: SECRET }],
    ['nested 3 deep', { a: { b: { password: SECRET } } }],
    ['in an array', { users: [{ api_key: SECRET }] }],
    ['accessToken', { accessToken: SECRET }],
    ['x-auth-token', { headers: { 'x-auth-token': SECRET } }],
    ['client_secret', { client_secret: SECRET }],
    ['Bearer inside a string', { note: `called with Bearer ${SECRET}` }],
    ['Bearer inside an Error message', { error: new Error(`401 for Bearer ${SECRET}`) }],
  ])('%s is redacted', (_w, ctx) => {
    expect(line(ctx)).not.toContain(SECRET);
  });

  it('a Bearer credential in the MESSAGE itself is redacted', () => {
    expect(line({}, `token rejected: Bearer ${SECRET}`)).not.toContain(SECRET);
  });

  // SEC-015: the key pattern is anchored `^password.*`, so the framework's OWN field names
  // `current_password` (ChangePasswordRequest), `new_password`, `old_password`, and common
  // spellings (`passwd`, `pwd`, es `contraseña` / `clave`) are written in clear; so is a session
  // cookie or a `?token=` link inside any string.
  it.fails.each([
    ['current_password (the framework’s own field)', { input: { current_password: SECRET } }],
    ['new_password', { new_password: SECRET }],
    ['passwd', { passwd: SECRET }],
    ['contraseña (es)', { contraseña: SECRET }],
    ['a reset link ?token= in a string', { url: `https://app.test/auth/reset-password?token=${SECRET}` }],
    ['a session cookie in a string', { raw: `Cookie: __Host-sb_session=${SECRET}` }],
  ])('SEC-015: %s is redacted', (_w, ctx) => {
    expect(line(ctx)).not.toContain(SECRET);
  });
});

describe('SEC-014 verify: parseSpec never throws', () => {
  it.each(['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty', 'valueOf'])('top-level and nested %s → Result', (k) => {
    for (const json of [
      `{"app":"demo","${k}":{"x":1},"models":{"Nota":{"fields":{"a":"string"}}}}`,
      `{"app":"demo","models":{"Nota":{"${k}":1,"fields":{"a":"string"}}}}`,
      `{"app":"demo","models":{"Nota":{"fields":{"a":"string"},"policy":{"${k}":1}}}}`,
    ]) {
      expect(() => parseSpec(JSON.parse(json))).not.toThrow();
    }
  });

  it.each(['', '{', 'null', '[]', '42', '"x"', '{"app":1}', `{"app":"demo","models":${'{"A":'.repeat(500)}1${'}'.repeat(500)}}`])(
    'malformed or deep input %# is a Result, never a throw',
    (text) => {
      expect(() => parseSpec(text)).not.toThrow();
      expect(parseSpec(text).ok).toBe(false);
    },
  );
});
