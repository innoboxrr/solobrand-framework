import { describe, expect, it, vi } from 'vitest';
import { AppError, type Application, type Container } from '@solobrand/core';
import type { HttpContext, Principal } from '@solobrand/http';
import type { Gate, Policy } from '../contracts.js';
import { authTokens } from '../provider/tokens.js';
import { OWNER_ABILITIES, PolicyGate, authorizeWith, can, createGate, guest, isOwner, ownerPolicy, type GateFailure } from './index.js';

const session = (id = 1): Principal => ({ id, email: `u${id}@example.com`, emailVerifiedAt: null, via: 'session', scopes: '*' });
const token = (scopes: readonly string[], id = 1): Principal => ({ id, email: `u${id}@example.com`, emailVerifiedAt: null, via: 'token', scopes });

interface Post {
  readonly __subject: 'Post';
  readonly id: number;
  readonly user_id: number;
}
const post = (user_id: number): Post => ({ __subject: 'Post', id: 7, user_id });

function quietGate(): { gate: PolicyGate; failures: GateFailure[] } {
  const failures: GateFailure[] = [];
  return { gate: createGate({ report: (f) => failures.push(f) }), failures };
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'allowed';
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
}

describe('Gate — deny by default', () => {
  it('denies an ability nobody defined', async () => {
    const { gate } = quietGate();
    expect(await gate.allows(session(), 'anything')).toBe(false);
  });

  it('denies an ability a policy does not list', async () => {
    const { gate } = quietGate();
    gate.policy<Post>('Post', { show: () => true });
    expect(await gate.allows(session(), 'show', post(1))).toBe(true);
    expect(await gate.allows(session(), 'update', post(1))).toBe(false);
  });

  it('denies a subject with no policy registered, even if a same-named ability is defined', async () => {
    const { gate } = quietGate();
    gate.define('update', () => true);
    expect(await gate.allows(session(), 'update', { __subject: 'Ghost' })).toBe(false);
  });

  it('inherited object keys are never abilities', async () => {
    const { gate } = quietGate();
    gate.policy('Post', {});
    expect(await gate.allows(session(), 'toString', post(1))).toBe(false);
    expect(await gate.allows(session(), 'constructor', post(1))).toBe(false);
    expect(await gate.allows(session(), 'toString')).toBe(false);
  });

  it('only a literal true allows (truthy values do not)', async () => {
    const { gate } = quietGate();
    gate.define('weird', (() => 1) as unknown as () => boolean);
    expect(await gate.allows(session(), 'weird')).toBe(false);
  });

  it('a subject without __subject is checked against define()', async () => {
    const { gate } = quietGate();
    gate.define('export', (_u, s) => (s as { ok: boolean }).ok);
    expect(await gate.allows(session(), 'export', { ok: true })).toBe(true);
    expect(await gate.allows(session(), 'export', { ok: false })).toBe(false);
  });
});

describe('Gate — guests', () => {
  it('a null user is denied without running the check', async () => {
    const { gate } = quietGate();
    const check = vi.fn(() => true);
    gate.define('feed', check);
    expect(await gate.allows(null, 'feed')).toBe(false);
    expect(check).not.toHaveBeenCalled();
  });

  it('guest() opts a check into null users', async () => {
    const { gate } = quietGate();
    gate.define('feed', guest(() => true));
    gate.policy<Post>('Post', { show: guest((user) => user === null || user.id > 0) });
    expect(await gate.allows(null, 'feed')).toBe(true);
    expect(await gate.allows(null, 'show', post(1))).toBe(true);
    expect(await gate.allows(session(), 'feed')).toBe(true);
  });

  it('authorize: a guest gets unauthenticated, or not_found when hidden', async () => {
    const { gate } = quietGate();
    gate.define('x', () => true);
    expect(await codeOf(gate.authorize(null, 'x'))).toBe('unauthenticated');
    expect(await codeOf(gate.authorize(null, 'x', undefined, { hide: true }))).toBe('not_found');
  });
});

describe('Gate — before hooks', () => {
  it('none by default: an "admin" gets nothing extra', async () => {
    const { gate } = quietGate();
    gate.policy<Post>('Post', ownerPolicy<Post>('user_id'));
    expect(await gate.allows(session(99), 'update', post(1))).toBe(false);
  });

  it('opt-in admin override: true allows, undefined defers, false denies', async () => {
    const { gate } = quietGate();
    gate.policy<Post>('Post', ownerPolicy<Post>('user_id'));
    const off = gate.before((u) => (u.id === 99 ? true : u.id === 13 ? false : undefined));
    expect(await gate.allows(session(99), 'update', post(1))).toBe(true);
    expect(await gate.allows(session(99), 'unlisted', post(1))).toBe(false); // no ability = nothing to override
    expect(await gate.allows(session(13), 'update', post(13))).toBe(false); // banned
    expect(await gate.allows(session(1), 'update', post(1))).toBe(true);
    off();
    expect(await gate.allows(session(99), 'update', post(1))).toBe(false);
  });

  it('hooks do not run for guests', async () => {
    const { gate } = quietGate();
    const hook = vi.fn(() => true);
    gate.before(hook);
    gate.define('x', () => true);
    expect(await gate.allows(null, 'x')).toBe(false);
    expect(hook).not.toHaveBeenCalled();
  });

  it('a hook that throws denies and is reported', async () => {
    const { gate, failures } = quietGate();
    gate.define('x', () => true);
    gate.before(() => {
      throw new Error('boom');
    });
    expect(await gate.allows(session(), 'x')).toBe(false);
    expect(failures).toHaveLength(1);
  });
});

describe('Gate — failures and async', () => {
  it('a policy that throws is denied and reported (sync and async)', async () => {
    const { gate, failures } = quietGate();
    gate.policy<Post>('Post', {
      show: () => {
        throw new Error('db down');
      },
      update: async () => {
        throw new Error('later');
      },
    });
    expect(await gate.allows(session(3), 'show', post(1))).toBe(false);
    expect(await gate.allows(session(3), 'update', post(1))).toBe(false);
    expect(failures.map((f) => [f.ability, f.subject, f.userId])).toEqual([
      ['show', 'Post', 3],
      ['update', 'Post', 3],
    ]);
    expect((failures[0]?.error as Error).message).toBe('db down');
  });

  it('a guest check that throws is denied and reported', async () => {
    const { gate, failures } = quietGate();
    gate.define(
      'feed',
      guest(() => {
        throw new Error('x');
      }),
    );
    expect(await gate.allows(null, 'feed')).toBe(false);
    expect(failures[0]?.userId).toBeNull();
  });

  it('a reporter that throws still leaves the answer denied', async () => {
    const gate = createGate({
      report: () => {
        throw new Error('reporter broke');
      },
    });
    gate.define('x', () => {
      throw new Error('policy broke');
    });
    expect(await gate.allows(session(), 'x')).toBe(false);
  });

  it('the default reporter logs to console.error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const gate = createGate();
    gate.define('x', () => {
      throw new Error('policy broke');
    });
    expect(await gate.allows(session(), 'x')).toBe(false);
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it('async policies are awaited', async () => {
    const { gate } = quietGate();
    gate.policy<Post>('Post', {
      show: async (u, p) => {
        await new Promise((r) => setTimeout(r, 1));
        return p.user_id === u.id;
      },
    });
    expect(await gate.allows(session(1), 'show', post(1))).toBe(true);
    expect(await gate.allows(session(2), 'show', post(1))).toBe(false);
  });

  it('a later policy() for the same subject replaces the earlier one', async () => {
    const { gate } = quietGate();
    gate.policy('Post', { show: () => true });
    gate.policy('Post', { update: () => true });
    expect(await gate.allows(session(), 'show', post(1))).toBe(false);
  });

  it('policy() copies the map: mutating it afterwards changes nothing', async () => {
    const { gate } = quietGate();
    const p: Policy<Post> = { show: () => false };
    gate.policy('Post', p);
    p.show = () => true;
    p.update = () => true;
    expect(await gate.allows(session(), 'show', post(1))).toBe(false);
    expect(await gate.allows(session(), 'update', post(1))).toBe(false);
  });
});

describe('Gate — authorize', () => {
  it('forbidden when denied, not_found with hide, silent when allowed', async () => {
    const { gate } = quietGate();
    gate.policy<Post>('Post', ownerPolicy<Post>('user_id'));
    expect(await codeOf(gate.authorize(session(1), 'show', post(1)))).toBe('allowed');
    expect(await codeOf(gate.authorize(session(2), 'show', post(1)))).toBe('forbidden');
    expect(await codeOf(gate.authorize(session(2), 'show', post(1), { hide: true }))).toBe('not_found');
  });

  it('hidden denial is identical whether the reason is ownership, a missing ability or a thrown error', async () => {
    const { gate } = quietGate();
    gate.policy<Post>('Post', {
      ...ownerPolicy<Post>('user_id'),
      boom: () => {
        throw new Error('x');
      },
    });
    const errors: unknown[] = [];
    for (const ability of ['show', 'nope', 'boom']) {
      await gate.authorize(session(2), ability, post(1), { hide: true }).catch((e: unknown) => errors.push(e));
    }
    const shapes = errors.map((e) => JSON.stringify({ c: (e as AppError).code, s: (e as AppError).status, k: (e as AppError).messageKey }));
    expect(new Set(shapes).size).toBe(1);
    expect((errors[0] as AppError).status).toBe(404);
  });
});

describe('Gate — token scopes × policy', () => {
  // ability requires a scope? × token has it? × policy allows? → expected
  const matrix: ReadonlyArray<[string, Principal, boolean, boolean]> = [
    ['session, policy allows', session(1), true, true],
    ['session, policy denies', session(1), false, false],
    ['token with scope, policy allows', token(['posts:write']), true, true],
    ['token with scope, policy denies', token(['posts:write']), false, false],
    ['token without scope, policy allows', token(['posts:read']), true, false],
    ['token without scope, policy denies', token(['posts:read']), false, false],
    ['token with no scopes, policy allows', token([]), true, false],
    ['token with wildcard scope, policy allows', token(['*']), true, true],
  ];

  for (const [label, user, policyAllows, expected] of matrix) {
    it(`${label} → ${expected ? 'allowed' : 'denied'}`, async () => {
      const gate = createGate({ scopes: { 'Post.update': 'posts:write' }, report: () => {} });
      gate.policy<Post>('Post', { update: () => policyAllows });
      expect(await gate.allows(user, 'update', post(1))).toBe(expected);
    });
  }

  it('AUD-28: an ability that declares no scope denies a token, whatever the policy or a before hook says', async () => {
    const gate = createGate({ scopes: { 'Post.update': 'posts:write' }, report: () => {} });
    gate.policy<Post>('Post', { show: () => true, destroy: (u, p) => p.user_id === u.id });
    gate.define('profile.edit', () => true);
    // Sessions behave as before: the policy alone decides.
    expect(await gate.allows(session(1), 'show', post(1))).toBe(true);
    expect(await gate.allows(session(1), 'destroy', post(1))).toBe(true);
    expect(await gate.allows(session(1), 'profile.edit')).toBe(true);
    // A token — with no scope, an unrelated one, or the owner's — does not ride along.
    expect(await gate.allows(token([]), 'show', post(1))).toBe(false);
    expect(await gate.allows(token(['posts:read']), 'destroy', post(1))).toBe(false);
    expect(await gate.allows(token(['posts:read']), 'profile.edit')).toBe(false);
    const stop = gate.before(() => true);
    expect(await gate.allows(token(['posts:read']), 'profile.edit')).toBe(false);
    stop();
    // `*` is every scope.
    expect(await gate.allows(token(['*']), 'show', post(1))).toBe(true);
  });

  it('AUD-28: a policy that checks the token scopes itself admits a token that holds them (generated policies)', async () => {
    const gate = createGate({ report: () => {} });
    const hasScope = (u: Principal, scope: string): boolean => u.scopes === '*' || u.scopes.includes(scope);
    gate.policy<Post>('Post', { index: (u) => hasScope(u, 'posts:read') });
    expect(await gate.allows(token(['posts:read']), 'index', post(1))).toBe(true);
    expect(await gate.allows(token(['posts:write']), 'index', post(1))).toBe(false);
    expect(await gate.allows(session(1), 'index', post(1))).toBe(true);
    // A before hook may still deny it.
    gate.before(() => false);
    expect(await gate.allows(token(['posts:read']), 'index', post(1))).toBe(false);
  });

  it('the scope check runs before before-hooks: an admin token without the scope is denied', async () => {
    const gate = createGate({ report: () => {} });
    gate.requireScope('update', 'posts:write', 'Post');
    gate.policy<Post>('Post', { update: () => true });
    gate.before(() => true);
    expect(await gate.allows(token(['posts:read'], 99), 'update', post(1))).toBe(false);
    expect(await gate.allows(token(['posts:write'], 99), 'update', post(1))).toBe(true);
  });

  it('requireScope on a bare ability applies to define() and to every subject', async () => {
    const gate = createGate({ report: () => {} });
    gate.requireScope('export', 'data:export');
    gate.define('export', () => true);
    gate.policy<Post>('Post', { export: () => true });
    expect(await gate.allows(token([]), 'export')).toBe(false);
    expect(await gate.allows(token([]), 'export', post(1))).toBe(false);
    expect(await gate.allows(token(['data:export']), 'export', post(1))).toBe(true);
    expect(await gate.allows(session(), 'export', post(1))).toBe(true);
  });

  it('a scoped ability with no policy entry is still denied for a token that has the scope', async () => {
    const gate = createGate({ scopes: { destroy: 'posts:write' }, report: () => {} });
    gate.policy<Post>('Post', {});
    expect(await gate.allows(token(['posts:write']), 'destroy', post(1))).toBe(false);
  });
});

describe('ownerPolicy', () => {
  it('owner sees, updates and deletes; others are denied', async () => {
    const { gate } = quietGate();
    gate.policy<Post>('Post', ownerPolicy<Post>('user_id'));
    for (const ability of OWNER_ABILITIES) {
      expect(await gate.allows(session(1), ability, post(1))).toBe(true);
      expect(await gate.allows(session(2), ability, post(1))).toBe(false);
      expect(await codeOf(gate.authorize(session(2), ability, post(1), { hide: true }))).toBe('not_found');
    }
    expect(await gate.allows(session(1), 'index', post(1))).toBe(false);
  });

  it('extra checks and custom abilities', async () => {
    const { gate } = quietGate();
    gate.policy<Post>('Post', ownerPolicy<Post>('user_id', { abilities: ['show'], extra: { index: () => true } }));
    expect(await gate.allows(session(2), 'index', { __subject: 'Post' })).toBe(true);
    expect(await gate.allows(session(1), 'update', post(1))).toBe(false);
  });

  it('isOwner: a missing column, null, or a non-numeric value never matches', () => {
    const u = session(1);
    expect(isOwner(u, { user_id: 1 }, 'user_id')).toBe(true);
    expect(isOwner(u, { user_id: '1' }, 'user_id')).toBe(true);
    expect(isOwner(u, { __subject: 'Post' }, 'user_id')).toBe(false);
    expect(isOwner(u, { user_id: null }, 'user_id')).toBe(false);
    expect(isOwner(u, { user_id: '1 OR 1=1' }, 'user_id')).toBe(false);
    expect(isOwner(u, { user_id: ' 1' }, 'user_id')).toBe(false);
    expect(isOwner(u, { user_id: 1.0000001 }, 'user_id')).toBe(false);
    expect(isOwner(u, { user_id: true }, 'user_id')).toBe(false);
    expect(isOwner(u, null, 'user_id')).toBe(false);
    expect(isOwner(u, Object.create({ user_id: 1 }) as object, 'user_id')).toBe(false);
  });
});

function ctxWith(user: Principal | null, gate: Gate): HttpContext {
  const url = new URL('https://app.example.com/posts/7');
  const container = {
    make: (t: unknown) => {
      if (t === authTokens.gate) return gate;
      throw new Error('unexpected token');
    },
  } as unknown as Container;
  return {
    request: new Request(url),
    url,
    method: 'GET',
    params: { id: '7' },
    query: url.searchParams,
    app: {} as Application,
    container,
    execution: { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext,
    user,
    locals: new Map(),
    body: async () => ({}),
    ip: null,
  };
}

describe('can() middleware', () => {
  const setup = (): PolicyGate => {
    const { gate } = quietGate();
    gate.policy<Post>('Post', ownerPolicy<Post>('user_id'));
    return gate;
  };
  const next = async (): Promise<Response> => new Response('ok');

  it('calls next when allowed, resolving the subject from the request', async () => {
    const gate = setup();
    const res = await can('update', async () => post(1))(ctxWith(session(1), gate), next);
    expect(await res.text()).toBe('ok');
  });

  it('forbidden for another user; not_found with hide; next is never called', async () => {
    const gate = setup();
    const spy = vi.fn(next);
    expect(await codeOf(can('update', () => post(1))(ctxWith(session(2), gate), spy))).toBe('forbidden');
    expect(await codeOf(can('update', () => post(1), { hide: true })(ctxWith(session(2), gate), spy))).toBe('not_found');
    expect(spy).not.toHaveBeenCalled();
  });

  it('a resolver that finds nothing is 404', async () => {
    const gate = setup();
    expect(await codeOf(can('update', () => null)(ctxWith(session(1), gate), next))).toBe('not_found');
  });

  it('a guest is 401 unless the check is guest()', async () => {
    const gate = setup();
    gate.define('feed', guest(() => true));
    gate.define('mine', () => true);
    expect(await codeOf(can('mine')(ctxWith(null, gate), next))).toBe('unauthenticated');
    expect(await codeOf(can('feed')(ctxWith(null, gate), next))).toBe('allowed');
  });

  it('an explicit gate option wins over the container', async () => {
    const other = createGate({ report: () => {} });
    other.define('x', () => true);
    expect(await codeOf(can('x', undefined, { gate: other })(ctxWith(session(), setup()), next))).toBe('allowed');
  });
});

describe('authorizeWith()', () => {
  it('returns the boolean the FormRequest expects', async () => {
    const gate = setup();
    expect(await authorizeWith(gate, 'update', post(1))(ctxWith(session(1), gate))).toBe(true);
    expect(await authorizeWith(gate, 'update', post(1))(ctxWith(session(2), gate))).toBe(false);
    expect(await authorizeWith(null, 'update', () => post(1))(ctxWith(session(1), gate))).toBe(true);
  });

  it('hide: a denial throws not_found instead of returning false', async () => {
    const gate = setup();
    expect(await codeOf(authorizeWith(null, 'update', () => post(1), { hide: true })(ctxWith(session(2), gate)))).toBe('not_found');
    expect(await codeOf(authorizeWith(null, 'update', () => undefined, { hide: true })(ctxWith(session(1), gate)))).toBe('not_found');
  });

  it('a missing subject without hide is simply false', async () => {
    const gate = setup();
    expect(await authorizeWith(null, 'update', () => null)(ctxWith(session(1), gate))).toBe(false);
  });

  function setup(): PolicyGate {
    const { gate } = quietGate();
    gate.policy<Post>('Post', ownerPolicy<Post>('user_id'));
    return gate;
  }
});
