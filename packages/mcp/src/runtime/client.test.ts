/**
 * A real MCP client against the app running locally: the official SDK's `Client` over Streamable
 * HTTP, the app served on a port by the same kernel the Worker runs. What a person's Claude does
 * when they connect `https://<the-app>/mcp` with their token.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { world, type World } from './world.test-helper.js';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
});

/** Serves the app's kernel on 127.0.0.1 (as `wrangler dev` would). */
async function serve(w: World): Promise<URL> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
      const request = new Request(`http://${req.headers.host}${req.url}`, { method: req.method ?? 'GET', headers, ...(body && req.method !== 'GET' ? { body } : {}) });
      void w.fetch(request).then(async (response) => {
        res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
        res.end(Buffer.from(await response.arrayBuffer()));
      });
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
}

async function connect(url: URL, token: string): Promise<Client> {
  const client = new Client({ name: 'claude-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}`, 'Accept-Language': 'en' } } }));
  return client;
}

describe('a real MCP client (the SDK over Streamable HTTP) against the app', () => {
  it('connects with an sb_ token, lists its tools, runs one, and goes through the two-step yes', async () => {
    const w = await world();
    const ana = await w.user('ana@example.test', ['notes:read', 'notes:write', 'notes:delete']);
    await w.turn('team', true);
    const url = await serve(w);
    const client = await connect(url, ana.token);

    expect(client.getServerVersion()).toEqual({ name: 'notes', version: '0.1.0' });
    expect(client.getInstructions()).toContain('Never confirm on your own');
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['notes.create_note', 'notes.delete_note', 'notes.fail_note', 'notes.list_notes']);
    expect(tools.find((t) => t.name === 'notes.delete_note')?.annotations?.destructiveHint).toBe(true);

    const created = await client.callTool({ name: 'notes.create_note', arguments: { body: 'buy milk' } });
    expect(created.isError).toBe(false);
    expect(created.structuredContent).toMatchObject({ ok: true, data: { id: 1, body: 'buy milk' } });
    const listed = await client.callTool({ name: 'notes.list_notes', arguments: {} });
    expect(listed.structuredContent).toMatchObject({ ok: true, data: [{ id: 1, body: 'buy milk' }] });

    const first = await client.callTool({ name: 'notes.delete_note', arguments: { id: 1 } });
    expect(first.structuredContent).toMatchObject({ error: { code: 'needs_confirmation' }, preview: { will_delete: { id: 1 } } });
    const confirmationId = (first.structuredContent as { confirmation_id: string }).confirmation_id;
    const yes = await client.callTool({ name: 'notes.delete_note', arguments: { id: 1, confirm: true, confirmation_id: confirmationId } });
    expect(yes.structuredContent).toMatchObject({ ok: true, data: { deleted: 1 } });
    expect(await w.db.first('SELECT id FROM notes')).toBeNull();

    await client.ping();
    await client.close();
  });

  it('cannot connect while the door is off, nor without a valid token', async () => {
    const w = await world();
    const ana = await w.user('ana@example.test', ['notes:read']);
    const url = await serve(w);
    await expect(connect(url, ana.token)).rejects.toThrow(/not_found/);
    await w.turn('team', true);
    await expect(connect(url, 'sb_1_' + 'x'.repeat(43))).rejects.toThrow();
    const client = await connect(url, ana.token);
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(['notes.fail_note', 'notes.list_notes']);
    await client.close();
  });
});
