/** T-AU-14 — the actingAs() test hook lives in the production guards: it must be inert in production. */
import { describe, expect, it } from 'vitest';
import type { Principal } from '@solobrand/http';
import { encodeTestPrincipal, generateTestKey } from '@solobrand/http';
import { createTokenGuard } from '../targets.js';
import { ctx } from '../helpers/context.js';
import { sqliteDb } from '../helpers/sqlite.js';

const admin: Principal = { id: 1, email: 'admin@x.test', emailVerifiedAt: '2026-01-01T00:00:00.000Z', via: 'token', scopes: ['posts:write'] };
const guard = () => createTokenGuard({ db: sqliteDb(), config: { tokens: { scopes: ['posts:read', 'posts:write'], defaultTtlDays: 30, prefix: 'sb_' } } });

async function forge(env: Record<string, unknown>, key: string): Promise<Principal | null> {
  const c = ctx({ url: 'https://app.test/api/things', headers: { 'X-SoloBrand-Test-Principal': encodeTestPrincipal(admin), 'X-SoloBrand-Test-Key': key } });
  (c as { app: unknown }).app = { env };
  return guard().authenticate(c);
}

describe('actingAs() hook is inert in production (T-AU-14)', () => {
  const key = generateTestKey();

  it.each([
    ['no flag', { SOLOBRAND_TEST_KEY: key }],
    ['flag "true" instead of "1"', { SOLOBRAND_TESTING: 'true', SOLOBRAND_TEST_KEY: key }],
    ['flag as a number', { SOLOBRAND_TESTING: 1, SOLOBRAND_TEST_KEY: key }],
    ['no key', { SOLOBRAND_TESTING: '1' }],
    ['short key', { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: key.slice(0, 31) }],
  ] as [string, Record<string, unknown>][])('forged principal headers are ignored with %s', async (_w, env) => {
    expect(await forge(env, String(env['SOLOBRAND_TEST_KEY'] ?? key))).toBeNull();
  });

  it('with the hook enabled, a wrong or prefix key is ignored', async () => {
    const env = { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: key };
    expect(await forge(env, key.slice(0, -1))).toBeNull();
    expect(await forge(env, `${key}0`)).toBeNull();
    expect(await forge(env, '')).toBeNull();
  });

  it('even enabled, a forged token principal cannot carry undeclared scopes', async () => {
    const env = { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: key };
    const c = ctx({ url: 'https://app.test/api/things', headers: { 'X-SoloBrand-Test-Principal': encodeTestPrincipal({ ...admin, scopes: ['*', 'admin', 'posts:read'] }), 'X-SoloBrand-Test-Key': key } });
    (c as { app: unknown }).app = { env };
    expect((await guard().authenticate(c))?.scopes).toEqual(['posts:read']);
  });

  // SEC-013 (Fixed): the key used to be checked by length only; now it must look random.
  // A memorable key typed into the dashboard ("debug only") opens an HTTP auth bypass for any user id.
  it('SEC-013: a low-entropy key (32 × "a") does not enable the hook', async () => {
    const weak = 'a'.repeat(32);
    expect(await forge({ SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: weak }, weak)).toBeNull();
  });
});

describe('SEC-013 verify', () => {
  it.each(['a'.repeat(64), '0123456789abcdef'.repeat(4), 'abcabcabcabcabcabcabcabcabcabcabcabcabcabcab'])(
    'typed / patterned key %j does not enable the hook',
    async (weak) => {
      expect(await forge({ SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: weak }, weak)).toBeNull();
    },
  );

  // SEC-016: the fix refuses weak keys and WARNS at boot outside a local origin — but with a
  // generated key the hook still authenticates any principal on a production origin.
  it('SEC-016: a placeholder with separators (CHANGE_ME_…) does not enable the hook', async () => {
    const typed = 'CHANGE_ME_CHANGE_ME_CHANGE_ME_CHANGE_ME_1234';
    expect(await forge({ SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: typed }, typed)).toBeNull();
  });

  it('SEC-016: on a non-local origin the hook stays inert even with a strong key', async () => {
    const strong = generateTestKey();
    const c = ctx({ url: 'https://victim.solobrand.app/api/things', headers: { 'X-SoloBrand-Test-Principal': encodeTestPrincipal(admin), 'X-SoloBrand-Test-Key': strong } });
    (c as { app: unknown }).app = { env: { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: strong, APP_URL: 'https://victim.solobrand.app' } };
    expect(await guard().authenticate(c)).toBeNull();
  });
});
