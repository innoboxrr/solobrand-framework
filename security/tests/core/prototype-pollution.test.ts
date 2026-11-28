/** T-IN-5, T-SE-4 — prototype pollution in core helpers and config. */
import { afterEach, describe, expect, it } from 'vitest';
import { deepMerge } from '../targets.js';

const hostile = () => JSON.parse('{"__proto__":{"isAdmin":true},"constructor":{"prototype":{"polluted":true}}}') as unknown;

afterEach(() => {
  delete (Object.prototype as Record<string, unknown>)['isAdmin'];
  delete (Object.prototype as Record<string, unknown>)['polluted'];
});

describe('deepMerge (core, exported)', () => {
  it('never pollutes the global Object.prototype', () => {
    deepMerge({}, hostile());
    deepMerge({ a: {} }, { a: hostile() });
    expect(({} as Record<string, unknown>)['isAdmin']).toBeUndefined();
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  // SEC-002 (fixed): deepMerge drops __proto__/constructor/prototype keys and writes with
  // defineProperty, so the merged object's prototype can never become attacker data.
  it('SEC-002: the merged object does not inherit attacker keys through __proto__', () => {
    const merged = deepMerge({ role: 'user' }, hostile()) as Record<string, unknown>;
    expect(merged['isAdmin']).toBeUndefined();
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
  });
});
