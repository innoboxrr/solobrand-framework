import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTranslator, type AppErrorShape, type Result } from '@solobrand/core';
import {
  createValidator,
  validationTokens,
  en,
  es,
  exists,
  formatMessageKey,
  messages,
  parseMessageKey,
  parseRule,
  translateErrors,
  unique,
  type Rule,
  type RuleSet,
  type Validated,
} from './index.js';

const v = createValidator();

async function pass(input: Record<string, unknown>, rules: RuleSet, ctx = {}): Promise<Record<string, unknown>> {
  const r = await v.validate(input, rules, ctx);
  if (!r.ok) throw new Error(`expected pass, got ${JSON.stringify(r.error.errors)}`);
  return { ...r.value.data };
}

async function errorsOf(
  input: unknown,
  rules: RuleSet,
  ctx = {},
): Promise<Readonly<Record<string, readonly string[]>>> {
  const r: Result<Validated, AppErrorShape> = await v.validate(input as Record<string, unknown>, rules, ctx);
  if (r.ok) throw new Error(`expected failure, got ${JSON.stringify(r.value.data)}`);
  expect(r.error.code).toBe('validation_failed');
  expect(r.error.status).toBe(422);
  expect(r.error.messageKey).toBe('validation.failed');
  return r.error.errors ?? {};
}

const fails = async (input: Record<string, unknown>, rules: RuleSet): Promise<string | undefined> => {
  const e = await errorsOf(input, rules);
  return e[Object.keys(rules)[0] ?? '']?.[0];
};

describe('parsing', () => {
  it('parses names and args', () => {
    expect(parseRule('max:255')).toEqual({ name: 'max', args: ['255'] });
    expect(parseRule('in:a, b,c')).toEqual({ name: 'in', args: ['a', 'b', 'c'] });
    expect(parseRule('required')).toEqual({ name: 'required', args: [] });
    expect(parseRule('regex:/^a,b$/')).toEqual({ name: 'regex', args: ['/^a,b$/'] });
  });

  it('accepts pipe strings and arrays mixing strings and Rule objects', async () => {
    const rule: Rule = { name: 'even', validate: (x) => (Number(x) % 2 === 0 ? { ok: true } : { ok: false, messageKey: 'x.even' }) };
    expect(await pass({ a: 'x@y.co', b: '4' }, { a: 'required|email|max:255', b: ['required', 'integer', rule] })).toEqual({ a: 'x@y.co', b: 4 });
    expect(await fails({ b: '3' }, { b: ['integer', rule] })).toBe('x.even');
  });

  it('in an array, a string is one rule, so a regex may contain |', async () => {
    expect(await pass({ a: 'cat' }, { a: ['required', 'regex:/^(cat|dog)$/'] })).toEqual({ a: 'cat' });
    expect(await fails({ a: 'cow' }, { a: ['regex:/^(cat|dog)$/'] })).toBe('validation.regex');
  });

  it('throws an internal AppError for unknown rules and bad arguments', async () => {
    await expect(v.validate({ a: 1 }, { a: 'nope' })).rejects.toMatchObject({ code: 'internal', messageKey: 'validation.unknown_rule' });
    await expect(v.validate({ a: 1 }, { a: 'max:abc' })).rejects.toMatchObject({ code: 'internal', messageKey: 'validation.bad_rule' });
    await expect(v.validate({ a: 1 }, { a: 'between:5,1' })).rejects.toMatchObject({ code: 'internal' });
    await expect(v.validate({ a: 1 }, { a: 'in' })).rejects.toMatchObject({ code: 'internal' });
    await expect(v.validate({ a: 1 }, { a: 'regex:/(/' })).rejects.toMatchObject({ code: 'internal' });
    await expect(v.validate({ a: 1 }, { a: 'regex:/a/g' })).rejects.toMatchObject({ code: 'internal' });
    await expect(v.validate({ a: 1 }, { a: 'same' })).rejects.toMatchObject({ code: 'internal' });
    await expect(v.validate({ a: 1 }, { a: 'starts_with:' })).rejects.toMatchObject({ code: 'internal' });
  });
});

describe('presence', () => {
  it('required fails on missing, undefined, null, blank strings and empty arrays', async () => {
    for (const value of [undefined, null, '', '   ', []]) {
      expect(await fails({ a: value }, { a: 'required' })).toBe('validation.required');
    }
    expect(await fails({}, { a: 'required|string' })).toBe('validation.required');
    expect(await pass({ a: 0 }, { a: 'required' })).toEqual({ a: 0 });
    expect(await pass({ a: false }, { a: 'required' })).toEqual({ a: false });
  });

  it('an optional missing field is skipped and absent from data', async () => {
    expect(await pass({}, { a: 'string|max:3' })).toEqual({});
    expect(await pass({ a: undefined }, { a: 'integer' })).toEqual({});
  });

  it('nullable lets null (and blank strings, as null) through and skips other rules', async () => {
    expect(await pass({ a: null }, { a: 'nullable|email' })).toEqual({ a: null });
    expect(await pass({ a: '  ' }, { a: 'nullable|integer' })).toEqual({ a: null });
    expect(await pass({ a: '5' }, { a: 'nullable|integer' })).toEqual({ a: 5 });
    expect(await fails({ a: null }, { a: 'required|nullable' })).toBe('validation.required');
  });

  it('without nullable, null and blank strings run the rules', async () => {
    expect(await fails({ a: null }, { a: 'string' })).toBe('validation.string');
    expect(await fails({ a: '' }, { a: 'email' })).toBe('validation.email');
    expect(await pass({ a: '' }, { a: 'string' })).toEqual({ a: '' });
  });

  it('sometimes: absent → no error even if required; present → full rules', async () => {
    expect(await pass({}, { a: 'sometimes|required|email' })).toEqual({});
    expect(await fails({ a: '' }, { a: 'sometimes|required|email' })).toBe('validation.required');
    expect(await fails({ a: 'x' }, { a: 'sometimes|required|email' })).toBe('validation.email');
  });

  it('presence flags count wherever they appear in the list', async () => {
    expect(await pass({ a: null }, { a: 'email|nullable' })).toEqual({ a: null });
    expect(await fails({}, { a: 'string|required' })).toBe('validation.required');
  });

  it('honours presence on custom Rule objects', async () => {
    const mustHave: Rule = { name: 'must', presence: 'required', validate: () => ({ ok: true }) };
    expect(await fails({}, { a: [mustHave] })).toBe('validation.required');
  });

  it('stops at the first failing rule of a field and reports every failing field', async () => {
    const e = await errorsOf({ a: 'x', b: 'y' }, { a: 'integer|min:5', b: 'email', c: 'required' });
    expect(e).toEqual({ a: ['validation.integer'], b: ['validation.email'], c: ['validation.required'] });
  });
});

describe('casts', () => {
  it('integer', async () => {
    expect(await pass({ a: '42', b: -3, c: '-7', d: '007' }, { a: 'integer', b: 'integer', c: 'integer', d: 'integer' })).toEqual({ a: 42, b: -3, c: -7, d: 7 });
    for (const bad of ['4.2', 4.2, '', ' 4', '4 ', '1e3', 'abc', true, null, [], {}, '99999999999999999', Number.MAX_SAFE_INTEGER + 2, NaN, Infinity]) {
      expect(await fails({ a: bad }, { a: 'integer' })).toBe('validation.integer');
    }
  });

  it('numeric', async () => {
    expect(await pass({ a: '4.5', b: '-1e3', c: 2, d: '.5' }, { a: 'numeric', b: 'numeric', c: 'numeric', d: 'numeric' })).toEqual({ a: 4.5, b: -1000, c: 2, d: 0.5 });
    for (const bad of ['', 'x', '1,5', 'NaN', 'Infinity', '1e99999', NaN, Infinity, true, {}, '0x10']) {
      expect(await fails({ a: bad }, { a: 'numeric' })).toBe('validation.numeric');
    }
  });

  it('boolean', async () => {
    const cases: [unknown, boolean][] = [[true, true], [false, false], [1, true], [0, false], ['1', true], ['0', false], ['true', true], ['false', false]];
    for (const [input, out] of cases) expect(await pass({ a: input }, { a: 'boolean' })).toEqual({ a: out });
    for (const bad of ['yes', 2, 'TRUE ', null, [], {}]) expect(await fails({ a: bad }, { a: 'boolean' })).toBe('validation.boolean');
  });

  it('money is integer minor units', async () => {
    expect(await pass({ a: '1050', b: 0, c: -200 }, { a: 'money', b: 'money', c: 'money' })).toEqual({ a: 1050, b: 0, c: -200 });
    for (const bad of ['10.50', 10.5, 'abc', '1e3', null]) expect(await fails({ a: bad }, { a: 'money' })).toBe('validation.money');
    expect(await fails({ a: '-1' }, { a: 'money|min:0' })).toBe('validation.min.numeric?min=0');
  });
});

describe('types and formats', () => {
  it('string / array / json', async () => {
    expect(await fails({ a: 5 }, { a: 'string' })).toBe('validation.string');
    expect(await fails({ a: { x: 1 } }, { a: 'string' })).toBe('validation.string');
    expect(await pass({ a: [1, 2] }, { a: 'array' })).toEqual({ a: [1, 2] });
    expect(await fails({ a: { 0: 1 } }, { a: 'array' })).toBe('validation.array');
    expect(await pass({ a: '{"x":1}' }, { a: 'json' })).toEqual({ a: '{"x":1}' });
    expect(await fails({ a: '{x:1}' }, { a: 'json' })).toBe('validation.json');
    expect(await fails({ a: { x: 1 } }, { a: 'json' })).toBe('validation.json');
  });

  it('email', async () => {
    for (const ok of ['a@b.co', 'first.last+tag@sub.example.com', "o'brien@x.io"]) expect(await pass({ a: ok }, { a: 'email' })).toEqual({ a: ok });
    for (const bad of ['a', 'a@', '@b.co', 'a@b', 'a b@c.co', 'a@b..co', '.a@b.co', 'a.@b.co', 'a..b@c.co', 'a@-b.co', `${'x'.repeat(65)}@b.co`, `a@${'b'.repeat(250)}.co`, 5, null]) {
      expect(await fails({ a: bad }, { a: 'email' })).toBe('validation.email');
    }
  });

  it('url only allows http(s)', async () => {
    expect(await pass({ a: 'https://example.com/x?y=1' }, { a: 'url' })).toEqual({ a: 'https://example.com/x?y=1' });
    for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://x.com', 'example.com', 'http://', 'https://exa mple.com', `https://x.com/${'a'.repeat(3000)}`, 1]) {
      expect(await fails({ a: bad }, { a: 'url' })).toBe('validation.url');
    }
  });

  it('uuid / phone_e164', async () => {
    expect(await pass({ a: '123e4567-e89b-12d3-a456-426614174000' }, { a: 'uuid' })).toBeTruthy();
    for (const bad of ['123e4567e89b12d3a456426614174000', 'zzze4567-e89b-12d3-a456-426614174000', '']) expect(await fails({ a: bad }, { a: 'uuid' })).toBe('validation.uuid');
    expect(await pass({ a: '+5215512345678' }, { a: 'phone_e164' })).toBeTruthy();
    for (const bad of ['5512345678', '+0123', '+1', '+1234567890123456', '+52 55 1234', 5215512345678]) expect(await fails({ a: bad }, { a: 'phone_e164' })).toBe('validation.phone_e164');
  });

  it('date and datetime are strict calendar values', async () => {
    for (const ok of ['2024-02-29', '1999-12-31']) expect(await pass({ a: ok }, { a: 'date' })).toEqual({ a: ok });
    for (const bad of ['2023-02-29', '2024-13-01', '2024-00-10', '2024-1-1', '2024-01-32', 'tomorrow', '2024-01-01T00:00']) expect(await fails({ a: bad }, { a: 'date' })).toBe('validation.date');
    for (const ok of ['2024-01-01T10:20', '2024-01-01T10:20:30Z', '2024-01-01 10:20:30.123+05:30', '2024-01-01T23:59:59-0600']) expect(await pass({ a: ok }, { a: 'datetime' })).toEqual({ a: ok });
    for (const bad of ['2024-01-01', '2024-01-01T24:00', '2024-01-01T10:60', '2024-02-30T10:00', '2024-01-01T10:00+25:00', 'now']) expect(await fails({ a: bad }, { a: 'datetime' })).toBe('validation.datetime');
  });

  it('alpha / alpha_num / alpha_dash (unicode letters)', async () => {
    expect(await pass({ a: 'Ñandú', b: 'abc123', c: 'a-b_c1' }, { a: 'alpha', b: 'alpha_num', c: 'alpha_dash' })).toBeTruthy();
    expect(await fails({ a: 'ab1' }, { a: 'alpha' })).toBe('validation.alpha');
    expect(await fails({ a: 'a b' }, { a: 'alpha_num' })).toBe('validation.alpha_num');
    expect(await fails({ a: 'a.b' }, { a: 'alpha_dash' })).toBe('validation.alpha_dash');
    expect(await fails({ a: '' }, { a: 'alpha' })).toBe('validation.alpha');
  });

  it('starts_with / ends_with', async () => {
    expect(await pass({ a: 'sk_live_1' }, { a: 'starts_with:pk_,sk_' })).toBeTruthy();
    expect(await fails({ a: 'xx' }, { a: 'starts_with:pk_,sk_' })).toBe('validation.starts_with?values=pk_%2C%20sk_');
    expect(await pass({ a: 'photo.png' }, { a: 'ends_with:.png,.jpg' })).toBeTruthy();
    expect(await fails({ a: 'photo.gif' }, { a: 'ends_with:.png' })).toBe('validation.ends_with?values=.png');
  });
});

describe('min / max / between', () => {
  it('measures string length in code points', async () => {
    expect(await pass({ a: 'abc' }, { a: 'string|min:3|max:3' })).toBeTruthy();
    expect(await fails({ a: 'ab' }, { a: 'string|min:3' })).toBe('validation.min.string?min=3');
    expect(await fails({ a: 'abcd' }, { a: 'max:3' })).toBe('validation.max.string?max=3');
    expect(await pass({ a: '😀😀😀' }, { a: 'max:3' })).toBeTruthy();
    expect(await fails({ a: '😀😀😀😀' }, { a: 'max:3' })).toBe('validation.max.string?max=3');
  });

  it('compares values for numeric fields, whatever the rule order', async () => {
    expect(await fails({ a: '10' }, { a: 'integer|max:5' })).toBe('validation.max.numeric?max=5');
    expect(await fails({ a: '10' }, { a: 'max:5|integer' })).toBe('validation.max.numeric?max=5');
    expect(await pass({ a: '3' }, { a: 'numeric|between:1,5' })).toEqual({ a: 3 });
    expect(await fails({ a: 7 }, { a: 'between:1,5' })).toBe('validation.between.numeric?min=1&max=5');
    expect(await fails({ a: 'x' }, { a: 'max:5|integer' })).toBe('validation.max.numeric?max=5');
  });

  it('counts array items', async () => {
    expect(await fails({ a: [1, 2, 3] }, { a: 'array|max:2' })).toBe('validation.max.array?max=2');
    expect(await fails({ a: [] }, { a: 'array|min:1' })).toBe('validation.min.array?min=1');
  });

  it('fails on unmeasurable values', async () => {
    expect(await fails({ a: { length: 1 } }, { a: 'max:5' })).toBe('validation.max.string?max=5');
    expect(await fails({ a: true }, { a: 'min:0' })).toBe('validation.min.string?min=0');
  });
});

describe('in / not_in / regex', () => {
  it('in and not_in compare as text, arrays element-wise', async () => {
    expect(await pass({ a: 'b' }, { a: 'in:a,b' })).toBeTruthy();
    expect(await pass({ a: '2' }, { a: 'integer|in:1,2' })).toEqual({ a: 2 });
    expect(await fails({ a: 'c' }, { a: 'in:a,b' })).toBe('validation.in');
    expect(await fails({ a: { toString: () => 'a' } }, { a: 'in:a,b' })).toBe('validation.in');
    expect(await pass({ a: ['a', 'b'] }, { a: 'array|in:a,b' })).toBeTruthy();
    expect(await fails({ a: ['a', 'z'] }, { a: 'array|in:a,b' })).toBe('validation.in');
    expect(await fails({ a: 'admin' }, { a: 'not_in:admin,root' })).toBe('validation.not_in');
    expect(await pass({ a: 'user' }, { a: 'not_in:admin,root' })).toBeTruthy();
  });

  it('regex with and without delimiters', async () => {
    expect(await pass({ a: 'ABC' }, { a: 'regex:/^[a-z]+$/i' })).toBeTruthy();
    expect(await pass({ a: 'abc' }, { a: 'regex:^[a-z]+$' })).toBeTruthy();
    expect(await fails({ a: 'ABC' }, { a: 'regex:/^[a-z]+$/' })).toBe('validation.regex');
    expect(await fails({ a: ['abc'] }, { a: 'regex:/^[a-z]+$/' })).toBe('validation.regex');
  });
});

describe('confirmed / same / different', () => {
  it('confirmed needs a matching <field>_confirmation', async () => {
    expect(await pass({ password: 'secret12', password_confirmation: 'secret12' }, { password: 'required|confirmed' })).toEqual({ password: 'secret12' });
    expect(await fails({ password: 'secret12', password_confirmation: 'other' }, { password: 'confirmed' })).toBe('validation.confirmed');
    expect(await fails({ password: 'secret12' }, { password: 'confirmed' })).toBe('validation.confirmed');
  });

  it('same and different compare raw input', async () => {
    expect(await pass({ a: 'x', b: 'x' }, { a: 'same:b' })).toBeTruthy();
    expect(await fails({ a: 'x', b: 'y' }, { a: 'same:b' })).toBe('validation.same?other=b');
    expect(await fails({ a: 'x' }, { a: 'same:b' })).toBe('validation.same?other=b');
    expect(await pass({ a: 'x', b: 'y' }, { a: 'different:b' })).toBeTruthy();
    expect(await fails({ a: 'x', b: 'x' }, { a: 'different:b' })).toBe('validation.different?other=b');
    expect(await fails({ a: 'x' }, { a: 'different:b' })).toBe('validation.different?other=b');
  });

  it('uses ctx.data when given', async () => {
    expect(await pass({ a: 'x' }, { a: 'same:b' }, { data: { a: 'x', b: 'x' } })).toEqual({ a: 'x' });
  });
});

describe('unique / exists', () => {
  type Call = { sql: string; params: readonly unknown[] };
  const fakeDb = (count: number): { calls: Call[]; lookup: (sql: string, params: readonly unknown[]) => Promise<number> } => {
    const calls: Call[] = [];
    return { calls, lookup: async (sql, params) => (calls.push({ sql, params }), count) };
  };

  it('unique runs parameterized SQL and passes on 0 rows', async () => {
    const db = fakeDb(0);
    expect(await pass({ email: "x'; DROP TABLE users;--@a.co" }, { email: 'unique:users,email' }, { lookup: db.lookup })).toBeTruthy();
    expect(db.calls).toEqual([{ sql: 'SELECT COUNT(*) FROM "users" WHERE "email" = ?', params: ["x'; DROP TABLE users;--@a.co"] }]);
    const taken = fakeDb(1);
    expect((await errorsOf({ email: 'a@b.co' }, { email: 'unique:users,email' }, { lookup: taken.lookup })).email).toEqual(['validation.unique']);
  });

  it('unique can ignore a row id (updates)', async () => {
    const db = fakeDb(0);
    await pass({ email: 'a@b.co' }, { email: 'unique:users,email,7' }, { lookup: db.lookup });
    expect(db.calls[0]).toEqual({ sql: 'SELECT COUNT(*) FROM "users" WHERE "email" = ? AND "id" <> ?', params: ['a@b.co', '7'] });
    const db2 = fakeDb(0);
    await pass({ email: 'a@b.co' }, { email: ['required', unique('users', 'email', { ignore: 9, idColumn: 'user_id' })] }, { lookup: db2.lookup });
    expect(db2.calls[0]).toEqual({ sql: 'SELECT COUNT(*) FROM "users" WHERE "email" = ? AND "user_id" <> ?', params: ['a@b.co', 9] });
  });

  it('exists checks every value of an array', async () => {
    const db = fakeDb(2);
    expect(await pass({ ids: [1, 2, 2] }, { ids: ['array', exists('tags', 'id')] }, { lookup: db.lookup })).toBeTruthy();
    expect(db.calls[0]).toEqual({ sql: 'SELECT COUNT(DISTINCT "id") FROM "tags" WHERE "id" IN (?, ?)', params: [1, 2] });
    const missing = fakeDb(1);
    expect((await errorsOf({ ids: [1, 2] }, { ids: 'array|exists:tags,id' }, { lookup: missing.lookup })).ids).toEqual(['validation.exists']);
    expect((await errorsOf({ id: 5 }, { id: 'exists:tags,id' }, { lookup: fakeDb(0).lookup })).id).toEqual(['validation.exists']);
  });

  it('SEC-001: duplicate rows of one value never cover a missing one', async () => {
    // A lookup that answers like SQLite on posts(user_id) with rows [1, 1]: COUNT(*) would be 2.
    const rows = [1, 1];
    const calls: string[] = [];
    const lookup = async (sql: string, params: readonly unknown[]): Promise<number> => {
      calls.push(sql);
      const hits = rows.filter((r) => params.includes(r));
      return sql.includes('COUNT(DISTINCT') ? new Set(hits).size : hits.length;
    };
    expect((await errorsOf({ owners: [1, 999] }, { owners: ['array', exists('posts', 'user_id')] }, { lookup })).owners).toEqual(['validation.exists']);
    expect(calls[0]).toContain('COUNT(DISTINCT "user_id")');
    expect(await pass({ owners: [1, 1] }, { owners: ['array', exists('posts', 'user_id')] }, { lookup })).toEqual({ owners: [1, 1] });
    expect((await errorsOf({ owners: [1] }, { owners: ['array', exists('posts', 'user_id')] }, { lookup: async () => 3 })).owners).toEqual(['validation.exists']);
  });

  it('rejects non-scalar values without querying', async () => {
    const db = fakeDb(0);
    expect((await errorsOf({ e: { $ne: 1 } }, { e: 'unique:users,email' }, { lookup: db.lookup })).e).toEqual(['validation.unique']);
    expect((await errorsOf({ e: [{}] }, { e: 'exists:users,email' }, { lookup: db.lookup })).e).toEqual(['validation.exists']);
    expect(db.calls).toHaveLength(0);
  });

  it('never lets a table or column name inject SQL', () => {
    const hostile = ['users; DROP TABLE users', 'users"--', 'a b', '1users', '', 'users.email', '"users"', 'x'.repeat(65), 'users)--'];
    for (const name of hostile) {
      expect(() => unique(name, 'email')).toThrow();
      expect(() => unique('users', name)).toThrow();
      expect(() => exists(name, 'id')).toThrow();
      expect(() => exists('tags', name)).toThrow();
    }
    expect(() => unique('users', 'email', { ignore: 1, idColumn: 'id; --' })).toThrow();
  });

  it('pipe-string identifiers are checked too', async () => {
    await expect(v.validate({ a: 'x' }, { a: 'unique:users;DROP TABLE x,email' }, { lookup: fakeDb(0).lookup })).rejects.toMatchObject({ code: 'internal' });
    await expect(v.validate({ a: 'x' }, { a: 'exists:tags' }, { lookup: fakeDb(0).lookup })).rejects.toMatchObject({ code: 'internal' });
  });

  it('throws when no lookup is configured', async () => {
    await expect(v.validate({ a: 'x' }, { a: 'unique:users,email' })).rejects.toMatchObject({ code: 'internal', messageKey: 'validation.lookup_unavailable' });
  });

  it('does not query when an earlier rule fails', async () => {
    const db = fakeDb(0);
    await errorsOf({ email: 'nope' }, { email: 'email|unique:users,email' }, { lookup: db.lookup });
    expect(db.calls).toHaveLength(0);
  });
});

describe('validationTokens', () => {
  it('exposes one stable Token<Validator> for the container', () => {
    expect(typeof validationTokens.validator).toBe('symbol');
    expect(validationTokens.validator.description).toBe('validation.validator');
    expect(Object.isFrozen(validationTokens)).toBe(true);
  });
});

describe('extend', () => {
  it('registers a named rule with args, sync or async', async () => {
    const val = createValidator();
    val.extend('slug', () => ({ name: 'slug', validate: (x) => (typeof x === 'string' && /^[a-z0-9-]+$/.test(x) ? { ok: true } : { ok: false, messageKey: 'app.slug' }) }));
    val.extend('divisible_by', (args) => ({
      name: 'divisible_by',
      validate: async (x) => (Number(x) % Number(args[0]) === 0 ? { ok: true, value: Number(x) } : { ok: false, messageKey: 'app.div', params: { n: Number(args[0]) } }),
    }));
    const r = await val.validate({ s: 'my-post', n: '9' }, { s: 'required|slug', n: 'divisible_by:3' });
    expect(r.ok && r.value.data).toEqual({ s: 'my-post', n: 9 });
    const bad = await val.validate({ s: 'My Post', n: '10' }, { s: 'slug', n: 'divisible_by:3' });
    expect(!bad.ok && bad.error.errors).toEqual({ s: ['app.slug'], n: ['app.div?n=3'] });
  });

  it('extensions are per validator', async () => {
    const a = createValidator();
    a.extend('foo', () => ({ name: 'foo', validate: () => ({ ok: true }) }));
    await expect(createValidator().validate({ x: 1 }, { x: 'foo' })).rejects.toMatchObject({ code: 'internal' });
  });

  it('refuses to override built-ins and odd names', () => {
    const val = createValidator();
    const r = (): Rule => ({ name: 'x', validate: () => ({ ok: true }) });
    expect(() => val.extend('unique', r)).toThrow();
    expect(() => val.extend('required', r)).toThrow();
    expect(() => val.extend('Bad-Name', r)).toThrow();
    expect(() => val.extend('__proto__', r)).toThrow();
  });
});

describe('mass-assignment and hostile input', () => {
  it('only fields with rules pass into data', async () => {
    const data = await pass({ name: 'Ana', is_admin: true, role: 'root' }, { name: 'required|string' });
    expect(data).toEqual({ name: 'Ana' });
  });

  it('__proto__ / constructor / prototype keys never pollute', async () => {
    const input = JSON.parse('{"name":"x","__proto__":{"isAdmin":true},"constructor":{"prototype":{"isAdmin":true}}}') as Record<string, unknown>;
    const r = await v.validate(input, { name: 'string' });
    expect(r.ok && r.value.data).toEqual({ name: 'x' });
    expect(({} as Record<string, unknown>)['isAdmin']).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty('isAdmin');
  });

  it('a rule named __proto__ yields an own property, not a new prototype', async () => {
    const input = JSON.parse('{"__proto__":"hi"}') as Record<string, unknown>;
    const rules = JSON.parse('{"__proto__":"required|string"}') as RuleSet;
    const r = await v.validate(input, rules);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.getPrototypeOf(r.value.data)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(r.value.data, '__proto__')).toBe(true);
    const failed = await v.validate({}, rules);
    expect(!failed.ok && Object.getPrototypeOf(failed.error.errors)).toBe(Object.prototype);
  });

  it('inherited keys are not treated as present', async () => {
    expect(await fails({}, { constructor: 'required' })).toBe('validation.required');
    expect(await fails({}, { toString: 'required' })).toBe('validation.required');
    const proto = { inherited: 'yes' };
    const input = Object.create(proto) as Record<string, unknown>;
    expect(await fails(input, { inherited: 'required' })).toBe('validation.required');
  });

  it('a non-object body has no fields', async () => {
    for (const body of [null, 'string', 42, ['a'], undefined]) {
      expect((await errorsOf(body, { a: 'required' })).a).toEqual(['validation.required']);
      const r = await v.validate(body as unknown as Record<string, unknown>, { a: 'string' });
      expect(r.ok && r.value.data).toEqual({});
    }
  });

  it('nested objects do not sneak past typed rules', async () => {
    for (const rule of ['string', 'integer', 'numeric', 'boolean', 'email', 'url', 'uuid', 'date', 'datetime', 'money', 'phone_e164', 'alpha', 'in:a', 'starts_with:a']) {
      expect(await fails({ a: { $gt: '' } }, { a: rule })).toBeDefined();
      expect(await fails({ a: ['x'] }, { a: rule })).toBeDefined();
    }
  });

  it('handles huge strings quickly with bounded work', async () => {
    const huge = 'a'.repeat(5_000_000);
    const t0 = Date.now();
    expect(await fails({ a: huge }, { a: 'string|max:255' })).toBe('validation.max.string?max=255');
    expect(await fails({ a: `${huge}@x.com` }, { a: 'email' })).toBe('validation.email');
    expect(await fails({ a: `https://x.com/${huge}` }, { a: 'url' })).toBe('validation.url');
    expect(await fails({ a: huge }, { a: 'integer' })).toBe('validation.integer');
    expect(await fails({ a: huge }, { a: 'numeric' })).toBe('validation.numeric');
    expect(await fails({ a: huge }, { a: 'datetime' })).toBe('validation.datetime');
    expect(await fails({ a: huge }, { a: 'uuid' })).toBe('validation.uuid');
    expect(await fails({ a: `${'😀'.repeat(1_000_000)}` }, { a: 'max:10' })).toBe('validation.max.string?max=10');
    // Classic ReDoS shape against the email pattern.
    expect(await fails({ a: `${'a'.repeat(60)}@${'a-'.repeat(90)}!` }, { a: 'email' })).toBe('validation.email');
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe('message keys', () => {
  it('formats and parses params', () => {
    expect(formatMessageKey('validation.required')).toBe('validation.required');
    expect(formatMessageKey('validation.between.numeric', { min: 1, max: 10 })).toBe('validation.between.numeric?min=1&max=10');
    expect(parseMessageKey('validation.between.numeric?min=1&max=10')).toEqual({ key: 'validation.between.numeric', params: { min: 1, max: 10 } });
    expect(parseMessageKey(formatMessageKey('k', { values: 'a, b&c=d' }))).toEqual({ key: 'k', params: { values: 'a, b&c=d' } });
    expect(parseMessageKey('k?%E0%A4%A=1')).toEqual({ key: 'k', params: { '%E0%A4%A': 1 } });
    const polluted = parseMessageKey('k?__proto__=x').params;
    expect(Object.getPrototypeOf(polluted)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(polluted, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>)['x']).toBeUndefined();
  });

  it('translateErrors renders with a translator', () => {
    const t = (key: string, params?: Readonly<Record<string, string | number>>): string =>
      (en[key as keyof typeof en] ?? key).replace(/\{(\w+)\}/g, (_m, p: string) => String(params?.[p] ?? `{${p}}`));
    expect(translateErrors({ name: ['validation.max.string?max=5'], email: ['validation.required'] }, t)).toEqual({
      name: ['Must not be longer than 5 characters.'],
      email: ['This field is required.'],
    });
  });
});

describe('with core\'s translator', () => {
  it('renders validation errors in es and en', async () => {
    const r = await v.validate({ name: 'abcdef' }, { name: 'max:5', email: 'required' });
    if (r.ok) throw new Error('expected failure');
    const i18n = createTranslator('es', messages);
    expect(translateErrors(r.error.errors ?? {}, (k, p) => i18n.t(k, p))).toEqual({
      name: ['No debe tener más de 5 caracteres.'],
      email: ['Este campo es obligatorio.'],
    });
    const enT = i18n.withLocale('en');
    expect(translateErrors(r.error.errors ?? {}, (k, p) => enT.t(k, p)).name).toEqual(['Must not be longer than 5 characters.']);
    expect(i18n.t(r.error.messageKey)).toBe('Los datos enviados no son válidos.');
  });
});

describe('messages', () => {
  const builtInKeys = [
    'validation.failed', 'validation.required', 'validation.string', 'validation.integer', 'validation.numeric', 'validation.boolean',
    'validation.array', 'validation.email', 'validation.url', 'validation.uuid', 'validation.date', 'validation.datetime',
    ...['min', 'max', 'between'].flatMap((r) => ['string', 'numeric', 'array'].map((k) => `validation.${r}.${k}`)),
    'validation.in', 'validation.not_in', 'validation.regex', 'validation.confirmed', 'validation.same', 'validation.different',
    'validation.alpha', 'validation.alpha_num', 'validation.alpha_dash', 'validation.starts_with', 'validation.ends_with',
    'validation.unique', 'validation.exists', 'validation.money', 'validation.phone_e164', 'validation.json',
    'validation.bad_rule', 'validation.unknown_rule', 'validation.lookup_unavailable',
  ];

  it('es and en cover every key and the same keys', () => {
    for (const key of builtInKeys) {
      expect(es).toHaveProperty([key]);
      expect(en).toHaveProperty([key]);
    }
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    expect(messages).toEqual({ es, en });
  });

  it('placeholders match between languages', () => {
    const ph = (s: string): string[] => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(en) as (keyof typeof en)[]) expect(ph(es[key])).toEqual(ph(en[key]));
  });

  it('messages/*.json are the same data as the exported objects', () => {
    for (const [locale, data] of [['es', es], ['en', en]] as const) {
      const file = fileURLToPath(new URL(`../messages/${locale}.json`, import.meta.url).href);
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(data);
    }
  });
});
