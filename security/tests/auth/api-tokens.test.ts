/** T-AU-7, T-AU-10, T-AU-11, T-AC-5 — API tokens attacked through the public guard/manager. */
import { describe, expect, it } from 'vitest';
import type { Principal } from '@solobrand/http';
import { createTokenGuard, createTokenManager, scopeMiddleware, sha256Hex } from '../targets.js';
import { APP, ctx, run } from '../helpers/context.js';
import { sqliteDb } from '../helpers/sqlite.js';

const SCHEMA = [
  'CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT, email_verified_at TEXT, created_at TEXT)',
  `CREATE TABLE api_tokens (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, scopes TEXT NOT NULL, last_used_at TEXT, expires_at TEXT, revoked_at TEXT, created_at TEXT NOT NULL)`,
];

async function setup() {
  const db = sqliteDb(SCHEMA);
  for (const e of ['ana@example.test', 'bob@example.test']) db.raw.prepare('INSERT INTO users (email) VALUES (?)').run(e);
  const options = { db, config: { tokens: { scopes: ['posts:read', 'posts:write'], defaultTtlDays: 30, prefix: 'sb_' } } };
  const manager = createTokenManager(options);
  const guard = createTokenGuard(options);
  const issue = async (userId: number, scopes = ['posts:read']) => {
    const r = await manager.issue(userId, 'cli', scopes);
    if (!r.ok) throw new Error('issue failed');
    return r.value;
  };
  const as = (headers: Record<string, string>, url = `${APP}/api/posts`) => guard.authenticate(ctx({ headers, url }));
  return { db, manager, guard, issue, as };
}

describe('token storage (T-AU-7)', () => {
  it('no column of api_tokens contains the plain token or its secret', async () => {
    const { db, issue } = await setup();
    const t = await issue(1);
    const secret = t.plainText.split('_').slice(2).join('_');
    const dump = JSON.stringify(db.raw.prepare('SELECT * FROM api_tokens').all());
    expect(dump).not.toContain(t.plainText);
    expect(dump).not.toContain(secret);
    expect(dump).toContain(await sha256Hex(secret));
  });

  it('a stolen hash is not a credential', async () => {
    const { db, issue, as } = await setup();
    const t = await issue(1);
    const { token_hash } = db.raw.prepare('SELECT token_hash FROM api_tokens WHERE id = ?').get(t.id) as { token_hash: string };
    expect(await as({ Authorization: `Bearer sb_${t.id}_${token_hash}` })).toBeNull();
  });

  it('list() never returns a hash or the secret', async () => {
    const { manager, issue } = await setup();
    const t = await issue(1);
    const listed = JSON.stringify(await manager.list(1));
    expect(listed).not.toMatch(/[0-9a-f]{64}/);
    expect(listed).not.toContain(t.plainText.slice(-20));
  });
});

describe('where a token is read from (T-AU-10)', () => {
  it.each([
    ['query ?token=', (p: string) => ({ headers: {}, url: `${APP}/api/posts?token=${p}` })],
    ['query ?access_token=', (p: string) => ({ headers: {}, url: `${APP}/api/posts?access_token=${p}` })],
    ['cookie', (p: string) => ({ headers: { Cookie: `token=${p}` }, url: `${APP}/api/posts` })],
    ['X-Api-Key', (p: string) => ({ headers: { 'X-Api-Key': p }, url: `${APP}/api/posts` })],
    ['Basic auth', (p: string) => ({ headers: { Authorization: `Basic ${btoa(`${p}:`)}` }, url: `${APP}/api/posts` })],
  ])('a valid token sent by %s is ignored', async (_how, place) => {
    const { issue, as } = await setup();
    const t = await issue(1);
    const { headers, url } = place(t.plainText);
    expect(await as(headers, url)).toBeNull();
  });

  it('two credentials in one header do not authenticate', async () => {
    const { issue, as } = await setup();
    const a = await issue(1);
    expect(await as({ Authorization: `Bearer ${a.plainText}, Bearer ${a.plainText}` })).toBeNull();
    expect(await as({ Authorization: `Bearer ${a.plainText} extra` })).toBeNull();
  });
});

describe('lifecycle (T-AU-11)', () => {
  it('a token moved onto another id (id swap) does not authenticate', async () => {
    const { issue, as } = await setup();
    const a = await issue(1);
    const b = await issue(2);
    const secretA = a.plainText.split('_').slice(2).join('_');
    expect(await as({ Authorization: `Bearer sb_${b.id}_${secretA}` })).toBeNull();
  });

  it('revoked → refused on the very next request; another user cannot revoke it (IDOR)', async () => {
    const { manager, issue, as } = await setup();
    const t = await issue(1);
    expect(await manager.revoke(2, t.id)).toBe(false);
    expect(await as({ Authorization: `Bearer ${t.plainText}` })).not.toBeNull();
    expect(await manager.revoke(1, t.id)).toBe(true);
    expect(await as({ Authorization: `Bearer ${t.plainText}` })).toBeNull();
  });

  it('deleting the user kills the token', async () => {
    const { db, issue, as } = await setup();
    const t = await issue(1);
    db.raw.exec('PRAGMA foreign_keys = OFF');
    db.raw.prepare('DELETE FROM users WHERE id = 1').run();
    expect(await as({ Authorization: `Bearer ${t.plainText}` })).toBeNull();
  });
});

describe('scopes (T-AC-5)', () => {
  it('cannot mint a token with an undeclared scope or a wildcard', async () => {
    const { manager } = await setup();
    for (const scopes of [['admin'], ['*'], ['posts:read', 'posts:*'], ['POSTS:READ']]) {
      const r = await manager.issue(1, 'x', scopes);
      expect(r.ok, JSON.stringify(scopes)).toBe(false);
    }
  });

  it('a read token is 403 on a write route; a tampered scopes column cannot escalate', async () => {
    const { db, issue, as } = await setup();
    const t = await issue(1, ['posts:read']);
    db.raw.prepare('UPDATE api_tokens SET scopes = ? WHERE id = ?').run('["posts:read","*","admin"]', t.id);
    const user = (await as({ Authorization: `Bearer ${t.plainText}` })) as Principal;
    expect(user.scopes).toEqual(['posts:read']);
    const r = await run(scopeMiddleware('posts:write'), ctx({ user }));
    expect(r.status).toBe(403);
  });
});
