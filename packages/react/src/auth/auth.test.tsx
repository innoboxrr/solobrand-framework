// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Fragment, StrictMode, useState, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../i18n/index.js';
import { GuestOnly, RequireAuth } from '../routing/index.js';
import { AuthProvider, useAuth, type AuthContextValue } from './AuthProvider.js';
import { alice, failure, fakeServer, json, type FakeServer } from './fake-server.test-helper.js';
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyEmailPage, forgetAuthPageTokens } from './pages.js';

afterEach(() => {
  cleanup();
  forgetAuthPageTokens();
});

function Where(): JSX.Element {
  const l = useLocation();
  return <output data-testid="where">{`${l.pathname}${l.search}`}</output>;
}

let auth: AuthContextValue | null = null;
function Spy(): null {
  auth = useAuth();
  return null;
}

function app(server: FakeServer, initial: string, extra?: ReactNode): ReturnType<typeof render> {
  return render(
    <StrictMode>
      <I18nProvider locale="en">
        <AuthProvider client={server.client}>
          <MemoryRouter initialEntries={[initial]}>
            <Spy />
            <Where />
            <Routes>
              <Route element={<GuestOnly />}>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/register" element={<RegisterPage />} />
              </Route>
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/verify-email" element={<VerifyEmailPage />} />
              <Route element={<RequireAuth fallback={<p>booting</p>} />}>
                <Route path="/" element={<p>home</p>} />
                <Route path="/billing" element={<p>billing</p>} />
              </Route>
              <Route element={<RequireAuth verified />}>
                <Route path="/secret" element={<p>secret</p>} />
              </Route>
            </Routes>
            {extra}
          </MemoryRouter>
        </AuthProvider>
      </I18nProvider>
    </StrictMode>,
  );
}

const where = (): string => screen.getByTestId('where').textContent ?? '';
const type = (label: RegExp | string, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const submit = (name: RegExp): void => {
  fireEvent.click(screen.getByRole('button', { name }));
};

describe('AuthProvider', () => {
  it('loads /auth/me: a signed-in user', async () => {
    const server = fakeServer(alice);
    app(server, '/');
    expect(screen.getByText('booting')).toBeTruthy();
    await screen.findByText('home');
    expect(auth?.user).toEqual(alice);
    expect(auth?.loading).toBe(false);
  });

  it('a guest ({ user: null }, never a 401) is user null; a 500 from /session is also nobody', async () => {
    const guest = fakeServer(null);
    app(guest, '/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(auth?.user).toBeNull();
    // No call answered 401: nothing red in a visitor's console.
    expect(guest.calls.map((c) => c.url)).toContain('/auth/session');
    expect(guest.calls.map((c) => c.url)).not.toContain('/auth/me');
    cleanup();
    const server = fakeServer(null, { 'GET /auth/session': () => failure(500, 'boom') });
    app(server, '/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(auth?.user).toBeNull();
  });

  it('a server before 0.1.22 (no /auth/session: 404) falls back to /auth/me', async () => {
    const server = fakeServer(alice, { 'GET /auth/session': () => failure(404, 'Not found.') });
    app(server, '/login');
    await waitFor(() => expect(auth?.user).toEqual(alice));
    expect(server.calls.map((c) => c.url)).toContain('/auth/me');
  });

  it('ignores a malformed /session body', async () => {
    const server = fakeServer(null, { 'GET /auth/session': () => json({ data: { user: { id: 'x' } } }) });
    app(server, '/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(auth?.user).toBeNull();
  });

  it('useAuth outside the provider throws', () => {
    const Bad = (): null => {
      useAuth();
      return null;
    };
    const err = console.error;
    console.error = () => undefined;
    try {
      expect(() => render(<Bad />)).toThrow(/AuthProvider/);
    } finally {
      console.error = err;
    }
  });

  it('logout clears the user and the CSRF token, even when the session was already gone', async () => {
    const server = fakeServer(alice, { 'POST /auth/logout': () => failure(401, 'gone') });
    app(server, '/');
    await screen.findByText('home');
    await act(async () => auth?.logout());
    expect(auth?.user).toBeNull();
    await waitFor(() => expect(where()).toBe('/login'));
    // The next unsafe request asks for a fresh token.
    const before = server.calls.filter((c) => c.url === '/auth/csrf').length;
    await act(async () => auth?.requestPasswordReset('a@b.co'));
    expect(server.calls.filter((c) => c.url === '/auth/csrf').length).toBe(before + 1);
  });

  it('logout that the server did not confirm (5xx, 429, offline) keeps the user and rejects (AUD-12)', async () => {
    const answers: Array<() => Response> = [() => failure(500, 'boom'), () => failure(429, 'slow down'), () => failure(503, 'down')];
    const server = fakeServer(alice, {
      'POST /auth/logout': () => {
        const next = answers.shift();
        if (next === undefined) throw new TypeError('offline');
        return next();
      },
    });
    app(server, '/');
    await screen.findByText('home');
    for (const code of ['internal', 'rate_limited', 'unavailable', 'network']) {
      await act(async () => {
        await expect(auth?.logout()).rejects.toMatchObject({ code });
      });
      // The server may still hold the session: the screen must not pretend it is over.
      expect(auth?.user).toEqual(alice);
      expect(where()).toBe('/');
    }
    // Once the server answers, the sign-out happens.
    server.routes['POST /auth/logout'] = () => json({ data: null });
    await act(async () => auth?.logout());
    expect(auth?.user).toBeNull();
  });

  it('logout after a 419 (no session to end) is signed out', async () => {
    const server = fakeServer(alice, { 'POST /auth/logout': () => failure(419, 'expired') });
    app(server, '/');
    await screen.findByText('home');
    await act(async () => auth?.logout());
    expect(auth?.user).toBeNull();
  });

  it('a late /auth/session reply never overwrites a fresh login (AUD-13)', async () => {
    const pendingMe: Array<() => void> = [];
    const server = fakeServer(null, {
      'GET /auth/session': () =>
        new Promise<Response>((resolve) => {
          // Answers "guest" — but only after the login below has landed.
          pendingMe.push(() => resolve(json({ data: { user: null, via: null, scopes: [] } })));
        }),
      'POST /auth/login': () => json({ data: { user: alice } }),
    });
    app(server, '/login');
    await waitFor(() => expect(pendingMe.length).toBeGreaterThan(0));
    await act(async () => auth?.login(alice.email, 'secret'));
    expect(auth?.user).toEqual(alice);
    expect(auth?.loading).toBe(false);
    await act(async () => {
      for (const answer of pendingMe.splice(0)) answer();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(auth?.user).toEqual(alice);
  });

  it('builds its own same-origin client when none is given', async () => {
    const original = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      urls.push(`${String(input)} ${new Headers(init?.headers).get('accept-language') ?? ''}`);
      return Promise.resolve(failure(401, 'guest'));
    }) as typeof fetch;
    try {
      render(
        <I18nProvider locale="es">
          <AuthProvider>
            <Spy />
          </AuthProvider>
        </I18nProvider>,
      );
      await waitFor(() => expect(auth?.loading).toBe(false));
    } finally {
      globalThis.fetch = original;
    }
    expect(urls[0]).toBe('/auth/session es');
  });

  it('register sends name only when given; login falls back to /me when the body has no user', async () => {
    const server = fakeServer(null, {
      'POST /auth/login': (_c, s) => {
        s.user = alice;
        return json({ data: null });
      },
    });
    app(server, '/forgot-password');
    await waitFor(() => expect(auth?.loading).toBe(false));
    await act(async () => auth?.register({ email: 'x@y.co', password: 'pw', name: '' }));
    await act(async () => auth?.register({ email: 'x@y.co', password: 'pw', name: 'X' }));
    expect(server.posts('/auth/register').map((c) => c.body)).toEqual([
      { email: 'x@y.co', password: 'pw' },
      { email: 'x@y.co', password: 'pw', name: 'X' },
    ]);
    await act(async () => auth?.login('alice@example.test', 'pw'));
    expect(auth?.user).toEqual(alice);
  });
});

describe('RequireAuth / GuestOnly', () => {
  it('sends a guest to /login and back to where they were going after signing in', async () => {
    const server = fakeServer(null, {
      'POST /auth/login': (_c, s) => {
        s.user = alice;
        return json({ data: { user: alice } }, 200, { 'X-CSRF-Token': 'rotated' });
      },
    });
    app(server, '/billing?tab=2');
    await waitFor(() => expect(where()).toBe('/login'));
    type('E-mail', 'alice@example.test');
    type('Password', 'secret-pass');
    submit(/sign in/i);
    await screen.findByText('billing');
    expect(where()).toBe('/billing?tab=2');
    expect(server.posts('/auth/login')[0]?.body).toEqual({ email: 'alice@example.test', password: 'secret-pass' });
  });

  it('a signed-in user is sent away from the guest pages', async () => {
    app(fakeServer(alice), '/login');
    await screen.findByText('home');
  });

  it('GuestOnly ignores a crafted `from` that leaves the app (no open redirect)', async () => {
    const server = fakeServer(alice);
    render(
      <AuthProvider client={server.client}>
        <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: { pathname: '//evil.test/x' } } }]}>
          <Where />
          <Routes>
            <Route path="/login" element={<GuestOnly redirectTo="/dash" />} />
            <Route path="*" element={<p>other</p>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );
    await screen.findByText('other');
    expect(where()).toBe('/dash');
  });

  it('verified: an unverified user is sent to /verify-email', async () => {
    app(fakeServer({ ...alice, email_verified_at: null }), '/secret');
    await waitFor(() => expect(where()).toBe('/verify-email'));
    await screen.findByText(/We sent you a link to verify/);
  });

  it('verified: a verified user gets in', async () => {
    app(fakeServer(alice), '/secret');
    await screen.findByText('secret');
  });
});

describe('LoginPage', () => {
  it('checks the fields before sending anything', async () => {
    const server = fakeServer();
    app(server, '/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    submit(/sign in/i);
    expect(screen.getAllByText('This field is required.')).toHaveLength(2);
    type('E-mail', 'not-an-email');
    submit(/sign in/i);
    expect(screen.getByText('Must be a valid e-mail address.')).toBeTruthy();
    expect(screen.getByLabelText('E-mail').getAttribute('aria-invalid')).toBe('true');
    expect(server.posts('/auth/login')).toHaveLength(0);
  });

  it('shows the server field error, clears the password, and shows a loading state while waiting', async () => {
    let release: () => void = () => undefined;
    const server = fakeServer(null, {
      'POST /auth/login': () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(failure(422, 'The given data was invalid.', { email: ['These credentials do not match our records.'] }));
        }),
    });
    app(server, '/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    type('E-mail', 'who@example.test');
    type('Password', 'wrong');
    submit(/sign in/i);
    const busy = await screen.findByRole('button', { name: 'Signing in…' });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    // Clicking the busy button does nothing either.
    fireEvent.click(busy);
    // A second submit while busy sends nothing.
    fireEvent.submit(busy.closest('form') as HTMLFormElement);
    await act(async () => release());
    await screen.findByText('These credentials do not match our records.');
    expect(server.posts('/auth/login')).toHaveLength(1);
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button', { name: 'Sign in' }).getAttribute('aria-disabled')).toBeNull();
  });

  it('throttling shows the server message (with its wait); a network error shows the client text', async () => {
    let n = 0;
    const server = fakeServer(null, {
      'POST /auth/login': () => {
        n += 1;
        if (n === 1) return failure(429, 'Too many attempts. Try again in 30 seconds.', undefined, { 'Retry-After': '30' });
        throw new TypeError('offline');
      },
    });
    app(server, '/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    type('E-mail', 'a@b.co');
    type('Password', 'x');
    submit(/sign in/i);
    expect((await screen.findByRole('alert')).textContent).toBe('Too many attempts. Try again in 30 seconds.');
    type('Password', 'x');
    submit(/sign in/i);
    await screen.findByText('Could not reach the server. Check your connection and try again.');
  });

  it('a field error for a field the form does not show becomes the form message', async () => {
    const server = fakeServer(null, { 'POST /auth/login': () => failure(422, 'Invalid.', { device: ['Unknown device.'] }) });
    app(server, '/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    type('E-mail', 'a@b.co');
    type('Password', 'x');
    submit(/sign in/i);
    expect((await screen.findByRole('alert')).textContent).toBe('Unknown device.');
  });

  it('a 500 shows the client text, not the server internals', async () => {
    const server = fakeServer(null, { 'POST /auth/login': () => failure(500, 'SQLITE_ERROR: no such table users') });
    app(server, '/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    type('E-mail', 'a@b.co');
    type('Password', 'x');
    submit(/sign in/i);
    expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong. Try again.');
  });
});

describe('RegisterPage — never reveals whether the e-mail exists', () => {
  async function registerWith(server: FakeServer): Promise<void> {
    app(server, '/register');
    await screen.findByRole('heading', { name: 'Create your account' });
    type('Name (optional)', '  Bob ');
    type('E-mail', 'bob@example.test');
    type('Password', 'long-enough-pass');
    type('Confirm password', 'long-enough-pass');
    submit(/create account/i);
  }

  it('202: the same check-your-email text', async () => {
    const server = fakeServer(null, { 'POST /auth/register': () => json({ data: null, message: 'srv' }, 202) });
    await registerWith(server);
    await screen.findByText('Thanks! Check your e-mail to continue.');
    expect(server.posts('/auth/register')[0]?.body).toEqual({ email: 'bob@example.test', password: 'long-enough-pass', name: 'Bob' });
  });

  it('409 / 404 about the address: exactly the same text, no error', async () => {
    for (const status of [409, 404]) {
      const server = fakeServer(null, { 'POST /auth/register': () => failure(status, 'This e-mail address is already registered.') });
      await registerWith(server);
      await screen.findByText('Thanks! Check your e-mail to continue.');
      expect(screen.queryByText(/already registered/)).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      cleanup();
      forgetAuthPageTokens();
    }
  });

  it('password confirmation is checked locally; server field errors are shown', async () => {
    const server = fakeServer(null, { 'POST /auth/register': () => failure(422, 'Invalid.', { password: ['Must be at least 12 characters.'] }) });
    app(server, '/register');
    await screen.findByRole('heading', { name: 'Create your account' });
    type('E-mail', 'bob@example.test');
    type('Password', 'a');
    type('Confirm password', 'b');
    submit(/create account/i);
    expect(screen.getByText('The confirmation does not match.')).toBeTruthy();
    expect(server.posts('/auth/register')).toHaveLength(0);
    type('Confirm password', 'a');
    submit(/create account/i);
    await screen.findByText('Must be at least 12 characters.');
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('');
  });

  it('without the name field', async () => {
    const server = fakeServer();
    render(
      <AuthProvider client={server.client}>
        <MemoryRouter>
          <RegisterPage withName={false} />
        </MemoryRouter>
      </AuthProvider>,
    );
    expect(screen.queryByLabelText(/Name|Nombre/)).toBeNull();
  });
});

describe('ForgotPasswordPage — never reveals whether the e-mail exists', () => {
  async function ask(server: FakeServer, email = 'x@example.test'): Promise<void> {
    app(server, '/forgot-password');
    await screen.findByRole('heading', { name: 'Reset your password' });
    type('E-mail', email);
    submit(/send link/i);
  }

  it('202 and 404 end on the same client-side text (never the server one)', async () => {
    for (const res of [() => json({ data: null, message: 'srv says sent' }, 202), () => failure(404, 'No account with that e-mail.')]) {
      const server = fakeServer(null, { 'POST /auth/forgot-password': res });
      await ask(server);
      await screen.findByText('If an account exists for that e-mail, we sent a link to reset the password.');
      expect(screen.queryByText(/No account|srv says/)).toBeNull();
      cleanup();
    }
  });

  it('checks the address locally, and shows server validation and throttling', async () => {
    const server = fakeServer(null, { 'POST /auth/forgot-password': () => failure(429, 'Too many attempts. Try again in 9 seconds.') });
    app(server, '/forgot-password');
    await screen.findByRole('heading', { name: 'Reset your password' });
    submit(/send link/i);
    expect(screen.getByText('This field is required.')).toBeTruthy();
    type('E-mail', 'nope');
    submit(/send link/i);
    expect(screen.getByText('Must be a valid e-mail address.')).toBeTruthy();
    type('E-mail', 'a@b.co');
    submit(/send link/i);
    expect((await screen.findByRole('alert')).textContent).toBe('Too many attempts. Try again in 9 seconds.');
    server.routes['POST /auth/forgot-password'] = () => failure(422, 'Invalid.', { email: ['Must not be longer than 255 characters.'] });
    submit(/send link/i);
    await screen.findByText('Must not be longer than 255 characters.');
  });
});

describe('ResetPasswordPage', () => {
  it('reads ?token= once, removes it from the URL, and posts it with the confirmation', async () => {
    const server = fakeServer(null, { 'POST /auth/password/reset': () => json({ data: null }) });
    app(server, '/reset-password?token=tok-123&x=1');
    await screen.findByRole('heading', { name: 'Choose a new password' });
    await waitFor(() => expect(where()).toBe('/reset-password?x=1'));
    type('Password', 'new-password-1');
    type('Confirm password', 'new-password-1');
    submit(/save password/i);
    await screen.findByText('Your password was reset. Sign in with the new one.');
    expect(server.posts('/auth/password/reset')[0]?.body).toEqual({ token: 'tok-123', password: 'new-password-1', password_confirmation: 'new-password-1' });
  });

  it('no token: the invalid-link screen, nothing sent', async () => {
    const server = fakeServer();
    app(server, '/reset-password');
    await screen.findByText('This link is invalid or has expired. Ask for a new one.');
    expect(screen.getByRole('link', { name: 'Ask for a new link' }).getAttribute('href')).toBe('/forgot-password');
  });

  it('a rejected token goes to the invalid-link screen; other errors stay on the form', async () => {
    const server = fakeServer(null, { 'POST /auth/password/reset': () => failure(422, 'Invalid.', { password: ['Too common.'] }) });
    app(server, '/reset-password?token=t');
    await screen.findByRole('heading', { name: 'Choose a new password' });
    submit(/save password/i);
    expect(screen.getByText('This field is required.')).toBeTruthy();
    type('Password', 'a');
    type('Confirm password', 'b');
    submit(/save password/i);
    expect(screen.getByText('The confirmation does not match.')).toBeTruthy();
    type('Confirm password', 'a');
    submit(/save password/i);
    await screen.findByText('Too common.');
    server.routes['POST /auth/password/reset'] = () => failure(422, 'Invalid.', { token: ['This link is invalid or has expired.'] });
    type('Password', 'a');
    type('Confirm password', 'a');
    submit(/save password/i);
    await screen.findByText('This link is invalid or has expired. Ask for a new one.');
  });
});

describe('the e-mail pages survive a remount (the token already left the address bar)', () => {
  /** The pages under a key that changes, like the template's `<BrowserRouter key={locale}>`; the location stays. */
  let remount: () => void = () => undefined;
  function Rekeyed({ children }: { readonly children: ReactNode }): JSX.Element {
    const [k, setK] = useState(0);
    remount = () => setK((n) => n + 1);
    return <Fragment key={k}>{children}</Fragment>;
  }
  function mount(server: FakeServer, initial: string): void {
    render(
      <I18nProvider locale="en">
        <AuthProvider client={server.client}>
          <MemoryRouter initialEntries={[initial]}>
            <Where />
            <Rekeyed>
              <Routes>
                <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
                <Route path="/auth/verify-email" element={<VerifyEmailPage />} />
              </Routes>
            </Rekeyed>
          </MemoryRouter>
        </AuthProvider>
      </I18nProvider>,
    );
  }

  it('reset: after a remount the form is still there and posts the token from the link', async () => {
    const server = fakeServer(null, { 'POST /auth/password/reset': () => json({ data: null }) });
    mount(server, '/auth/reset-password?token=tok-9');
    await waitFor(() => expect(where()).toBe('/auth/reset-password'));
    act(() => remount());
    await screen.findByRole('heading', { name: 'Choose a new password' });
    expect(screen.queryByText('This link is invalid or has expired. Ask for a new one.')).toBeNull();
    type('Password', 'new-password-1');
    type('Confirm password', 'new-password-1');
    submit(/save password/i);
    await screen.findByText('Your password was reset. Sign in with the new one.');
    expect(server.posts('/auth/password/reset')[0]?.body).toMatchObject({ token: 'tok-9' });
  });

  it('verify: a remount neither loses the token nor posts it twice (it is single-use)', async () => {
    const unverified = { ...alice, email_verified_at: null };
    const answers: Array<() => void> = [];
    const server = fakeServer(unverified, {
      // Held until after the remount, as when the locale resolves while the POST is in flight.
      'POST /auth/email/verify': (_c, s) =>
        new Promise<Response>((resolve) =>
          answers.push(() => {
            if (s.user) s.user = { ...s.user, email_verified_at: '2026-11-28T10:00:00Z' };
            resolve(json({ data: { user: s.user } }));
          }),
        ),
    });
    mount(server, '/auth/verify-email?token=v-9');
    await waitFor(() => expect(where()).toBe('/auth/verify-email'));
    await waitFor(() => expect(answers).toHaveLength(1));
    act(() => remount());
    // Still verifying the link from the mail — not «check your inbox», as if there were no token.
    expect(screen.queryByText('We sent you a link to verify your e-mail. Open it to continue.')).toBeNull();
    expect(screen.getByText('Verifying your e-mail…')).toBeTruthy();
    await act(async () => answers.splice(0).forEach((a) => a()));
    await screen.findByText('Your e-mail address is verified.');
    expect(screen.queryByText(/invalid or has expired/i)).toBeNull();
    expect(server.posts('/auth/email/verify')).toHaveLength(1);
  });
});

describe('VerifyEmailPage', () => {
  it('posts the token exactly once (even in StrictMode) and refreshes the user', async () => {
    const unverified = { ...alice, email_verified_at: null };
    const server = fakeServer(unverified, {
      'POST /auth/email/verify': (_c, s) => {
        s.user = alice;
        return json({ data: { user: alice } });
      },
    });
    app(server, '/verify-email?token=v-1');
    await screen.findByText('Your e-mail address is verified.');
    expect(server.posts('/auth/email/verify').map((c) => c.body)).toEqual([{ token: 'v-1' }]);
    await waitFor(() => expect(auth?.user?.email_verified_at).toBe(alice.email_verified_at));
    expect(screen.getByRole('link', { name: 'Continue' }).getAttribute('href')).toBe('/');
    expect(where()).toBe('/verify-email');
  });

  it('a guest is asked to sign in first and nothing is posted (SB·7.22): the link proves the inbox, not the account', async () => {
    const server = fakeServer(null, { 'POST /auth/email/verify': () => json({ data: { user: alice } }) });
    app(server, '/verify-email?token=v-2');
    await screen.findByText('Sign in to the account to confirm this e-mail. If you did not create it, ignore the link.');
    expect(screen.getByRole('link', { name: 'Go to sign in' })).toBeTruthy();
    expect(server.calls.some((c) => c.url === '/auth/email/verify')).toBe(false);
  });

  it('an invalid token says so and offers a resend; the resend always says the same', async () => {
    const server = fakeServer({ ...alice, email_verified_at: null }, {
      'POST /auth/email/verify': () => failure(422, 'Invalid.', { token: ['bad'] }),
      'POST /auth/email/resend': () => json({ data: null }, 202),
    });
    app(server, '/verify-email?token=bad');
    await screen.findByText('This link is invalid or has expired.');
    submit(/send the link again/i);
    await screen.findByText('If your e-mail still needs verifying, we sent you a new link.');
    server.routes['POST /auth/email/resend'] = () => failure(404, 'No such account.');
    submit(/send the link again/i);
    await screen.findByText('If your e-mail still needs verifying, we sent you a new link.');
    expect(screen.queryByText('No such account.')).toBeNull();
    server.routes['POST /auth/email/resend'] = () => failure(429, 'Too many attempts. Try again in 5 seconds.');
    submit(/send the link again/i);
    await screen.findByText('Too many attempts. Try again in 5 seconds.');
    server.routes['POST /auth/email/resend'] = () => failure(500, 'boom');
    submit(/send the link again/i);
    await screen.findByText('Something went wrong. Try again.');
  });

  it('no token, already verified: says so', async () => {
    app(fakeServer(alice), '/verify-email');
    await screen.findByText('Your e-mail address is verified.');
  });

  it('no token, guest: a link to sign in', async () => {
    app(fakeServer(null), '/verify-email');
    await screen.findByRole('link', { name: 'Go to sign in' });
  });
});

describe('VerifyEmailPage — a transient failure is not an invalid link (AUD-22)', () => {
  it.each([
    ['offline', (): Response => { throw new TypeError('offline'); }, 'Could not reach the server. Check your connection and try again.'],
    ['503', (): Response => failure(503, 'down'), 'The service is unavailable right now. Try again soon.'],
    ['500', (): Response => failure(500, 'boom'), 'Something went wrong. Try again.'],
    ['429', (): Response => failure(429, 'Too many attempts. Try again in 9 seconds.'), 'Too many attempts. Try again in 9 seconds.'],
  ])('%s: says what failed and retries with the same token', async (_name, answer, text) => {
    let first = true;
    const server = fakeServer({ ...alice, email_verified_at: null }, {
      'POST /auth/email/verify': (_c, s) => {
        if (first) {
          first = false;
          return answer();
        }
        s.user = alice;
        return json({ data: { user: alice } });
      },
    });
    app(server, '/verify-email?token=v-9');
    await screen.findByText(text);
    expect(screen.queryByText('This link is invalid or has expired.')).toBeNull();
    // The token left the address bar, but the page kept it for the retry.
    await waitFor(() => expect(where()).toBe('/verify-email'));
    submit(/try again/i);
    await screen.findByText('Your e-mail address is verified.');
    expect(server.posts('/auth/email/verify').map((c) => c.body)).toEqual([{ token: 'v-9' }, { token: 'v-9' }]);
  });

  it('a 404 / 400 about the link is still the invalid-link screen', async () => {
    for (const status of [404, 400]) {
      const server = fakeServer({ ...alice, email_verified_at: null }, { 'POST /auth/email/verify': () => failure(status, 'nope') });
      app(server, '/verify-email?token=x');
      await screen.findByText('This link is invalid or has expired.');
      expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
      cleanup();
    }
  });
});

describe('focus after the form swaps for a result, and on errors (AUD-20)', () => {
  it('register: the result takes focus', async () => {
    const server = fakeServer(null, { 'POST /auth/register': () => json({ data: null }, 202) });
    app(server, '/register');
    await screen.findByRole('heading', { name: 'Create your account' });
    type('E-mail', 'bob@example.test');
    type('Password', 'long-enough-pass');
    type('Confirm password', 'long-enough-pass');
    submit(/create account/i);
    const result = await screen.findByText('Thanks! Check your e-mail to continue.');
    await waitFor(() => expect(document.activeElement).toBe(result.closest('[role="status"]')));
  });

  it('forgot password: the result takes focus', async () => {
    const server = fakeServer(null, { 'POST /auth/forgot-password': () => json({ data: null }, 202) });
    app(server, '/forgot-password');
    await screen.findByRole('heading', { name: 'Reset your password' });
    type('E-mail', 'x@example.test');
    submit(/send link/i);
    const result = await screen.findByText(/If an account exists for that e-mail/);
    await waitFor(() => expect(document.activeElement).toBe(result.closest('[role="status"]')));
  });

  it('reset password: the result (done or rejected link) takes focus', async () => {
    for (const answer of [() => json({ data: null }), () => failure(422, 'Invalid.', { token: ['bad'] })]) {
      const server = fakeServer(null, { 'POST /auth/password/reset': answer });
      app(server, '/reset-password?token=t-1');
      await screen.findByRole('heading', { name: 'Choose a new password' });
      type('Password', 'new-password-1');
      type('Confirm password', 'new-password-1');
      submit(/save password/i);
      await waitFor(() => expect(document.activeElement?.getAttribute('role')).toMatch(/^(status|alert)$/));
      expect(document.activeElement?.textContent).toMatch(/password was reset|invalid or has expired/);
      cleanup();
    }
  });

  it('a 422 focuses the first invalid control; local errors too; a form-level error focuses its alert', async () => {
    const server = fakeServer(null, { 'POST /auth/login': () => failure(422, 'Invalid.', { password: ['Too short.'] }) });
    app(server, '/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    submit(/sign in/i);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('E-mail')));
    type('E-mail', 'who@example.test');
    type('Password', 'x');
    submit(/sign in/i);
    await screen.findByText('Too short.');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Password')));
    server.routes['POST /auth/login'] = () => failure(500, 'boom');
    type('Password', 'x');
    submit(/sign in/i);
    const alert = await screen.findByText('Something went wrong. Try again.');
    await waitFor(() => expect(document.activeElement).toBe(alert.closest('[role="alert"]')));
  });
});
