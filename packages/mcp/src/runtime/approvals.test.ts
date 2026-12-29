/** What a key asks for and a person approves, on the page the app already serves for its connections. */
import { ACTION_APPROVALS_TABLE, ACTION_INVOCATIONS_TABLE, APPROVALS_PER_KEY, defineAction, pruneActions, requestRunnerOptions, type RegisteredAction } from '@solobrand/actions';
import { authTokens } from '@solobrand/auth';
import { dbTokens } from '@solobrand/db';
import type { HttpContext } from '@solobrand/http';
import { describe, expect, it } from 'vitest';
import { Browser } from './browser.test-helper.js';
import { APP, notesActions, world, type World } from './world.test-helper.js';

type Answer = Record<string, any>;
const ANA = 'ana@example.test';
const SCOPES = ['notes:read', 'notes:write', 'notes:delete'];
const label = (en: string) => ({ es: en, en });

/** Beside the notes: one that reads a note, one that writes to someone, one that keeps a secret. */
function actions(): RegisteredAction<HttpContext>[] {
  const own = (call: { context: HttpContext; principal: { id: number | null } }, id: string | number) =>
    call.context.container.make(dbTokens.database).first<{ id: number; body: string }>('SELECT id, body FROM notes WHERE id = ? AND user_id = ?', [Number(id), call.principal.id]);
  return [
    ...notesActions(),
    defineAction<HttpContext, { id: number; body: string }>('notes.show_note', { label: label('View note'), kind: 'read', record: 'Note', who: { owner: true, scope: 'notes:read' }, risk: 'safe', undone_by: 'nothing' }, { load: own, handle: (_c, _i, note) => note }),
    defineAction<HttpContext, { id: number; body: string }>('notes.archive_forever_note', { label: label('Archive for good'), record: 'Note', who: { owner: true, scope: 'notes:delete' }, risk: 'confirm', undone_by: 'irreversible' }, { load: own, handle: () => ({ done: true }) }),
    defineAction<HttpContext>('notes.send_note', { label: label('Send a note'), input: { to: 'string', text: 'string', pin: 'string|secret|sometimes' }, who: { user: true, scope: 'notes:write' }, risk: 'review', undone_by: 'notes.send_note' }, { handle: (_c, input) => ({ sent: input['to'] }) }),
  ];
}

async function setup(options: Parameters<typeof world>[0] = {}): Promise<{ w: World; id: number; token: string }> {
  const w = await world({ oauth: true, actions: actions(), ...options });
  const ana = await w.user(ANA, SCOPES);
  await w.turn('team', true);
  await w.db.execute('INSERT INTO notes (user_id, body) VALUES (?, ?)', [ana.id, 'milk']);
  return { w, ...ana };
}

async function call(w: World, token: string, name: string, args: Record<string, unknown>, headers: Record<string, string> = {}): Promise<Answer> {
  const res = await w.rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { headers });
  return ((await res.json()) as { result: { structuredContent: Answer } }).result.structuredContent;
}
const again = (asked: Answer) => ({ confirm: true, confirmation_id: asked['confirmation_id'] });
const notes = (w: World) => w.db.select('SELECT id, body FROM notes ORDER BY id');
const later = (w: World, minutes: number) => w.clock.advance(minutes * 60_000);
const anotherKey = async (w: World, id: number): Promise<string> => {
  const made = await w.app.make(authTokens.tokens).issue(id, 'other', SCOPES);
  if (!made.ok) throw new Error('token');
  return made.value.plainText;
};

describe('who decides', () => {
  it('it waits until the person answers', async () => {
    const { w, token } = await setup();
    const asked = await call(w, token, 'notes.delete_note', { id: 1 });
    expect(asked).toMatchObject({ ok: false, status: 409, error: { code: 'needs_confirmation' }, approval: 'pending', preview: { will_delete: { id: 1, body: 'milk' } } });
    expect(asked['approval_url']).toBe(`${APP}/auth/oauth/connections?approval=${asked['confirmation_id']}&as=user`);
    for (let i = 0; i < 3; i++) expect(await call(w, token, 'notes.delete_note', { id: 1, ...again(asked) })).toMatchObject({ ok: false, error: { code: 'needs_confirmation' }, approval: 'pending' });
    expect(await notes(w)).toHaveLength(1);
  });

  it('only their session, on the page: no key, no cross-site form and no form without its token decides', async () => {
    const { w, token } = await setup();
    const asked = await call(w, token, 'notes.delete_note', { id: 1 });
    const url = String(asked['approval_url']);
    const id = String(asked['confirmation_id']);
    const form: [string, string][] = [['approval', id], ['decision', 'approve']];
    // With the key: it is nobody there, and is asked to sign in.
    expect((await new Browser(w).open(url, { method: 'POST', form, headers: { Authorization: `Bearer ${token}` } })).text).toContain('type="password"');
    const browser = new Browser(w);
    const page = await browser.signIn(await browser.open(url), ANA);
    expect(page.text).toContain('Do you approve this?');
    expect((await browser.open(url, { method: 'POST', form })).status).toBeGreaterThanOrEqual(400);
    expect((await browser.open(url, { method: 'POST', form, headers: { Origin: 'https://evil.test' } })).status).toBeGreaterThanOrEqual(400);
    // Looking at it decides nothing.
    await browser.open(`${url}&decision=approve`);
    expect((await call(w, token, 'notes.delete_note', { id: 1, ...again(asked) }))['approval']).toBe('pending');
    expect(await notes(w)).toHaveLength(1);
  });

  it('what is delicate without being `confirm` waits just the same; an ordinary change does not', async () => {
    const { w, token } = await setup();
    expect(await call(w, token, 'notes.send_note', { to: 'x@y.test', text: 'hi' })).toMatchObject({ ok: false, approval: 'pending' });
    expect(await call(w, token, 'notes.create_note', { body: 'bread' })).toMatchObject({ ok: true });
  });
});

describe('a person approves', () => {
  it('once, for exactly that, by that key; and both the answer and the run stay in the log', async () => {
    const { w, id, token } = await setup();
    await call(w, token, 'notes.create_note', { body: 'bread' });
    const asked = await call(w, token, 'notes.delete_note', { id: 1 });
    expect(await w.answer(ANA, asked)).toContain('Approved');
    expect(await notes(w)).toHaveLength(2);
    // Another row, or another key of the same person: no.
    expect((await call(w, token, 'notes.delete_note', { id: 2, ...again(asked) }))['error'].code).toBe('confirmation_invalid');
    expect((await call(w, await anotherKey(w, id), 'notes.delete_note', { id: 1, ...again(asked) }))['error'].code).toBe('confirmation_invalid');
    // Two at once: one runs.
    const both = await Promise.all([1, 2].map(() => call(w, token, 'notes.delete_note', { id: 1, ...again(asked) })));
    expect(both.filter((r) => r['ok'])).toHaveLength(1);
    expect(await notes(w)).toEqual([{ id: 2, body: 'bread' }]);
    // Spent: a note put back with that id is not deleted with it.
    await w.db.execute('INSERT INTO notes (id, user_id, body) VALUES (1, ?, ?)', [id, 'milk']);
    expect((await call(w, token, 'notes.delete_note', { id: 1, ...again(asked) }))['error'].code).toBe('confirmation_invalid');

    const log = await w.db.select<{ code: string; via: string }>(`SELECT code, via FROM ${ACTION_INVOCATIONS_TABLE} WHERE action = 'notes.delete_note' AND code IN ('approved', 'ok') ORDER BY id`);
    const approval = { id: asked['confirmation_id'], by: `user:${id}` };
    expect(log.map((r) => [r.code, JSON.parse(r.via)])).toEqual([
      ['approved', { kind: 'app', approval: { ...approval, key: 'token:1' } }],
      ['ok', { kind: 'app', key: 'token:1', approval }],
    ]);
  });

  it('what they saw is what runs: if it changed since, it is asked again', async () => {
    const { w, token } = await setup();
    const asked = await call(w, token, 'notes.delete_note', { id: 1 });
    await w.answer(ANA, asked);
    await w.db.execute("UPDATE notes SET body = 'the only copy' WHERE id = 1");
    expect((await call(w, token, 'notes.delete_note', { id: 1, ...again(asked) }))['error'].code).toBe('confirmation_invalid');
    const fresh = await call(w, token, 'notes.delete_note', { id: 1 });
    expect(fresh['confirmation_id']).not.toBe(asked['confirmation_id']);
    expect(await notes(w)).toHaveLength(1);
  });

  it('the yes lasts 15 minutes and the request three days', async () => {
    const { w, token } = await setup();
    const asked = await call(w, token, 'notes.delete_note', { id: 1 });
    await w.answer(ANA, asked);
    later(w, 16);
    expect((await call(w, token, 'notes.delete_note', { id: 1, ...again(asked) }))['error'].code).toBe('confirmation_invalid');
    const second = await call(w, token, 'notes.delete_note', { id: 1 });
    later(w, 72 * 60 + 1);
    expect(await w.answer(ANA, second)).toContain('No longer waiting');
    await pruneActions(w.app);
    expect(await w.db.select(`SELECT id FROM ${ACTION_APPROVALS_TABLE}`)).toEqual([]);
    expect(await notes(w)).toHaveLength(1);
  });

  it('a no is a no, and the key hears it', async () => {
    const { w, token } = await setup();
    const asked = await call(w, token, 'notes.delete_note', { id: 1 });
    expect(await w.answer(ANA, asked, 'decline')).toContain('Nothing was done');
    const told = await call(w, token, 'notes.delete_note', { id: 1, ...again(asked) });
    expect(told['error']).toMatchObject({ code: 'confirmation_invalid', message: expect.stringContaining('The person said no') });
    expect(await w.answer(ANA, asked)).toContain('No longer waiting');
    expect(await notes(w)).toHaveLength(1);
  });

  it("someone else's request does not exist for them", async () => {
    const { w, token } = await setup();
    await w.user('beto@example.test', SCOPES);
    const asked = await call(w, token, 'notes.delete_note', { id: 1 });
    const text = await w.answer('beto@example.test', asked);
    expect(text).toContain('No longer waiting');
    expect(text).not.toContain('milk');
    expect((await call(w, token, 'notes.delete_note', { id: 1, ...again(asked) }))['approval']).toBe('pending');
  });

  it('a key deleted after the yes runs nothing', async () => {
    const { w, id, token } = await setup();
    const asked = await call(w, token, 'notes.delete_note', { id: 1 });
    await w.answer(ANA, asked);
    await w.app.make(authTokens.tokens).revoke(id, 1);
    expect((await w.rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'notes.delete_note', arguments: { id: 1, ...again(asked) } } })).status).toBe(401);
  });

  it('a retry with the same idempotency key answers what it answered', async () => {
    const { w, token } = await setup();
    const key = { idempotency_key: 'retry-0001' };
    const asked = await call(w, token, 'notes.delete_note', { id: 1, ...key });
    await w.answer(ANA, asked);
    expect(await call(w, token, 'notes.delete_note', { id: 1, ...key, ...again(asked) })).toMatchObject({ ok: true });
  });
});

describe('the page', () => {
  it('says what, why, who asks, on which record and with which data, escaped; secrets stay hidden', async () => {
    const { w, token } = await setup();
    await w.db.execute("UPDATE notes SET body = '<b>milk</b>\u202Eevil' WHERE id = 1");
    const browser = new Browser(w);
    const page = await browser.signIn(await browser.open(String((await call(w, token, 'notes.archive_forever_note', { id: 1 }))['approval_url'])), ANA);
    for (const part of ['«claude»', 'Archive for good', 'It cannot be undone.', '&lt;b&gt;milk&lt;/b&gt;\uFFFDevil', 'Approve', 'Decline']) expect(page.text).toContain(part);
    expect(page.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    const sent = await call(w, token, 'notes.send_note', { to: 'x@y.test', text: 'hi', pin: '9876' });
    const other = await browser.open(String(sent['approval_url']));
    expect(other.text).toContain('x@y.test');
    expect(other.text).toContain('hidden');
    expect(JSON.stringify([other.text, await w.db.select(`SELECT * FROM ${ACTION_APPROVALS_TABLE}`)])).not.toContain('9876');
  });

  it('their connections list what waits, in Spanish too', async () => {
    const { w, token } = await setup();
    await call(w, token, 'notes.delete_note', { id: 1 });
    const browser = new Browser(w);
    const list = await browser.signIn(await browser.open('/auth/oauth/connections'), ANA);
    expect(list.text).toContain('Waiting for your approval');
    const es = await browser.open(/href="([^"]*approval=[^"]*)"/.exec(list.text)![1]!.replace(/&amp;/g, '&'), { headers: { 'Accept-Language': 'es' } });
    for (const part of ['¿Apruebas esto?', 'Borra algo', 'Aprobar', 'Rechazar']) expect(es.text).toContain(part);
  });
});

describe('what only creates with AI', () => {
  it('takes its two steps, within the cap, and waits for nobody', async () => {
    let made = 0;
    const image = defineAction<HttpContext>('content.create_image', { label: label('Create image'), who: { user: true, scope: 'notes:write' }, risk: 'confirm', undone_by: 'irreversible', credits: 'metered', services: ['ai.image'], approval: 'generates' }, { handle: () => ({ made: ++made }) });
    const { w, token } = await setup({ actions: [...actions(), image] });
    expect((await call(w, token, 'content.create_image', {}))['error'].code).toBe('credit_cap_missing');
    await w.cap('content.create_image', 2, 1);
    for (let i = 0; i < 2; i++) {
      const asked = await call(w, token, 'content.create_image', {});
      expect(asked).toMatchObject({ error: { code: 'needs_confirmation' } });
      expect(asked['approval_url']).toBeUndefined();
      expect(await call(w, token, 'content.create_image', again(asked))).toMatchObject({ ok: true });
    }
    const third = await call(w, token, 'content.create_image', {});
    expect((await call(w, token, 'content.create_image', again(third)))['error'].code).toBe('credit_cap_reached');
    expect(made).toBe(2);
  });
});

describe('it fails closed', () => {
  it('without the page, or without a store, nothing delicate runs and nothing is left waiting', async () => {
    for (const options of [{ oauth: false }, { runnerOptions: (ctx: HttpContext) => ({ ...requestRunnerOptions(ctx), approvals: undefined }) as never }]) {
      const { w, token } = await setup(options);
      const asked = await call(w, token, 'notes.delete_note', { id: 1 });
      expect(asked).toMatchObject({ ok: false, error: { code: 'needs_confirmation' } });
      expect(asked['confirmation_id']).toBeUndefined();
      expect(asked['approval_url']).toBeUndefined();
      expect((await call(w, token, 'notes.delete_note', { id: 1, confirm: true, confirmation_id: 'ap_x' }))['ok']).toBe(false);
      expect(await notes(w)).toHaveLength(1);
    }
  });

  it('the same request is one; a key cannot bury the person in them', async () => {
    const { w, token } = await setup();
    const ask = (n: number) => call(w, token, 'notes.send_note', { to: `${n}@y.test`, text: 'hi' });
    expect((await ask(0))['confirmation_id']).toBe((await ask(0))['confirmation_id']);
    for (let i = 1; i < APPROVALS_PER_KEY; i++) expect((await ask(i))['approval']).toBe('pending');
    expect((await ask(99))['error'].code).toBe('rate_limited');
  });

  it('what a person could not read whole is not asked', async () => {
    const { w, token } = await setup();
    expect((await call(w, token, 'notes.send_note', { to: 'x', text: 'y'.repeat(120_000) }))['error'].code).toBe('invalid_input');
  });

  it('an id of another store is not an approval', async () => {
    const { w, token } = await setup();
    const { d1ConfirmationStore, sha256Hex, canonicalJson } = await import('@solobrand/actions');
    const old = await d1ConfirmationStore(w.db).issue({ action: 'notes.delete_note', principal: 'user:1', fingerprint: await sha256Hex(canonicalJson({ action: 'notes.delete_note', record: 1, input: {} })) }, new Date(w.clock.now().getTime() + 600_000));
    expect((await call(w, token, 'notes.delete_note', { id: 1, confirm: true, confirmation_id: old }))['error'].code).toBe('confirmation_invalid');
    expect(await notes(w)).toHaveLength(1);
  });
});
