import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from 'vitest';
import type { DeployBundle } from '../index.js';
import { BUILD_DIR, buildApp, createViteBuilder, deployApp, parseBundle } from './index.js';

/**
 * `sb build` over templates/app exactly as `sb new` leaves it (placeholders
 * filled, the repo's node_modules linked like golden/run.mjs does): the
 * produced bundle is checked against the frozen DeployBundle type.
 */
const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const TEMPLATE = join(REPO, 'templates', 'app');
const PLACEHOLDERS: Record<string, string> = { app_name: 'reservas', app_title: 'Reservas', framework_version: '0.0.0' };

async function fill(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const text = await readFile(file, 'utf8');
    if (text.includes('{{')) await writeFile(file, text.replace(/\{\{(\w+)\}\}/g, (w, k: string) => PLACEHOLDERS[k] ?? w));
  }
}

let app: string;
let bundle: DeployBundle;

/** Names templates/app/web imports from @solobrand/react. */
const REACT_IMPORTS = ['AuthProvider', 'ForgotPasswordPage', 'LoginPage', 'RegisterPage', 'RequireAuth', 'ResetPasswordPage', 'VerifyEmailPage', 'useAuth'];

/**
 * Until F6 lands @solobrand/react's components, its dist does not export what the
 * template imports; then (and only then) Vite gets an alias to a tiny shim so the
 * rest of the web (React, router, Tailwind, Vite, hashing) is still proven.
 */
async function reactAlias(dir: string): Promise<Record<string, string>> {
  const dist = await readFile(join(REPO, 'packages', 'react', 'dist', 'index.js'), 'utf8').catch(() => '');
  if (REACT_IMPORTS.every((n) => new RegExp(`\\b${n}\\b`).test(dist))) return {};
  const shim = join(dir, 'react-shim.tsx');
  await writeFile(shim, [
    "import type { ReactNode } from 'react';",
    'export const useAuth = () => ({ user: null, logout: async () => {} });',
    'export const AuthProvider = ({ children }: { children?: ReactNode }) => <>{children}</>;',
    'export const RequireAuth = ({ children }: { children?: ReactNode }) => <>{children}</>;',
    ...['ForgotPasswordPage', 'LoginPage', 'RegisterPage', 'ResetPasswordPage', 'VerifyEmailPage'].map((n) => `export const ${n} = () => <main>${n}</main>;`),
  ].join('\n'));
  return { '@solobrand/react': shim };
}

beforeAll(async () => {
  app = await mkdtemp(join(tmpdir(), 'sb-template-'));
  await cp(TEMPLATE, app, { recursive: true, filter: (s) => !relative(TEMPLATE, s).split(/[\\/]/).includes('node_modules') });
  await fill(app);
  await symlink(join(REPO, 'node_modules'), join(app, 'node_modules'), 'dir');
  const alias = await reactAlias(app);
  ({ bundle } = await buildApp({ cwd: app, web: createViteBuilder({ resolve: { alias } }) }));
}, 120_000);

afterAll(async () => {
  await rm(app, { recursive: true, force: true });
});

describe('sb build over templates/app', () => {
  it('bundle.json is a DeployBundle (type and runtime shape)', async () => {
    const raw = await readFile(join(app, BUILD_DIR, 'bundle.json'), 'utf8');
    const parsed = parseBundle(raw);
    expectTypeOf(parsed).toEqualTypeOf<DeployBundle>();
    expect(parsed).toEqual(bundle);
    expect(Object.keys(parsed).sort()).toEqual(['app', 'assets', 'assetsConfig', 'framework', 'main', 'migrations', 'modules']);
    expect(parsed.app).toBe('reservas');
    expect(parsed.assetsConfig).toEqual({ not_found_handling: 'single-page-application', run_worker_first: ['/api/*', '/auth/*'] });
  });

  it('modules: the kernel bundled as ESM for workerd, main first, every file present', async () => {
    expect(bundle.main).toBe('index.js');
    expect(bundle.modules[0]?.name).toBe('index.js');
    for (const m of bundle.modules) {
      expect(m.path).toBe(`modules/${m.name}`);
      expect(m.type).toBe('esm');
      await expect(readFile(join(app, BUILD_DIR, m.path))).resolves.toBeDefined();
    }
    const main = await readFile(join(app, BUILD_DIR, 'modules', 'index.js'), 'utf8');
    expect(main).toMatch(/export\s*\{/);
    expect(main).not.toMatch(/from\s*["']@solobrand\//); // the framework is inside, not external
    expect(main).not.toMatch(/from\s*["']node:/); // runtime packages are Workers-pure
  });

  it('assets: the React web built by Vite, every hash = sha256[0:32] of the bytes', async () => {
    const manifest = bundle.assets?.manifest ?? {};
    const paths = Object.keys(manifest);
    expect(paths).toContain('/index.html');
    expect(paths).toContain('/favicon.svg');
    expect(paths).toContain('/_headers');
    expect(paths.some((p) => /^\/assets\/.+\.js$/.test(p))).toBe(true);
    expect(paths.some((p) => /^\/assets\/.+\.css$/.test(p))).toBe(true);
    for (const [path, entry] of Object.entries(manifest)) {
      const bytes = await readFile(join(app, BUILD_DIR, 'assets', path.slice(1)));
      expect(entry).toEqual({ hash: createHash('sha256').update(bytes).digest('hex').slice(0, 32), size: bytes.byteLength });
    }
    const html = await readFile(join(app, BUILD_DIR, 'assets', 'index.html'), 'utf8');
    expect(html).toContain('<title>Reservas</title>');
  });

  it('migrations: the auth tables from database/index.ts allMigrations, as SQL, in name order', () => {
    const names = bundle.migrations.map((m) => m.name);
    expect(names).toEqual([...names].sort());
    expect(names).toContain('0001_01_01_000000_create_users_table');
    const sql = bundle.migrations.flatMap((m) => m.sql).join('\n');
    expect(sql).toMatch(/CREATE TABLE "users"/);
    expect(sql).toMatch(/CREATE TABLE "sessions"/);
    expect(sql).toMatch(/CREATE TABLE "api_tokens"/);
    for (const m of bundle.migrations) expect(m.sql.length).toBeGreaterThan(0);
  });

  it('sb deploy without SoloBrand keys validates this bundle and sends nothing', async () => {
    let called = false;
    const result = await deployApp({ cwd: app, env: {}, fetch: (async () => {
      called = true;
      return new Response();
    }) as typeof fetch });
    expect(result).toEqual({ mode: 'validated', app: 'reservas', dir: BUILD_DIR });
    expect(called).toBe(false);
  });
});
