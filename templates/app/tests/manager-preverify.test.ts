/**
 * Someone registers a manager's e-mail first (open registration) and keeps the session. Registration
 * mails «verify your e-mail» to the real manager, who may click it. Verifying needs the account's own
 * session (@solobrand/auth, SB·7.22), so that click verifies nothing: the account stays unverified,
 * and every door that asks for a verified manager (team.manage → /api/plugins, door A, the MCP's
 * team) keeps refusing it. The manager's own session does verify.
 */
import { signEvent } from '@solobrand/platform';
import { assertStatus, type TestApp } from '@solobrand/testing';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { makeApp, registerAndLogin } from './support.js';

const KEY = 'test-only-not-a-real-key-0123456789abcdef';

/** A link like the one register mails to `email` (its hash stored, the token returned). */
async function mailedLink(t: TestApp, email: string): Promise<string> {
  const token = `link${'x'.repeat(40)}${Math.random().toString(36).slice(2)}`;
  const user = await t.db.first<{ id: number }>('select id from users where email = ?', [email]);
  const at = t.app.clock.now().getTime();
  await t.db.execute('insert into email_verifications (token_hash, user_id, expires_at, used_at, created_at) values (?, ?, ?, null, ?)', [
    createHash('sha256').update(token).digest('hex'),
    user?.id ?? 0,
    new Date(at + 3_600_000).toISOString(),
    new Date(at).toISOString(),
  ]);
  return token;
}

async function doorA(t: TestApp, n: number): Promise<{ result?: { error?: { code: string } }; actions?: unknown[] }> {
  const body = JSON.stringify({ v: 1, id: `call-00000000${n}`, op: 'actions.list', actor: { email: 'boss@example.com', role: 'owner' } });
  const now = Math.floor(t.app.clock.now().getTime() / 1000);
  const res = await t.request('/api/solobrand/actions', { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-SoloBrand-Signature': await signEvent(KEY, now, body) } });
  assertStatus(res, 200);
  return res.json();
}

const verifiedAt = async (t: TestApp): Promise<unknown> => (await t.db.first<{ v: unknown }>("select email_verified_at as v from users where email = 'boss@example.com'"))?.v;

describe("a manager's e-mail registered by someone else (SB·7.22)", () => {
  it('the manager opening the mailed link with no session, or signed in to another account, verifies nothing', async () => {
    const t = await makeApp({ SOLOBRAND_ACTIONS_KEY: KEY, APP_MANAGERS: 'boss@example.com' });
    await registerAndLogin(t, 'boss@example.com'); // the attacker, session kept on `t`
    const link = await mailedLink(t, 'boss@example.com');

    const guest = t.anotherClient();
    await guest.request('/auth/csrf');
    assertStatus(await guest.request('/auth/email/verify', { method: 'POST', json: { token: link } }), 401);

    const other = t.anotherClient();
    await registerAndLogin(other, 'boss.personal@example.com');
    assertStatus(await other.request('/auth/email/verify', { method: 'POST', json: { token: link } }), 422);

    expect(await verifiedAt(t)).toBeNull();
    assertStatus(await t.request('/api/plugins'), 403);
    expect((await doorA(t, 1)).result?.error?.code).toBe('forbidden');
  });

  it("the account's own session verifies it (the legitimate case)", async () => {
    const t = await makeApp({ SOLOBRAND_ACTIONS_KEY: KEY, APP_MANAGERS: 'boss@example.com' });
    await registerAndLogin(t, 'boss@example.com');
    const link = await mailedLink(t, 'boss@example.com');
    assertStatus(await t.request('/auth/email/verify', { method: 'POST', json: { token: link } }), 200);
    expect(await verifiedAt(t)).not.toBeNull();
    assertStatus(await t.request('/api/plugins'), 200);
    expect(Array.isArray((await doorA(t, 2)).actions)).toBe(true);
  });
});
