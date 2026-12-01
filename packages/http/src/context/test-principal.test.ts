import { describe, expect, it, vi } from 'vitest';
import type { Principal } from '../contracts.js';
import { encodeTestPrincipal, generateTestKey, isLocalOrigin, readTestPrincipal, TEST_KEY_HEADER, TEST_PRINCIPAL_HEADER, testHookEnabled, testHookWarning, testKeyAcceptable, testPrincipalMiddleware } from './test-principal.js';

const principal: Principal = { id: 7, email: 'ana@x.test', emailVerifiedAt: null, via: 'session', scopes: '*' };
const key = generateTestKey();
const enabled = { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: key };

function req(headers: Record<string, string>) {
  return new Request('https://app.test/me', { headers });
}
const hooked = (p: unknown = principal, k = key) =>
  req({ [TEST_PRINCIPAL_HEADER]: typeof p === 'string' ? p : encodeTestPrincipal(p as Principal), [TEST_KEY_HEADER]: k });

describe('actingAs hook — only with SOLOBRAND_TESTING=1 and the matching key', () => {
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

  // SEC-013: the key used to be checked by LENGTH only; a typed "debug" key opened an auth bypass.
  it('SEC-013: weak, patterned or placeholder keys never enable the hook, whatever their length', () => {
    const weak = [
      'a'.repeat(32),
      'a'.repeat(64),
      'k'.repeat(40),
      '0123456789abcdef'.repeat(4),
      'abc'.repeat(30),
      'ab'.repeat(40),
      `changeme${'0f1e2d3c4b5a6978'.repeat(4)}`,
      `${'9a8b7c6d5e4f3a2b'.repeat(3)}password`,
      'x1y2'.repeat(16),
      'deadbeef'.repeat(8),
      'aabbccdd'.repeat(8),
      generateTestKey().slice(0, 63), // 31.5 bytes of hex
      'Ab1-'.repeat(11), // base64url-shaped, 44 chars, period 4
      'not base64url!'.padEnd(64, '#'),
      '',
    ];
    for (const k of weak) {
      expect(testKeyAcceptable(k), k).toBe(false);
      expect(readTestPrincipal(hooked(principal, k), { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: k }), k).toBeNull();
    }
    expect(testKeyAcceptable(12345678901234567890)).toBe(false);
    expect(testKeyAcceptable(null)).toBe(false);
  });

  it('generateTestKey draws again when the random bytes spell a placeholder run', () => {
    const real = crypto.getRandomValues.bind(crypto);
    let calls = 0;
    const spy = vi.spyOn(crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(array: T): T => {
      calls++;
      if (calls === 1 && array instanceof Uint8Array) {
        real(array);
        array.set([0x12, 0x34, 0x56], 5); // "...123456..."
        return array;
      }
      return real(array);
    });
    try {
      const key = generateTestKey();
      expect(calls).toBe(2);
      expect(key).not.toContain('123456');
      expect(testKeyAcceptable(key)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('SEC-013: 1000 generated keys are all accepted (no false positives on real keys)', () => {
    for (let i = 0; i < 1000; i++) expect(testKeyAcceptable(generateTestKey())).toBe(true);
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const b64 = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(b64).toHaveLength(43);
    expect(testKeyAcceptable(b64)).toBe(true);
  });

  it('SEC-013: outside testing the hook never authenticates, for any env shape', () => {
    const envs: Record<string, unknown>[] = [
      {},
      { SOLOBRAND_TEST_KEY: key },
      { SOLOBRAND_TESTING: '0', SOLOBRAND_TEST_KEY: key },
      { SOLOBRAND_TESTING: 'true', SOLOBRAND_TEST_KEY: key },
      { SOLOBRAND_TESTING: 1, SOLOBRAND_TEST_KEY: key },
      { SOLOBRAND_TESTING: true, SOLOBRAND_TEST_KEY: key },
      { SOLOBRAND_TESTING: ' 1', SOLOBRAND_TEST_KEY: key },
      { SOLOBRAND_TESTING: ['1'], SOLOBRAND_TEST_KEY: key },
      { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: [key] },
      { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: { toString: () => key } },
    ];
    for (const env of envs) {
      expect(readTestPrincipal(hooked(), env)).toBeNull();
      expect(readTestPrincipal(hooked(principal, String(env['SOLOBRAND_TEST_KEY'] ?? '')), env)).toBeNull();
    }
  });

  it('SEC-013: isLocalOrigin knows localhost, loopback and .test only', () => {
    for (const u of ['http://localhost:8787/', 'http://api.localhost/', 'http://127.0.0.1/', 'http://[::1]/', 'https://app.test/x']) expect(isLocalOrigin(u), u).toBe(true);
    for (const u of ['https://bookings.example.com/', 'https://localhost.evil.com/', 'https://app.test.evil.com/', 'https://10.0.0.1/', 'nonsense']) expect(isLocalOrigin(u), u).toBe(false);
  });

  it('SEC-013: testHookWarning fires when the flag is on off-localhost, or with a weak key, and never leaks the key', () => {
    expect(testHookWarning({}, 'https://bookings.example.com/')).toBeNull();
    expect(testHookWarning(enabled, 'https://app.test/')).toBeNull();
    const remote = testHookWarning(enabled, 'https://bookings.example.com/');
    expect(remote?.message).toBe('http.test_hook_enabled');
    expect(remote?.context).toMatchObject({ local: false, hookActive: true });
    expect(JSON.stringify(remote)).not.toContain(key);
    const weak = testHookWarning({ SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: 'changeme' }, 'http://localhost/');
    expect(weak?.context).toMatchObject({ local: true, keyAcceptable: false, hookActive: false });
    expect(JSON.stringify(weak)).not.toContain('changeme');
    // APP_URL pointing at production wins over a local-looking request.
    expect(testHookWarning({ ...enabled, APP_URL: 'https://bookings.example.com' }, 'http://localhost/')?.context).toMatchObject({ local: false });
  });
});
