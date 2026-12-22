/** d1From (0.2.9): only a D1 comes out, never an R2 bucket or anything else under that name. */
import { describe, expect, it } from 'vitest';
import { d1From } from '../index.js';

describe('d1From', () => {
  it('returns the D1 under the binding, and null for an absent, an R2 or another value', () => {
    const d1 = { prepare: () => null, batch: async () => [], exec: async () => null };
    const r2 = { prepare: () => null, put: async () => null, get: async () => null };
    expect(d1From({ DB: d1 }, 'DB')).toBe(d1);
    expect(d1From({ DB: d1 }, 'OTHER')).toBeNull();
    expect(d1From({ FILES: r2 }, 'FILES')).toBeNull();
    expect(d1From({ DB: 'x' }, 'DB')).toBeNull();
    expect(d1From(Object.create({ DB: d1 }) as Record<string, unknown>, 'DB')).toBeNull();
  });
});
