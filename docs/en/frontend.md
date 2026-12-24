---
title: Frontend (React)
outline: deep
---

# Frontend (React)

A SoloBrand app ships its frontend in the same Worker that serves its API: a Vite + React + Tailwind single-page application, built into the Worker's static assets. The `@solobrand/react` package gives that frontend an API client that already speaks the framework's envelope and CSRF protocol, an authentication context, the account screens and a small component kit.

Today `@solobrand/react` publishes only its frozen contracts (`ApiClient`, `AuthState`, `ApiError`); this page documents those contracts and the template the implementation fills.

## The React kit <Badge type="warning" text="under construction" />

The implementation of `@solobrand/react` (`createApiClient`, `AuthProvider`, `useAuth`, `RequireAuth`, the account pages and the components) is still being built.

### Where the frontend lives

`sb new` creates the frontend in `web/`:

| Path | What |
|---|---|
| `web/index.html` | The page Vite builds from |
| `web/vite.config.ts` | React plugin, output to `web/dist`, dev proxy |
| `web/src/main.tsx` | Mounts `<App />` and applies the theme |
| `web/src/App.tsx` | The routes. **This file is yours**; it is never overwritten |
| `web/src/layouts/AppLayout.tsx` | The signed-in layout |
| `web/src/modules/` | One module per model with `ui: true`, written by `sb generate` |
| `web/src/pages/` | `Dashboard`, `NotFound` |
| `web/src/theme.ts` | Light/dark mode |
| `web/src/i18n.ts` | Frontend translations |
| `web/tailwind.config.ts`, `web/postcss.config.js`, `web/src/index.css` | Tailwind |
| `web/public/_headers` | Headers for the static assets |

`sb build` runs Vite when `web/index.html` exists and ships `web/dist` as the Worker's assets. See [Deploying to SoloBrand](./deployment).

### Same origin, no CORS

The SPA and the API share one origin. In `wrangler.jsonc` the API and the account endpoints go to the Worker first; everything else is served by the SPA:

```json
"assets": {
  "directory": "web/dist",
  "binding": "ASSETS",
  "not_found_handling": "single-page-application",
  "run_worker_first": ["/api/*", "/auth/*", "!/auth/reset-password", "!/auth/verify-email", "/assets/*"]
}
```

`/auth/reset-password` and `/auth/verify-email` are excluded because the account e-mails link to those **frontend** pages, which then call the API. In development, `web/vite.config.ts` proxies the same paths to `wrangler dev` on port 8787:

```ts
server: {
  proxy: {
    '/api': 'http://localhost:8787',
    '^/auth/(?!reset-password|verify-email)': 'http://localhost:8787',
  },
},
```

Because the frontend is same-origin, the default CORS allowlist is empty and cross-origin browsers are refused. See [Security](./security).

### Components

The planned components are `Button`, `Input`, `Card`, `Table`, `Modal`, `EmptyState` and `Badge`, themed light and dark through CSS variables. `Input`, `Textarea` and `Select` take `label` (wrapped in a `Field`) and `hideLabel`, which hides the label from sight and keeps it for screen readers. A `Select` is named by its label, never by the option it shows: with no label, `aria-label` or `aria-labelledby`, its `placeholder` becomes its name (P24-131); the right fix is `label` with `hideLabel`. The template's `theme.ts` already follows the system preference until the user picks a theme, and remembers the choice per browser under the `sb-theme` key of `localStorage`:

```tsx
import { ThemeIcon } from '@solobrand/react';
import { toggleTheme } from './theme.js';

export function ThemeButton() {
  return (
    <button type="button" onClick={toggleTheme} aria-label="Toggle theme">
      <ThemeIcon />
    </button>
  );
}
```

`ThemeIcon` (`@solobrand/react`, since 0.1.46) is a **sun** while the page is light and a **moon**
while it is dark. It follows `<html>`'s `data-theme` on its own, so the app keeps its button and its
`toggleTheme`; `usePageTheme()` gives the current theme to anything else that needs it.

### Generated modules

For every model with `ui: true` (the default), the generator is meant to write a module under `web/src/modules/<name>/` and list it in `web/src/modules/index.ts`. The template mounts each module under `/app/<name>`. A module is an `AppModule`:

```ts
export interface AppModule {
  /** kebab-case, unique: `bookings`. */
  readonly name: string;
  /** Translation key of the menu label. */
  readonly label: string;
  /** Routes under `/app/<name>`: `''` is the list, `':id'` a record… */
  readonly routes: readonly { readonly path: string; readonly component: ComponentType }[];
  /** Hide from the menu (still routable). */
  readonly hidden?: boolean;
}
```

The frontend generator pieces have not landed yet: today `sb generate` writes the backend only.

## Account screens <Badge type="warning" text="under construction" />

`LoginPage`, `RegisterPage`, `ForgotPasswordPage`, `ResetPasswordPage` and `VerifyEmailPage` are planned exports of `@solobrand/react`. The template's `App.tsx` already wires them:

```tsx
import { AuthProvider, ForgotPasswordPage, LoginPage, RegisterPage, RequireAuth, ResetPasswordPage, VerifyEmailPage } from '@solobrand/react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Navigate to="/app" replace />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          {/* The auth e-mails link to these two paths. */}
          <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
          <Route path="/auth/verify-email" element={<VerifyEmailPage />} />
          <Route path="/app" element={<RequireAuth><AppLayout /></RequireAuth>}>
            <Route index element={<Dashboard />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
```

`RequireAuth` renders its children only for a signed-in user. Inside an `AuthProvider`, `useAuth()` returns the frozen `AuthState`:

```ts
export interface AuthState {
  readonly user: { readonly id: number; readonly email: string; readonly name: string | null; readonly email_verified_at: string | null } | null;
  readonly loading: boolean;
  login(email: string, password: string): Promise<void>;
  register(input: { email: string; password: string; name?: string }): Promise<void>;
  logout(): Promise<void>;
  requestPasswordReset(email: string): Promise<void>;
  resetPassword(token: string, password: string): Promise<void>;
}
```

Each method calls the matching `/auth/*` endpoint: see [Registration and login](./auth/registration) and [Password reset](./auth/password-reset).

## Calling the API <Badge type="warning" text="under construction" />

`createApiClient(base?)` is not implemented yet; its contract is frozen. `ApiClient` is a same-origin `fetch` that sends the CSRF header on writes and unwraps the `{ data }` envelope:

```ts
export interface ApiClient {
  get<T>(path: string, query?: Record<string, string | number | boolean | undefined>): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T = void>(path: string): Promise<T>;
}
```

A failed request rejects with an `ApiError`:

```ts
export interface ApiError {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly errors?: Readonly<Record<string, readonly string[]>>;
}
```

`code` is one of the stable [error codes](./responses) (`validation_failed`, `unauthenticated`, `forbidden`, …): branch on it, never on `message`. `errors` holds the field errors of a 422 as message keys carrying their parameters (`validation.max.string?max=255`).

### The CSRF token

Cookie-authenticated writes must carry the session's CSRF token in the `X-CSRF-Token` header, or the server answers `419`. The token arrives only in the `X-CSRF-Token` **response header** — of the login response and of `GET /auth/csrf`. The client keeps it and sends it back on every `POST`, `PUT`, `PATCH` and `DELETE`; your components never handle it. See [Sessions](./auth/sessions).

## Browser errors

What breaks in the visitor's browser reaches the app's logs (P24-139, since 0.1.29):
`installErrorReporting()` from `@solobrand/react` (in `web/src/main.tsx`) listens to `error` and
`unhandledrejection` and posts them to `POST /api/client-errors`; `clientErrorsProvider()` from
`@solobrand/http` (in `bootstrap/app.ts`) writes them to the Worker's logger as `client.error`, the
same Logs and exceptions SoloBrand already shows per app. `sb upgrade` adds both to an older app
(codemod 0.1.29).

```ts
installErrorReporting({ release: import.meta.env.VITE_RELEASE, filter: (r) => !r.source?.includes('extension') });
reportError(error, 'react'); // from an error boundary or your own catch
```

- It never sends cookies (the endpoint is public and needs no CSRF) nor the page's query or fragment:
  reset and invitation tokens travel there. The server strips them again, from stack URLs too.
- **If the app has its own gate** in front of `/api/*` (a team middleware, a list of open routes such
  as a shop's `teamBoundary`), `POST /api/client-errors` must stay open without a session or cookie, or
  the reports are cut before they reach the logger. Codemod 0.1.29 does not touch that app code. Prove
  it with a test: a POST without a session answers 204.
- Each distinct error once and at most 10 per page load (`maxReports`). The server admits 20 per
  address and 300 in total per minute in each isolate, and always answers 204.
- **Sentry (optional):** with the app's `SENTRY_DSN` secret (the agency's Sentry DSN; never in the
  repo or `wrangler.jsonc`), each report is also sent to Sentry, from the Worker inside `waitUntil`.
  Without it, logs only.

## Translations

The frontend reads the same `lang/es.json` and `lang/en.json` as the API, so a key is translated once for both. The template's `web/src/i18n.ts` picks the locale from the browser (`en*` → English, anything else → Spanish) and falls back to Spanish, then to the key itself:

```ts
import { t } from './i18n.js';

t('web.dashboard.title');                 // "Hello"
t('app.errors.binding_missing', { binding: 'DB' });
```

Parameters use `{name}` placeholders, exactly as the server's translator interpolates them. Keep every key in both `es.json` and `en.json`.

To show validation errors from an `ApiError`, render each entry with `translateErrors` (or `parseMessageKey`) from `@solobrand/validation`, which splits `validation.max.string?max=255` into the key and its parameters. See [FormRequests and validation](./validation).
