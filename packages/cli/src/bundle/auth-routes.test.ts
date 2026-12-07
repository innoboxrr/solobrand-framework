/**
 * The deploy's `run_worker_first` and the routes it has to serve, composed: every API route of
 * `@solobrand/auth` must reach the Worker once deployed (and through the dev proxy), and every page
 * an account e-mail links to must reach the SPA. A path in both lists is a route that never works:
 * `POST /auth/reset-password` shared its path with the reset page, so the POST hit the static
 * assets (405) and no «forgot password» ever finished on Cloudflare (0.1.21).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AUTH_PAGES, authRoutes } from '@solobrand/auth';
import { createRouter } from '@solobrand/http';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSETS_CONFIG } from './build.js';
import { reachesWorker, REQUIRED_RUN_WORKER_FIRST } from './wrangler.js';

const template = (file: string) => readFileSync(fileURLToPath(new URL(`../../../../templates/app/${file}`, import.meta.url)), 'utf8');

/** The auth API as mounted (method + a concrete path: `:id(\d+)` → `1`). */
function authApi(): { method: string; path: string }[] {
  const router = createRouter();
  authRoutes(router);
  return router.freeze().map((r) => ({ method: r.method, path: r.path.pattern.replace(/:\w+(\([^)]*\))?/g, '1') }));
}

/** The dev proxy of the template (`web/vite.config.ts`): which /auth paths go to `wrangler dev`. */
function devProxy(): RegExp {
  const key = /'(\^\/auth\/[^']*)'/.exec(template('web/vite.config.ts'))?.[1];
  if (key === undefined) throw new Error('no /auth proxy entry in the template vite.config.ts');
  return new RegExp(key);
}

describe('run_worker_first × the auth routes', () => {
  const rules = [...DEFAULT_ASSETS_CONFIG.run_worker_first];

  it('reachesWorker: a route matches, an exclusion wins, `*` spans segments', () => {
    expect(reachesWorker('/api/x/y', ['/api/*'])).toBe(true);
    expect(reachesWorker('/apix', ['/api/*'])).toBe(false);
    expect(reachesWorker('/auth/reset-password', ['/auth/*', '!/auth/reset-password'])).toBe(false);
    expect(reachesWorker('/auth/reset-password/x', ['/auth/*', '!/auth/reset-password'])).toBe(true);
    expect(reachesWorker('/sitemap.xml', ['/sitemap.xml'])).toBe(true);
    expect(reachesWorker('/sitemapxxml', ['/sitemap.xml'])).toBe(false);
    expect(reachesWorker('/', [])).toBe(false);
  });

  it('every auth API route reaches the Worker, deployed and in dev', () => {
    const proxy = devProxy();
    const routes = authApi();
    expect(routes.length).toBeGreaterThan(10);
    for (const r of routes) {
      expect({ ...r, deployed: reachesWorker(r.path, rules) }).toEqual({ ...r, deployed: true });
      expect({ ...r, dev: proxy.test(r.path) }).toEqual({ ...r, dev: true });
    }
    expect(routes).toContainEqual({ method: 'POST', path: '/auth/password/reset' });
  });

  it('every page an account e-mail links to is the SPA (assets), deployed and in dev, and the template routes it', () => {
    const proxy = devProxy();
    const app = template('web/src/App.tsx');
    for (const page of Object.values(AUTH_PAGES)) {
      expect({ page, deployed: reachesWorker(page, rules) }).toEqual({ page, deployed: false });
      expect({ page, dev: proxy.test(page) }).toEqual({ page, dev: false });
      expect(app).toContain(`path="${page}"`);
    }
  });

  it('no API route shares a path with a page (the 405 of POST /auth/reset-password)', () => {
    const pages = new Set<string>(Object.values(AUTH_PAGES));
    expect(authApi().filter((r) => pages.has(r.path))).toEqual([]);
    // Each exclusion the build demands is a page, never an API path.
    for (const rule of REQUIRED_RUN_WORKER_FIRST.filter((r) => r.startsWith('!'))) expect(pages.has(rule.slice(1))).toBe(true);
  });
});
