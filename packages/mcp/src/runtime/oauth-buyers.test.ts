/**
 * The app's buyers connect their own assistant (P26-22-F2, piece 2): by the same mailed link or
 * Google they use in the store, to the buyers' actions, over their own rows. And what must not cross.
 */
import { ACTION_INVOCATIONS_TABLE, creditsSpentToday, defineAction, type RegisteredAction } from '@solobrand/actions';
import { pkceChallenge } from '@solobrand/auth';
import { BUYER_COOKIE, buyerMigrations, buyersProvider, currentBuyer, findOrCreateBuyer, forgetLinkedIdentity, safeNext, setBuyerBlocked } from '@solobrand/buyers';
import type { ServiceProvider } from '@solobrand/core';
import { dbTokens } from '@solobrand/db';
import type { HttpContext } from '@solobrand/http';
import { platformToken, type PlatformClient } from '@solobrand/platform';
import { beforeEach, describe, expect, it } from 'vitest';
import { Browser, REDIRECT, VERIFIER, type Shown } from './browser.test-helper.js';
import { APP, world, type World } from './world.test-helper.js';

const SCOPES = ['orders:read', 'orders:write', 'team:read'];
const label = (en: string) => ({ es: en, en });

function storeActions(): RegisteredAction<HttpContext>[] {
  const buyers = { buyer: true, scope: 'orders:read' };
  return [
    defineAction<HttpContext>('orders.list_orders', { label: label('List my orders'), kind: 'read', who: buyers, risk: 'safe', undone_by: 'nothing' }, {
      handle: (call) => call.context.container.make(dbTokens.database).select('SELECT id, item FROM orders WHERE buyer_id = ? ORDER BY id', [call.principal.id]),
    }),
    defineAction<HttpContext, { id: number; item: string }>('orders.show_order', { label: label('Show my order'), kind: 'read', record: 'Order', who: buyers, risk: 'safe', undone_by: 'nothing' }, {
      load: (call, id) => call.context.container.make(dbTokens.database).first<{ id: number; item: string }>('SELECT id, item FROM orders WHERE id = ? AND buyer_id = ?', [Number(id), call.principal.id]),
      handle: (_call, _input, order) => order,
    }),
    // Written for the store's own screens: it asks `currentBuyer`, not the principal.
    defineAction<HttpContext>('profile.show_profile', { label: label('Show my profile'), kind: 'read', who: buyers, risk: 'safe', undone_by: 'nothing' }, {
      handle: async (call) => ({ email: (await currentBuyer(call.context))?.email ?? null }),
    }),
    defineAction<HttpContext>('orders.advise_order', { label: label('Advise me'), kind: 'read', who: buyers, risk: 'safe', undone_by: 'nothing', credits: 'metered', services: ['ai.chat'] }, { handle: () => ({ advice: 'x' }) }),
    defineAction<HttpContext>('orders.list_sales', { label: label('List every sale'), kind: 'read', who: { user: true, scope: 'orders:read' }, risk: 'safe', undone_by: 'nothing' }, {
      handle: async (call) => ({ asBuyer: (await currentBuyer(call.context))?.email ?? null, sales: await call.context.container.make(dbTokens.database).select('SELECT id FROM orders') }),
    }),
    defineAction<HttpContext>('team.list_members', { label: label('List the team'), kind: 'read', who: { user: true, scope: 'team:read' }, risk: 'safe', undone_by: 'nothing' }, { handle: () => ({ members: [] }) }),
  ];
}

interface Store {
  w: World;
  /** The links SoloBrand was asked to mail. */
  mailed: { email: string; returnTo: string }[];
  /** Who SoloBrand says came back. */
  verified: { email: string };
}

async function store(options: { admit?: (ctx: HttpContext, email: string) => boolean; customers?: boolean; extra?: RegisteredAction<HttpContext>[] } = {}): Promise<Store> {
  forgetLinkedIdentity();
  const mailed: Store['mailed'] = [];
  const verified = { email: 'luz@example.test' };
  const platform = {
    events: { emit: async () => undefined },
    services: {
      call: async (service: string, input: Readonly<Record<string, string>>) => {
        if (service === 'services.linked') return { ok: true, value: { services: ['identity.login', 'identity.verify'] } };
        if (service === 'identity.login') {
          if (input['provider'] === 'google') return { ok: true, value: { url: 'https://accounts.google.com/o/oauth2/x' } };
          mailed.push({ email: String(input['email']), returnTo: String(input['return_to'] ?? input['returnTo']) });
          return { ok: true, value: { sent: true } };
        }
        return { ok: true, value: { email: verified.email, email_verified: true, name: null, provider: 'email', sub: 's' } };
      },
    },
  } as unknown as PlatformClient;
  const providers: ServiceProvider[] = [{ name: 'test.platform', register: (app) => void app.instance(platformToken, platform) }, buyersProvider(options.admit ? { admit: options.admit } : {})];
  const w = await world({ oauth: true, actions: [...storeActions(), ...(options.extra ?? [])], tokens: { scopes: SCOPES }, providers, migrations: buyerMigrations });
  await w.db.execute('CREATE TABLE orders (id INTEGER PRIMARY KEY, buyer_id INTEGER NOT NULL, item TEXT NOT NULL)');
  await w.turn('team', true);
  if (options.customers !== false) await w.turn('customers', true);
  return { w, mailed, verified };
}

/** What she does with the link in her mail: SoloBrand sends her back with a one-use code. */
async function comeBack(browser: Browser): Promise<Shown> {
  return browser.open(`/api/buyer/access/callback?sb_identity_code=${'c'.repeat(48)}&state=${browser.cookies.get('__Host-sb_identity') ?? ''}`);
}

async function register(w: World): Promise<string> {
  const res = await w.fetch(new Request(`${APP}/auth/oauth/register`, { method: 'POST', body: JSON.stringify({ client_name: 'Claude', redirect_uris: [REDIRECT] }) }));
  return ((await res.json()) as { client_id: string }).client_id;
}

async function url(client: string, over: Record<string, string> = {}): Promise<string> {
  return `/auth/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: REDIRECT, code_challenge: await pkceChallenge(VERIFIER), code_challenge_method: 'S256', state: 'st 1', resource: `${APP}/mcp`, ...over })}`;
}

async function signedInBuyer(s: Store, email: string, client: string): Promise<{ browser: Browser; page: Shown }> {
  const browser = new Browser(s.w);
  s.verified.email = email;
  await browser.submit(await browser.open(await url(client)), 'link', { email });
  return { browser, page: await comeBack(browser) };
}

async function redeem(w: World, client: string, back: Shown): Promise<string> {
  const form = { grant_type: 'authorization_code', client_id: client, code: back.goTo?.searchParams.get('code') ?? '', code_verifier: VERIFIER, redirect_uri: REDIRECT };
  const res = await w.fetch(new Request(`${APP}/auth/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() }));
  expect(res.status).toBe(200);
  return ((await res.json()) as { access_token: string }).access_token;
}

async function connectBuyer(s: Store, email: string): Promise<{ id: number; token: string }> {
  const client = await register(s.w);
  const { browser, page } = await signedInBuyer(s, email, client);
  const token = await redeem(s.w, client, await browser.submit(page, 'allow'));
  const row = await s.w.db.first<{ id: number }>('SELECT id FROM buyers WHERE email = ?', [email]);
  return { id: Number(row?.id), token };
}

async function tools(w: World, token: string): Promise<string[] | number> {
  const res = await w.rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  return res.status !== 200 ? res.status : ((await res.json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name).sort();
}

async function call(w: World, token: string, name: string, args: Record<string, unknown> = {}, headers: Record<string, string> = {}): Promise<Record<string, unknown>> {
  const res = await w.rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { headers });
  return ((await res.json()) as { result: { structuredContent: Record<string, unknown> } }).result.structuredContent;
}

const MINE = ['orders.list_orders', 'orders.show_order', 'profile.show_profile'];

let s: Store;
beforeEach(async () => {
  s = await store();
});

describe('a buyer connects their assistant', () => {
  it('by the mailed link: signs in as in the store, comes back to the consent, and gets only the buyers’ actions over her rows', async () => {
    const client = await register(s.w);
    const browser = new Browser(s.w);
    const first = await browser.open(await url(client));
    expect(first.text).toContain('I am a customer');
    expect(first.text).toContain('type="password"'); // the app's users too
    const sent = await browser.submit(first, 'link', { email: ' Luz@Example.test ' });
    expect(sent.text).toContain('Check your e-mail');
    expect(s.mailed.map((m) => m.email)).toEqual(['luz@example.test']);

    const page = await comeBack(browser);
    expect(page.text).toContain('Your account: luz@example.test');
    expect(page.text).toContain('<li>List my orders</li>');
    expect(page.text).not.toContain('List every sale');
    expect(page.text).not.toContain('team:read');
    const back = await browser.submit(page, 'allow');
    expect(back.goTo?.searchParams.get('state')).toBe('st 1');
    const token = await redeem(s.w, client, back);

    const luz = Number((await s.w.db.first<{ id: number }>('SELECT id FROM buyers'))?.id);
    await s.w.db.execute("INSERT INTO orders (id, buyer_id, item) VALUES (1, ?, 'tea'), (2, ?, 'someone else’s')", [luz, luz + 1]);
    expect(await tools(s.w, token)).toEqual(MINE);
    expect((await call(s.w, token, 'orders.list_orders'))['data']).toEqual([{ id: 1, item: 'tea' }]);
    expect((await call(s.w, token, 'orders.show_order', { id: 1 }))['data']).toEqual({ id: 1, item: 'tea' });
    expect((await call(s.w, token, 'profile.show_profile'))['data']).toEqual({ email: 'luz@example.test' });
    expect(await s.w.db.first(`SELECT principal, surface FROM ${ACTION_INVOCATIONS_TABLE} LIMIT 1`)).toEqual({ principal: `buyer:${luz}`, surface: 'mcp' });
  });

  it('with Google, coming back to the same consent', async () => {
    const client = await register(s.w);
    const browser = new Browser(s.w);
    const first = await browser.open(await url(client));
    const google = (/href="(\/api\/buyer\/access\/google[^"]*)"/.exec(first.text)?.[1] ?? '').replace(/&amp;/g, '&');
    expect((await browser.open(google)).goTo?.host).toBe('accounts.google.com');
    expect((await comeBack(browser)).text).toContain('Your account: luz@example.test');
  });

  it('sees and ends her connections, and can change account', async () => {
    const client = await register(s.w);
    const { browser, page } = await signedInBuyer(s, 'luz@example.test', client);
    const token = await redeem(s.w, client, await browser.submit(page, 'allow'));
    const list = await browser.open('/auth/oauth/connections');
    expect(list.text).toContain('luz@example.test');
    expect((await browser.submit(list, 'disconnect')).text).toContain('You have no connections.');
    expect(await tools(s.w, token)).toBe(401);
    const out = await browser.submit(await browser.open(await url(client)), 'switch');
    expect(out.text).toContain('I am a customer');
    expect(browser.cookies.has(BUYER_COOKIE)).toBe(false);
  });

  it('spends the owner’s credits with a cap of her own', async () => {
    const luz = await connectBuyer(s, 'luz@example.test');
    const sol = await connectBuyer(s, 'sol@example.test');
    expect(await tools(s.w, luz.token)).toEqual(MINE);
    await s.w.cap('*', 2, 1);
    expect(await tools(s.w, luz.token)).toContain('orders.advise_order');
    for (let i = 0; i < 2; i++) expect((await call(s.w, luz.token, 'orders.advise_order'))['ok']).toBe(true);
    expect((await call(s.w, luz.token, 'orders.advise_order'))['error']).toMatchObject({ code: 'credit_cap_reached' });
    expect((await call(s.w, sol.token, 'orders.advise_order'))['ok']).toBe(true);
    expect(await creditsSpentToday(s.w.db, `buyer:${luz.id}`, s.w.clock.now())).toBe(2);
  });
});

describe('attack: what must not cross', () => {
  it('buyer 1 is not user 1: neither gets the other’s actions, whatever scope they hold', async () => {
    const ana = await s.w.user('ana@example.test', SCOPES);
    const luz = await connectBuyer(s, 'luz@example.test');
    expect(luz.id).toBe(ana.id);
    await s.w.db.execute("INSERT INTO orders (id, buyer_id, item) VALUES (1, ?, 'tea')", [luz.id]);
    expect(await tools(s.w, ana.token)).toEqual(['orders.list_sales', 'team.list_members']);
    expect((await call(s.w, ana.token, 'orders.list_orders'))['error']).toMatchObject({ code: 'unknown_action' });
    expect((await call(s.w, luz.token, 'orders.list_sales'))['error']).toMatchObject({ code: 'unknown_action' });
    // A password change of user 1, or deactivating them, is nothing of buyer 1's.
    await s.w.db.execute('UPDATE users SET auth_version = auth_version + 1');
    expect(await tools(s.w, luz.token)).toEqual(MINE);
  });

  it('someone else’s order is not found, like one that does not exist', async () => {
    const luz = await connectBuyer(s, 'luz@example.test');
    const sol = await connectBuyer(s, 'sol@example.test');
    await s.w.db.execute("INSERT INTO orders (id, buyer_id, item) VALUES (1, ?, 'tea')", [luz.id]);
    expect(await call(s.w, sol.token, 'orders.show_order', { id: 1 })).toEqual(await call(s.w, sol.token, 'orders.show_order', { id: 99 }));
  });

  it('a buyer cookie beside a connection’s token never counts', async () => {
    const client = await register(s.w);
    const { browser } = await signedInBuyer(s, 'luz@example.test', client);
    const Cookie = `${BUYER_COOKIE}=${browser.cookies.get(BUYER_COOKIE)}`;
    const sol = await connectBuyer(s, 'sol@example.test');
    expect((await call(s.w, sol.token, 'profile.show_profile', {}, { Cookie }))['data']).toEqual({ email: 'sol@example.test' });
    await s.w.user('ana@example.test', []);
    const team = new Browser(s.w);
    const token = await redeem(s.w, client, await team.submit(await team.signIn(await team.open(await url(client)), 'ana@example.test'), 'allow'));
    expect((await call(s.w, token, 'orders.list_sales', {}, { Cookie }))['data']).toMatchObject({ asBuyer: null });
  });

  it('nothing for buyers while customers are off: not offered, not mailed, and a live connection stops', async () => {
    const luz = await connectBuyer(s, 'luz@example.test');
    await s.w.turn('customers', false);
    expect(await tools(s.w, luz.token)).toBe(404);
    const client = await register(s.w);
    const browser = new Browser(s.w);
    const page = await browser.open(await url(client));
    expect(page.text).not.toContain('I am a customer');
    const before = s.mailed.length;
    expect((await browser.submit(page, 'link', { email: 'luz@example.test' })).status).toBe(403);
    expect(s.mailed).toHaveLength(before);
    expect((await browser.open(await url(client, { as: 'buyer' }))).text).toContain('type="password"');
  });

  it('a blocked buyer: every connection ends, a new one cannot start, and unblocking revives nothing', async () => {
    const luz = await connectBuyer(s, 'luz@example.test');
    const at = s.w.clock.now().toISOString();
    await setBuyerBlocked(s.w.db, luz.id, true, at);
    expect(await tools(s.w, luz.token)).toBe(401);
    const client = await register(s.w);
    const browser = new Browser(s.w);
    await browser.submit(await browser.open(await url(client)), 'link', { email: 'luz@example.test' });
    await comeBack(browser);
    expect(browser.cookies.has(BUYER_COOKIE)).toBe(false);
    await setBuyerBlocked(s.w.db, luz.id, false, at);
    expect(await tools(s.w, luz.token)).toBe(401);
    // Even blocked straight in the table (an app's own panel), the connection is dead while it lasts.
    const sol = await connectBuyer(s, 'sol@example.test');
    await s.w.db.execute('UPDATE buyers SET blocked_at = ? WHERE id = ?', [at, sol.id]);
    expect(await tools(s.w, sol.token)).toBe(401);
  });

  it('another site cannot say yes as a buyer: her page’s own token is required, and the user’s when both are signed in', async () => {
    const client = await register(s.w);
    const { browser, page } = await signedInBuyer(s, 'luz@example.test', client);
    const field = (p: Shown, name: string): string => new RegExp(`name="${name}" value="([^"]*)"`).exec(p.text)?.[1] ?? '';
    const yes: [string, string][] = [['scope', 'orders:read'], ['decision', 'allow']];
    const target = await url(client, { as: 'buyer' });
    const refused = async (form: [string, string][], headers: Record<string, string> = {}): Promise<void> => {
      const res = await browser.open(target, { method: 'POST', form, headers });
      expect(res.goTo).toBeNull();
      expect(res.status).toBeGreaterThanOrEqual(400);
    };
    expect(field(page, '_buyer')).toHaveLength(43);
    await refused(yes);
    await refused([['_buyer', ''], ...yes]);
    await refused([['_buyer', 'A'.repeat(43)], ...yes]);
    await refused([['_buyer', field(page, '_buyer')], ...yes], { Origin: 'https://evil.test' });

    // The owner, signed in to her panel and shopping in her own store, in one browser.
    await s.w.user('ana@example.test', []);
    const login = await browser.signIn(await browser.open(await url(client, { as: 'user' })), 'ana@example.test');
    expect(login.text).toContain('Your account: ana@example.test');
    expect(login.text).toContain('Go on as luz@example.test');
    const both = await browser.open(target);
    expect(both.text).toContain('Your account: luz@example.test');
    expect(both.text).toContain('Go on as ana@example.test');
    await refused([['_buyer', field(both, '_buyer')], ...yes]);
    await refused([['_token', field(both, '_token')], ...yes]);
    const token = await redeem(s.w, client, await browser.submit(both, 'allow'));
    expect(await tools(s.w, token)).toEqual(MINE);
  });

  it('our page is no mail cannon, and never says who may enter', async () => {
    const closed = await store({ admit: (_ctx, email) => email === 'vip@example.test' });
    const client = await register(closed.w);
    const texts = new Set<string>();
    for (const email of ['vip@example.test', 'nobody@example.test']) {
      const browser = new Browser(closed.w);
      const sent = await browser.submit(await browser.open(await url(client)), 'link', { email });
      texts.add(sent.text.replace(/nonce="[^"]*"/g, ''));
    }
    expect(texts.size).toBe(1);
    expect(closed.mailed.map((m) => m.email)).toEqual(['vip@example.test']);

    const browser = new Browser(s.w);
    const page = await browser.open(await url(await register(s.w)));
    for (let i = 0; i < 8; i++) expect((await browser.submit(page, 'link', { email: 'Victim@example.test' })).text).toContain('Check your e-mail');
    expect(s.mailed).toHaveLength(5);
    let last = 0;
    for (let i = 0; i < 14; i++) last = (await browser.submit(page, 'link', { email: `v${i}@example.test` })).status;
    expect(last).toBe(429);
    expect(s.mailed.length).toBeLessThanOrEqual(20);
  });

  it('coming back from sign-in only ever lands on this site', () => {
    const landing = '/mi-cuenta';
    const consent = '/auth/oauth/authorize?response_type=code&state=a+b&redirect_uri=http%3A%2F%2Flocalhost%3A1%2Fcb&as=buyer';
    expect(safeNext(consent, landing)).toBe(consent);
    for (const bad of ['/auth/oauth/authorize\\@evil.test?x', '//evil.test/auth/oauth/authorize?x', '/auth/oauth/authorize?a\r\nSet-Cookie:x=1', '/auth/oauth/authorize?"><script>', `/auth/oauth/authorize?${'a'.repeat(3000)}`, 'https://evil.test/auth/oauth/authorize?x']) expect(safeNext(bad, landing)).toBe(landing);
  });

  it('an app without buyers offers none', async () => {
    const w = await world({ oauth: true, actions: storeActions(), tokens: { scopes: SCOPES } });
    await w.turn('team', true);
    await w.turn('customers', true);
    const page = await new Browser(w).open(await url(await register(w), { as: 'buyer' }));
    expect(page.text).not.toContain('I am a customer');
    expect(page.text).toContain('type="password"');
  });
});

it('a buyer found by address is the same account the store has', async () => {
  const { row } = await findOrCreateBuyer(s.w.db, 'luz@example.test', 'Luz', s.w.clock.now().toISOString());
  expect((await connectBuyer(s, 'luz@example.test')).id).toBe(row.id);
});

describe('what a buyer approves', () => {
  const cancel =
    defineAction<HttpContext, { id: number }>('orders.cancel_order', { label: label('Cancel my order'), record: 'Order', who: { buyer: true, scope: 'orders:write' }, risk: 'confirm', undone_by: 'irreversible' }, {
      load: (call, id) => call.context.container.make(dbTokens.database).first<{ id: number }>('SELECT id FROM orders WHERE id = ? AND buyer_id = ?', [Number(id), call.principal.id]),
      handle: (_call, _input, order) => ({ cancelled: order?.id }),
    });

  it('in their own session, never in the team\'s; they see their order', async () => {
    const s = await store({ extra: [cancel] });
    const luz = await connectBuyer(s, 'luz@example.test');
    await s.w.db.execute("INSERT INTO orders VALUES (7, ?, 'lamp')", [luz.id]);
    // A user of the team with the same id is somebody else.
    const user = await s.w.user('team@example.test', []);
    expect(user.id).toBe(luz.id);
    const asked = await call(s.w, luz.token, 'orders.cancel_order', { id: 7 });
    const again = { id: 7, confirm: true, confirmation_id: asked['confirmation_id'] };
    expect(String(asked['approval_url'])).toContain('&as=buyer');
    expect(await call(s.w, luz.token, 'orders.cancel_order', again)).toMatchObject({ ok: false, approval: 'pending' });
    const team = new Browser(s.w);
    expect((await team.signIn(await team.open(String(asked['approval_url']).replace('as=buyer', 'as=user')), 'team@example.test')).text).toContain('No longer waiting');

    const browser = new Browser(s.w);
    s.verified.email = 'luz@example.test';
    await browser.submit(await browser.open(String(asked['approval_url'])), 'link', { email: 'luz@example.test' });
    const page = await comeBack(browser);
    expect(page.text).toContain('Do you approve this?');
    expect(page.text).toContain('lamp');
    expect((await browser.submit(page, 'approve')).text).toContain('Approved');
    expect(await call(s.w, luz.token, 'orders.cancel_order', again)).toMatchObject({ ok: true, data: { cancelled: 7 } });
  });
});
