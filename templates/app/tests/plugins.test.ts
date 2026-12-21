/**
 * Plugins come wired (plugins/<id>, composed by `sb generate`): the public list of active ones,
 * and the administration closed to everyone but the managers (APP_MANAGERS).
 */
import { assertStatus } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { makeApp, registerAndLogin } from './support.js';

describe('plugins', () => {
  it('anyone may ask which plugins are on', async () => {
    const t = await makeApp();
    const res = await t.request('/api/plugins/active');
    assertStatus(res, 200);
    expect(await res.json()).toEqual({ data: { ids: expect.any(Array) } });
  });

  it('a guest is refused the administration with 401', async () => {
    const t = await makeApp();
    assertStatus(await t.request('/api/plugins'), 401);
  });

  it('a member who is not a manager is refused with 403', async () => {
    const t = await makeApp({ APP_MANAGERS: 'boss@example.com' });
    await registerAndLogin(t, 'ana@example.com');
    assertStatus(await t.request('/api/plugins'), 403);
  });

  it('a manager (APP_MANAGERS) with a verified e-mail lists them', async () => {
    const t = await makeApp({ APP_MANAGERS: 'Boss@Example.com, other@example.com' });
    await registerAndLogin(t, 'boss@example.com');
    await t.db.execute("update users set email_verified_at = '2026-01-01T00:00:00.000Z' where email = 'boss@example.com'");
    assertStatus(await t.request('/api/plugins'), 200);
  });

  it("someone who registered a manager's e-mail without verifying it is not a manager", async () => {
    const t = await makeApp({ APP_MANAGERS: 'boss@example.com' });
    await registerAndLogin(t, 'boss@example.com');
    assertStatus(await t.request('/api/plugins'), 403);
  });
});
