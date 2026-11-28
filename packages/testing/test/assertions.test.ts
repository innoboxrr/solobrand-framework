import { describe, expect, it } from 'vitest';
import { assertDatabaseCount, assertDatabaseHas, assertDatabaseMissing, assertJsonPath, assertNoValidationError, assertStatus, assertValidationError, BufferedResponse, CookieJar, jsonPath } from '../src/index.js';
import { createSqliteD1 } from '../src/sqlite-d1.js';
import { fakeDatabase } from './fakes.js';

const res = (status: number, body: unknown) => new BufferedResponse(status, new Headers(), JSON.stringify(body));

describe('assertions', () => {
  it('assertStatus', async () => {
    await assertStatus(res(200, {}), 200);
    await expect(assertStatus(res(500, { message: 'boom' }), 200)).rejects.toThrow(/Expected status 200, got 500.*boom/);
  });

  it('assertJsonPath with values, arrays and predicates', async () => {
    const r = res(200, { data: { items: [{ id: 3 }], ok: true } });
    expect(await assertJsonPath(r, 'data.items.0.id', 3)).toBe(3);
    await assertJsonPath(r, 'data.items', [{ id: 3 }]);
    await assertJsonPath(r, 'data.ok', (v: unknown) => v === true);
    await expect(assertJsonPath(r, 'data.items.0.id', 4)).rejects.toThrow(/data.items.0.id/);
    await expect(assertJsonPath(r, 'data.missing', null)).rejects.toThrow();
    expect(jsonPath({ a: [1] }, 'a.x')).toBeUndefined();
    expect(jsonPath({ a: 1 }, 'constructor')).toBeUndefined();
  });

  it('assertValidationError / assertNoValidationError', async () => {
    const r = res(422, { data: null, errors: { email: ['validation.email'] } });
    await assertValidationError(r, 'email');
    await assertValidationError(r, 'email', 'validation.email');
    await expect(assertValidationError(r, 'email', 'validation.required')).rejects.toThrow(/validation.required/);
    await expect(assertValidationError(r, 'name')).rejects.toThrow(/"name"/);
    await expect(assertValidationError(res(200, {}), 'email')).rejects.toThrow(/422/);
    await assertNoValidationError(r, 'name');
    await expect(assertNoValidationError(r, 'email')).rejects.toThrow();
  });

  it('assertDatabaseHas / Missing / Count, values bound and NULL matched', async () => {
    const d1 = createSqliteD1();
    await d1.exec('CREATE TABLE posts (id INTEGER PRIMARY KEY, title TEXT, published INTEGER, deleted_at TEXT)');
    const db = fakeDatabase(d1);
    await db.execute('INSERT INTO posts (title, published) VALUES (?, ?)', ['Hola', 1]);
    await assertDatabaseHas(db, 'posts', { title: 'Hola', published: true, deleted_at: null });
    await assertDatabaseMissing(db, 'posts', { title: "Hola' OR '1'='1" });
    await expect(assertDatabaseHas(db, 'posts', { title: 'Adiós' })).rejects.toThrow(/First rows: \[\{"id":1/);
    await expect(assertDatabaseMissing(db, 'posts', { title: 'Hola' })).rejects.toThrow(/found 1/);
    await assertDatabaseCount(db, 'posts', 1);
    await expect(assertDatabaseCount(db, 'posts', 2)).rejects.toThrow();
    await expect(assertDatabaseHas(db, 'posts; DROP TABLE posts', {})).rejects.toThrow(/invalid SQL identifier/);
  });
});

describe('CookieJar', () => {
  it('stores, scopes by path, and deletes on Max-Age=0 / past Expires', () => {
    const jar = new CookieJar();
    jar.store('a=1; Path=/; HttpOnly');
    jar.store('b=2; Path=/admin');
    expect(jar.header('/')).toBe('a=1');
    expect(jar.header('/admin/users')).toBe('a=1; b=2');
    expect(jar.header('/administrator')).toBe('a=1');
    jar.store('a=; Max-Age=0');
    expect(jar.header('/')).toBeNull();
    jar.store('c=3; Expires=Thu, 01 Jan 1970 00:00:00 GMT');
    expect(jar.get('c')).toBeNull();
    jar.store('d=4; Max-Age=10', 0);
    expect(jar.header('/', 20_000)).toBeNull();
    jar.store('garbage');
    expect(jar.names()).toEqual(['b']);
  });
});
