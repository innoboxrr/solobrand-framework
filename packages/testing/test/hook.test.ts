import { describe, expect, it } from 'vitest';
import * as http from '@solobrand/http';
import type { Principal } from '@solobrand/http';
import * as hook from '../src/hook.js';
import { encodeTestPrincipal, generateTestKey, readTestPrincipal, TEST_KEY_HEADER, TEST_PRINCIPAL_HEADER, testHookEnabled, testPrincipalMiddleware } from '../src/hook.js';

const principal: Principal = { id: 7, email: 'ana@x.test', emailVerifiedAt: null, via: 'session', scopes: '*' };
const key = generateTestKey();
const enabled = { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: key };

function req(headers: Record<string, string>) {
  return new Request('https://app.test/me', { headers });
}
const hooked = (p: unknown = principal, k = key) =>
  req({ [TEST_PRINCIPAL_HEADER]: typeof p === 'string' ? p : encodeTestPrincipal(p as Principal), [TEST_KEY_HEADER]: k });

describe('actingAs hook — only with SOLOBRAND_TESTING=1 and the matching key', () => {
  it('is @solobrand/http\'s reader, re-exported (no second copy)', () => {
    expect(hook.readTestPrincipal).toBe(http.readTestPrincipal);
    expect(hook.testPrincipalMiddleware).toBe(http.testPrincipalMiddleware);
    expect(hook.encodeTestPrincipal).toBe(http.encodeTestPrincipal);
  });

  it('reads the principal when enabled', () => {
    expect(readTestPrincipal(hooked(), enabled)).toEqual(principal);
    const token: Principal = { ...principal, via: 'token', scopes: ['posts:read'] };
    expect(readTestPrincipal(hooked(token), enabled)).toEqual(token);
  });

  it('is IGNORED when SOLOBRAND_TESTING is not exactly "1" (production)', () => {
    for (const flag of [undefined, '0', 'true', '1 ', 1, true, 'yes']) {
      const env: Record<string, unknown> = { SOLOBRAND_TEST_KEY: key };
      if (flag !== undefined) env['SOLOBRAND_TESTING'] = flag;
      expect(readTestPrincipal(hooked(), env)).toBeNull();
      expect(testHookEnabled(env)).toBe(false);
    }
  });

  it('is IGNORED without a key in env, with a short key, or with the wrong key', () => {
    expect(readTestPrincipal(hooked(), { SOLOBRAND_TESTING: '1' })).toBeNull();
    expect(readTestPrincipal(hooked(principal, 'short'), { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: 'short' })).toBeNull();
    expect(readTestPrincipal(hooked(principal, generateTestKey()), enabled)).toBeNull();
    expect(readTestPrincipal(hooked(principal, key.slice(0, -1)), enabled)).toBeNull();
    expect(readTestPrincipal(req({ [TEST_PRINCIPAL_HEADER]: encodeTestPrincipal(principal) }), enabled)).toBeNull();
  });

  it('refuses malformed principals', () => {
    for (const bad of ['%%%', 'bm90IGpzb24', encodeTestPrincipal({ ...principal, id: 0 }), encodeTestPrincipal({ ...principal, via: 'root' } as unknown as Principal), encodeTestPrincipal({ ...principal, scopes: [1] } as unknown as Principal), encodeTestPrincipal({ ...principal, email: '' })]) {
      expect(readTestPrincipal(hooked(bad), enabled)).toBeNull();
    }
  });

  it('generates distinct 64-hex-char keys', () => {
    const a = generateTestKey();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(generateTestKey());
  });

  it('testPrincipalMiddleware sets ctx.user only when the hook is enabled', async () => {
    const run = async (env: Record<string, unknown>) => {
      const ctx = { request: hooked(), app: { env }, user: null as Principal | null };
      await testPrincipalMiddleware(ctx as never, async () => new Response('ok'));
      return ctx.user;
    };
    expect(await run(enabled)).toEqual(principal);
    expect(await run({ SOLOBRAND_TEST_KEY: key })).toBeNull();
  });
});
