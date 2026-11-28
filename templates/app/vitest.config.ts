import { defineConfig } from 'vitest/config';

// Backend tests run in Node against an in-memory D1 (@solobrand/testing).
export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
