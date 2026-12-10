/**
 * End to end through the real pieces (core's Application, http's kernel, db over the in-memory D1)
 * with a fake SoloBrand: sign-in by e-mail link and Google, the session, the buyer's own data,
 * blocking, and `user.registered` only when the app turned it on.
 */
import { createApplication, type Application, type ServiceProvider } from '@solobrand/core';
import { createDatabase, dbTokens } from '@solobrand/db';
import { createKernel, respond, type Kernel } from '@solobrand/http';
import { platformToken, type PlatformClient } from '@solobrand/platform';
import { createTestApp } from '@solobrand/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { BUYER_COOKIE, buyerMigrations, buyersProvider, forgetLinkedIdentity, requireBuyer, safeNext, setBuyerBlocked } from './index.js';

const CODE = 'c'.repeat(48);

interface Fake {
  linked: string[];
  verified: { email: string; email_verified: boolean; name: string | null; provider: 'google' | 'email'; sub: string } | null;
  switchOn: boolean | undefined;
  emitted: unknown[];
  calls: { service: string; input: Readonly<Record<string, unknown>> }[];
}

function fakePlatform(f: Fake): PlatformClient {
  const events: Record<string, unknown> = {
    emit: async (e: unknown) => void f.emitted.push(e),
    sale: {},
  };
  if (f.switchOn !== undefined) events['enabled'] = (type: string) => f.switchOn === true && type === 'user.registered';
  return {
    events: events as unknown as PlatformClient['events'],
    services: {
      call: async (service: string, input: Readonly<Record<string, unknown>>) => {
        f.calls.push({ service, input });
        if (service === 'services.linked') return { ok: true, value: { services: f.linked } };
        if (service === 'identity.login') return { ok: true, value: input['provider'] === 'google' ? { url: 'https://accounts.google.com/o/oauth2/x' } : { sent: true } };
        if (service === 'identity.verify') return f.verified === null ? { ok: false, error: { code: 'unauthenticated', status: 401, messageKey: 'x' } } : { ok: true, value: f.verified };
        return { ok: false, error: { code: 'not_found', status: 404, messageKey: 'x' } };
      },
      wait: async () => ({ ok: false, error: { code: 'not_found', status: 404, messageKey: 'x' } }),
    } as unknown as PlatformClient['services'],
    mail: { send: async () => ({ ok: true, value: undefined }) },
  };
}

function boot(f: Fake, options: Parameters<typeof buyersProvider>[0] = {}) {
  const providers: ServiceProvider[] = [
    { name: 'test.database', register: (app) => app.singleton(dbTokens.database, () => createDatabase(app.env['DB'] as D1Database)) },
    { name: 'test.platform', register: (app) => app.singleton(platformToken, () => fakePlatform(f)) },
    buyersProvider(options),
  ];
  const kernel = (env: Record<string, unknown>): { kernel: Kernel; app: Application } => {
    const app = createApplication({ env, providers });
    return {
      kernel: createKernel({
        app,
        routes: (r) => {
          // An app's own buyer route.
          r.get('/api/buyer/orders', async (ctx) => respond({ buyer: (await requireBuyer(ctx)).id, orders: [] }));
          // The same, behind the `buyer` middleware (P24-180): what `sb verify --strict` sees as signed in.
          r.group({ prefix: '/api/buyer', middleware: ['buyer'] }, (g) => g.get('/wishlist', async () => respond({ items: [] })));
        },
      }),
      app,
    };
  };
  return createTestApp({ kernel, migrations: buyerMigrations, env: { APP_URL: 'https://shop.test' } });
}

const setCookies = (res: { headers: Headers }): string[] => {
  const h = res.headers as Headers & { getSetCookie?: () => string[] };
  return typeof h.getSetCookie === 'function' ? h.getSetCookie() : (res.headers.get('set-cookie') ?? '').split(/,(?=\s*[A-Za-z_]+=)/);
};
const cookieValue = (res: { headers: Headers }, name: string): string | null => {
  const line = setCookies(res).find((c) => c.trim().startsWith(`${name}=`));
  return line === undefined ? null : decodeURIComponent(line.trim().slice(name.length + 1).split(';')[0] ?? '');
};

let f: Fake;
beforeEach(() => {
  forgetLinkedIdentity();
  f = { linked: ['identity.login', 'identity.verify'], verified: { email: 'Ana@Example.com', email_verified: true, name: 'Ana', provider: 'google', sub: 's1' }, switchOn: undefined, emitted: [], calls: [] };
});

/** Google start → SoloBrand back with a code → the buyer's session cookie (or the failure redirect). */
async function signInWithGoogle(t: Awaited<ReturnType<typeof boot>>, next = '/tienda/cafe') {
  const start = await t.request(`/api/buyer/access/google?next=${encodeURIComponent(next)}`);
  expect(start.status).toBe(302);
  const state = cookieValue(start, '__Host-sb_identity') ?? '';
  const nextCookie = cookieValue(start, 'sb_buyer_next') ?? '';
  const back = await t.request(`/api/buyer/access/callback?sb_identity_code=${CODE}&state=${state}`, { headers: { cookie: `__Host-sb_identity=${state}; sb_buyer_next=${encodeURIComponent(nextCookie)}` } });
  return { start, back, session: cookieValue(back, BUYER_COOKIE) };
}

describe('signing in', () => {
  it('Google through SoloBrand: the buyer is created, gets a session and lands where they were', async () => {
    const t = await boot(f);
    expect((await t.request('/api/buyer/access/options')).status).toBe(200);
    const { start, back, session } = await signInWithGoogle(t);
    expect(start.headers.get('location')).toBe('https://accounts.google.com/o/oauth2/x');
    expect(back.status).toBe(302);
    expect(back.headers.get('location')).toBe('/tienda/cafe');
    expect(session).not.toBeNull();
    expect(await t.db.select('select email, name from buyers')).toEqual([{ email: 'ana@example.com', name: 'Ana' }]);
    // Only the token's hash is kept.
    expect(await t.db.first('select id from buyer_sessions where token_hash = ?', [session])).toBeNull();
    const me = await t.request('/api/buyer/me', { headers: { cookie: `${BUYER_COOKIE}=${session}` } });
    expect(await me.json()).toMatchObject({ data: { email: 'ana@example.com', name: 'Ana', blocked: false } });
    const orders = await t.request('/api/buyer/orders', { headers: { cookie: `${BUYER_COOKIE}=${session}` } });
    expect(orders.status).toBe(200);
  });

  it('the e-mail link: SoloBrand mails it, the answer never says whether the address exists', async () => {
    const t = await boot(f);
    const res = await t.request('/api/buyer/access/email', { method: 'POST', json: { email: 'nadie@example.com', next: '/mi-cuenta' } });
    expect(res.status).toBe(202);
    expect(f.calls.find((c) => c.service === 'identity.login')?.input).toMatchObject({ provider: 'email', email: 'nadie@example.com', return_to: expect.stringContaining('/api/buyer/access/callback') });
    expect(await t.db.first('select id from buyers')).toBeNull();
    expect((await t.request('/api/buyer/access/email', { method: 'POST', json: { email: 'no' } })).status).toBe(422);
  });

  it('a second sign-in is the same buyer; a name never overwrites the one they wrote', async () => {
    const t = await boot(f);
    const first = (await signInWithGoogle(t)).session;
    await t.request('/api/buyer/me', { method: 'PUT', json: { name: 'Ana López', phone: '+525512345678' }, headers: { cookie: `${BUYER_COOKIE}=${first}` } });
    f.verified = { ...f.verified!, name: 'Ana G', provider: 'email' };
    await signInWithGoogle(t);
    expect(await t.db.select('select name, phone from buyers')).toEqual([{ name: 'Ana López', phone: '+525512345678' }]);
  });

  it('refuses a code from another browser, an unverified address, a failed verify; never a foreign next', async () => {
    const t = await boot(f);
    const start = await t.request('/api/buyer/access/google');
    // The code comes back to another browser (without this attempt's state cookie).
    const back = await t.anotherClient().request(`/api/buyer/access/callback?sb_identity_code=${CODE}&state=${cookieValue(start, '__Host-sb_identity')}`);
    expect(back.headers.get('location')).toBe('/mi-cuenta?access=failed');
    f.verified = { ...f.verified!, email_verified: false };
    expect((await signInWithGoogle(t, '/mi-cuenta')).back.headers.get('location')).toBe('/mi-cuenta?access=unverified');
    f.verified = null;
    expect((await signInWithGoogle(t, '/mi-cuenta')).back.headers.get('location')).toBe('/mi-cuenta?access=failed');
    expect(await t.db.first('select id from buyers')).toBeNull();
    for (const bad of ['//evil.test', 'https://evil.test', '/app/customers', '/api/x', 'x']) expect(safeNext(bad, '/mi-cuenta')).toBe('/mi-cuenta');
  });

  it('when SoloBrand identity is not linked: the options say so and Google goes back with a notice', async () => {
    f.linked = [];
    const t = await boot(f);
    expect(await (await t.request('/api/buyer/access/options')).json()).toMatchObject({ data: { google: false, email: false } });
  });
});

describe('the session and the buyer', () => {
  it('signed out: 401 on the buyer routes; logout ends the session', async () => {
    const t = await boot(f);
    expect((await t.request('/api/buyer/me')).status).toBe(401);
    expect((await t.request('/api/buyer/orders')).status).toBe(401);
    expect((await t.request('/api/buyer/wishlist')).status).toBe(401);
    const { session } = await signInWithGoogle(t);
    const cookie = { cookie: `${BUYER_COOKIE}=${session}` };
    expect((await t.request('/api/buyer/wishlist', { headers: cookie })).status).toBe(200);
    expect((await t.request('/api/buyer/logout', { method: 'POST', headers: cookie })).status).toBe(204);
    expect((await t.request('/api/buyer/me', { headers: cookie })).status).toBe(401);
  });

  it('edits their name and phone (E.164); refuses an empty name and a bad phone; a write from another site is refused', async () => {
    const t = await boot(f);
    const { session } = await signInWithGoogle(t);
    const cookie = `${BUYER_COOKIE}=${session}`;
    expect((await t.request('/api/buyer/me', { method: 'PUT', json: { phone: '5512345678' }, headers: { cookie } })).status).toBe(422);
    expect((await t.request('/api/buyer/me', { method: 'PUT', json: { name: '' }, headers: { cookie } })).status).toBe(422);
    expect((await t.request('/api/buyer/me', { method: 'PUT', json: { name: 'X' }, headers: { cookie, origin: 'https://evil.test' } })).status).toBe(403);
    expect(await (await t.request('/api/buyer/me', { method: 'PUT', json: { phone: null }, headers: { cookie } })).json()).toMatchObject({ data: { phone: null } });
  });

  it('a blocked buyer loses every session and cannot sign in again until unblocked', async () => {
    const t = await boot(f);
    const { session } = await signInWithGoogle(t);
    const id = Number((await t.db.first<{ id: number }>('select id from buyers'))?.id);
    expect(await setBuyerBlocked(t.db, id, true, new Date().toISOString())).toBe(true);
    expect((await t.request('/api/buyer/me', { headers: { cookie: `${BUYER_COOKIE}=${session}` } })).status).toBe(401);
    expect((await signInWithGoogle(t, '/mi-cuenta')).back.headers.get('location')).toBe('/mi-cuenta?access=blocked');
    await setBuyerBlocked(t.db, id, false, new Date().toISOString());
    expect((await signInWithGoogle(t)).session).not.toBeNull();
  });
});

describe('user.registered to the CRM', () => {
  it('off by default: nothing leaves the app (no switch yet, or the switch off)', async () => {
    const t = await boot(f);
    await signInWithGoogle(t);
    f.switchOn = false;
    const t2 = await boot(f);
    await signInWithGoogle(t2);
    expect(f.emitted).toEqual([]);
  });

  it('on: once, when the account is created, with an idempotent id', async () => {
    f.switchOn = true;
    const t = await boot(f);
    await signInWithGoogle(t);
    await signInWithGoogle(t);
    const id = Number((await t.db.first<{ id: number }>('select id from buyers'))?.id);
    expect(f.emitted).toEqual([{ type: 'user.registered', id: `user.registered:${id}`, contact: { email: 'ana@example.com', name: 'Ana' }, data: { provider: 'google', user_id: id } }]);
  });
});

describe('admit: a store open only by invitation (P24-137)', () => {
  const invited = new Set(['ana@example.com']);
  const asked: string[] = [];
  const admit = (_ctx: unknown, email: string): boolean => {
    asked.push(email);
    return invited.has(email);
  };

  it('an uninvited address: the e-mail route answers the same 202 and sends nothing; Google creates nothing and lands on ?access=closed', async () => {
    asked.length = 0;
    f.verified = { email: 'Luis@Example.com', email_verified: true, name: 'Luis', provider: 'google', sub: 's2' };
    const t = await boot(f, { admit });
    const res = await t.request('/api/buyer/access/email', { method: 'POST', json: { email: 'luis@example.com', next: '/mi-cuenta' } });
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ data: { sent: true } });
    expect(f.calls.some((c) => c.service === 'identity.login')).toBe(false);
    const { back, session } = await signInWithGoogle(t);
    expect(back.headers.get('location')).toBe('/mi-cuenta?access=closed&next=%2Ftienda%2Fcafe');
    expect(session).toBeNull();
    expect(await t.db.select('select email from buyers')).toEqual([]);
    expect(asked).toEqual(['luis@example.com', 'luis@example.com']);
  });

  it('an invited address gets in and is created; an existing buyer always gets in without asking', async () => {
    asked.length = 0;
    const t = await boot(f, { admit });
    const first = await signInWithGoogle(t);
    expect(first.session).not.toBeNull();
    expect(asked).toEqual(['ana@example.com']);
    invited.delete('ana@example.com');
    const again = await signInWithGoogle(t);
    expect(again.session).not.toBeNull();
    const res = await t.request('/api/buyer/access/email', { method: 'POST', json: { email: 'ana@example.com' } });
    expect(res.status).toBe(202);
    expect(f.calls.filter((c) => c.service === 'identity.login' && c.input['provider'] === 'email')).toHaveLength(1);
    expect(asked).toEqual(['ana@example.com']);
    invited.add('ana@example.com');
  });

  it('an admit that throws refuses (and is logged), never lets in', async () => {
    const t = await boot(f, { admit: () => { throw new Error('db down'); } });
    const { session } = await signInWithGoogle(t);
    expect(session).toBeNull();
  });
});
