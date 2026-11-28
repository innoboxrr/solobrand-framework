import { describe, expect, it } from 'vitest';
import { AppError, createContainer, token } from './index.js';

const A = token<{ id: number }>('A');
const B = token<string>('B');

describe('Container', () => {
  it('bind gives a new value on every make', () => {
    const c = createContainer();
    let n = 0;
    c.bind(A, () => ({ id: ++n }));
    expect(c.make(A)).toEqual({ id: 1 });
    expect(c.make(A)).toEqual({ id: 2 });
  });

  it('singleton builds once and caches', () => {
    const c = createContainer();
    let n = 0;
    c.singleton(A, () => ({ id: ++n }));
    expect(c.make(A)).toBe(c.make(A));
    expect(n).toBe(1);
  });

  it('instance returns the exact value', () => {
    const c = createContainer();
    const v = { id: 7 };
    c.instance(A, v);
    expect(c.make(A)).toBe(v);
  });

  it('factories receive the container to resolve dependencies', () => {
    const c = createContainer();
    c.instance(B, 'hello');
    c.bind(A, (k) => ({ id: k.make(B).length }));
    expect(c.make(A).id).toBe(5);
  });

  it('make of an unbound token throws AppError(internal) naming the token', () => {
    const c = createContainer();
    let caught: unknown;
    try {
      c.make(token('mail.transport'));
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(AppError);
    const e = caught as AppError;
    expect(e.code).toBe('internal');
    expect(e.status).toBe(500);
    expect(e.messageKey).toBe('errors.container.unbound');
    expect(e.params).toEqual({ token: 'mail.transport' });
    expect(e.message).toContain('mail.transport');
  });

  it('names an anonymous token too', () => {
    const anon = Symbol() as ReturnType<typeof token<number>>;
    expect(() => createContainer().make(anon)).toThrow(/anonymous token/);
  });

  it('has reports bindings, including the parent ones', () => {
    const c = createContainer();
    expect(c.has(A)).toBe(false);
    c.instance(A, { id: 1 });
    expect(c.has(A)).toBe(true);
    const child = c.scope();
    expect(child.has(A)).toBe(true);
    child.instance(B, 'x');
    expect(c.has(B)).toBe(false);
  });

  it('rebinding replaces the previous binding and drops a cached singleton', () => {
    const c = createContainer();
    c.singleton(A, () => ({ id: 1 }));
    expect(c.make(A).id).toBe(1);
    c.singleton(A, () => ({ id: 2 }));
    expect(c.make(A).id).toBe(2);
  });

  it('a scope sees parent bindings and shares parent singletons', () => {
    const c = createContainer();
    c.singleton(A, () => ({ id: 1 }));
    const s1 = c.scope();
    const s2 = c.scope();
    expect(s1.make(A)).toBe(c.make(A));
    expect(s2.make(A)).toBe(c.make(A));
  });

  it("a scope's own singletons are its own", () => {
    const c = createContainer();
    let n = 0;
    const s1 = c.scope();
    const s2 = c.scope();
    s1.singleton(A, () => ({ id: ++n }));
    s2.singleton(A, () => ({ id: ++n }));
    expect(s1.make(A)).toBe(s1.make(A));
    expect(s1.make(A)).not.toBe(s2.make(A));
    expect(c.has(A)).toBe(false);
    expect(() => c.make(A)).toThrow(AppError);
  });

  it('a scope can shadow a parent binding without changing the parent', () => {
    const c = createContainer();
    c.instance(B, 'parent');
    const s = c.scope();
    s.instance(B, 'child');
    expect(s.make(B)).toBe('child');
    expect(c.make(B)).toBe('parent');
  });

  it('a parent bind resolved from a scope gets the scope (request-scoped deps)', () => {
    const c = createContainer();
    c.bind(A, (k) => ({ id: k.make(B).length }));
    const s = c.scope();
    s.instance(B, 'request');
    expect(s.make(A).id).toBe(7);
    expect(() => c.make(A)).toThrow(AppError);
  });

  it('a parent singleton is built with the parent, never with request data', () => {
    const c = createContainer();
    c.singleton(A, (k) => ({ id: k.has(B) ? 1 : 0 }));
    const s = c.scope();
    s.instance(B, 'request');
    expect(s.make(A).id).toBe(0);
  });

  it('scopes nest', () => {
    const c = createContainer();
    c.instance(B, 'root');
    expect(c.scope().scope().make(B)).toBe('root');
  });

  it('detects circular dependencies instead of overflowing the stack', () => {
    const c = createContainer();
    const X = token<number>('X');
    const Y = token<number>('Y');
    c.bind(X, (k) => k.make(Y));
    c.singleton(Y, (k) => k.make(X));
    let caught: unknown;
    try {
      c.make(X);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).messageKey).toBe('errors.container.circular');
    expect((caught as AppError).params?.['path']).toBe('X -> Y -> X');
  });

  it('a failing factory does not poison the cycle guard or cache', () => {
    const c = createContainer();
    let fail = true;
    c.singleton(A, () => {
      if (fail) throw new Error('boom');
      return { id: 1 };
    });
    expect(() => c.make(A)).toThrow('boom');
    fail = false;
    expect(c.make(A).id).toBe(1);
  });
});
