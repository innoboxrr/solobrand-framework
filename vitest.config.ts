import { defineConfig } from 'vitest/config';

// Cada paquete puede tener su vitest.config.ts (los que corren en el runtime
// de Workers usan @cloudflare/vitest-pool-workers). Éste los junta.
//
// `npm run coverage` es la puerta de cobertura del integrador: mide el código
// de packages/*/src (sin pruebas, ayudantes de prueba, fixtures ni contratos de
// tipos) y falla si baja de los umbrales. Los umbrales salen de lo medido el
// 2026-11-28 (92–99,7 % de líneas por paquete) y sólo se suben.
export default defineConfig({
  test: {
    projects: ['packages/*', 'security'],
    passWithNoTests: true,
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.{ts,tsx}'],
      exclude: [
        '**/*.test.{ts,tsx}',
        '**/*.test-helper.ts',
        '**/__fixtures__/**',
        '**/contracts.ts',
        '**/*.d.ts',
      ],
      reporter: ['text-summary', 'json-summary'],
      thresholds: { lines: 95, statements: 95, functions: 95, branches: 90 },
    },
  },
});
