import { describe, expect, it, vi } from 'vitest';
import type { Blueprint, ColumnDefinition, ForeignDefinition, Schema } from '@solobrand/db';
import type { Principal } from '@solobrand/http';
import { sha256Hex, timingSafeEqual } from '../crypto/index.js';
import { addUser, fakeCtx, sqliteDb, TestClock, type TestDb } from './fixtures.test.js';
import {
  bearerToken,
  createApiTokensTable,
  createTokenGuard,
  createTokenManager,
  defaultTokenCrypto,
  formatToken,
  parseToken,
  principalHasScope,
  scopeMiddleware,
  tokenAuthMiddleware,
  tokenMessages,
  TOUCH_INTERVAL_MS,
  type TokenCrypto,
} from './index.js';

const DAY = 86_400_000;

function setup(opts: { scopes?: string[]; ttl?: number | null; foreignKeys?: boolean; crypto?: TokenCrypto } = {}) {
  const db = sqliteDb(opts.foreignKeys === undefined ? {} : { foreignKeys: opts.foreignKeys });
  const clock = new TestClock();
  const config = { tokens: { enabled: true, scopes: opts.scopes ?? ['posts:read', 'posts:write'], defaultTtlDays: opts.ttl === undefined ? 30 : opts.ttl, prefix: 'sb_' } };
  const base = { db, clock, config, ...(opts.crypto ? { crypto: opts.crypto } : {}) };
  const manager = createTokenManager(base);
  const guard = createTokenGuard(base);
  const userId = addUser(db);
  return { db, clock, config, manager, guard, userId };
}

async function issue(m: ReturnType<typeof setup>['manager'], userId: number, scopes: string[] = ['posts:read'], ttl?: number | null) {
  const r = await m.issue(userId, 'cli', scopes, ttl);
  if (!r.ok) throw new Error(`issue failed: ${JSON.stringify(r.error)}`);
  return r.value;
}

const bearer = (token: string) => fakeCtx({ headers: { Authorization: `Bearer ${token}` } });
const ok = async () => new Response('ok');

describe('token format', () => {
  it('formats and parses <prefix><id>_<secret>, secret may contain _ and -', () => {
    const plain = formatToken('sb_', 42, 'abc_def-ghijklmnopqrstu');
    expect(plain).toBe('sb_42_abc_def-ghijklmnopqrstu');
    expect(parseToken(plain, 'sb_')).toEqual({ id: 42, secret: 'abc_def-ghijklmnopqrstu' });
  });

  it.each(['', 'sb_', 'sb__secretsecretsecret', 'sb_0_secretsecretsecret', 'sb_-1_secretsecretsecret', 'sb_1.5_secretsecretsecret', 'xx_1_secretsecretsecret', 'sb_1_short', 'sb_1_bad secret with spaces', 'sb_99999999999999999_secretsecretsecret', `sb_1_${'a'.repeat(300)}`])(
    'rejects malformed %j',
    (plain) => {
      expect(parseToken(plain, 'sb_')).toBeNull();
    },
  );

  it('reads only Authorization: Bearer', () => {
    expect(bearerToken(new Request('https://x.test', { headers: { Authorization: 'Bearer sb_1_abc' } }))).toBe('sb_1_abc');
    expect(bearerToken(new Request('https://x.test', { headers: { Authorization: 'bearer sb_1_abc' } }))).toBe('sb_1_abc');
    expect(bearerToken(new Request('https://x.test', { headers: { Authorization: 'Basic c2JfMV9hYmM=' } }))).toBeNull();
    expect(bearerToken(new Request('https://x.test', { headers: { Authorization: 'Bearer a b' } }))).toBeNull();
    expect(bearerToken(new Request('https://x.test?token=sb_1_abc&access_token=sb_1_abc'))).toBeNull();
    expect(bearerToken(new Request('https://x.test', { headers: { Cookie: 'token=sb_1_abc' } }))).toBeNull();
  });
});

describe('api_tokens migration', () => {
  it('creates the table with the hash unique and drops it on down', () => {
    const calls: string[] = [];
    const col = (label: string): ForeignDefinition => {
      const d: ForeignDefinition = {
        nullable: () => (calls.push(`${label}.nullable`), d),
        default: () => d,
        unique: () => (calls.push(`${label}.unique`), d),
        index: () => (calls.push(`${label}.index`), d),
        constrained: (t?: string) => (calls.push(`${label}.constrained(${t})`), d),
        cascadeOnDelete: () => (calls.push(`${label}.cascade`), d),
        nullOnDelete: () => d,
      };
      return d;
    };
    const add = (type: string) => (name = 'id'): ColumnDefinition => (calls.push(`${type} ${name}`), col(name));
    const bp = {
      id: add('id'), string: add('string'), text: add('text'), integer: add('integer'), bigInteger: add('bigInteger'),
      boolean: add('boolean'), datetime: add('datetime'), date: add('date'), json: add('json'), money: add('money'),
      foreignId: (n: string) => (calls.push(`foreignId ${n}`), col(n)),
      timestamps: () => calls.push('timestamps'), softDeletes: () => calls.push('softDeletes'),
      unique: () => undefined, index: () => undefined, dropColumn: () => undefined,
    } as unknown as Blueprint;
    const schema = {
      create: (table: string, build: (t: Blueprint) => void) => (calls.push(`create ${table}`), build(bp)),
      dropIfExists: (table: string) => calls.push(`dropIfExists ${table}`),
    } as unknown as Schema;

    createApiTokensTable.up(schema);
    expect(createApiTokensTable.name).toMatch(/^\d{4}_\d{2}_\d{2}_\d{6}_create_api_tokens_table$/);
    expect(calls).toEqual(expect.arrayContaining([
      'create api_tokens', 'id id', 'foreignId user_id', 'user_id.constrained(users)', 'user_id.cascade', 'user_id.index',
      'string name', 'string token_hash', 'token_hash.unique', 'json scopes',
      'datetime last_used_at', 'last_used_at.nullable', 'datetime expires_at', 'expires_at.nullable',
      'datetime revoked_at', 'revoked_at.nullable', 'datetime created_at',
    ]));
    calls.length = 0;
    createApiTokensTable.down(schema);
    expect(calls).toEqual(['dropIfExists api_tokens']);
  });
});

describe('TokenManager.issue', () => {
  it('returns sb_<id>_<secret> once and stores only SHA-256(secret)', async () => {
    const { manager, userId, db } = setup();
    const t = await issue(manager, userId, ['posts:read']);
    const parsed = parseToken(t.plainText, 'sb_');
    expect(parsed?.id).toBe(t.id);
    expect(parsed!.secret.length).toBeGreaterThanOrEqual(43); // 32 random bytes
    const row = db.raw.prepare('SELECT * FROM api_tokens WHERE id = ?').get(t.id) as Record<string, unknown>;
    expect(row.token_hash).toBe(await sha256Hex(parsed!.secret));
    for (const value of Object.values(row)) {
      expect(String(value)).not.toContain(parsed!.secret);
    }
    expect(JSON.parse(String(row.scopes))).toEqual(['posts:read']);
  });

  it('issues distinct secrets every time', async () => {
    const { manager, userId } = setup();
    const a = await issue(manager, userId);
    const b = await issue(manager, userId);
    expect(parseToken(a.plainText, 'sb_')!.secret).not.toBe(parseToken(b.plainText, 'sb_')!.secret);
  });

  it('refuses an undeclared scope and writes nothing', async () => {
    const { manager, userId, db } = setup();
    const r = await manager.issue(userId, 'cli', ['posts:read', 'admin']);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('validation_failed');
      expect(r.error.errors).toEqual({ scopes: ['auth.tokens.scope_undeclared'] });
      expect(r.error.params).toEqual({ scope: 'admin' });
    }
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM api_tokens').get()).toEqual({ n: 0 });
  });

  it('refuses the wildcard * unless it is declared', async () => {
    const strict = setup();
    expect((await strict.manager.issue(strict.userId, 'cli', ['*'])).ok).toBe(false);
    const open = setup({ scopes: ['posts:read', '*'] });
    expect((await open.manager.issue(open.userId, 'cli', ['*'])).ok).toBe(true);
  });

  it('refuses non-string or empty scopes, dedupes repeated ones', async () => {
    const { manager, userId } = setup();
    expect((await manager.issue(userId, 'cli', [''])).ok).toBe(false);
    expect((await manager.issue(userId, 'cli', [1 as unknown as string])).ok).toBe(false);
    expect((await manager.issue(userId, 'cli', 'posts:read' as unknown as string[])).ok).toBe(false);
    const t = await issue(manager, userId, ['posts:read', 'posts:read']);
    expect(t.scopes).toEqual(['posts:read']);
  });

  it('validates the name', async () => {
    const { manager, userId } = setup();
    const empty = await manager.issue(userId, '   ', []);
    expect(!empty.ok && empty.error.errors).toEqual({ name: ['auth.tokens.name_required'] });
    const long = await manager.issue(userId, 'x'.repeat(101), []);
    expect(!long.ok && long.error.errors).toEqual({ name: ['auth.tokens.name_too_long'] });
  });

  it('applies the default TTL, an explicit one, or none', async () => {
    const { manager, userId, clock } = setup({ ttl: 30 });
    const now = clock.now().getTime();
    expect((await issue(manager, userId)).expiresAt).toBe(new Date(now + 30 * DAY).toISOString());
    expect((await issue(manager, userId, [], 7)).expiresAt).toBe(new Date(now + 7 * DAY).toISOString());
    expect((await issue(manager, userId, [], null)).expiresAt).toBeNull();
    for (const bad of [0, -1, 1.5, 4000, Number.NaN]) {
      const r = await manager.issue(userId, 'cli', [], bad);
      expect(!r.ok && r.error.errors).toEqual({ ttl: ['auth.tokens.ttl_invalid'] });
    }
  });

  it('refuses a token for a user that does not exist', async () => {
    const { manager } = setup();
    const r = await manager.issue(999, 'cli', []);
    expect(!r.ok && r.error.code).toBe('not_found');
  });
});

describe('TokenManager.revoke / list', () => {
  it('only the owner can revoke, once', async () => {
    const { manager, userId, db } = setup();
    const other = addUser(db, 'eve@example.com');
    const t = await issue(manager, userId);
    expect(await manager.revoke(other, t.id)).toBe(false);
    expect(await manager.revoke(userId, t.id)).toBe(true);
    expect(await manager.revoke(userId, t.id)).toBe(false);
  });

  it('lists live tokens newest first, without hashes', async () => {
    const { manager, userId, db } = setup();
    const other = addUser(db, 'eve@example.com');
    const a = await issue(manager, userId, ['posts:read']);
    const b = await issue(manager, userId, ['posts:write']);
    const c = await issue(manager, userId);
    await issue(manager, other);
    await manager.revoke(userId, c.id);
    const list = await manager.list(userId);
    expect(list.map((t) => t.id)).toEqual([b.id, a.id]);
    expect(list[0]).toEqual({ id: b.id, name: 'cli', scopes: ['posts:write'], lastUsedAt: null, expiresAt: b.expiresAt });
    expect(JSON.stringify(list)).not.toMatch(/hash/);
  });

  it('revokeAll revokes every live token of a user', async () => {
    const { manager, guard, userId } = setup();
    const a = await issue(manager, userId);
    const b = await issue(manager, userId);
    expect(await manager.revokeAll(userId)).toBe(2);
    expect(await guard.authenticate(bearer(a.plainText))).toBeNull();
    expect(await guard.authenticate(bearer(b.plainText))).toBeNull();
  });
});

describe('TokenGuard', () => {
  it('authenticates a valid bearer token as a token principal with its scopes', async () => {
    const { manager, guard, userId } = setup();
    const t = await issue(manager, userId, ['posts:read']);
    const p = await guard.authenticate(bearer(t.plainText));
    expect(p).toEqual({ id: userId, email: 'ana@example.com', emailVerifiedAt: null, via: 'token', scopes: ['posts:read'] });
  });

  it('ignores a token in the query string (?token= / ?access_token=) and in cookies', async () => {
    const { manager, guard, userId } = setup();
    const t = await issue(manager, userId);
    const enc = encodeURIComponent(t.plainText);
    expect(await guard.authenticate(fakeCtx({ url: `https://app.example.com/api?token=${enc}&access_token=${enc}` }))).toBeNull();
    expect(await guard.authenticate(fakeCtx({ headers: { Cookie: `token=${enc}` } }))).toBeNull();
  });

  it('returns null (never throws) for garbage', async () => {
    const { guard } = setup();
    for (const h of ['Bearer', 'Bearer x', 'Bearer sb_1_', 'Token sb_1_aaaaaaaaaaaaaaaaaaaaa', `Bearer ${'a'.repeat(5000)}`]) {
      expect(await guard.authenticate(fakeCtx({ headers: { Authorization: h } }))).toBeNull();
    }
  });

  describe('attacks', () => {
    it('guessed id with a wrong secret is refused', async () => {
      const { manager, guard, userId } = setup();
      const t = await issue(manager, userId);
      const secret = parseToken(t.plainText, 'sb_')!.secret;
      const flipped = (secret[0] === 'A' ? 'B' : 'A') + secret.slice(1);
      expect(await guard.authenticate(bearer(`sb_${t.id}_${flipped}`))).toBeNull();
      expect(await guard.authenticate(bearer(`sb_${t.id}_${'A'.repeat(43)}`))).toBeNull();
    });

    it('a valid secret under another token id is refused', async () => {
      const { manager, guard, userId, db } = setup();
      const victim = await issue(manager, addUser(db, 'vic@example.com'), ['posts:write']);
      const mine = await issue(manager, userId, ['posts:read']);
      const mySecret = parseToken(mine.plainText, 'sb_')!.secret;
      expect(await guard.authenticate(bearer(`sb_${victim.id}_${mySecret}`))).toBeNull();
    });

    it('a stolen hash is not a token (the hash itself does not authenticate)', async () => {
      const { manager, guard, userId, db } = setup();
      const t = await issue(manager, userId);
      const row = db.raw.prepare('SELECT token_hash FROM api_tokens WHERE id = ?').get(t.id) as { token_hash: string };
      expect(await guard.authenticate(bearer(`sb_${t.id}_${row.token_hash}`))).toBeNull();
    });

    it('a revoked token stops working on the very next request', async () => {
      const { manager, guard, userId } = setup();
      const t = await issue(manager, userId);
      expect(await guard.authenticate(bearer(t.plainText))).not.toBeNull();
      await manager.revoke(userId, t.id);
      expect(await guard.authenticate(bearer(t.plainText))).toBeNull();
    });

    it('an expired token is refused at the expiry instant', async () => {
      const { manager, guard, userId, clock } = setup();
      const t = await issue(manager, userId, [], 1);
      clock.advance(DAY - 1);
      expect(await guard.authenticate(bearer(t.plainText))).not.toBeNull();
      clock.advance(1);
      expect(await guard.authenticate(bearer(t.plainText))).toBeNull();
    });

    it('an unreadable expires_at fails closed', async () => {
      const { manager, guard, userId, db } = setup();
      const t = await issue(manager, userId);
      db.raw.prepare("UPDATE api_tokens SET expires_at = 'garbage' WHERE id = ?").run(t.id);
      expect(await guard.authenticate(bearer(t.plainText))).toBeNull();
    });

    it('a token whose user was deleted is refused (even if the row survived)', async () => {
      const { manager, guard, userId, db } = setup({ foreignKeys: false });
      const t = await issue(manager, userId);
      db.raw.prepare('DELETE FROM users WHERE id = ?').run(userId);
      expect(db.raw.prepare('SELECT COUNT(*) AS n FROM api_tokens').get()).toEqual({ n: 1 });
      expect(await guard.authenticate(bearer(t.plainText))).toBeNull();
    });

    it('deleting a user cascades its tokens when foreign keys are on', async () => {
      const { manager, guard, userId, db } = setup();
      const t = await issue(manager, userId);
      db.raw.prepare('DELETE FROM users WHERE id = ?').run(userId);
      expect(db.raw.prepare('SELECT COUNT(*) AS n FROM api_tokens').get()).toEqual({ n: 0 });
      expect(await guard.authenticate(bearer(t.plainText))).toBeNull();
    });

    it('scope escalation: a tampered scopes column only grants still-declared scopes', async () => {
      const { manager, guard, userId, db } = setup();
      const t = await issue(manager, userId, ['posts:read']);
      db.raw.prepare(`UPDATE api_tokens SET scopes = '["posts:read","*","admin"]' WHERE id = ?`).run(t.id);
      const p = await guard.authenticate(bearer(t.plainText));
      expect(p?.scopes).toEqual(['posts:read']);
    });

    it('scope escalation: a scope removed from the config stops working at once, * included', async () => {
      const { manager, userId, db, clock } = setup({ scopes: ['posts:read', 'posts:write', '*'] });
      const t = await issue(manager, userId, ['posts:write', '*']);
      const narrower = createTokenGuard({ db, clock, config: { tokens: { enabled: true, scopes: ['posts:read'], defaultTtlDays: 30, prefix: 'sb_' } } });
      const p = await narrower.authenticate(bearer(t.plainText));
      expect(p?.scopes).toEqual([]);
      expect(principalHasScope(p!, 'posts:write')).toBe(false);
    });

    it('corrupt scopes JSON refuses the token', async () => {
      const { manager, guard, userId, db } = setup();
      const t = await issue(manager, userId);
      db.raw.prepare(`UPDATE api_tokens SET scopes = '{nope' WHERE id = ?`).run(t.id);
      expect(await guard.authenticate(bearer(t.plainText))).toBeNull();
    });

    it('timing: unknown id, wrong secret and malformed token do the same crypto work', async () => {
      const calls: string[] = [];
      const spy: TokenCrypto = {
        randomToken: defaultTokenCrypto.randomToken,
        sha256Hex: async (v) => (calls.push('sha256'), sha256Hex(v)),
        timingSafeEqual: (a, b) => (calls.push(`compare:${a.length}:${b.length}`), timingSafeEqual(a, b)),
      };
      const { manager, guard, userId } = setup({ crypto: spy });
      const t = await issue(manager, userId);
      const secret = parseToken(t.plainText, 'sb_')!.secret;

      const trace = async (token: string) => {
        calls.length = 0;
        expect(await guard.authenticate(bearer(token))).toBeNull();
        return [...calls];
      };
      const unknownId = await trace(`sb_${t.id + 1000}_${secret}`);
      const wrongSecret = await trace(`sb_${t.id}_${'B'.repeat(43)}`);
      const malformed = await trace('sb_nope');
      expect(unknownId).toEqual(['sha256', 'compare:64:64']);
      expect(wrongSecret).toEqual(unknownId);
      expect(malformed).toEqual(unknownId);
    });

    it('timing: the compare does not exit early', () => {
      const a = 'a'.repeat(64);
      expect(timingSafeEqual(a, a)).toBe(true);
      expect(timingSafeEqual(a, `b${a.slice(1)}`)).toBe(false);
      expect(timingSafeEqual(a, `${a.slice(1)}b`)).toBe(false);
      expect(timingSafeEqual(a, a.slice(1))).toBe(false);
      expect(timingSafeEqual('', '')).toBe(true);
    });
  });

  describe('last_used_at', () => {
    it('is written at most once per minute', async () => {
      const { manager, guard, userId, db, clock } = setup();
      const t = await issue(manager, userId);
      const writes = () => db.log.filter((l) => l.sql.startsWith('UPDATE api_tokens SET last_used_at')).length;
      const lastUsed = () => (db.raw.prepare('SELECT last_used_at FROM api_tokens WHERE id = ?').get(t.id) as { last_used_at: string | null }).last_used_at;

      await guard.authenticate(bearer(t.plainText));
      const first = lastUsed();
      expect(first).toBe(clock.now().toISOString());
      expect(writes()).toBe(1);

      clock.advance(TOUCH_INTERVAL_MS - 1);
      await guard.authenticate(bearer(t.plainText));
      await guard.authenticate(bearer(t.plainText));
      expect(writes()).toBe(1);
      expect(lastUsed()).toBe(first);

      clock.advance(1);
      await guard.authenticate(bearer(t.plainText));
      expect(writes()).toBe(2);
      expect(lastUsed()).toBe(clock.now().toISOString());
      expect((await manager.list(userId))[0]?.lastUsedAt).toBe(clock.now().toISOString());
    });

    it('the conditional UPDATE refuses a second write within the minute (concurrent requests)', async () => {
      const { manager, guard, userId, db, clock } = setup();
      const t = await issue(manager, userId);
      await guard.authenticate(bearer(t.plainText));
      const threshold = new Date(clock.now().getTime() - TOUCH_INTERVAL_MS).toISOString();
      const r = await db.execute('UPDATE api_tokens SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at <= ?)', [clock.now().toISOString(), t.id, threshold]);
      expect(r.changes).toBe(0);
    });

    it('a refused token is never touched', async () => {
      const { manager, guard, userId, db } = setup();
      const t = await issue(manager, userId);
      await manager.revoke(userId, t.id);
      await guard.authenticate(bearer(t.plainText));
      expect(db.log.some((l) => l.sql.startsWith('UPDATE api_tokens SET last_used_at'))).toBe(false);
    });
  });
});

describe('middleware', () => {
  const session: Principal = { id: 1, email: 'a@b.c', emailVerifiedAt: null, via: 'session', scopes: '*' };

  it('auth:token sets ctx.user from the bearer token', async () => {
    const { manager, guard, userId } = setup();
    const t = await issue(manager, userId);
    const ctx = bearer(t.plainText);
    const next = vi.fn(ok);
    await tokenAuthMiddleware(guard)(ctx, next);
    expect(next).toHaveBeenCalledOnce();
    expect(ctx.user?.via).toBe('token');
  });

  it('auth:token answers 401 without a valid token, even with a session user', async () => {
    const { guard } = setup();
    const next = vi.fn(ok);
    await expect(tokenAuthMiddleware(guard)(fakeCtx(), next)).rejects.toMatchObject({ code: 'unauthenticated', status: 401 });
    await expect(tokenAuthMiddleware(guard)(fakeCtx({ user: session }), next)).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(tokenAuthMiddleware(guard)(fakeCtx({ url: 'https://x.test/?token=sb_1_aaaaaaaaaaaaaaaaaaaaaaaa' }), next)).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(next).not.toHaveBeenCalled();
  });

  it('scope:<name> lets through a token carrying it, 403 otherwise (escalation)', async () => {
    const { manager, guard, userId } = setup();
    const t = await issue(manager, userId, ['posts:read']);
    const ctx = bearer(t.plainText);
    ctx.user = await guard.authenticate(ctx);
    const next = vi.fn(ok);
    await scopeMiddleware('posts:read')(ctx, next);
    expect(next).toHaveBeenCalledOnce();
    await expect(scopeMiddleware('posts:write')(ctx, next)).rejects.toMatchObject({ code: 'forbidden', status: 403, params: { scope: 'posts:write' } });
    expect(next).toHaveBeenCalledOnce();
  });

  it('scope:<name> passes a declared * token and a session; 401 for no user', async () => {
    const { manager, guard, userId } = setup({ scopes: ['posts:read', '*'] });
    const t = await issue(manager, userId, ['*']);
    const ctx = bearer(t.plainText);
    ctx.user = await guard.authenticate(ctx);
    const next = vi.fn(ok);
    await scopeMiddleware('anything')(ctx, next);
    await scopeMiddleware('posts:write')(fakeCtx({ user: session }), next);
    expect(next).toHaveBeenCalledTimes(2);
    await expect(scopeMiddleware('posts:read')(fakeCtx(), next)).rejects.toMatchObject({ code: 'unauthenticated' });
  });
});

describe('messages', () => {
  it('has every key in es and en', () => {
    expect(Object.keys(tokenMessages.es).sort()).toEqual(Object.keys(tokenMessages.en).sort());
  });
});

describe('actingAs() test hook (readTestPrincipal from @solobrand/http)', async () => {
  const { encodeTestPrincipal, TEST_KEY_HEADER, TEST_PRINCIPAL_HEADER } = await import('@solobrand/http');
  const KEY = '78156f336689806ca973066670ea3757b93d42e3a8137ff07d9446a85ffc4987'; // SEC-013: a generateTestKey()-shaped key; trivial keys no longer enable the hook
  const enabled = { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: KEY };
  const tokenUser: Principal = { id: 7, email: 't@example.com', emailVerifiedAt: null, via: 'token', scopes: ['posts:read', 'admin'] };
  const acting = (p: Principal, env: Record<string, unknown>, key = KEY, extra: Record<string, string> = {}) =>
    fakeCtx({ url: 'https://app.test/api/things', env, headers: { [TEST_PRINCIPAL_HEADER]: encodeTestPrincipal(p), [TEST_KEY_HEADER]: key, ...extra } });

  it('is read first when SOLOBRAND_TESTING=1 and the key matches; scopes cut to the declared ones', async () => {
    const { guard } = setup();
    expect(await guard.authenticate(acting(tokenUser, enabled))).toEqual({ ...tokenUser, scopes: ['posts:read'] });
  });

  it('never authenticates outside SOLOBRAND_TESTING=1 (production env), nor with a wrong or short key', async () => {
    const { guard } = setup();
    for (const env of [{}, { SOLOBRAND_TEST_KEY: KEY }, { SOLOBRAND_TESTING: 'true', SOLOBRAND_TEST_KEY: KEY }, { SOLOBRAND_TESTING: 1, SOLOBRAND_TEST_KEY: KEY }, { SOLOBRAND_TESTING: '1' }, { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: 'short' }]) {
      expect(await guard.authenticate(acting(tokenUser, env))).toBeNull();
    }
    expect(await guard.authenticate(acting(tokenUser, enabled, 'x'.repeat(40)))).toBeNull();
    await expect(tokenAuthMiddleware(guard)(acting(tokenUser, {}), ok)).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('a session principal does not count for the token guard', async () => {
    const { guard } = setup();
    expect(await guard.authenticate(acting({ ...tokenUser, via: 'session', scopes: '*' }, enabled))).toBeNull();
  });

  it('a * principal keeps * only if declared', async () => {
    const strict = setup();
    expect((await strict.guard.authenticate(acting({ ...tokenUser, scopes: '*' }, enabled)))?.scopes).toEqual([]);
    const open = setup({ scopes: ['posts:read', '*'] });
    expect((await open.guard.authenticate(acting({ ...tokenUser, scopes: '*' }, enabled)))?.scopes).toEqual(['*']);
  });

  it('when the hook gives null the real bearer check still runs', async () => {
    const { manager, guard, userId } = setup();
    const t = await issue(manager, userId);
    const ctx = fakeCtx({ env: {}, headers: { Authorization: `Bearer ${t.plainText}`, [TEST_PRINCIPAL_HEADER]: encodeTestPrincipal(tokenUser), [TEST_KEY_HEADER]: KEY } });
    expect((await guard.authenticate(ctx))?.id).toBe(userId);
  });

  it('can be turned off with readTestPrincipal: false', async () => {
    const { db, clock, config } = setup();
    const off = createTokenGuard({ db, clock, config, readTestPrincipal: false });
    expect(await off.authenticate(acting(tokenUser, enabled))).toBeNull();
  });
});
