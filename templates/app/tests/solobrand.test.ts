/**
 * The doors the app is born with: SoloBrand's signed door A, without its key until SoloBrand
 * deploys the app, and the app's own MCP (door B), born OFF. If one fails, the framework wiring is
 * broken, not your code.
 */
import { assertStatus } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { makeApp } from './support.js';

describe('the doors to the app’s actions', () => {
  it('the manifest is public, has no secret and does not announce the MCP switch', async () => {
    const t = await makeApp();
    const res = await t.request('/.well-known/solobrand.json');
    assertStatus(res, 200);
    expect(await res.json()).toEqual({
      capabilities: {
        actions: { version: 1, endpoint: '/api/solobrand/actions', configured: false },
        mcp: { version: 1, endpoint: '/mcp', auth: ['token'] },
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

  it('door B is born off: 404 to everyone, whatever the method', async () => {
    const t = await makeApp();
    for (const method of ['POST', 'GET', 'DELETE'] as const) {
      const res = await t.request('/mcp', { method, json: method === 'POST' ? { jsonrpc: '2.0', id: 1, method: 'tools/list' } : undefined });
      assertStatus(res, 404);
    }
  });
});
