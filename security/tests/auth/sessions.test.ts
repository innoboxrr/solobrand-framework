/** T-AU-4, T-AU-5, T-AU-6, T-AU-7, T-BR-1 — cookie sessions through the public SessionManager. */
import { describe, expect, it } from 'vitest';
import type { User } from '@solobrand/auth';
import { createSessionManager, csrf, sha256Hex } from '../targets.js';
import { APP, ctx, run } from '../helpers/context.js';
import { authDb } from '../helpers/auth-db.js';

const NAME = '__Host-sb_session';

class Clock {
  t = Date.parse('2026-11-28T12:00:00.000Z');
  now() {
    return new Date(this.t);
  }
}

function setup() {
  const db = authDb();
  db.raw.prepare("INSERT INTO users (email) VALUES ('ana@x.test'), ('bob@x.test')").run();
  const clock = new Clock();
  const sessions = createSessionManager({ db, clock });
  const user = (id: number): User => ({ id, email: id === 1 ? 'ana@x.test' : 'bob@x.test', name: null, email_verified_at: null, created_at: '' });
  /** Logs in on a request carrying `cookie`; returns the new token and the Set-Cookie line. */
  const login = async (id: number, cookie?: string) => {
    const c = ctx({ method: 'POST', headers: cookie ? { Cookie: cookie } : {} });
    await sessions.login(c, user(id));
    const { pendingSessionCookies } = await import('../../../packages/auth/src/sessions/index.js');
    const line = pendingSessionCookies(c).at(-1) ?? '';
    const token = new RegExp(`^${NAME}=([^;]*)`).exec(line)?.[1] ?? '';
    return { token, line };
  };
  const whoami = (token: string) => sessions.user(ctx({ headers: { Cookie: `${NAME}=${token}` } }));
  return { db, clock, sessions, login, whoami };
}

describe('session fixation (T-AU-4)', () => {
  it('a session id planted before login is dead after it', async () => {
    const s = setup();
    const planted = await s.login(2); // attacker's own valid session
    const victim = await s.login(1, `${NAME}=${planted.token}`);
    expect(victim.token).not.toBe(planted.token);
    expect(await s.whoami(planted.token)).toBeNull();
    expect((await s.whoami(victim.token))?.id).toBe(1);
  });

  it('a made-up id is never adopted', async () => {
    const s = setup();
    const chosen = 'A'.repeat(43);
    const victim = await s.login(1, `${NAME}=${chosen}`);
    expect(victim.token).not.toBe(chosen);
    expect(await s.whoami(chosen)).toBeNull();
  });

  it('cookie tossing (two values for the session cookie) authenticates nobody', async () => {
    const s = setup();
    const a = await s.login(1);
    const b = await s.login(2);
    expect(await s.sessions.user(ctx({ headers: { Cookie: `${NAME}=${b.token}; ${NAME}=${a.token}` } }))).toBeNull();
  });
});

describe('cookie attributes (T-AU-5, T-MT-2)', () => {
  it('__Host-, Secure, HttpOnly, Path=/, SameSite Lax|Strict, never Domain', async () => {
    const { line } = await setup().login(1);
    expect(line.startsWith(`${NAME}=`)).toBe(true);
    expect(line).toMatch(/;\s*Secure/i);
    expect(line).toMatch(/;\s*HttpOnly/i);
    expect(line).toMatch(/;\s*Path=\//i);
    expect(line).toMatch(/;\s*SameSite=(Lax|Strict)/i);
    expect(line).not.toMatch(/Domain=/i);
  });

  it('SameSite=None is refused at boot', () => {
    expect(() => createSessionManager({ db: authDb(), config: { sameSite: 'None' as 'Lax' } })).toThrow();
  });
});

describe('expiry and logout (T-AU-6)', () => {
  it('idle timeout and absolute lifetime are enforced server-side', async () => {
    const s = setup();
    const { token } = await s.login(1);
    s.clock.t += 121 * 60_000;
    expect(await s.whoami(token)).toBeNull();

    const s2 = setup();
    const t2 = (await s2.login(1)).token;
    for (let i = 0; i < 31 * 24; i++) {
      s2.clock.t += 60 * 60_000; // active every hour: idle never trips
      await s2.whoami(t2);
    }
    expect(await s2.whoami(t2)).toBeNull();
  });

  it('logout kills the id server-side (a copied cookie is useless after)', async () => {
    const s = setup();
    const { token } = await s.login(1);
    await s.sessions.logout(ctx({ method: 'POST', headers: { Cookie: `${NAME}=${token}` } }));
    expect(await s.whoami(token)).toBeNull();
  });

  it('logoutEverywhere kills every session of that user only', async () => {
    const s = setup();
    const a1 = await s.login(1);
    const a2 = await s.login(1);
    const b = await s.login(2);
    await s.sessions.logoutEverywhere(1);
    expect(await s.whoami(a1.token)).toBeNull();
    expect(await s.whoami(a2.token)).toBeNull();
    expect((await s.whoami(b.token))?.id).toBe(2);
  });
});

describe('storage (T-AU-7)', () => {
  it('the sessions table holds no session id or CSRF token in clear', async () => {
    const s = setup();
    const { token } = await s.login(1);
    const csrfToken = await s.sessions.csrfToken(ctx({ headers: { Cookie: `${NAME}=${token}` } }));
    const dump = JSON.stringify(s.db.raw.prepare('SELECT * FROM sessions').all());
    expect(dump).not.toContain(token);
    expect(dump).not.toContain(csrfToken);
    expect(dump).toContain(await sha256Hex(token));
  });
});

describe('CSRF bound to the session (T-BR-1)', () => {
  it('user B’s valid CSRF token does not work with user A’s cookie', async () => {
    const s = setup();
    const a = await s.login(1);
    const b = await s.login(2);
    const tokenB = await s.sessions.csrfToken(ctx({ headers: { Cookie: `${NAME}=${b.token}` } }));
    const mw = csrf({ tokens: s.sessions });
    const r = await run(mw, ctx({ method: 'POST', headers: { Cookie: `${NAME}=${a.token}`, 'X-CSRF-Token': tokenB, Origin: APP } }));
    expect(r.status).toBe(419);
  });

  it('the CSRF token changes when the session rotates (pre-login token is useless after login)', async () => {
    const s = setup();
    const before = await s.login(2);
    const oldCsrf = await s.sessions.csrfToken(ctx({ headers: { Cookie: `${NAME}=${before.token}` } }));
    const after = await s.login(1, `${NAME}=${before.token}`);
    const mw = csrf({ tokens: s.sessions });
    const r = await run(mw, ctx({ method: 'POST', headers: { Cookie: `${NAME}=${after.token}`, 'X-CSRF-Token': oldCsrf, Origin: APP } }));
    expect(r.status).toBe(419);
  });
});
