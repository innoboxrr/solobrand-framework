/** mcp.settings.get / set through door A (P4): signed, one-use, an active owner, audited; nothing half-written. */
import { ACTION_INVOCATIONS_TABLE, creditCaps, defineAction, solobrandActions, type SolobrandActionsDoor } from '@solobrand/actions';
import type { HttpContext } from '@solobrand/http';
import { describe, expect, it } from 'vitest';
import { MCP_SETTINGS_GET, MCP_SETTINGS_SET, mcpSettingsOperations } from './operations.js';
import { mcpSwitch } from './settings.js';
import { notesActions, world, type World } from './world.test-helper.js';

// Test values only: nothing here has the shape of a real key.
const KEY = 'prueba-puerta-a-ajustes-'.padEnd(40, 'x');
const OWNER = { email: 'owner@example.test', role: 'owner' };
const enc = new TextEncoder();

async function sign(body: string, t: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${body}`)));
  return `t=${t},v1=${[...mac].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

interface Setup {
  w: World;
  door: SolobrandActionsDoor;
  op(fields: Record<string, unknown>, options?: { id?: string; signature?: string }): Promise<{ status: number; body: { v?: number; id?: string; result?: { ok: boolean; status: number; data?: Record<string, unknown>; error?: { code: string; fields?: Record<string, string[]> } }; error?: { code: string } } }>;
}

async function setup(options: Pick<NonNullable<Parameters<typeof world>[0]>, 'tokens' | 'actions'> = {}): Promise<Setup> {
  const w = await world({ env: { SOLOBRAND_ACTIONS_KEY: KEY }, ...options });
  const owner = await w.user(OWNER.email, []);
  const door = solobrandActions({
    actions: options.actions ?? notesActions(),
    // The app's owners: here, only owner@example.test.
    actor: async (_ctx, actor) => (actor.email === OWNER.email ? { id: owner.id, email: OWNER.email } : null),
    operations: mcpSettingsOperations(),
  });
  let seq = 0;
  const op: Setup['op'] = async (fields, options = {}) => {
    const body = JSON.stringify({ v: 1, id: options.id ?? `01JDXQ7Z8R6K3M2N4P5QSET${String(++seq).padStart(3, '0')}`, ...fields });
    const t = Math.floor(w.app.clock.now().getTime() / 1000);
    const url = new URL('https://app.example.test/api/solobrand/actions');
    const request = new Request(url, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-SoloBrand-Signature': options.signature ?? (await sign(body, t)) } });
    const ctx: HttpContext = {
      request,
      url,
      method: 'POST',
      params: {},
      query: url.searchParams,
      app: w.app,
      container: w.app,
      execution: { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
      user: null,
      locals: new Map(),
      body: async () => ({}),
      ip: null,
    };
    const res = await door.handle(ctx);
    return { status: res.status, body: (await res.json()) as never };
  };
  return { w, door, op };
}

const audit = (w: World) => w.db.raw.prepare(`SELECT action, principal, code, input, output FROM ${ACTION_INVOCATIONS_TABLE} ORDER BY id`).all() as Record<string, unknown>[];

describe('mcp.settings.get', () => {
  it('the switch, the caps and what still needs one, for an active owner only', async () => {
    const { w, op } = await setup();
    const { status, body } = await op({ op: MCP_SETTINGS_GET, actor: OWNER });
    expect(status).toBe(200);
    expect(body).toMatchObject({ v: 1, result: { ok: true, status: 200, data: { enabled: { team: false, customers: false }, caps: {}, missing_caps: ['notes.summarize_notes'] } } });
    expect((await op({ op: MCP_SETTINGS_GET, actor: { email: 'stranger@example.test', role: 'owner' } })).body.result).toMatchObject({ ok: false, status: 403, error: { code: 'forbidden' } });
    expect((await op({ op: MCP_SETTINGS_GET, actor: OWNER, sneaky: 1 })).body.result?.error).toMatchObject({ code: 'invalid_input', fields: { sneaky: ['unknown'] } });
    expect(audit(w).map((r) => [r['action'], r['code']])).toEqual([
      ['mcp.settings.get', 'ok'],
      ['mcp.settings.get', 'forbidden'],
      ['mcp.settings.get', 'invalid_input'],
    ]);
  });
});

describe('serves: a door that nobody could use is not turned on', () => {
  const CAP = { '*': { daily: 5, per_call: 1 } };

  it.each([
    ['no API tokens', { enabled: false }],
    ['no scope declared', { scopes: [] }],
    ['only a scope no action asks for', { scopes: ['notes:unused'] }],
  ])('%s: get says zero, set refuses and writes nothing, not even the cap', async (_name, tokens) => {
    const { w, op } = await setup({ tokens });
    expect((await op({ op: MCP_SETTINGS_GET, actor: OWNER })).body.result?.data).toMatchObject({ serves: { team: 0, buyers: 0 } });
    const { body } = await op({ op: MCP_SETTINGS_SET, actor: OWNER, caps: CAP, enabled: { team: true } });
    expect(body.result).toMatchObject({ ok: false, status: 409, error: { code: 'conflict', fields: { enabled: ['no_scoped_actions'] } }, data: { enabled: { team: false, customers: false }, serves: { team: 0, buyers: 0 } } });
    expect(await mcpSwitch(w.db)).toEqual({ team: false, customers: false });
    expect(await creditCaps(w.db)).toEqual({});
    // Turning off is always allowed.
    expect((await op({ op: MCP_SETTINGS_SET, actor: OWNER, enabled: { team: false } })).body.result?.ok).toBe(true);
  });

  it("counts a buyers' action apart, and it alone is enough to open the door", async () => {
    const buyers = defineAction<HttpContext>(
      'orders.list_mine',
      { label: { es: 'Mis pedidos', en: 'My orders' }, kind: 'read', who: { buyer: true, scope: 'notes:read' }, risk: 'safe', undone_by: 'nothing' },
      { handle: async () => ({}) },
    );
    const { op } = await setup({ actions: [buyers] });
    expect((await op({ op: MCP_SETTINGS_GET, actor: OWNER })).body.result?.data).toMatchObject({ serves: { team: 0, buyers: 1 } });
    expect((await op({ op: MCP_SETTINGS_SET, actor: OWNER, caps: CAP, enabled: { team: true, customers: true } })).body.result?.ok).toBe(true);
  });
});

describe('mcp.settings.set', () => {
  it('never turns an audience on while an MCP action that spends credits has no cap — nothing is written', async () => {
    const { w, op } = await setup();
    for (const enabled of [{ team: true }, { team: true, customers: true }, { team: true, customers: false }]) {
      const { body } = await op({ op: MCP_SETTINGS_SET, actor: OWNER, enabled });
      expect(body.result).toMatchObject({ ok: false, status: 403, error: { code: 'credit_cap_missing', fields: { missing_caps: ['notes.summarize_notes'] } }, data: { enabled: { team: false, customers: false } } });
    }
    expect(await mcpSwitch(w.db)).toEqual({ team: false, customers: false });
    // Removing the only cap in the same call that turns it on is refused too.
    await op({ op: MCP_SETTINGS_SET, actor: OWNER, caps: { 'notes.summarize_notes': { daily: 10, per_call: 2 } } });
    expect((await op({ op: MCP_SETTINGS_SET, actor: OWNER, caps: { 'notes.summarize_notes': null }, enabled: { team: true } })).body.result?.error?.code).toBe('credit_cap_missing');
    expect(Object.keys(await creditCaps(w.db))).toEqual(['notes.summarize_notes']);
    expect(await mcpSwitch(w.db)).toEqual({ team: false, customers: false });
  });

  it('caps and switch in one call: the caps first, then the audience; the door opens', async () => {
    const { w, op } = await setup();
    const ana = await w.user('ana@example.test', ['notes:read']);
    const before = await w.rpc(ana.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(before.status).toBe(404);

    const { body } = await op({ op: MCP_SETTINGS_SET, actor: OWNER, caps: { 'notes.summarize_notes': { daily: 20, per_call: 5 } }, enabled: { team: true } });
    expect(body.result).toEqual({ ok: true, status: 200, data: { enabled: { team: true, customers: false }, caps: { 'notes.summarize_notes': { daily: 20, per_call: 5 } }, missing_caps: [], serves: { team: 6, buyers: 0 } } });
    expect((await w.rpc(ana.token, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).status).toBe(200);

    // A '*' cap covers every action; turning off is always allowed, caps or not.
    expect((await op({ op: MCP_SETTINGS_SET, actor: OWNER, caps: { '*': { daily: 5, per_call: 1 }, 'notes.summarize_notes': null }, enabled: { customers: true } })).body.result?.data).toEqual({
      enabled: { team: true, customers: true },
      caps: { '*': { daily: 5, per_call: 1 } },
      missing_caps: [],
      serves: { team: 6, buyers: 0 },
    });
    expect((await op({ op: MCP_SETTINGS_SET, actor: OWNER, caps: { '*': null }, enabled: { team: false, customers: false } })).body.result?.data).toMatchObject({ enabled: { team: false, customers: false }, missing_caps: ['notes.summarize_notes'] });
    expect((await w.rpc(ana.token, { jsonrpc: '2.0', id: 3, method: 'tools/list' })).status).toBe(404);
  });

  it('customers never without team: asking for it alone is a conflict; the team off takes customers with it', async () => {
    const { w, op } = await setup();
    await op({ op: MCP_SETTINGS_SET, actor: OWNER, caps: { '*': { daily: 5, per_call: 1 } } });
    const alone = (await op({ op: MCP_SETTINGS_SET, actor: OWNER, enabled: { customers: true } })).body.result;
    expect(alone).toMatchObject({ ok: false, status: 409, error: { code: 'conflict', fields: { 'enabled.customers': ['needs_team'] } } });
    expect((await op({ op: MCP_SETTINGS_SET, actor: OWNER, enabled: { team: false, customers: true } })).body.result?.error?.code).toBe('conflict');
    expect(await mcpSwitch(w.db)).toEqual({ team: false, customers: false });

    expect((await op({ op: MCP_SETTINGS_SET, actor: OWNER, enabled: { team: true, customers: true } })).body.result?.data?.['enabled']).toEqual({ team: true, customers: true });
    // Turning off is always allowed: the team off, customers go with it.
    expect((await op({ op: MCP_SETTINGS_SET, actor: OWNER, enabled: { team: false } })).body.result?.data?.['enabled']).toEqual({ team: false, customers: false });
    expect(await mcpSwitch(w.db)).toEqual({ team: false, customers: false });
  });

  it('anything unknown or out of range is invalid_input and writes nothing (an unknown audience never opens anything)', async () => {
    const { w, op } = await setup();
    const cases: [Record<string, unknown>, Record<string, string[]>][] = [
      [{ enabled: { Team: true } }, { 'enabled.Team': ['unknown_audience'] }],
      [{ enabled: { everyone: true } }, { 'enabled.everyone': ['unknown_audience'] }],
      [{ enabled: { team: 'yes' } }, { 'enabled.team': ['not_a_boolean'] }],
      [{ enabled: [true] }, { enabled: ['not_an_object'] }],
      [{ caps: { 'notes.nothing_here': { daily: 1, per_call: 1 } } }, { 'caps.notes.nothing_here': ['unknown_action'] }],
      [{ caps: { 'notes.summarize_notes': { daily: 1, per_call: 2 } } }, { 'caps.notes.summarize_notes': ['out_of_range'] }],
      [{ caps: { 'notes.summarize_notes': { daily: 0, per_call: 0 } } }, { 'caps.notes.summarize_notes': ['out_of_range'] }],
      [{ caps: { 'notes.summarize_notes': { daily: 2_000_000, per_call: 1 } } }, { 'caps.notes.summarize_notes': ['out_of_range'] }],
      [{ caps: { 'notes.summarize_notes': { daily: 1.5, per_call: 1 } } }, { 'caps.notes.summarize_notes': ['out_of_range'] }],
      [{ caps: { 'notes.summarize_notes': { daily: 5, per_call: 1, extra: 1 } } }, { 'caps.notes.summarize_notes': ['invalid'] }],
      [{ caps: 'all' }, { caps: ['not_an_object'] }],
      [{ switch: true }, { switch: ['unknown'] }],
    ];
    for (const [input, fields] of cases) {
      // A valid cap rides along: it must not be written when anything else is wrong.
      const caps = { '*': { daily: 9, per_call: 1 }, ...((input['caps'] as object | undefined) ?? {}) };
      const body = { ...input, ...(typeof input['caps'] === 'string' ? {} : { caps }) };
      const { status, body: answer } = await op({ op: MCP_SETTINGS_SET, actor: OWNER, ...body });
      expect(status).toBe(200);
      expect(answer.result).toMatchObject({ ok: false, status: 422, error: { code: 'invalid_input', fields } });
    }
    expect(await creditCaps(w.db)).toEqual({});
    expect(await mcpSwitch(w.db)).toEqual({ team: false, customers: false });
  });

  it("only the app's active owner: anyone else is forbidden and nothing changes; every change is audited with the actor", async () => {
    const { w, op } = await setup();
    const { body } = await op({ op: MCP_SETTINGS_SET, actor: { email: 'stranger@example.test', role: 'owner' }, caps: { '*': { daily: 5, per_call: 1 } }, enabled: { team: true } });
    expect(body.result).toMatchObject({ ok: false, status: 403, error: { code: 'forbidden' } });
    expect(await mcpSwitch(w.db)).toEqual({ team: false, customers: false });
    expect(await creditCaps(w.db)).toEqual({});

    await op({ op: MCP_SETTINGS_SET, actor: OWNER, caps: { '*': { daily: 5, per_call: 1 } }, enabled: { team: true } });
    const rows = audit(w);
    expect(rows.map((r) => [r['action'], r['principal'], r['code']])).toEqual([
      ['mcp.settings.set', 'guest|solobrand:stranger@example.test', 'forbidden'],
      ['mcp.settings.set', expect.stringMatching(/^user:\d+\|solobrand:owner@example\.test$/), 'ok'],
    ]);
    expect(JSON.parse(String(rows[1]?.['input']))).toEqual({ caps: { '*': { daily: 5, per_call: 1 } }, enabled: { team: true } });
  });

  it('signed and one-use like every door A call: a replay or a forged call changes nothing', async () => {
    const { w, op } = await setup();
    await op({ op: MCP_SETTINGS_SET, actor: OWNER, caps: { '*': { daily: 5, per_call: 1 } } });
    const id = '01JDXQ7Z8R6K3M2N4P5QREPLAY';
    expect((await op({ op: MCP_SETTINGS_SET, actor: OWNER, enabled: { team: true } }, { id })).status).toBe(200);
    await op({ op: MCP_SETTINGS_SET, actor: OWNER, enabled: { team: false } });
    expect((await op({ op: MCP_SETTINGS_SET, actor: OWNER, enabled: { team: true } }, { id })).status).toBe(409);
    expect((await op({ op: MCP_SETTINGS_SET, actor: OWNER, enabled: { customers: true } }, { signature: 't=1,v1=' + '0'.repeat(64) })).status).toBe(401);
    expect(await mcpSwitch(w.db)).toEqual({ team: false, customers: false });
  });
});
