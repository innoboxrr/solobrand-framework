/**
 * The `actingAs()` test hook. The READER lives in @solobrand/http (the guards
 * read it there; integrator decision, CONTRACT-CHANGES.md); this module
 * re-exports it so `@solobrand/testing/hook` keeps working. The WRITER — the
 * headers `TestApp.actingAs()` sends — is `src/client.ts`, using
 * `encodeTestPrincipal` and the per-app `SOLOBRAND_TEST_KEY` from `createTestApp`.
 *
 *   X-SoloBrand-Test-Principal: base64url(JSON principal)
 *   X-SoloBrand-Test-Key:       the per-test-app random key (generateTestKey(): 64 hex chars)
 *
 * Honoured only when `env.SOLOBRAND_TESTING === '1'` and the key matches.
 */
export {
  TEST_PRINCIPAL_HEADER,
  TEST_KEY_HEADER,
  TESTING_FLAG,
  TESTING_KEY,
  generateTestKey,
  encodeTestPrincipal,
  testHookEnabled,
  readTestPrincipal,
  testPrincipalMiddleware,
} from '@solobrand/http';
