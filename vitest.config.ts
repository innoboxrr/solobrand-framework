import { defineConfig } from 'vitest/config';

// Cada paquete puede tener su vitest.config.ts (los que corren en el runtime
// de Workers usan @cloudflare/vitest-pool-workers). Éste los junta.
export default defineConfig({
  test: { projects: ['packages/*', 'security'], passWithNoTests: true },
});
