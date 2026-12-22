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
  `resendVerification()` and `client`. `logout()` ends signed out and forgets the CSRF token when the server ended the session (2xx) or had none (401/419); on any other failure (offline, 5xx, 429) it keeps the user and rejects, so the screen can say the sign-out did not happen.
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
- **Assistant** — `<Assistant client? audience? title? greeting? />` and `useAssistant()`: the app's
  assistant (`@solobrand/mcp/assistant`). Nothing on screen until the owner turns it on; every change
  waits for a click; replies are plain text; the conversation is only in memory.
- **Automations** — `<Automations client? endpoint? title? />`, `useAutomations(client)` and
  `useAutomationsAccess(client, when?)` (for the menu's link): the page of the app's automations
  (`@solobrand/actions/automations`). A run that waits is reviewed before it can be approved.
- **i18n** — `useT()`, `useI18n()`, `<I18nProvider locale? messages?>`; strings in
  `src/i18n/es.json` / `en.json` (mirrored in `messages.ts`, a test keeps them equal).

## Status — client + auth screens (F6 sub-front): TERMINADO

- **Implemented:** `createApiClient` (keeps `meta` on paginated bodies), `ApiClientError` /
  `isApiError`, `AuthProvider` / `useAuth`, `RequireAuth`, `GuestOnly`, `LoginPage`,
  `RegisterPage`, `ForgotPasswordPage`, `ResetPasswordPage`, `VerifyEmailPage`, i18n (es/en).
  The screens are built from the kit (Card, Field, Input, Button, Alert); the package index
  re-exports the kit.
- **Tested** (vitest + Testing Library + jsdom): unit tests with fetch mocked for CSRF fetched
  once and only from the header, rotation, 419 retried exactly once, guest without token, URLs
  outside the app refused, typed errors with a `__proto__`-safe field map, `meta` kept,
  open-redirect guard, no enumeration on register / forgot / resend (202, 404 and 409 read the
  same), one POST per verify token, token stripped from the URL, loading and double submits,
  StrictMode.
- **End to end** (`src/e2e/auth.e2e.test.tsx`): the screens and the client against the REAL
  `/auth` routes (core + http kernel with `auth.cookies` / `auth.csrf` + db over in-memory D1 +
  `authProvider` + a memory mailer). Covers register, then verify by the mailed link, sign in,
  a protected POST carrying the `X-CSRF-Token` from the login response, forged and missing
  tokens refused (419), and logout. A stale token after the session rotates gets one 419, one
  refresh and goes through. Also: a wrong password gives the generic field error, and
  register / forgot-password look the same for known and unknown addresses. The reset link from
  the mail sets a new password, works only once, and the new password signs in.
- **Left:** nothing in this sub-front.
