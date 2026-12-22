/**
 * The doors the app is born with: SoloBrand's signed door A, without its key until SoloBrand
 * deploys the app, and the app's own MCP (door B), born OFF. If one fails, the framework wiring is
 * broken, not your code.
 */
import { signEvent } from '@solobrand/platform';
import { assertStatus } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { makeApp, registerAndLogin } from './support.js';

describe('the doors to the app’s actions', () => {
  it('the manifest is public, has no secret and does not announce the MCP switch', async () => {
    const t = await makeApp();
    const res = await t.request('/.well-known/solobrand.json');
    assertStatus(res, 200);
    expect(await res.json()).toEqual({
      capabilities: {
        actions: { version: 1, endpoint: '/api/solobrand/actions', configured: false, call_header: true },
        mcp: { version: 1, endpoint: '/mcp', auth: ['token', 'oauth'] },
      },
    });
  });

  it('door A without its key (a new app, a clone) answers 503 and runs nothing; a key of a guessable length counts as none', async () => {
    const t = await makeApp();
    const res = await t.request('/api/solobrand/actions', { method: 'POST', json: { v: 1, id: 'call-0000000001', op: 'actions.list' } });
    assertStatus(res, 503);
    expect(await res.json()).toEqual({ error: { code: 'actions.not_configured' } });
    const short = await makeApp({ SOLOBRAND_ACTIONS_KEY: 'too-short' });
    assertStatus(await short.request('/api/solobrand/actions', { method: 'POST', json: {} }), 503);
  });

  it('door A with a key refuses a call that is not signed with it', async () => {
    const t = await makeApp({ SOLOBRAND_ACTIONS_KEY: 'test-only-not-a-real-key-0123456789abcdef' });
    const res = await t.request('/api/solobrand/actions', { method: 'POST', json: { v: 1, id: 'call-0000000001', op: 'actions.list' } });
    assertStatus(res, 401);
    expect(((await res.json()) as { capabilities?: unknown }).capabilities).toBeUndefined();
  });

  it("door A runs only as a manager whose e-mail is VERIFIED: someone who registered a manager's e-mail first is refused (SB·6b)", async () => {
    const key = 'test-only-not-a-real-key-0123456789abcdef';
    const t = await makeApp({ SOLOBRAND_ACTIONS_KEY: key, APP_MANAGERS: 'boss@example.com' });
    await registerAndLogin(t.anotherClient(), 'boss@example.com');
    let n = 0;
    const call = async () => {
      const body = JSON.stringify({ v: 1, id: `call-00000000${++n}`, op: 'actions.list', actor: { email: 'boss@example.com', role: 'owner' } });
      const now = Math.floor(t.app.clock.now().getTime() / 1000);
      const res = await t.request('/api/solobrand/actions', { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-SoloBrand-Signature': await signEvent(key, now, body) } });
      assertStatus(res, 200);
      return res.json<{ result?: { error?: { code: string } }; actions?: unknown[] }>();
    };
    expect((await call()).result?.error?.code).toBe('forbidden');
    await t.db.execute("update users set email_verified_at = '2026-01-01T00:00:00.000Z' where email = 'boss@example.com'");
    const verified = await call();
    expect(verified.result).toBeUndefined();
    expect(Array.isArray(verified.actions)).toBe(true);
  });

  it("the owner's console turns door B on through door A, only as a verified manager, and off again", async () => {
    const key = 'test-only-not-a-real-key-0123456789abcdef';
    const t = await makeApp({ SOLOBRAND_ACTIONS_KEY: key, APP_MANAGERS: 'boss@example.com' });
    await registerAndLogin(t.anotherClient(), 'boss@example.com');
    let n = 0;
    const settings = async (op: string, fields: Record<string, unknown> = {}) => {
      const body = JSON.stringify({ v: 1, id: `call-00000000${++n}`, op, ...fields, actor: { email: 'boss@example.com', role: 'owner' } });
      const now = Math.floor(t.app.clock.now().getTime() / 1000);
      const res = await t.request('/api/solobrand/actions', { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-SoloBrand-Signature': await signEvent(key, now, body) } });
      assertStatus(res, 200);
      return (await res.json<{ result: { ok: boolean; data?: { enabled: unknown; serves?: { team: number; buyers: number } }; error?: { code: string } } }>()).result;
    };
    const mcp = async () => (await t.anotherClient().request('/mcp', { method: 'POST', json: { jsonrpc: '2.0', id: 1, method: 'ping' } })).status;
    const caps = { '*': { daily: 100, per_call: 10 } };
    expect((await settings('mcp.settings.set', { caps, enabled: { team: true } })).error?.code).toBe('forbidden');
    expect(await mcp()).toBe(404);
    await t.db.execute("update users set email_verified_at = '2026-01-01T00:00:00.000Z' where email = 'boss@example.com'");
    expect((await settings('mcp.settings.get')).data?.enabled).toEqual({ team: false, customers: false });
    const on = await settings('mcp.settings.set', { caps, enabled: { team: true } });
    const serves = (await settings('mcp.settings.get')).data?.serves ?? { team: 0, buyers: 0 };
    if (serves.team + serves.buyers === 0) {
      // No action declares a scope yet (`npx sb scopes`): nobody could connect, so the door stays shut.
      expect(on.error?.code).toBe('conflict');
      expect((await settings('mcp.settings.set', { caps })).ok).toBe(true);
    } else {
      expect(on.ok).toBe(true);
      expect(await mcp()).toBe(401); // there, and asking for a credential
      expect((await settings('mcp.settings.set', { enabled: { team: false } })).ok).toBe(true);
    }
    expect(await mcp()).toBe(404);
    // The assistant has a switch of its own.
    expect((await settings('assistant.settings.get')).data?.enabled).toEqual({ team: false, customers: false });
    expect((await settings('assistant.settings.set', { enabled: { team: true } })).data?.enabled).toEqual({ team: true, customers: false });
  });

  it('the assistant is born off: not there for whoever signs in, and a turn is a 404', async () => {
    const t = await makeApp();
    await registerAndLogin(t, 'ana@example.com');
    const res = await t.request('/api/assistant');
    assertStatus(res, 200);
    expect(await res.json()).toEqual({ data: { enabled: false } });
    assertStatus(await t.request('/api/assistant', { method: 'POST', json: { messages: [{ role: 'user', content: 'hola' }] } }), 404);
  });

  it('door B is born off: 404 to everyone, whatever the method', async () => {
    const t = await makeApp();
    for (const method of ['POST', 'GET', 'DELETE'] as const) {
      const res = await t.request('/mcp', { method, json: method === 'POST' ? { jsonrpc: '2.0', id: 1, method: 'tools/list' } : undefined });
      assertStatus(res, 404);
    }
    // And its OAuth with it: nothing to discover, no client to register, no consent to ask.
    for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server', '/auth/oauth/authorize', '/auth/oauth/connections']) assertStatus(await t.request(path), 404);
    assertStatus(await t.request('/auth/oauth/register', { method: 'POST', json: { redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] } }), 404);
  });
});
