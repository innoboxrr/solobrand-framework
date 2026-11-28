import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Attack the SOURCE of every package (no build needed): `@solobrand/<pkg>` → packages/<pkg>/src/index.ts.
const pkgs = ['core', 'validation', 'http', 'db', 'auth', 'storage', 'platform', 'generator', 'testing', 'react', 'cli', 'mcp'];
const alias = Object.fromEntries(
  pkgs.map((p) => [`@solobrand/${p}`, fileURLToPath(new URL(`../packages/${p}/src/index.ts`, import.meta.url).href)]),
);

export default defineConfig({
  resolve: { alias },
  test: {
    name: 'security',
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
  },
});
