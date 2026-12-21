// @vitest-environment jsdom
/**
 * End to end: the account screens and the API client against the REAL /auth
 * routes — core's application, http's kernel (security headers, CSRF),
 * db's migrator over an in-memory D1 (SQLite), auth's provider, routes,
 * middleware and migrations, wired like templates/app/app/kernel.ts.
 *
 * Between them sits only a tiny "browser": a `fetch` that keeps a cookie jar
 * and adds the Origin / Sec-Fetch-Site headers a browser sends on same-origin
 * requests. The CSRF token is NOT handled there: it is our client's job (read
 * from the X-CSRF-Token response header, sent back on unsafe requests).
 */
import { authMiddlewareMap, authMigrations, authProvider, authRoutes, authTokens, memoryMailer, resolveAuthConfig, type MemoryMailer } from '@solobrand/auth';
import { createApplication, type ServiceProvider } from '@solobrand/core';
import { createDatabase, createMigrator, dbTokens } from '@solobrand/db';
import { createKernel, respond, secureHeaders, type Kernel, type Middleware } from '@solobrand/http';
import { createSqliteD1 } from '@solobrand/testing/sqlite-d1';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiClient, isApiError, type SoloApiClient } from '../api/client.js';
import { AuthProvider, useAuth, type AuthContextValue } from '../auth/AuthProvider.js';
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyEmailPage, forgetAuthPageTokens } from '../auth/pages.js';
import { I18nProvider } from '../i18n/index.js';
import { GuestOnly, RequireAuth } from '../routing/index.js';

afterEach(() => {
  cleanup();
  forgetAuthPageTokens();
});

const ORIGIN = 'https://app.test';
const PASSWORD = 'correct horse battery staple';

interface Wire {
  readonly method: string;
  readonly path: string;
  readonly sentCsrf: string | null;
  readonly gotCsrf: string | null;
  readonly status: number;
}

interface Server {
  readonly client: SoloApiClient;
  readonly mailer: MemoryMailer;
  readonly wire: Wire[];
  /** A browser fetch without our client (for "a forged header gets 419"). */
  raw(path: string, init?: RequestInit): Promise<Response>;
  cookieNames(): string[];
}

async function boot(): Promise<Server> {
  const d1 = createSqliteD1();
  const env: Record<string, unknown> = { DB: d1, APP_URL: ORIGIN };
  await createMigrator(createDatabase(d1), authMigrations).migrate();
  const mailer = memoryMailer();
  const services: ServiceProvider = {
    name: 'e2e.services',
    register(app) {
      app.singleton(dbTokens.database, () => createDatabase(d1));
      app.instance(authTokens.mailer, mailer);
    },
  };
  const app = createApplication({ env, providers: [services, authProvider()] });
  const middleware: Record<string, Middleware> = { 'secure-headers': secureHeaders(), ...authMiddlewareMap(resolveAuthConfig([], env)) };
  const kernel: Kernel = createKernel({
    app,
    middleware,
    global: ['secure-headers', 'auth.cookies', 'auth.csrf'],
    routes: (router) => {
      authRoutes(router);
      router.group({ prefix: '/api', middleware: ['auth'] }, (r) => {
        r.get('/notes', () => respond([{ id: 1 }], 200, { meta: { page: 1, perPage: 15, total: 1, lastPage: 1 } }));
        r.post('/notes', (ctx) => respond({ by: ctx.user?.id ?? null }, 201));
      });
    },
  });

  // ── the "browser" ──
  const jar = new Map<string, string>();
  const wire: Wire[] = [];
  const browserFetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : input.url;
    expect(path.startsWith('/'), `the client must stay same-origin, asked for ${path}`).toBe(true);
    expect(init.credentials).toBe('same-origin');
    const headers = new Headers(init.headers);
    const method = (init.method ?? 'GET').toUpperCase();
    if (jar.size > 0) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
    if (method !== 'GET' && method !== 'HEAD') {
      headers.set('origin', ORIGIN);
      headers.set('sec-fetch-site', 'same-origin');
    }
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
    const reqInit: RequestInit = { method, headers };
    if (init.body !== undefined && init.body !== null) reqInit.body = init.body;
    const res = await kernel.fetch(new Request(`${ORIGIN}${path}`, reqInit), env, ctx);
    await Promise.all(pending);
    for (const set of res.headers.getSetCookie()) {
      const [pair = ''] = set.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq).trim();
      if (/max-age=0/i.test(set) || /expires=thu, 01 jan 1970/i.test(set)) jar.delete(name);
      else jar.set(name, pair.slice(eq + 1).trim());
    }
    wire.push({ method, path: path.split('?')[0] ?? path, sentCsrf: headers.get('x-csrf-token'), gotCsrf: res.headers.get('x-csrf-token'), status: res.status });
    return res;
  };
  return {
    client: createApiClient('', { fetch: browserFetch as typeof fetch, locale: () => 'en' }),
    mailer,
    wire,
    raw: (path, init) => browserFetch(path, { credentials: 'same-origin', ...init }),
    cookieNames: () => [...jar.keys()],
  };
}

/** The `?token=` of the last link mailed to `to`, as the app path it points at. */
function mailedLink(mailer: MemoryMailer, to: string): string {
  const text = mailer.last(to)?.text ?? '';
  const url = /https:\/\/app\.test(\/auth\/[a-z-]+\?token=[^\s"<]+)/.exec(text)?.[1];
  expect(url, `no link mailed to ${to}: ${text}`).toBeDefined();
  return url ?? '';
}

let auth: AuthContextValue | null = null;
function Spy(): null {
  auth = useAuth();
  return null;
}
function Where(): JSX.Element {
  const l = useLocation();
  return <output data-testid="where">{l.pathname}</output>;
}

function mount(server: Server, at: string): void {
  render(
    <StrictMode>
      <I18nProvider locale="en">
        <AuthProvider client={server.client}>
          <MemoryRouter initialEntries={[at]}>
            <Spy />
            <Where />
            <Routes>
              <Route element={<GuestOnly />}>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/register" element={<RegisterPage />} />
              </Route>
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
              <Route path="/auth/verify-email" element={<VerifyEmailPage />} />
              <Route element={<RequireAuth />}>
                <Route path="/" element={<p>home</p>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </I18nProvider>
    </StrictMode>,
  );
}

const type = (label: string, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const click = (name: RegExp): void => {
  fireEvent.click(screen.getByRole('button', { name }));
};

async function registerThroughTheScreen(server: Server, email: string): Promise<void> {
  mount(server, '/register');
  await screen.findByRole('heading', { name: 'Create your account' });
  type('E-mail', email);
  type('Password', PASSWORD);
  type('Confirm password', PASSWORD);
  click(/create account/i);
  await screen.findByText('Thanks! Check your e-mail to continue.', undefined, { timeout: 5000 });
  cleanup();
}

describe('account screens against the real /auth routes', () => {
  it('register → the mailed link asks to sign in → sign in (CSRF from the header) → back, verified → protected API → logout', async () => {
    const server = await boot();
    await registerThroughTheScreen(server, 'ana@example.test');

    // The link, as a guest in this browser: verifying needs the account's own session (SB·7.22),
    // so the page asks to sign in and posts nothing.
    mount(server, mailedLink(server.mailer, 'ana@example.test'));
    await screen.findByText('Sign in to the account to confirm this e-mail. If you did not create it, ignore the link.', undefined, { timeout: 5000 });
    expect(server.wire.filter((w) => w.path === '/auth/email/verify')).toHaveLength(0);

    // Sign in through the screen; the login brings the browser back to the link, which verifies.
    fireEvent.click(screen.getByRole('link', { name: 'Go to sign in' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/login'));
    type('E-mail', 'ana@example.test');
    type('Password', PASSWORD);
    click(/sign in/i);
    await screen.findByText('Your e-mail address is verified.', undefined, { timeout: 5000 });
    expect(server.wire.filter((w) => w.path === '/auth/email/verify')).toHaveLength(1);
    expect(auth?.user?.email).toBe('ana@example.test');
    expect(auth?.user?.email_verified_at).not.toBeNull();

    // The login answered with a fresh X-CSRF-Token; the next unsafe request sends exactly that one.
    const login = server.wire.find((w) => w.path === '/auth/login' && w.status === 200);
    expect(login?.gotCsrf).toBeTruthy();
    const created = await server.client.post<{ by: number }>('/api/notes', { body: 'hi' });
    expect(created.by).toBe(auth?.user?.id);
    expect(server.wire.at(-1)?.sentCsrf).toBe(login?.gotCsrf);

    // The real server refuses a forged token, and a missing one.
    expect((await server.raw('/api/notes', { method: 'POST', headers: { 'x-csrf-token': 'forged' } })).status).toBe(419);
    expect((await server.raw('/api/notes', { method: 'POST' })).status).toBe(419);

    // A paginated index keeps its meta through the client.
    await expect(server.client.get('/api/notes')).resolves.toEqual({ data: [{ id: 1 }], meta: { page: 1, perPage: 15, total: 1, lastPage: 1 } });

    await act(async () => auth?.logout());
    expect(auth?.user).toBeNull();
    const after = await server.client.get('/auth/me').catch((e: unknown) => e);
    expect(isApiError(after) && after.status).toBe(401);
  }, 30_000);

  it('a stale CSRF token is refreshed once on 419 and the request goes through', async () => {
    const server = await boot();
    await registerThroughTheScreen(server, 'bo@example.test');
    mount(server, '/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    type('E-mail', 'bo@example.test');
    type('Password', PASSWORD);
    click(/sign in/i);
    await screen.findByText('home', undefined, { timeout: 5000 });
    // In "another tab" (the raw browser, same cookie jar): log out and sign in again.
    // The session rotates, so the token our client holds is now stale.
    const tokenOf = async (): Promise<string> => (await server.raw('/auth/csrf')).headers.get('x-csrf-token') ?? '';
    const out = await server.raw('/auth/logout', { method: 'POST', headers: { 'x-csrf-token': await tokenOf() } });
    expect(out.status).toBe(200);
    const relog = await server.raw('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'bo@example.test', password: PASSWORD }),
    });
    expect(relog.status, await relog.clone().text()).toBe(200);
    const before = server.wire.length;
    await expect(server.client.post('/api/notes', {})).resolves.toMatchObject({ by: auth?.user?.id });
    expect(server.wire.slice(before).map((w) => `${w.method} ${w.path} ${w.status}`)).toEqual([
      'POST /api/notes 419',
      'GET /auth/csrf 200',
      'POST /api/notes 201',
    ]);
  }, 30_000);

  it('wrong password: the generic field error from the server, no session', async () => {
    const server = await boot();
    await registerThroughTheScreen(server, 'cy@example.test');
    mount(server, '/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    type('E-mail', 'cy@example.test');
    type('Password', 'not the password at all');
    click(/sign in/i);
    await screen.findByText('These credentials do not match our records.', undefined, { timeout: 5000 });
    expect(auth?.user).toBeNull();
    expect(screen.getByLabelText('E-mail').getAttribute('aria-invalid')).toBe('true');
  }, 30_000);

  it('no enumeration: registering a taken address and resetting an unknown one look exactly like the real thing', async () => {
    const server = await boot();
    await registerThroughTheScreen(server, 'dee@example.test');
    // The same address again: the same screen, no error.
    await registerThroughTheScreen(server, 'dee@example.test');
    const statuses = server.wire.filter((w) => w.path === '/auth/register').map((w) => w.status);
    expect(new Set(statuses).size).toBe(1);

    for (const email of ['dee@example.test', 'nobody@example.test']) {
      mount(server, '/forgot-password');
      await screen.findByRole('heading', { name: 'Reset your password' });
      type('E-mail', email);
      click(/send link/i);
      await screen.findByText('If an account exists for that e-mail, we sent a link to reset the password.', undefined, { timeout: 5000 });
      cleanup();
    }
    const forgot = server.wire.filter((w) => w.path === '/auth/forgot-password').map((w) => w.status);
    expect(forgot).toHaveLength(2);
    expect(forgot[0]).toBe(forgot[1]);
    expect(server.mailer.last('nobody@example.test')).toBeUndefined();
  }, 30_000);

  it('forgot → mailed reset link → new password → sign in with it', async () => {
    const server = await boot();
    await registerThroughTheScreen(server, 'eve@example.test');
    mount(server, '/forgot-password');
    await screen.findByRole('heading', { name: 'Reset your password' });
    type('E-mail', 'eve@example.test');
    click(/send link/i);
    await screen.findByText(/If an account exists/, undefined, { timeout: 5000 });
    cleanup();

    const link = mailedLink(server.mailer, 'eve@example.test');
    expect(link.startsWith('/auth/reset-password?token=')).toBe(true);
    mount(server, link);
    await screen.findByRole('heading', { name: 'Choose a new password' });
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/auth/reset-password'));
    const NEW = 'a brand new passphrase 2026';
    type('Password', NEW);
    type('Confirm password', NEW);
    click(/save password/i);
    await screen.findByText('Your password was reset. Sign in with the new one.', undefined, { timeout: 5000 });
    cleanup();

    // The same link again is refused (single use) and the screen says so.
    mount(server, link);
    type('Password', NEW);
    type('Confirm password', NEW);
    click(/save password/i);
    await screen.findByText('This link is invalid or has expired. Ask for a new one.', undefined, { timeout: 5000 });
    cleanup();

    mount(server, '/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    type('E-mail', 'eve@example.test');
    type('Password', NEW);
    click(/sign in/i);
    await screen.findByText('home', undefined, { timeout: 5000 });
  }, 30_000);
});
