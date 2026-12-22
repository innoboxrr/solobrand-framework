/** The two eras of MCP on one endpoint: the wire of 2026-07-28, and that nothing of the older ones moved. */
import { describe, expect, it } from 'vitest';
import { headerValue, MCP_SUPPORTED_VERSIONS } from './protocol.js';
import { world, type World } from './world.test-helper.js';

type Json = Record<string, unknown>;
const V = '2026-07-28';
const meta = (version: unknown = V, more: Json = {}): Json => ({ 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {}, ...more });

async function open(): Promise<{ w: World; token: string }> {
  const w = await world();
  const { token } = await w.user('ana@example.test', ['notes:read', 'notes:write']);
  await w.turn('team', true);
  return { w, token };
}

async function send(w: World, token: string | null, method: string, params: Json = {}, headers: Record<string, string | null> = {}): Promise<{ status: number; result?: Json; error?: { code: number; message: string; data?: Json } }> {
  const all: Record<string, string | null> = { 'MCP-Protocol-Version': V, 'Mcp-Method': method, ...(typeof params['name'] === 'string' ? { 'Mcp-Name': params['name'] } : {}), ...headers };
  const res = await w.rpc(token, { jsonrpc: '2.0', id: 7, method, params: { _meta: meta(), ...params } }, { headers: Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => e[1] !== null)) });
  return { status: res.status, ...((await res.json()) as object) };
}

describe('2026-07-28', () => {
  it('server/discover says what it speaks and who it is, with no initialize before', async () => {
    const { w, token } = await open();
    const { status, result } = await send(w, token, 'server/discover');
    expect(status).toBe(200);
    expect(result).toMatchObject({ resultType: 'complete', supportedVersions: MCP_SUPPORTED_VERSIONS, capabilities: { tools: { listChanged: false } }, _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'notes', version: '0.1.0' } }, cacheScope: 'private' });
    expect(result?.['ttlMs']).toBeGreaterThan(0);
  });

  it('the list is this person’s: never for a shared cache; a call carries no caching hint', async () => {
    const { w, token } = await open();
    const list = await send(w, token, 'tools/list');
    expect(list.result).toMatchObject({ resultType: 'complete', ttlMs: 60_000, cacheScope: 'private' });
    const call = await send(w, token, 'tools/call', { name: 'notes.list_notes', arguments: {} });
    expect(call.result).toMatchObject({ resultType: 'complete', isError: false, structuredContent: { ok: true, data: [] } });
    expect(call.result).not.toHaveProperty('ttlMs');
  });

  it('what the headers say must be what runs: any mismatch or absence is 400 and runs nothing', async () => {
    const { w, token } = await open();
    const args = { name: 'notes.create_note', arguments: { body: 'x' } };
    const cases: Record<string, string | null>[] = [
      { 'Mcp-Name': 'notes.list_notes' },
      { 'Mcp-Name': null },
      { 'Mcp-Name': '=?base64?bm90ZXMubGlzdF9ub3Rlcw==?=' },
      { 'Mcp-Name': '=?base64?%%%?=' },
      { 'Mcp-Method': 'tools/list' },
      { 'Mcp-Method': null },
      { 'MCP-Protocol-Version': '2025-11-25' },
      { 'MCP-Protocol-Version': null },
    ];
    for (const headers of cases) {
      const res = await send(w, token, 'tools/call', args, headers);
      expect([headers, res.status, res.error?.code]).toEqual([headers, 400, -32020]);
    }
    expect(await w.db.first('SELECT COUNT(*) AS n FROM notes')).toEqual({ n: 0 });
    expect((await send(w, token, 'tools/call', args, { 'Mcp-Name': '=?base64?bm90ZXMuY3JlYXRlX25vdGU=?=' })).status).toBe(200);
  });

  it('metadata that is missing or malformed is 400; a version we do not speak names the ones we do', async () => {
    const { w, token } = await open();
    for (const _meta of [undefined, {}, { 'io.modelcontextprotocol/clientCapabilities': {} }, meta(7), meta(V, { 'io.modelcontextprotocol/clientCapabilities': 'x' }), { 'io.modelcontextprotocol/protocolVersion': V }]) {
      const res = await send(w, token, 'tools/list', { _meta });
      expect([res.status, res.error?.code]).toEqual([400, -32602]);
    }
    const res = await send(w, token, 'tools/list', { _meta: meta('2099-01-01') }, { 'MCP-Protocol-Version': '2099-01-01' });
    expect(res).toMatchObject({ status: 400, error: { code: -32022, data: { supported: MCP_SUPPORTED_VERSIONS, requested: '2099-01-01' } } });
  });

  it('what it removed is gone (404), and the door is the same: 401 without a credential', async () => {
    const { w, token } = await open();
    for (const method of ['initialize', 'ping', 'resources/list', 'nope']) expect(await send(w, token, method)).toMatchObject({ status: 404, error: { code: -32601 } });
    expect((await send(w, null, 'server/discover')).status).toBe(401);
  });
});

describe('older clients see no change', () => {
  it('no new field in what they are answered, and 2026-07-28 is never negotiated by initialize', async () => {
    const { w, token } = await open();
    const ask = async (method: string, params: Json = {}, headers: Record<string, string> = {}): Promise<Json> => ((await (await w.rpc(token, { jsonrpc: '2.0', id: 1, method, params }, { headers })).json()) as { result: Json }).result;
    expect((await ask('initialize', { protocolVersion: V }))['protocolVersion']).toBe('2025-11-25');
    expect(Object.keys(await ask('tools/list'))).toEqual(['tools']);
    expect(Object.keys(await ask('tools/call', { name: 'notes.list_notes', arguments: {} }, { 'MCP-Protocol-Version': '2025-06-18' })).sort()).toEqual(['content', 'isError', 'structuredContent']);
    // A header they need not send, but that an intermediary would believe, must be true.
    const lying = await w.rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'notes.create_note', arguments: { body: 'x' } } }, { headers: { 'Mcp-Name': 'notes.list_notes' } });
    expect([lying.status, ((await lying.json()) as { error: { code: number } }).error.code]).toEqual([400, -32020]);
    expect((await w.rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { headers: { 'Mcp-Method': 'tools/call' } })).status).toBe(400);
    // Their own `_meta` (a progress token) is not the modern one.
    expect(Object.keys(await ask('tools/list', { _meta: { progressToken: 1 } }))).toEqual(['tools']);
    expect((await w.rpc(token, { jsonrpc: '2.0', id: 1, method: 'server/discover' })).status).toBe(200);
  });
});

it('header values: plain ASCII, or UTF-8 in base64', () => {
  expect(headerValue('get_weather')).toBe('get_weather');
  expect(headerValue('=?base64?SGVsbG8sIOS4lueVjA==?=')).toBe('Hello, 世界');
  expect(headerValue('=?base64?/w==?=')).toBeNull();
  expect(headerValue('ñ')).toBeNull();
});
