---
title: Frontend (React)
outline: deep
---

# Frontend (React)

El frontend de una app de SoloBrand es una SPA de **Vite + React + Tailwind** que vive en
`web/`. Se compila a archivos estáticos que sirve el mismo Worker que atiende la API: la API
vive bajo `/api` (y la autenticación bajo `/auth`), en **el mismo origen**, así que no hay CORS
que configurar ni tokens en `localStorage`: la sesión es una cookie.

```text
web/
├── index.html
├── vite.config.ts
├── tailwind.config.ts
├── public/
│   ├── _headers          # cabeceras de seguridad de los estáticos
│   └── favicon.svg
└── src/
    ├── main.tsx          # monta <App />
    ├── App.tsx           # las rutas del frontend (tuyo)
    ├── i18n.ts           # t() con los mismos lang/*.json que la API
    ├── theme.ts          # claro / oscuro
    ├── layouts/AppLayout.tsx
    ├── pages/            # Dashboard, NotFound
    └── modules/          # lo que genera sb generate (un módulo por modelo con ui: true)
```

Si vienes de Laravel, `web/` es tu `resources/js`.

## El kit de React <Badge type="warning" text="en construcción" />

`@solobrand/react` (frente F6) todavía sólo publica sus tipos congelados (`ApiClient`,
`ApiError`, `AuthState`); los componentes y ganchos de esta sección están en implementación.

Lo que exporta el paquete:

| Export | Qué es |
|---|---|
| `createApiClient(base?)` | Cliente `fetch` del mismo origen, con CSRF (ver [Llamar a la API](#llamar-a-la-api)) |
| `AuthProvider` | Contexto de la sesión: envuelve toda la app |
| `useAuth()` | Devuelve el `AuthState`: el usuario, `loading` y las acciones de la cuenta |
| `RequireAuth` | Protege rutas: sin sesión, manda al inicio de sesión |
| `LoginPage`, `RegisterPage`, `ForgotPasswordPage`, `ResetPasswordPage`, `VerifyEmailPage` | Las pantallas de la cuenta |
| `Button`, `Input`, `Card`, `Table`, `Modal`, `EmptyState`, `Badge` | El kit de componentes, claro/oscuro con variables CSS |

`Input`, `Textarea` y `Select` aceptan `label` (los envuelve en un `Field`) y `hideLabel`, que oculta
el label a la vista y lo deja para el lector de pantalla. Un `Select` se nombra por su label, nunca
por la opción que enseña: si no tiene label, ni `aria-label`, ni `aria-labelledby`, su `placeholder`
pasa a ser su nombre (P24-131); lo correcto es `label` con `hideLabel`.

### `useAuth()`

```ts
export interface AuthState {
  readonly user: {
    readonly id: number;
    readonly email: string;
    readonly name: string | null;
    readonly email_verified_at: string | null;
  } | null;
  readonly loading: boolean;
  login(email: string, password: string): Promise<void>;
  register(input: { email: string; password: string; name?: string }): Promise<void>;
  logout(): Promise<void>;
  requestPasswordReset(email: string): Promise<void>;
  resetPassword(token: string, password: string): Promise<void>;
}
```

`user` es `null` cuando no hay sesión; mientras se pregunta al servidor, `loading` es `true`.
Así lo usa el layout de la plantilla:

```tsx
import { useAuth } from '@solobrand/react';

export function UserMenu() {
  const { user, logout } = useAuth();
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="text-muted">{user?.email}</span>
      <button type="button" onClick={() => void logout()}>
        Cerrar sesión
      </button>
    </div>
  );
}
```

### Modo claro y oscuro

`web/src/theme.ts` sigue la preferencia del sistema hasta que la persona elige una, y la
recuerda por navegador (clave `sb-theme` en `localStorage`). `applyTheme()` se llama en
`main.tsx` antes de montar; `toggleTheme()` cambia de tema poniendo o quitando la clase `dark`
en `<html>`. Los componentes del kit usan variables CSS, así que siguen el tema solos.

El botón muestra `<ThemeIcon />` de `@solobrand/react` (desde 0.1.46): un **sol** mientras la
página está en claro y una **luna** en oscuro; sigue `data-theme` de `<html>` solo, así que la app
conserva su botón y su `toggleTheme` (`usePageTheme()` da el tema actual a quien lo necesite).

## Pantallas de la cuenta

Las pantallas de registro, inicio de sesión, recuperación y verificación vienen hechas en
`@solobrand/react`. Las conecta `web/src/App.tsx`, que **es tuyo** (el generador nunca lo
sobrescribe):

```tsx
import { AuthProvider, ForgotPasswordPage, LoginPage, RegisterPage, RequireAuth, ResetPasswordPage, VerifyEmailPage } from '@solobrand/react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './layouts/AppLayout.js';
import { modules } from './modules/index.js';
import { Dashboard } from './pages/Dashboard.js';
import { NotFound } from './pages/NotFound.js';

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
          <Route
            path="/app"
            element={
              <RequireAuth>
                <AppLayout />
              </RequireAuth>
            }
          >
            <Route index element={<Dashboard />} />
            {modules.flatMap((m) =>
              m.routes.map((r) => <Route key={`${m.name}/${r.path}`} path={r.path === '' ? m.name : `${m.name}/${r.path}`} element={<r.component />} />),
            )}
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
```

| Ruta | Pantalla |
|---|---|
| `/login` | `LoginPage` |
| `/register` | `RegisterPage` |
| `/forgot-password` | `ForgotPasswordPage` |
| `/auth/reset-password` | `ResetPasswordPage` — a esta ruta apunta el enlace del correo de recuperación |
| `/auth/verify-email` | `VerifyEmailPage` — a esta ruta apunta el enlace del correo de verificación |
| `/app/*` | Tu app, detrás de `RequireAuth` |

::: warning No muevas las dos rutas de los correos
Los correos de `@solobrand/auth` enlazan a `/auth/reset-password` y `/auth/verify-email`. Si
las cambias de sitio, los enlaces de los correos dejan de funcionar. Por eso el proxy de
desarrollo de Vite manda todo `/auth/*` al Worker **excepto** esas dos, y el despliegue
(`run_worker_first`) igual. Son sólo páginas: ninguna ruta de la API puede vivir en ellas (un POST
ahí cae en los assets y responde `405`; por eso la API de recuperación es `POST /auth/password/reset`).
Los demás correos enlazan a `/login` y `/forgot-password`, fuera de `/auth/*`.
:::

### Los módulos generados

Por cada modelo con `"ui": true` en `app.json`, `sb generate` escribe un módulo en
`web/src/modules/<name>/` y lo lista en `web/src/modules/index.ts`. Un módulo le da a la app
sus rutas (montadas bajo `/app/<name>`) y su entrada del menú:

```ts
import type { ComponentType } from 'react';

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

`AppLayout` dibuja el menú con los módulos que no están `hidden`, en el orden de
`modules/index.ts`. Ese archivo es generado: edítalo sólo dentro de sus huecos (ver
[El generador y app.json](./generator)).

## Llamar a la API <Badge type="warning" text="en construcción" />

`createApiClient()` todavía no está publicado; el contrato `ApiClient` sí está congelado.

```ts
/** Same-origin fetch that sends the CSRF header and unwraps `{ data }`. */
export interface ApiClient {
  get<T>(path: string, query?: Record<string, string | number | boolean | undefined>): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T = void>(path: string): Promise<T>;
}
```

El cliente:

- hace `fetch` al **mismo origen** (la cookie de sesión viaja sola);
- manda la cabecera CSRF en cada petición que cambia algo (ver [Seguridad](./security));
- **desenvuelve `{ data }`**: si la API responde `{ "data": [...] }`, `get` te devuelve el arreglo;
- con una respuesta de error, rechaza con un `ApiError`.

```ts
import { createApiClient } from '@solobrand/react';

interface Booking {
  readonly id: number;
  readonly customer_name: string;
  readonly starts_at: string;
}

const api = createApiClient();

const bookings = await api.get<Booking[]>('/api/bookings', { page: 1 });
const created = await api.post<Booking>('/api/bookings', { customer_name: 'Ana', starts_at: '2026-12-01T10:00:00Z' });
await api.delete(`/api/bookings/${created.id}`);
```

### Errores

```ts
export interface ApiError {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly errors?: Readonly<Record<string, readonly string[]>>;
}
```

`code` es uno de los códigos estables del framework (`validation_failed`, `unauthenticated`,
`forbidden`, `not_found`, `rate_limited`, `csrf_mismatch`…; ver
[Respuestas y errores](./responses)). Ramifica por `code`, nunca por `message`. En un error de
validación (`422`), `errors` trae los mensajes por campo:

```tsx
try {
  await api.post('/api/bookings', form);
} catch (e) {
  const error = e as ApiError;
  if (error.code === 'validation_failed') setErrores(error.errors ?? {});
  else throw e;
}
```

### En desarrollo

`sb dev` levanta el Worker en `http://localhost:8787` y Vite para el frontend. El proxy de
`web/vite.config.ts` manda `/api` y `/auth` (salvo las dos pantallas de los correos) al Worker:

```ts
export default defineConfig({
  root: __dirname,
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    proxy: {
      '/api': 'http://localhost:8787',
      '^/auth/(?!reset-password|verify-email)': 'http://localhost:8787',
    },
  },
});
```

### Cabeceras de seguridad de los estáticos

La API pone sus propias cabeceras desde el Worker. Los archivos estáticos llevan las de
`web/public/_headers`, entre ellas una CSP estricta (`default-src 'self'`, `script-src 'self'`,
`connect-src 'self'`, `frame-ancestors 'none'`). Si cargas un script o una fuente de otro
dominio, tendrás que ampliarla ahí, a propósito.

## Errores del navegador

Lo que se rompe en el navegador del visitante llega a los logs de la app (P24-139, desde 0.1.29):
`installErrorReporting()` de `@solobrand/react` (en `web/src/main.tsx`) escucha `error` y
`unhandledrejection` y los manda a `POST /api/client-errors`; `clientErrorsProvider()` de
`@solobrand/http` (en `bootstrap/app.ts`) los escribe en el logger del Worker como `client.error`,
los mismos Logs y excepciones que SoloBrand ya muestra por app. `sb upgrade` agrega los dos a una app
anterior (codemod 0.1.29).

```ts
installErrorReporting({ release: import.meta.env.VITE_RELEASE, filter: (r) => !r.source?.includes('extension') });
reportError(error, 'react'); // desde un error boundary o un catch propio
```

- Nunca manda cookies (el endpoint es público y no pide CSRF) ni el query o el fragmento de la página:
  ahí viajan los tokens de restablecimiento e invitación. El servidor los quita otra vez, también de
  las URLs de la pila.
- **Si la app tiene su propio límite** delante de `/api/*` (un middleware de equipo, una lista de
  rutas abiertas como el `teamBoundary` de una tienda), `POST /api/client-errors` debe quedar abierto
  sin sesión ni cookie; si no, los reportes se cortan antes de llegar al logger. El codemod 0.1.29 no
  toca ese código de la app. Compruébalo con una prueba: un POST sin sesión responde 204.
- Cada error distinto una vez y, como mucho, 10 por carga de página (`maxReports`). El servidor admite
  20 por dirección y 300 en total por minuto en cada isolate, y siempre responde 204.
- **Sentry (opcional):** con el secreto `SENTRY_DSN` de la app (el DSN del Sentry de la agencia; nunca
  en el repo ni en `wrangler.jsonc`), cada reporte también se manda a Sentry, desde el Worker y dentro
  de `waitUntil`. Sin él, sólo los logs.

## Traducciones

El frontend lee **los mismos archivos** que la API: `lang/es.json` y `lang/en.json` en la raíz
de la app. `web/src/i18n.ts` expone `t()`:

```ts
import { t } from './i18n.js';

t('web.nav.dashboard');                   // «Panel»
t('web.greeting', { name: 'Ana' });       // «Hola, Ana» si lang/es.json tiene "Hola, {name}"
```

- El idioma sale del navegador: `en*` → inglés; cualquier otro → español (`currentLocale()`).
- Si una clave falta en ese idioma, se usa la de `es`; si tampoco está, se muestra la clave.
- Los parámetros van entre llaves (`{name}`), como en la API.

Todo texto que lee una persona es una clave en los dos archivos, nunca una frase escrita en el
componente:

```json
{
  "web.nav.dashboard": "Panel",
  "web.nav.logout": "Cerrar sesión",
  "web.theme.toggle": "Cambiar tema"
}
```

Las claves de la plantilla empiezan por `web.` (frontend) y `app.` (la app); las de los menús
de los módulos generados las escribe `sb generate`.
