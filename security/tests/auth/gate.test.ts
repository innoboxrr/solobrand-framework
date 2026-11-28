/** T-AC-4, T-AC-5, T-AC-6 — the gate: deny by default, guests, scopes, throwing checks. */
import { describe, expect, it } from 'vitest';
import type { Principal } from '@solobrand/http';
import { createGate } from '@solobrand/auth';

const session = (id: number): Principal => ({ id, email: `u${id}@x.test`, emailVerifiedAt: null, via: 'session', scopes: '*' });
const token = (id: number, scopes: string[]): Principal => ({ id, email: `u${id}@x.test`, emailVerifiedAt: null, via: 'token', scopes });
const quiet = { report: () => {} };

describe('deny by default (T-AC-4)', () => {
  it('an ability nobody defined, and a subject without a policy, are denied', async () => {
    const g = createGate(quiet);
    g.define('posts.update', () => true);
    expect(await g.allows(session(1), 'posts.delete')).toBe(false);
    expect(await g.allows(session(1), 'posts.update', { __subject: 'Unknown' })).toBe(false);
  });

  it('a subject never falls back to a same-named define()', async () => {
    const g = createGate(quiet);
    g.define('update', () => true);
    g.policy('Note', { show: () => true });
    expect(await g.allows(session(1), 'update', { __subject: 'Note' })).toBe(false);
  });

  it.each(['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf'])('inherited name %s is never an ability', async (ability) => {
    const g = createGate(quiet);
    g.policy('Note', JSON.parse('{"__proto__": {}}') as Record<string, never>);
    expect(await g.allows(session(1), ability, { __subject: 'Note' })).toBe(false);
    expect(await g.allows(session(1), ability)).toBe(false);
  });

  it('a check must return exactly true: truthy values ("yes", 1, {}) deny', async () => {
    for (const v of ['yes', 1, {}, [], 'true']) {
      const g = createGate(quiet);
      g.define('x', () => v as never);
      expect(await g.allows(session(1), 'x'), JSON.stringify(v)).toBe(false);
    }
  });

  it('a check (or a before hook) that throws denies', async () => {
    const g = createGate(quiet);
    g.define('x', () => {
      throw new Error('db down');
    });
    expect(await g.allows(session(1), 'x')).toBe(false);
    const h = createGate({ report: () => { throw new Error('reporter broken'); } });
    h.define('y', () => true);
    h.before(() => {
      throw new Error('hook broken');
    });
    expect(await h.allows(session(1), 'y')).toBe(false);
  });

  it('a guest is denied unless the check opts in, and authorize(hide) answers 404 for everyone', async () => {
    const g = createGate(quiet);
    g.define('x', () => true);
    expect(await g.allows(null, 'x')).toBe(false);
    await expect(g.authorize(null, 'x')).rejects.toMatchObject({ code: 'unauthenticated' });
    g.policy('Note', { show: (u, row: { user_id?: number }) => row.user_id === u.id });
    await expect(g.authorize(session(2), 'show', { __subject: 'Note', user_id: 1 }, { hide: true })).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('ownership compares strictly (T-AC-1)', () => {
  it('"1" (a string id from the URL) is not user 1', async () => {
    const g = createGate(quiet);
    g.policy('Note', { update: (u, row: { user_id?: unknown }) => row.user_id === u.id });
    expect(await g.allows(session(1), 'update', { __subject: 'Note', user_id: '1' })).toBe(false);
  });
});

describe('scopes beat policies and hooks (T-AC-5)', () => {
  it('a token without the required scope is denied even when the policy and an admin hook allow', async () => {
    const g = createGate({ ...quiet, scopes: { 'Note.update': 'notes:write' } });
    g.policy('Note', { update: () => true });
    g.before(() => true);
    expect(await g.allows(token(1, ['notes:read']), 'update', { __subject: 'Note' })).toBe(false);
    expect(await g.allows(token(1, ['notes:write']), 'update', { __subject: 'Note' })).toBe(true);
    expect(await g.allows(session(1), 'update', { __subject: 'Note' })).toBe(true);
  });
});
