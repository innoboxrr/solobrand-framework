/** T-IN-3, T-IN-5, T-IN-6 — what an attacker's JSON body can smuggle through the validator. */
import { describe, expect, it } from 'vitest';
import { createValidator } from '../targets.js';

const v = createValidator();
const rules = { title: 'required|string|max:120', party_size: 'required|integer|min:1' };

async function pass(input: unknown, r: Parameters<typeof v.validate>[1] = rules) {
  const res = await v.validate(input as Record<string, unknown>, r);
  if (!res.ok) throw new Error(`expected to pass: ${JSON.stringify(res.error)}`);
  return res.value.data;
}

describe('mass assignment (T-IN-3)', () => {
  it('fields without rules never reach the handler: user_id, id, is_admin, email_verified_at', async () => {
    const data = await pass({ title: 'x', party_size: 2, user_id: 99, id: 1, is_admin: true, email_verified_at: '2020-01-01', role: 'admin' });
    expect(Object.keys(data).sort()).toEqual(['party_size', 'title']);
  });

  it('a rule-less JSON body shape (array, string, null) has no fields', async () => {
    for (const body of [[{ user_id: 1 }], 'user_id=1', null, 42]) {
      const res = await v.validate(body as unknown as Record<string, unknown>, { user_id: 'sometimes|integer' });
      expect(res.ok && Object.keys(res.value.data)).toEqual([]);
    }
  });
});

describe('prototype pollution through the body (T-IN-5)', () => {
  const hostile = JSON.parse('{"title":"x","party_size":1,"__proto__":{"isAdmin":true,"user_id":7},"constructor":{"prototype":{"polluted":true}}}');

  it('does not pollute Object.prototype', async () => {
    await v.validate(hostile, rules);
    expect(({} as Record<string, unknown>)['isAdmin']).toBeUndefined();
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('validated data inherits nothing from the body', async () => {
    const data = await pass(hostile) as Record<string, unknown>;
    expect(data['isAdmin']).toBeUndefined();
    expect(data['user_id']).toBeUndefined();
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
  });

  it('an inherited key never satisfies `required`', async () => {
    const res = await v.validate(Object.create({ title: 'inherited', party_size: 1 }) as Record<string, unknown>, rules);
    expect(res.ok).toBe(false);
  });

  it('a rule named like a prototype key is safe', async () => {
    const data = await pass(JSON.parse('{"__proto__":"x","constructor":"y","toString":"z"}'), JSON.parse('{"__proto__":"required|string","constructor":"required|string","toString":"required|string"}') as Record<string, string>);
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
    expect(Object.getOwnPropertyNames(data).sort()).toEqual(['__proto__', 'constructor', 'toString']);
  });
});

describe('type confusion (T-IN-6)', () => {
  it.each([
    ['NoSQL-style operator object', { $gt: '' }],
    ['array for a scalar', ['a', 'b']],
    ['nested object', { toString: 'x' }],
    ['boolean', true],
  ])('string rule refuses %s', async (_w, value) => {
    const res = await v.validate({ title: value, party_size: 1 }, rules);
    expect(res.ok).toBe(false);
  });

  it.each(['1e3', '0x10', '1.0', ' 1', 'Infinity', 'NaN', '9007199254740993', '-0'])('integer refuses or normalizes %j', async (n) => {
    const res = await v.validate({ title: 'x', party_size: n }, rules);
    if (res.ok) {
      expect(Number.isSafeInteger(res.value.data['party_size'])).toBe(true);
      expect(Object.is(res.value.data['party_size'], -0)).toBe(false);
    }
  });

  it('money never accepts a float (no rounding exploits)', async () => {
    for (const m of [0.1, '19.99', 1e21, '1e2']) {
      const res = await v.validate({ total_cents: m }, { total_cents: 'required|money' });
      expect(res.ok, String(m)).toBe(false);
    }
  });

  it('url refuses javascript:, data: and file: (stored XSS through links)', async () => {
    for (const u of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', ' javascript:alert(1)']) {
      const res = await v.validate({ link: u }, { link: 'required|url' });
      expect(res.ok, u).toBe(false);
    }
  });

  it('in: compares exact strings (no case / whitespace / array tricks)', async () => {
    for (const role of ['Admin', 'admin ', ['user', 'admin'], { 0: 'user' }]) {
      const res = await v.validate({ role }, { role: 'required|in:user,editor' });
      expect(res.ok, JSON.stringify(role)).toBe(false);
    }
  });
});
