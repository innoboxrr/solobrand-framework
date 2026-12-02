// The golden app on the real Workers runtime (P24-71): workerd through Miniflare, with a real D1
// (`DB`) and R2 (`FILES`). Copied into the generated app by golden/run.mjs (step `workers`).
// `isolatedStorage`: every test gets its own D1 and R2, the fresh database per test.
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig({
  resolve: {
    // createTestApp only imports the SQLite adapter without `env.DB`; on workerd the bundler must
    // not even try to resolve it (docs/en/testing.md, «On the Workers runtime»).
    alias: { 'better-sqlite3': fileURLToPath(new URL('./empty-module.js', import.meta.url)) },
  },
  test: {
    include: ['tests-workers/**/*.test.ts'],
    poolOptions: {
      workers: {
        isolatedStorage: true,
        main: './src/worker.ts',
        miniflare: {
          compatibilityDate: '2026-11-01',
          compatibilityFlags: ['nodejs_compat'],
          d1Databases: ['DB'],
          r2Buckets: ['FILES'],
          bindings: { APP_URL: 'http://localhost:8787', APP_LOCALE: 'es', APP_KEY: randomBytes(32).toString('base64url') },
        },
      },
    },
  },
});
