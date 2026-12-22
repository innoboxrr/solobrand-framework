/** The automations (app/automations.ts): only for who manages the app, with a real session. */
import { assertStatus } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { makeApp, registerAndLogin } from './support.js';

describe('the automations', () => {
  it('nobody without a session, nor someone who does not manage the app, sees or makes one', async () => {
    const t = await makeApp({ APP_MANAGERS: 'boss@example.com' });
    for (const path of ['/api/automations', '/api/automations/access']) assertStatus(await t.request(path), 401);
    await registerAndLogin(t, 'ana@example.com');
    expect(await (await t.request('/api/automations/access')).json()).toEqual({ data: { enabled: false, waiting: 0 } });
    assertStatus(await t.request('/api/automations'), 403);
    assertStatus(await t.request('/api/automations', { method: 'POST', json: { name: 'x', trigger: { type: 'schedule', every: 'hourly' }, action: 'a.b_c' } }), 403);
  });

  it("a manager does once their e-mail is VERIFIED, and only with what the app's actions open", async () => {
    const t = await makeApp({ APP_MANAGERS: 'boss@example.com' });
    await registerAndLogin(t, 'boss@example.com');
    assertStatus(await t.request('/api/automations'), 403);
    await t.db.execute("update users set email_verified_at = '2026-01-01T00:00:00.000Z' where email = 'boss@example.com'");
    const list = await t.request('/api/automations');
    assertStatus(list, 200);
    expect((await list.json<{ data: { automations: unknown[]; runs: unknown[] } }>()).data).toMatchObject({ automations: [], runs: [] });
    const made = await t.request('/api/automations', { method: 'POST', json: { name: 'x', trigger: { type: 'schedule', every: 'hourly' }, action: 'automations.approve_run', input: { id: 1 } } });
    assertStatus(made, 422);
  });
});
