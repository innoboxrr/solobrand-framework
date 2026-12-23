/** OAuth 2.1 of door B (P26-22-F2): what must work, and every attack that must not. */
import { pkceChallenge, pruneAuth, authTokens } from '@solobrand/auth';
import { describe, expect, it } from 'vitest';
import { Browser, REDIRECT, VERIFIER, type Shown } from './browser.test-helper.js';
import { APP, world, type World } from './world.test-helper.js';

type Json = Record<string, unknown>;
const DAY = 86_400_000;

async function door(options: Parameters<typeof world>[0] = {}): Promise<World> {
  const w = await world({ oauth: true, ...options });
  await w.turn('team', true);
  return w;
}

async function send(w: World, path: string, body: Json | string, headers: Record<string, string> = {}): Promise<{ status: number; body: Json; headers: Headers }> {
  const form = path !== '/auth/oauth/register';
  const res = await w.fetch(
    new Request(`${APP}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json', ...headers },
      body: typeof body === 'string' ? body : form ? new URLSearchParams(body as Record<string, string>).toString() : JSON.stringify(body),
    }),
  );
  const raw = await res.text();
  return { status: res.status, headers: res.headers, body: raw === '' ? {} : (JSON.parse(raw) as Json) };
}

async function register(w: World, metadata: Json = {}): Promise<string> {
  const { status, body } = await send(w, '/auth/oauth/register', { client_name: 'Claude', redirect_uris: [REDIRECT], ...metadata });
  expect(status).toBe(201);
  return String(body['client_id']);
}

async function authorizeUrl(client: string, over: Record<string, string | null> = {}): Promise<string> {
  const q = new URLSearchParams();
  const all: Record<string, string | null> = {
    response_type: 'code',
    client_id: client,
    redirect_uri: REDIRECT,
    code_challenge: await pkceChallenge(VERIFIER),
    code_challenge_method: 'S256',
    state: 'st-1',
    resource: `${APP}/mcp`,
    scope: 'notes:read notes:write',
    ...over,
  };
  for (const [k, v] of Object.entries(all)) if (v !== null) q.set(k, v);
  return `/auth/oauth/authorize?${q.toString()}`;
}

/** Signs in and lands on the consent page. */
async function consent(w: World, email: string, client: string, over: Record<string, string | null> = {}): Promise<{ browser: Browser; shown: Shown }> {
  const browser = new Browser(w);
  const shown = await browser.signIn(await browser.open(await authorizeUrl(client, over)), email);
  return { browser, shown };
}

async function code(w: World, email: string, client: string, untick: string[] = []): Promise<string> {
  const { browser, shown } = await consent(w, email, client);
  const back = await browser.submit(shown, 'allow', {}, untick);
  return back.goTo?.searchParams.get('code') ?? '';
}

const exchange = (w: World, client: string, value: string, over: Json = {}): ReturnType<typeof send> =>
  send(w, '/auth/oauth/token', { grant_type: 'authorization_code', client_id: client, code: value, code_verifier: VERIFIER, redirect_uri: REDIRECT, resource: `${APP}/mcp`, ...over });

const refresh = (w: World, client: string, value: string, over: Json = {}): ReturnType<typeof send> => send(w, '/auth/oauth/token', { grant_type: 'refresh_token', client_id: client, refresh_token: value, ...over });

interface Connected {
  client: string;
  access: string;
  refresh: string;
  scope: string;
}

async function connect(w: World, email: string, untick: string[] = []): Promise<Connected> {
  const client = await register(w);
  const { status, body } = await exchange(w, client, await code(w, email, client, untick));
  expect(status).toBe(200);
  return { client, access: String(body['access_token']), refresh: String(body['refresh_token']), scope: String(body['scope']) };
}

async function tools(w: World, token: string): Promise<string[] | number> {
  const res = await w.rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  if (res.status !== 200) return res.status;
  return ((await res.json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name).sort();
}

describe('discovery', () => {
  it('the 401 points to the metadata, the metadata to the server, and both name this origin', async () => {
    const w = await door();
    const res = await w.rpc(null, { jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toBe(`Bearer realm="notes", resource_metadata="${APP}/.well-known/oauth-protected-resource/mcp", scope="notes:read notes:write notes:delete"`);
    expect((await w.rpc('sboa_1_' + 'A'.repeat(43), {})).headers.get('WWW-Authenticate')).toContain('error="invalid_token"');
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const resource = (await (await w.fetch(new Request(`${APP}${path}`))).json()) as Json;
      expect(resource).toMatchObject({ resource: `${APP}/mcp`, authorization_servers: [APP], bearer_methods_supported: ['header'] });
    }
    const server = (await (await w.fetch(new Request(`${APP}/.well-known/oauth-authorization-server`))).json()) as Json;
    expect(server).toMatchObject({ issuer: APP, code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], authorization_response_iss_parameter_supported: true });
    // Only scopes some action of the door needs; never `offline_access` nor one nothing uses.
    expect(server['scopes_supported']).toEqual(['notes:read', 'notes:write', 'notes:delete']);
    const manifest = (await (await w.fetch(new Request(`${APP}/.well-known/solobrand.json`))).json()) as { capabilities: { mcp: Json } };
    expect(manifest.capabilities.mcp).toEqual({ version: 1, endpoint: '/mcp', auth: ['token', 'oauth'] });
  });

  it('none of it exists while the door is off, without the option, or in an app with no API scopes', async () => {
    const off = await world({ oauth: true });
    const without = await world();
    await without.turn('team', true);
    const noTokens = await door({ tokens: { enabled: false } });
    const noScopes = await door({ tokens: { scopes: [] } });
    for (const w of [off, without, noTokens, noScopes]) {
      for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server', '/auth/oauth/authorize', '/auth/oauth/connections']) expect((await w.fetch(new Request(`${APP}${path}`))).status).toBe(404);
      expect((await send(w, '/auth/oauth/register', { redirect_uris: [REDIRECT] })).status).toBe(404);
      expect((await send(w, '/auth/oauth/token', { grant_type: 'refresh_token' })).status).toBe(404);
    }
    expect((await without.rpc(null, {})).headers.get('WWW-Authenticate')).toBe('Bearer realm="notes"');
  });

  it('plain http is not an issuer (except on the developer’s own computer)', async () => {
    const w = await door();
    expect((await w.fetch(new Request('http://notes.example.test/.well-known/oauth-authorization-server'))).status).toBe(404);
    expect((await w.fetch(new Request('http://localhost:8787/.well-known/oauth-authorization-server'))).status).toBe(200);
  });
});

describe('the whole way', () => {
  it('sign in → consent → code → token → the person’s tools and rows, nothing else', async () => {
    const w = await door();
    const ana = await w.user('ana@example.test', []);
    const client = await register(w);
    const browser = new Browser(w);
    const login = await browser.open(await authorizeUrl(client));
    expect(login.text).toContain('Sign in to notes');
    const page = await browser.signIn(login, 'ana@example.test');
    expect(page.text).toContain('«Claude» wants to use notes on your behalf.');
    expect(page.text).toContain('<span class="to">claude.ai</span>');
    // The attacker who starts the connection from their own Claude and sends her the link (T-OA-11).
    expect(page.text).toContain('Allow it only if you just asked for this connection yourself, from claude.ai. If someone sent you this link, cancel');
    // The truth about each scope: the actions it opens to her, by their label.
    expect(page.text).toContain('<li>List notes</li>');
    expect(page.text).toContain('<li>Create note</li>');
    expect(page.text).not.toContain('Purge notes'); // she lacks its permission
    expect(page.text).not.toContain('Delete note'); // its scope was not asked for
    const back = await browser.submit(page, 'allow');
    expect(back.goTo?.origin + (back.goTo?.pathname ?? '')).toBe(REDIRECT);
    expect(back.goTo?.searchParams.get('state')).toBe('st-1');
    expect(back.goTo?.searchParams.get('iss')).toBe(APP);

    const { status, body, headers } = await exchange(w, client, back.goTo?.searchParams.get('code') ?? '');
    expect(status).toBe(200);
    expect(headers.get('Cache-Control')).toBe('no-store');
    expect(body).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'notes:read notes:write' });
    const token = String(body['access_token']);
    expect(await tools(w, token)).toEqual(['notes.create_note', 'notes.fail_note', 'notes.list_notes']);
    await w.rpc(token, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'notes.create_note', arguments: { body: 'hola' } } });
    expect(await w.db.first('SELECT user_id, body FROM notes')).toEqual({ user_id: ana.id, body: 'hola' });
  });

  it('she can grant less than was asked, and nothing if she picks nothing', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const c = await connect(w, 'ana@example.test', ['notes:write']);
    expect(c.scope).toBe('notes:read');
    expect(await tools(w, c.access)).toEqual(['notes.fail_note', 'notes.list_notes']);
    const { browser, shown } = await consent(w, 'ana@example.test', c.client);
    const none = await browser.submit(shown, 'allow', {}, ['notes:read', 'notes:write']);
    expect(none.status).toBe(422);
    expect(none.goTo).toBeNull();
  });

  it('she can say no, or change account first', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const client = await register(w);
    const { browser, shown } = await consent(w, 'ana@example.test', client);
    const denied = await browser.submit(shown, 'deny');
    expect(denied.goTo?.searchParams.get('error')).toBe('access_denied');
    expect(denied.goTo?.searchParams.get('code')).toBeNull();
    const login = await browser.submit(await browser.open(await authorizeUrl(client)), 'switch');
    expect(login.text).toContain('type="password"');
  });

  it('the pages speak Spanish too, run no script, and cannot be framed', async () => {
    const w = await door();
    const client = await register(w);
    const shown = await new Browser(w).open(await authorizeUrl(client), { headers: { 'Accept-Language': 'es-MX' } });
    expect(shown.text).toContain('Entra a notes');
    expect(shown.text).not.toContain('<script');
    const csp = shown.headers.get('Content-Security-Policy') ?? '';
    for (const part of ["default-src 'none'", "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'"]) expect(csp).toContain(part);
    expect(shown.headers.get('X-Frame-Options')).toBe('DENY');
    expect(shown.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('attack: where the code goes', () => {
  it('nobody can register a client whose code would go to their own site', async () => {
    const w = await door();
    for (const uri of [
      'https://evil.test/cb',
      'https://claude.ai.evil.test/cb',
      'https://evil.test/https://claude.ai/',
      'https://claude.ai@evil.test/cb',
      'https://claude.ai:8443/cb',
      'http://claude.ai/cb',
      'https://sub.claude.ai/cb',
      'https://claude.ai/cb#x',
      'https://claude.ai\\@evil.test/cb',
      'http://localhost.evil.test/cb',
      'http://127.0.0.1.evil.test/cb',
      'http://0.0.0.0/cb',
      'javascript:alert(1)',
      'data:text/html,x',
      'cursor://cb',
      '//claude.ai/cb',
      '',
      7,
    ]) {
      const res = await send(w, '/auth/oauth/register', { client_name: 'Claude', redirect_uris: [REDIRECT, uri] });
      expect([uri, res.status, res.body['error']]).toEqual([uri, 400, 'invalid_redirect_uri']);
    }
    for (const uris of [undefined, [], 'x', Array(6).fill(REDIRECT)]) expect((await send(w, '/auth/oauth/register', { redirect_uris: uris })).status).toBe(400);
  });

  it('VS Code connects through the person’s own computer; its web relays are left out and never get a code', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    // What VS Code sends (microsoft/vscode, src/vs/base/common/oauth.ts), word for word.
    const relays = ['https://insiders.vscode.dev/redirect', 'https://vscode.dev/redirect'];
    const asks = { client_name: 'Visual Studio Code', client_uri: 'https://code.visualstudio.com', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], redirect_uris: [...relays, 'http://127.0.0.1/', 'http://127.0.0.1:33418/'], scope: 'notes:read notes:write notes:delete', token_endpoint_auth_method: 'none', application_type: 'native' };
    const res = await send(w, '/auth/oauth/register', asks);
    expect([res.status, res.body['redirect_uris']]).toEqual([201, ['http://127.0.0.1/', 'http://127.0.0.1:33418/']]);
    const client = String(res.body['client_id']);

    // Its usual port, and the random one it falls back to: all the way to the tools.
    for (const uri of ['http://127.0.0.1:33418/', 'http://127.0.0.1:51877/']) {
      const { browser, shown } = await consent(w, 'ana@example.test', client, { redirect_uri: uri });
      const back = await browser.submit(shown, 'allow');
      expect(back.goTo?.origin).toBe(new URL(uri).origin);
      const { status, body } = await exchange(w, client, back.goTo?.searchParams.get('code') ?? '', { redirect_uri: uri });
      expect(status).toBe(200);
      expect(await tools(w, String(body['access_token']))).not.toHaveLength(0);
    }

    // The relays were not registered: asking for them shows an error here and sends nobody there.
    for (const uri of relays) {
      const refused = await new Browser(w).open(await authorizeUrl(client, { redirect_uri: uri }));
      expect([refused.status, refused.goTo ?? null]).toEqual([400, null]);
    }
    // Alone, or almost the same, they refuse the registration like any other site.
    for (const uris of [relays, ['https://vscode.dev/redirect'], ...['https://vscode.dev/redirect?url=https://evil.test', 'https://vscode.dev/redirect/', 'https://vscode.dev/', 'https://vscode.dev.evil.test/redirect', 'https://VSCODE.dev/redirect', 'http://vscode.dev/redirect', 'https://evil.test/redirect'].map((uri) => [uri, 'http://127.0.0.1/'])]) {
      expect([uris, (await send(w, '/auth/oauth/register', { ...asks, redirect_uris: uris })).status]).toEqual([uris, 400]);
    }
  });

  it('ChatGPT out of the box: exactly chatgpt.com and only its two connector callbacks; any other path, look-alikes, hosts and ports are refused', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    for (const uri of ['https://chatgpt.com/connector_platform_oauth_redirect', 'https://chatgpt.com/connector/oauth/cb_7f3a9e']) {
      const client = await register(w, { client_name: 'ChatGPT', redirect_uris: [uri] });
      const { browser, shown } = await consent(w, 'ana@example.test', client, { redirect_uri: uri });
      expect(shown.text).toContain('<span class="to">chatgpt.com</span>');
      expect(shown.text).toContain('from chatgpt.com. If someone sent you this link, cancel');
      const back = await browser.submit(shown, 'allow');
      expect([back.goTo?.origin, back.goTo?.pathname, back.goTo?.searchParams.get('iss')]).toEqual(['https://chatgpt.com', new URL(uri).pathname, APP]);
    }
    for (const uri of [
      'https://chatgpt.com.evil.test/connector_platform_oauth_redirect',
      'https://evil-chatgpt.com/connector_platform_oauth_redirect',
      'https://chatgpt.co/connector_platform_oauth_redirect',
      'https://chatgpt.com.co/connector_platform_oauth_redirect',
      'https://www.chatgpt.com/connector_platform_oauth_redirect',
      'https://sub.chatgpt.com/connector/oauth/cb_7f3a9e',
      'https://chat.openai.com/aip/g-1/oauth/callback',
      'https://openai.com/connector_platform_oauth_redirect',
      'https://chatgpt.com:8443/connector_platform_oauth_redirect',
      'https://chatgpt.com:80/connector_platform_oauth_redirect',
      'http://chatgpt.com/connector_platform_oauth_redirect',
      'https://chatgpt.com@evil.test/connector_platform_oauth_redirect',
      'https://evil.test/https://chatgpt.com/connector_platform_oauth_redirect',
      'https://chatgpt.com/connector_platform_oauth_redirect#x',
      // The path is pinned (T-OA-1): chatgpt.com serves people's own pages, whose URL (and so the code) an attacker can read.
      'https://chatgpt.com/share/x',
      'https://chatgpt.com/g/x',
      'https://chatgpt.com/',
      'https://chatgpt.com',
      'https://chatgpt.com/connector_platform_oauth_redirect/../x',
      'https://chatgpt.com/connector_platform_oauth_redirect/%2e%2e/share/x',
      'https://chatgpt.com/connector_platform_oauth_redirect/%2E%2E/share/x',
      'https://chatgpt.com/connector/oauth/../../share/x',
      'https://chatgpt.com/connector/oauth/a/b',
      'https://chatgpt.com/connector/oauth/',
      `https://chatgpt.com/connector/oauth/${'a'.repeat(129)}`,
      'https://chatgpt.com/connector/oauth/a.b',
      'https://chatgpt.com/connector/oauth/a%2Fb',
      'https://chatgpt.com/connector_platform_oauth_redirect?x=1',
      'https://chatgpt.com/connector_platform_oauth_redirect?',
      'https://chatgpt.com/connector_platform_oauth_redirect/',
      'https://chatgpt.com//connector_platform_oauth_redirect',
      'https://chatgpt.com/Connector_platform_oauth_redirect',
      'https://CHATGPT.com/connector_platform_oauth_redirect',
      'https://chatgpt.com:443/connector_platform_oauth_redirect',
      'https://chatgpt.com./connector_platform_oauth_redirect',
    ]) {
      const res = await send(w, '/auth/oauth/register', { client_name: 'ChatGPT', redirect_uris: [uri] });
      expect([uri, res.status, res.body['error']]).toEqual([uri, 400, 'invalid_redirect_uri']);
    }
  });

  it('a request with another redirect URI, or an unknown client, is told on our page and redirected nowhere', async () => {
    const w = await door();
    const client = await register(w);
    const browser = new Browser(w);
    for (const over of [{ redirect_uri: 'https://claude.ai/other' }, { redirect_uri: `${REDIRECT}/` }, { redirect_uri: 'https://evil.test/cb' }, { redirect_uri: null }, { client_id: 'mcp_' + 'A'.repeat(43) }, { client_id: "x' OR 1=1" }, { client_id: null }]) {
      const shown = await browser.open(await authorizeUrl(client, over as Record<string, string | null>));
      expect(shown.status).toBe(400);
      expect(shown.goTo).toBeNull();
    }
    const twice = await browser.open(`${await authorizeUrl(client)}&redirect_uri=${encodeURIComponent('https://evil.test/cb')}`);
    expect([twice.status, twice.goTo]).toEqual([400, null]);
  });

  it('an app may pin the paths of its own hosts; unanchored or flagged patterns are refused at boot', async () => {
    const w = await door({ oauth: { redirectHosts: [{ host: 'chat.example.org', paths: [/^\/cb$/] }] } });
    expect((await send(w, '/auth/oauth/register', { redirect_uris: ['https://chat.example.org/cb'] })).status).toBe(201);
    for (const uri of ['https://chat.example.org/other', 'https://chat.example.org/cb?x=1', 'https://chat.example.org/cb/']) {
      expect([uri, (await send(w, '/auth/oauth/register', { redirect_uris: [uri] })).status]).toEqual([uri, 400]);
    }
    // The bare name of a default pinned host does not unpin it.
    const again = await door({ oauth: { redirectHosts: ['chatgpt.com'] } });
    expect((await send(again, '/auth/oauth/register', { redirect_uris: ['https://chatgpt.com/share/x'] })).status).toBe(400);
    for (const paths of [[/\/cb$/], [/^\/cb/], [/^\/cb$/i], [], ['^/cb$']]) {
      await expect(world({ oauth: { redirectHosts: [{ host: 'chat.example.org', paths: paths as RegExp[] }] } })).rejects.toThrow('OAuth redirect');
    }
  });

  it('a host the app stopped trusting gets no code, even for a client registered before', async () => {
    const w = await door({ oauth: { redirectHosts: ['chat.example.org'] } });
    const client = await register(w, { redirect_uris: ['https://chat.example.org/cb'] });
    expect((await new Browser(w).open(await authorizeUrl(client, { redirect_uri: 'https://chat.example.org/cb' }))).status).toBe(200);
    await expect(world({ oauth: { redirectHosts: ['*.example.org'] } })).rejects.toThrow('exact host');
    await w.db.execute('UPDATE sb_oauth_clients SET redirect_uris = ?', [JSON.stringify(['https://gone.example.org/cb'])]);
    expect((await new Browser(w).open(await authorizeUrl(client, { redirect_uri: 'https://gone.example.org/cb' }))).status).toBe(400);
  });

  it('a program on her computer: any port, the same path, and a warning', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const client = await register(w, { client_name: 'Claude Code', redirect_uris: ['http://localhost/callback'] });
    const { shown } = await consent(w, 'ana@example.test', client, { redirect_uri: 'http://localhost:3118/callback' });
    expect(shown.text).toContain('a program on this computer (localhost:3118)');
    expect(shown.text).toContain('Allow it only if you just opened that program');
    for (const uri of ['http://localhost:3118/other', 'http://127.0.0.1:3118/callback', 'https://localhost:3118/callback', 'http://localhost:3118/callback?x=1']) expect((await new Browser(w).open(await authorizeUrl(client, { redirect_uri: uri }))).status).toBe(400);
  });

  it('a client’s name cannot inject HTML nor disguise itself', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const client = await register(w, { client_name: `<img src=x onerror=alert(1)>"\u202Eedualc\u200B\n${'x'.repeat(500)}` });
    const { shown } = await consent(w, 'ana@example.test', client);
    expect(shown.text).not.toContain('<img');
    expect(shown.text).toContain('&lt;img src=x onerror=alert(1)&gt;&quot;edualc');
    expect(shown.text).not.toMatch(/[\u202E\u200B]/);
    expect(shown.text).not.toContain('x'.repeat(81));
    const hostile = await new Browser(w).open(`${await authorizeUrl(client)}&zz=${encodeURIComponent('"><script>alert(1)</script>')}`);
    expect(hostile.text).not.toContain('<script');
  });
});

describe('attack: the authorization request', () => {
  it('no PKCE, `plain`, another resource, a repeated parameter: refused at the client’s own URI', async () => {
    const w = await door();
    const client = await register(w);
    const browser = new Browser(w);
    const cases: [Record<string, string | null>, string][] = [
      [{ code_challenge: null }, 'invalid_request'],
      [{ code_challenge_method: null }, 'invalid_request'],
      [{ code_challenge_method: 'plain', code_challenge: VERIFIER }, 'invalid_request'],
      [{ code_challenge: 'short' }, 'invalid_request'],
      [{ response_type: 'token' }, 'unsupported_response_type'],
      [{ resource: 'https://other.example.test/mcp' }, 'invalid_target'],
      [{ resource: `${APP}/api` }, 'invalid_target'],
      [{ scope: 'admin' }, 'invalid_scope'],
    ];
    for (const [over, error] of cases) {
      const shown = await browser.open(await authorizeUrl(client, over));
      expect([over, shown.status, shown.goTo?.origin, shown.goTo?.searchParams.get('error'), shown.goTo?.searchParams.get('iss')]).toEqual([over, 302, 'https://claude.ai', error, APP]);
    }
    expect((await browser.open(`${await authorizeUrl(client)}&scope=notes:delete`)).goTo?.searchParams.get('error')).toBe('invalid_request');
  });

  it('another site cannot say yes for her: no Origin of ours, no CSRF token → no code', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const client = await register(w);
    const { browser, shown } = await consent(w, 'ana@example.test', client);
    const url = await authorizeUrl(client);
    const token = /name="_token" value="([^"]*)"/.exec(shown.text)?.[1] ?? '';
    const yes = [['scope', 'notes:read'], ['decision', 'allow']] as const;
    const attempts = [
      { form: [['_token', token], ...yes], headers: { Origin: 'https://evil.test' } },
      { form: [['_token', token], ...yes], headers: { Origin: 'null' } },
      { form: [['_token', token], ...yes], headers: { Origin: '' } },
      { form: [...yes] },
      { form: [['_token', 'A'.repeat(43)], ...yes] },
      { form: [['_token', token], ['_token', 'x'], ...yes] },
      // A bearer skips the app's global CSRF check: the page must not depend on it.
      { form: [...yes], headers: { Authorization: 'Bearer whatever' } },
      { form: [['_token', token], ...yes], headers: { 'Content-Type': 'text/plain' } },
    ];
    for (const a of attempts) {
      const res = await browser.open(url, { method: 'POST', ...(a as { form: [string, string][]; headers?: Record<string, string> }) });
      expect([a.headers, res.goTo]).toEqual([a.headers, null]);
      expect(res.status).toBeGreaterThanOrEqual(400);
    }
    expect(await w.db.first('SELECT COUNT(*) AS n FROM sb_oauth_grants')).toEqual({ n: 0 });
  });

  it('a form cannot grant a scope that was not asked for, nor one she could not use', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const client = await register(w);
    const { browser, shown } = await consent(w, 'ana@example.test', client, { scope: 'notes:read' });
    const back = await browser.submit(shown, 'allow', { scope: 'notes:delete' });
    const { body } = await exchange(w, client, back.goTo?.searchParams.get('code') ?? '');
    expect(body['scope']).toBe('notes:read');
  });

  it('guessing the password on this page is the login route’s guessing: the same lock', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const client = await register(w);
    const browser = new Browser(w);
    let last = await browser.open(await authorizeUrl(client));
    for (let i = 0; i < 6; i++) last = await browser.signIn(last, 'ana@example.test', `wrong-${i}-password`);
    expect(last.status).toBe(429);
    expect((await browser.signIn(last, 'ana@example.test')).status).toBe(429);
    const res = await w.fetch(new Request(`${APP}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: APP }, body: JSON.stringify({ email: 'ana@example.test', password: 'correct horse battery staple' }) }));
    expect(res.status).toBe(429);
  });

  it('someone the switch does not let in cannot connect: a customer while only the team is on, an unverified account when the app asks', async () => {
    const w = await door();
    await w.user('stranger@example.test', [], { member: false });
    const client = await register(w);
    expect((await consent(w, 'stranger@example.test', client)).shown.status).toBe(403);
    await w.turn('customers', true);
    expect((await consent(w, 'stranger@example.test', client)).shown.status).toBe(200);
    // And the connection follows the switch: off again, nothing.
    const c = await connect(w, 'stranger@example.test');
    expect(await tools(w, c.access)).toContain('notes.list_notes');
    await w.turn('customers', false);
    expect(await tools(w, c.access)).toBe(404);
  });

  it('an unverified account waits when the app asks for a verified e-mail', async () => {
    const w = await door({ verify: true });
    await w.user('ana@example.test', [], { verified: true });
    const client = await register(w);
    expect((await consent(w, 'ana@example.test', client)).shown.status).toBe(200);
    await w.db.execute('UPDATE users SET email_verified_at = NULL');
    const browser = new Browser(w);
    const shown = await browser.signIn(await browser.open(await authorizeUrl(client)), 'ana@example.test');
    expect(shown.text).not.toContain('value="allow"');
  });
});

describe('attack: the code', () => {
  it('without the verifier, from another client, for another URI or resource, or late: nothing, and it is spent', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const client = await register(w);
    const other = await register(w);
    const cases: [Json, string][] = [
      [{ code_verifier: 'w'.repeat(43) }, 'invalid_grant'],
      [{ client_id: other }, 'invalid_grant'],
      [{ redirect_uri: 'https://claude.ai/other' }, 'invalid_grant'],
      [{ resource: 'https://other.example.test/mcp' }, 'invalid_target'],
    ];
    for (const [over, error] of cases) {
      const value = await code(w, 'ana@example.test', client);
      expect((await exchange(w, client, value, over)).body['error']).toBe(error);
      expect((await exchange(w, client, value)).body['error']).toBe('invalid_grant');
    }
    const late = await code(w, 'ana@example.test', client);
    w.clock.advance(61_000);
    expect((await exchange(w, client, late)).body['error']).toBe('invalid_grant');
    expect((await exchange(w, client, 'made-up')).body['error']).toBe('invalid_grant');
    expect((await exchange(w, 'mcp_' + 'A'.repeat(43), late)).status).toBe(401);
  });

  it('used twice — even at the same time — it opens one connection, and that one ends', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const client = await register(w);
    const value = await code(w, 'ana@example.test', client);
    const both = await Promise.all([exchange(w, client, value), exchange(w, client, value)]);
    const won = both.filter((r) => r.status === 200);
    expect(won.length).toBeLessThanOrEqual(1);
    for (const r of won) expect(await tools(w, String(r.body['access_token']))).toBe(401);
  });

  it('the token endpoint takes one form, each parameter once, and only two grants', async () => {
    const w = await door();
    const client = await register(w);
    expect((await send(w, '/auth/oauth/token', '{}', { 'Content-Type': 'application/json' })).body['error']).toBe('invalid_request');
    expect((await send(w, '/auth/oauth/token', `grant_type=refresh_token&client_id=${client}&client_id=x`)).body['error']).toBe('invalid_request');
    expect((await send(w, '/auth/oauth/token', { grant_type: 'password', username: 'a', password: 'b' })).body['error']).toBe('unsupported_grant_type');
    expect((await send(w, '/auth/oauth/token', `grant_type=refresh_token&x=${'a'.repeat(20_000)}`)).status).toBe(413);
  });
});

describe('attack: the tokens', () => {
  it('a connection opens /mcp and nothing else of the app; an sb_ key is not an OAuth token', async () => {
    const w = await door();
    await w.user('ana@example.test', ['notes:read']);
    const c = await connect(w, 'ana@example.test');
    for (const token of [c.access, c.refresh]) {
      expect((await w.fetch(new Request(`${APP}/api/notes`, { headers: { Authorization: `Bearer ${token}` } }))).status).toBe(401);
      expect((await w.fetch(new Request(`${APP}/auth/me`, { headers: { Authorization: `Bearer ${token}` } }))).status).toBe(401);
    }
    expect(await tools(w, c.refresh)).toBe(401);
    // The same id under the other prefix, or a tampered secret.
    expect(await tools(w, c.access.replace('sboa_', 'sb_'))).toBe(401);
    expect(await tools(w, `${c.access.slice(0, -1)}${c.access.endsWith('A') ? 'B' : 'A'}`)).toBe(401);
    expect(await tools(w, c.refresh.replace('sbor_', 'sboa_'))).toBe(401);
  });

  it('issued on one of the app’s domains, it is not valid on another', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const c = await connect(w, 'ana@example.test');
    const res = await w.fetch(new Request('https://other.example.test/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.access}` }, body: '{}' }));
    expect(res.status).toBe(401);
  });

  it('what a branch preview issued opens nothing in production, though every id is the same in both', async () => {
    const [preview, production] = [await door(), await door()];
    for (const w of [preview, production]) await w.user('ana@example.test', []);
    const theirs = await connect(preview, 'ana@example.test');
    const hers = await connect(production, 'ana@example.test');
    // Same person, same row numbers, even the same address: only the secret tells them apart.
    expect(theirs.access.split('_')[1]).toBe(hers.access.split('_')[1]);
    expect(await tools(production, theirs.access)).toBe(401);
    expect((await refresh(production, theirs.client, theirs.refresh)).status).toBeGreaterThanOrEqual(400);
    expect((await refresh(production, hers.client, theirs.refresh)).body['error']).toBe('invalid_grant');
    const spare = await code(preview, 'ana@example.test', theirs.client);
    for (const client of [theirs.client, hers.client]) expect((await exchange(production, client, spare)).status).toBeGreaterThanOrEqual(400);
    // Nor does trying harm her: her connection lives, and so does the preview's own.
    expect(await tools(production, hers.access)).toContain('notes.list_notes');
    expect(await tools(preview, theirs.access)).toContain('notes.list_notes');
  });

  it('even over a copy of the database: what a connection renews is still for the address that issued it', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const c = await connect(w, 'ana@example.test');
    const other = 'https://sbapp-9-pvbranch.example.test';
    const at = (path: string, headers: Record<string, string>, body: string): Promise<Response> => w.fetch(new Request(`${other}${path}`, { method: 'POST', headers, body }));
    const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
    const renew = (over: Record<string, string>): Promise<Response> => at('/auth/oauth/token', form, new URLSearchParams({ grant_type: 'refresh_token', client_id: c.client, refresh_token: c.refresh, ...over }).toString());
    expect(((await (await renew({ resource: `${other}/mcp` })).json()) as Json)['error']).toBe('invalid_target');
    const renewed = (await (await renew({})).json()) as Json;
    const access = String(renewed['access_token']);
    expect(access).toMatch(/^sboa_/);
    expect((await at('/mcp', { 'Content-Type': 'application/json', Authorization: `Bearer ${access}` }, '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')).status).toBe(401);
    expect(await tools(w, access)).toContain('notes.list_notes');
  });

  it('the access token lives an hour; the refresh token rotates and keeps the connection going, up to 90 days', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const c = await connect(w, 'ana@example.test');
    w.clock.advance(3_600_000);
    expect(await tools(w, c.access)).toBe(401);
    let current = c.refresh;
    for (let day = 0; day < 88; day += 22) {
      const next = await refresh(w, c.client, current);
      expect(next.status).toBe(200);
      expect(next.body['refresh_token']).not.toBe(current);
      expect(await tools(w, String(next.body['access_token']))).toContain('notes.list_notes');
      current = String(next.body['refresh_token']);
      w.clock.advance(22 * DAY);
    }
    w.clock.advance(3 * DAY);
    expect((await refresh(w, c.client, current)).body['error']).toBe('invalid_grant');
  });

  it('a refresh token used twice ends the whole connection: the thief’s and hers', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const c = await connect(w, 'ana@example.test');
    const thief = await refresh(w, c.client, c.refresh);
    expect(thief.status).toBe(200);
    expect((await refresh(w, c.client, c.refresh)).body['error']).toBe('invalid_grant');
    expect(await tools(w, String(thief.body['access_token']))).toBe(401);
    expect((await refresh(w, c.client, String(thief.body['refresh_token']))).body['error']).toBe('invalid_grant');

    const d = await connect(w, 'ana@example.test');
    const race = await Promise.all([refresh(w, d.client, d.refresh), refresh(w, d.client, d.refresh)]);
    expect(race.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
    for (const r of race) if (r.status === 200) expect(await tools(w, String(r.body['access_token']))).toBe(401);
  });

  it('a refresh cannot widen what was granted, change client or resource', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const c = await connect(w, 'ana@example.test');
    const other = await register(w);
    expect((await refresh(w, c.client, c.refresh, { scope: 'notes:read notes:delete' })).body['error']).toBe('invalid_scope');
    expect((await refresh(w, other, c.refresh)).body['error']).toBe('invalid_grant');
    expect((await refresh(w, c.client, c.refresh, { resource: 'https://other.example.test/mcp' })).body['error']).toBe('invalid_target');
    const less = await refresh(w, c.client, c.refresh, { scope: 'notes:read' });
    expect(less.body['scope']).toBe('notes:read');
    expect(await tools(w, String(less.body['access_token']))).toEqual(['notes.fail_note', 'notes.list_notes']);
  });

  it('a new password, or a deactivated member, ends every connection at once', async () => {
    const w = await door();
    const ana = await w.user('ana@example.test', []);
    const accounts = w.app.make(authTokens.accounts);
    const first = await connect(w, 'ana@example.test');
    expect((await accounts.changePassword(ana.id, 'correct horse battery staple', 'another horse battery staple')).ok).toBe(true);
    expect(await tools(w, first.access)).toBe(401);
    expect((await refresh(w, first.client, first.refresh)).body['error']).toBe('invalid_grant');

    await w.user('bea@example.test', []);
    const second = await connect(w, 'bea@example.test');
    await w.app.make(authTokens.tokens).revokeAll(ana.id + 1);
    expect(await tools(w, second.access)).toBe(401);
    const third = await connect(w, 'bea@example.test');
    await w.db.execute('DELETE FROM users WHERE id = ?', [ana.id + 1]);
    expect(await tools(w, third.access)).toBe(401);
  });

  it('nothing in the database opens anything: codes and tokens are kept only as hashes', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const client = await register(w);
    const value = await code(w, 'ana@example.test', client);
    const { body } = await exchange(w, client, value);
    const kept = JSON.stringify([await w.db.select('SELECT * FROM sb_oauth_codes'), await w.db.select('SELECT * FROM sb_oauth_tokens'), await w.db.select('SELECT * FROM sb_oauth_grants')]);
    for (const secret of [value, ...['access_token', 'refresh_token'].map((k) => String(body[k]).replace(/^sbo[ar]_\d+_/, ''))]) {
      expect(secret).toHaveLength(43);
      expect(kept).not.toContain(secret);
    }
  });

  it('an expired connection is told to refresh whatever its address did, within a limit of its own; guesses are stopped', async () => {
    const w = await door({ ratePerMinute: 3 });
    await w.user('ana@example.test', []);
    const c = await connect(w, 'ana@example.test');
    w.clock.advance(3_600_000);
    let last: string[] | number = 0;
    for (let i = 0; i < 6; i++) last = await tools(w, 'sboa_9_' + 'A'.repeat(43));
    expect(last).toBe(429);
    for (let i = 0; i < 3; i++) expect(await tools(w, c.access)).toBe(401);
    expect(await tools(w, c.access)).toBe(429);
    let failed = 0;
    for (let i = 0; i < 6; i++) failed = (await exchange(w, c.client, 'guess')).status;
    expect(failed).toBe(429);
  });
});

describe('ending a connection', () => {
  it('the client can revoke with either token, only its own, and is never told whether it existed', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const c = await connect(w, 'ana@example.test');
    const other = await register(w);
    expect((await send(w, '/auth/oauth/revoke', { client_id: other, token: c.refresh })).status).toBe(200);
    expect(await tools(w, c.access)).toContain('notes.list_notes');
    expect((await send(w, '/auth/oauth/revoke', { client_id: c.client, token: 'whatever' })).status).toBe(200);
    expect((await send(w, '/auth/oauth/revoke', { client_id: c.client, token: c.refresh })).status).toBe(200);
    expect(await tools(w, c.access)).toBe(401);
    expect((await refresh(w, c.client, c.refresh)).body['error']).toBe('invalid_grant');
  });

  it('the person sees hers and ends them; someone else’s id does nothing', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    await w.user('bea@example.test', []);
    const ana = await connect(w, 'ana@example.test');
    const bea = await connect(w, 'bea@example.test');
    const browser = new Browser(w);
    const list = await browser.signIn(await browser.open('/auth/oauth/connections'), 'bea@example.test');
    expect(list.text.match(/name="connection"/g)).toHaveLength(1);
    const anaGrant = await w.db.first<{ id: number }>("SELECT g.id FROM sb_oauth_grants g JOIN users u ON u.id = g.subject_id WHERE u.email = 'ana@example.test'");
    const csrf = /name="_token" value="([^"]*)"/.exec(list.text)?.[1] ?? '';
    await browser.open('/auth/oauth/connections', { method: 'POST', form: [['_token', csrf], ['connection', String(anaGrant?.id)], ['decision', 'disconnect']] });
    expect(await tools(w, ana.access)).toContain('notes.list_notes');
    await browser.open('/auth/oauth/connections', { method: 'POST', headers: { Origin: 'https://evil.test' }, form: [['_token', csrf], ['connection', String((anaGrant?.id ?? 0) + 1)], ['decision', 'disconnect']] });
    expect(await tools(w, bea.access)).toContain('notes.list_notes');
    const after = await browser.submit(list, 'disconnect');
    expect(after.text).toContain('You have no connections.');
    expect(await tools(w, bea.access)).toBe(401);
  });

  it('the cron forgets what ended and the clients nobody connected, and leaves what lives', async () => {
    const w = await door();
    await w.user('ana@example.test', []);
    const c = await connect(w, 'ana@example.test');
    await register(w);
    w.clock.advance(25 * 3_600_000);
    expect((await pruneAuth(w.app)).oauth).toBeGreaterThanOrEqual(2);
    expect(await w.db.select('SELECT id FROM sb_oauth_clients')).toEqual([{ id: c.client }]);
    expect((await refresh(w, c.client, c.refresh)).status).toBe(200);
    // A spent refresh token outlives the purge: its reuse still ends the connection.
    await pruneAuth(w.app);
    expect((await refresh(w, c.client, c.refresh)).body['error']).toBe('invalid_grant');
    await pruneAuth(w.app);
    expect(await w.db.first('SELECT COUNT(*) AS n FROM sb_oauth_grants')).toEqual({ n: 0 });
  });

  it('registering without end from one address is stopped', async () => {
    const w = await door();
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await send(w, '/auth/oauth/register', { redirect_uris: [REDIRECT] })).status;
    expect(last).toBe(429);
  });
});
