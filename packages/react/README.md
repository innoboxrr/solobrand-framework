# @solobrand/react

Frontend kit: API client with CSRF, account screens, protected routes, themed components.

Part of the [SoloBrand framework](../../README.md). Public API: `src/contracts.ts` (frozen, see CONTRIBUTING.md).

## Client and account screens

```tsx
import { AuthProvider, I18nProvider, RequireAuth, GuestOnly, LoginPage, RegisterPage,
  ForgotPasswordPage, ResetPasswordPage, VerifyEmailPage, useAuth, createApiClient } from '@solobrand/react';

const api = createApiClient('/api'); // your own endpoints; AuthProvider makes one for /auth

<I18nProvider>                       {/* es / en, browser language by default */}
  <AuthProvider>                     {/* loads GET /auth/me once */}
    <BrowserRouter>
      <Routes>
        <Route element={<GuestOnly />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
        </Route>
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />   {/* ?token=… */}
        <Route path="/verify-email" element={<VerifyEmailPage />} />       {/* ?token=… */}
        <Route element={<RequireAuth verified />}>
          <Route path="/" element={<Dashboard />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </AuthProvider>
</I18nProvider>
```

- **`createApiClient(base = '', { fetch?, locale?, csrfPath? })`** — same-origin `fetch` with
  `credentials: 'same-origin'`. Refuses absolute / protocol-relative URLs before sending. Before
  the first POST/PUT/PATCH/DELETE it fetches `GET /auth/csrf` once and sends the token in
  `X-CSRF-Token`. It reads the token **only** from the `X-CSRF-Token` response header, and picks
  up the rotated one from any response (login). A 419 refreshes it and retries **once**.
  Unwraps `{ data }`. Failures throw `ApiClientError` (`ApiError`): `status`, a stable `code`
  (the server's codes, plus `network` and `invalid_request`), the server's translated `message`,
  `errors` per field, `retryAfter`. Sends `Accept-Language` from the UI locale so server messages
  match the screen.
- **`AuthProvider` / `useAuth()`** — the `AuthState` contract plus `refresh()`, `verifyEmail(token)`,
  `resendVerification()` and `client`. `logout()` always ends signed out and forgets the CSRF token.
- **`RequireAuth`** (`redirectTo`, `verified`, `verifyPath`, `fallback`) and **`GuestOnly`**
  (`redirectTo`) for react-router v6, as layout routes or wrappers. A guest comes back to where
  they were going; the way back passes `safeRedirect` (only `/path`, never `//host`, `/\host`, a
  scheme or control characters).
- **Screens** — field errors (`aria-invalid` + described-by), loading state (disabled button,
  `aria-busy`, double submits ignored), passwords cleared after a failed submit. The reset and
  verify pages read `?token=` once and take it out of the URL; verify POSTs a token once even
  under StrictMode.
- **No enumeration** — register, forgot-password and the verification resend always end on the
  same client-side text, even if a server answered 404 or 409 about the address; only input
  problems, throttling and transport errors show as errors. A 500 never shows the server's words.
- **i18n** — `useT()`, `useI18n()`, `<I18nProvider locale? messages?>`; strings in
  `src/i18n/es.json` / `en.json` (mirrored in `messages.ts`, a test keeps them equal).

## Status — client + auth screens (F6 sub-front)

- **Implemented:** `createApiClient`, `ApiClientError` / `isApiError`, `AuthProvider` / `useAuth`,
  `RequireAuth`, `GuestOnly`, `LoginPage`, `RegisterPage`, `ForgotPasswordPage`,
  `ResetPasswordPage`, `VerifyEmailPage`, i18n (es/en).
- **Tested** (vitest + Testing Library + jsdom, fetch mocked; 82 tests): CSRF fetched once and only
  from the header, rotation, 419 retried exactly once, guest without token, URLs outside the app
  refused, typed errors with a `__proto__`-safe field map, open-redirect guard, no-enumeration on
  register / forgot / resend (202, 404 and 409 read the same), single POST per verify token,
  token stripped from the URL, loading and double-submit, StrictMode.
- **Left:** `src/auth/ui.tsx` holds placeholder Card / Button / Input / Alert until the kit
  (`src/kit/`, the other F6 sub-front) lands; then the screens import `../kit/index.js`, that file
  goes away, and `index.ts` re-exports the kit. An end-to-end run against the real `/auth` routes
  is for the integrator.
