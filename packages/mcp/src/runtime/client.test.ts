/**
 * A real MCP client against the app running locally: the official SDK's `Client` over Streamable
 * HTTP, the app served on a port by the same kernel the Worker runs. What a person's Claude does
 * when they connect `https://<the-app>/mcp` with their token.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Client as ModernClient, StreamableHTTPClientTransport as ModernTransport, UnauthorizedError as ModernUnauthorized, type OAuthClientProvider as ModernProvider, type VersionNegotiationMode } from '@modelcontextprotocol/client';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { afterEach, describe, expect, it } from 'vitest';
import { Browser } from './browser.test-helper.js';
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
  it('connects with an sb_ token, lists its tools, runs one, and runs what a person approved', async () => {
    const w = await world({ oauth: true });
    const ana = await w.user('ana@example.test', ['notes:read', 'notes:write', 'notes:delete']);
    await w.turn('team', true);
    const url = await serve(w);
    const client = await connect(url, ana.token);

    expect(client.getServerVersion()).toEqual({ name: 'notes', version: '0.1.0' });
    expect(client.getInstructions()).toContain('never by you');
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
    await w.answer('ana@example.test', first.structuredContent as Record<string, unknown>);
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

describe('a real MCP client connecting by OAuth, from the address alone', () => {
  it('finds the server, registers, sends the person to consent, gets its tokens, and refreshes them by itself', async () => {
    const w = await world({ oauth: true });
    await w.user('ana@example.test', []);
    await w.turn('team', true);
    const url = await serve(w);
    const redirect = 'http://localhost:3118/callback';
    const kept: { client?: OAuthClientInformationMixed; tokens?: OAuthTokens; verifier?: string; went?: URL } = {};
    const provider: OAuthClientProvider = {
      redirectUrl: redirect,
      clientMetadata: { client_name: 'Claude Code', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none' },
      state: () => 'st-9',
      clientInformation: () => kept.client,
      saveClientInformation: (c) => void (kept.client = c),
      tokens: () => kept.tokens,
      saveTokens: (t) => void (kept.tokens = t),
      redirectToAuthorization: (to) => void (kept.went = to),
      saveCodeVerifier: (v) => void (kept.verifier = v),
      codeVerifier: () => kept.verifier ?? '',
    };
    const transport = new StreamableHTTPClientTransport(url, { authProvider: provider });
    await expect(new Client({ name: 'claude-test', version: '1.0.0' }).connect(transport)).rejects.toThrow(UnauthorizedError);
    expect(kept.went?.searchParams.get('resource')).toBe(url.href);

    const browser = new Browser(w, url.origin);
    const back = await browser.submit(await browser.signIn(await browser.open(kept.went?.href ?? ''), 'ana@example.test'), 'allow');
    await transport.finishAuth(back.goTo?.searchParams.get('code') ?? '');
    const connected = async (): Promise<string[]> => {
      const client = new Client({ name: 'claude-test', version: '1.0.0' });
      await client.connect(new StreamableHTTPClientTransport(url, { authProvider: provider }));
      const { tools } = await client.listTools();
      await client.close();
      return tools.map((t) => t.name).sort();
    };
    expect(await connected()).toContain('notes.create_note');
    const before = kept.tokens?.access_token;
    w.clock.advance(3_600_000);
    expect(await connected()).toContain('notes.create_note');
    expect(kept.tokens?.access_token).not.toBe(before);
  });
});

describe('the official client of 2026-07-28 (no initialize) against the same endpoint', () => {
  const connectModern = async (url: URL, mode: VersionNegotiationMode, auth: { token: string } | { provider: ModernProvider }): Promise<ModernClient> => {
    const client = new ModernClient({ name: 'claude-test', version: '2.0.0' }, { versionNegotiation: { mode } });
    await client.connect(new ModernTransport(url, 'token' in auth ? { authProvider: { token: async () => auth.token } } : { authProvider: auth.provider }));
    return client;
  };

  it('by itself it picks 2026-07-28; lists, runs and confirms as an older client does; a 2025 one keeps working beside it', async () => {
    const w = await world({ oauth: true });
    const ana = await w.user('ana@example.test', ['notes:read', 'notes:write', 'notes:delete']);
    await w.turn('team', true);
    const url = await serve(w);
    const modes: [VersionNegotiationMode, string][] = [['auto', '2026-07-28'], [{ pin: '2026-07-28' }, '2026-07-28'], ['legacy', '2025-11-25']];
    const seen = new Set<string>();
    for (const [mode, version] of modes) {
      const client = await connectModern(url, mode, { token: ana.token });
      expect(client.getNegotiatedProtocolVersion()).toBe(version);
      expect(client.getServerVersion()).toMatchObject({ name: 'notes', version: '0.1.0' });
      expect(client.getInstructions()).toContain('nunca tú');
      seen.add(JSON.stringify((await client.listTools()).tools));
      const created = await client.callTool({ name: 'notes.create_note', arguments: { body: 'hola' } });
      expect(created.structuredContent).toMatchObject({ ok: true });
      const id = (created.structuredContent as { data: { id: number } }).data.id;
      const asked = await client.callTool({ name: 'notes.delete_note', arguments: { id } });
      const { confirmation_id } = asked.structuredContent as { confirmation_id: string };
      await w.answer('ana@example.test', asked.structuredContent as Record<string, unknown>);
      expect((await client.callTool({ name: 'notes.delete_note', arguments: { id, confirm: true, confirmation_id } })).structuredContent).toMatchObject({ ok: true });
      await client.close();
    }
    expect(seen.size).toBe(1);
    expect(await w.db.first('SELECT COUNT(*) AS n FROM notes')).toEqual({ n: 0 });
  });

  it('connects by OAuth, checking who issued the code (RFC 9207)', async () => {
    const w = await world({ oauth: true });
    await w.user('ana@example.test', []);
    await w.turn('team', true);
    const url = await serve(w);
    const redirect = 'http://127.0.0.1:4567/callback';
    const kept: Record<string, unknown> = {};
    const provider = {
      redirectUrl: redirect,
      clientMetadata: { client_name: 'Claude Code', redirect_uris: [redirect], application_type: 'native' },
      state: () => 'st-9',
      clientInformation: () => kept['client'],
      saveClientInformation: (c: unknown) => void (kept['client'] = c),
      tokens: () => kept['tokens'],
      saveTokens: (t: unknown) => void (kept['tokens'] = t),
      redirectToAuthorization: (to: URL) => void (kept['went'] = to),
      saveCodeVerifier: (v: string) => void (kept['verifier'] = v),
      codeVerifier: () => String(kept['verifier']),
      discoveryState: () => kept['discovery'],
      saveDiscoveryState: (d: unknown) => void (kept['discovery'] = d),
    } as unknown as ModernProvider;
    const transport = new ModernTransport(url, { authProvider: provider });
    await expect(new ModernClient({ name: 'claude-test', version: '2.0.0' }, { versionNegotiation: { mode: 'auto' } }).connect(transport)).rejects.toThrow(ModernUnauthorized);
    const browser = new Browser(w, url.origin);
    const back = await browser.submit(await browser.signIn(await browser.open((kept['went'] as URL).href), 'ana@example.test'), 'allow');
    const params = back.goTo?.searchParams ?? new URLSearchParams();
    const forged = new URLSearchParams(params);
    forged.set('iss', 'https://evil.test');
    await expect(transport.finishAuth(forged)).rejects.toThrow();
    await transport.finishAuth(params);
    const client = await connectModern(url, 'auto', { provider });
    expect(client.getNegotiatedProtocolVersion()).toBe('2026-07-28');
    expect((await client.listTools()).tools.map((t) => t.name)).toContain('notes.create_note');
    await client.close();
  });
});
