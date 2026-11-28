import { describe, expect, it } from 'vitest';
import { assertKey, decodeKeyPath, encodeKeyPath, normalizeKey, normalizePrefix, userKey, userPrefix, MAX_KEY_LENGTH } from './index.js';

const refused = (k: unknown) => {
  const r = normalizeKey(k);
  return !r.ok && r.error.code === 'validation_failed' && r.error.messageKey === 'storage.errors.invalid_key';
};

describe('normalizeKey (T-ST-1)', () => {
  it('accepts ordinary paths', () => {
    expect(normalizeKey('users/1/avatar.png')).toEqual({ ok: true, value: 'users/1/avatar.png' });
    expect(normalizeKey('a')).toEqual({ ok: true, value: 'a' });
    expect(normalizeKey('docs/año 2026/informe final.pdf').ok).toBe(true);
  });

  it.each([
    '../users/2/x',
    'users/1/../2/x',
    'users/1/..',
    './x',
    'users/./x',
    '/etc/passwd',
    '//evil',
    'users//x',
    'users/1/',
    'users\\..\\2',
    '..\\x',
    '%2e%2e/x',
    'users/%2e%2e/2',
    'a%2fb',
    'a\u0000b',
    'a\nb',
    'a\rb',
    'a\tb',
    'a\u007fb',
    'a\u0085b',
    'a b',
    '﻿a',
    ' /x',
    'a/ /b',
    '',
    'x'.repeat(MAX_KEY_LENGTH + 1),
  ])('refuses %j', (k) => {
    expect(refused(k)).toBe(true);
  });

  it('refuses non-strings', () => {
    expect(refused(undefined)).toBe(true);
    expect(refused(42)).toBe(true);
    expect(refused(['a'])).toBe(true);
  });

  it('NFC-normalizes so two spellings are one key', () => {
    const decomposed = 'café.txt';
    expect(normalizeKey(decomposed)).toEqual({ ok: true, value: 'café.txt' });
  });

  it('carries the field error for the response', () => {
    const r = normalizeKey('../x');
    expect(!r.ok && r.error.errors).toEqual({ key: ['storage.errors.invalid_key'] });
    expect(() => assertKey('../x')).toThrow(expect.objectContaining({ code: 'validation_failed' }));
  });
});

describe('normalizePrefix (T-ST-4)', () => {
  it('refuses the empty prefix that would list every user', () => {
    const r = normalizePrefix('');
    expect(!r.ok && r.error.messageKey).toBe('storage.errors.invalid_prefix');
    expect(normalizePrefix('/').ok).toBe(false);
    expect(normalizePrefix('users/../').ok).toBe(false);
  });
  it('accepts a scoped prefix ending in /', () => {
    expect(normalizePrefix('users/1/')).toEqual({ ok: true, value: 'users/1/' });
    expect(normalizePrefix('users//').ok).toBe(false);
  });
  it('AUD-08: refuses a prefix without the trailing / (users/1 would match users/10/…)', () => {
    for (const p of ['users/1', 'users', 'users/1/a.txt']) expect(normalizePrefix(p).ok).toBe(false);
  });
});

describe('userKey / userPrefix', () => {
  it('namespaces per user', () => {
    expect(userKey(7, 'avatar.png')).toBe('users/7/avatar.png');
    expect(userKey('u_7-x', 'docs/a.pdf')).toBe('users/u_7-x/docs/a.pdf');
    expect(userPrefix(7)).toBe('users/7/');
  });
  it('cannot escape the user folder', () => {
    for (const name of ['../2/x', '/etc', '..', 'a/../../b', '%2e%2e/x', '']) {
      expect(() => userKey(1, name)).toThrow(expect.objectContaining({ code: 'validation_failed' }));
    }
  });
  it('refuses bad user ids', () => {
    for (const id of [0, -1, 1.5, Number.NaN, '', '../1', 'a/b', '1 2', 'x'.repeat(65)]) {
      expect(() => userPrefix(id)).toThrow(expect.objectContaining({ code: 'validation_failed' }));
    }
  });
});

describe('encodeKeyPath / decodeKeyPath', () => {
  it('round-trips', () => {
    const key = 'users/1/año #1?.txt';
    const path = encodeKeyPath(key);
    expect(path).toBe('users/1/a%C3%B1o%20%231%3F.txt');
    expect(decodeKeyPath(path)).toEqual({ ok: true, value: key });
  });
  it('a decoded path is validated: %2e%2e and %2f never become traversal', () => {
    expect(decodeKeyPath('users/1/%2e%2e/2/x').ok).toBe(false);
    expect(decodeKeyPath('users%2F..%2F2').ok).toBe(false);
    expect(decodeKeyPath('%252e%252e/x').ok).toBe(false); // double-encoded: decodes to "%2e%2e", refused for the %
    expect(decodeKeyPath('bad%E0%A4%A').ok).toBe(false); // malformed escape
  });
});
