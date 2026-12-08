---
title: Autenticación
outline: deep
---

# Autenticación

En SoloBrand la autenticación **viene hecha**: no la escribes, la configuras. `@solobrand/auth` trae sesiones con cookie para el navegador, tokens de API con alcances para máquinas, registro, inicio de sesión, verificación de correo, recuperación de contraseña y un gate de autorización cerrado por defecto. Una app nueva de `sb new` ya lo tiene conectado: las rutas bajo `/auth`, sus tablas, sus migraciones y su middleware.

Si vienes de Laravel, piensa en Breeze + Sanctum + Gates, ya instalados y con las decisiones de seguridad tomadas.

## Visión general

| Pieza | Para qué | Página |
|---|---|---|
| Sesiones (`__Host-sb_session`) | El navegador de tu propia app (SPA en el mismo origen) | [Sesiones](./sessions) |
| Tokens de API (`sb_<id>_<secret>`) | Scripts, integraciones, otras máquinas | [Tokens de API y alcances](./tokens) |
| Cuentas | Registro, login, cambio de contraseña, limitación de intentos | [Registro e inicio de sesión](./registration) |
| Verificación | Confirmar que el correo es de quien se registró | [Verificación de correo](./verification) |
| Recuperación | «Olvidé mi contraseña» con enlace de un solo uso | [Recuperar contraseña](./password-reset) |
| Gate y políticas | Quién puede hacer qué sobre qué fila | [Autorización](../authorization) |

Reglas que valen para todo el paquete (y cada una tiene su prueba):

- Todo secreto (id de sesión, token de API, enlace de verificación o de recuperación) son **≥ 32 bytes aleatorios** de `crypto.getRandomValues`, se muestra **una sola vez** y en la base de datos sólo se guarda su **SHA-256**. Quien robe un volcado de D1 no puede iniciar sesión con él.
- Ningún flujo revela si un correo existe (no hay enumeración de cuentas): registro, «olvidé mi contraseña» y reenvío de verificación responden igual en estado, cuerpo y tiempo.
- Las comparaciones de secretos son de tiempo constante (`timingSafeEqual`).
- Los textos que lee una persona son claves de traducción con `es` y `en`.

### Las tablas

Las migraciones de auth (`authMigrations`) crean seis tablas. El generador nunca las escribe ni las toca:

| Tabla | Columnas principales |
|---|---|
| `users` | `id`, `email` (único, en minúsculas), `name`, `password_hash`, `email_verified_at`, `created_at`, `updated_at` |
| `sessions` | `id_hash`, `user_id`, `csrf_hash`, `last_seen_at`, `expires_at`, `ip`, `user_agent`, `created_at` |
| `api_tokens` | `id`, `user_id`, `name`, `token_hash`, `scopes` (JSON), `last_used_at`, `expires_at`, `revoked_at` |
| `email_verifications` | `token_hash`, `user_id`, `expires_at`, `used_at` |
| `password_resets` | `token_hash`, `user_id`, `expires_at`, `used_at` |
| `auth_attempts` | `key` (SHA-256, nunca el correo ni la IP), `attempts`, `reset_at` |

```ts
// database/migrations/index.ts
import { authMigrations } from '@solobrand/auth';

export const migrations = [...authMigrations, ...appMigrations];
```

## Guards

Un *guard* resuelve **quién llama** a partir de la petición. Hay dos, y los dos implementan el mismo contrato:

```ts
interface Guard {
  readonly name: 'session' | 'token';
  /** El principal de la petición, o null. Nunca lanza por una credencial mala. */
  authenticate(ctx: HttpContext): Promise<Principal | null>;
}
```

| Guard | Lee | Principal resultante |
|---|---|---|
| `session` | La cookie `__Host-sb_session` | `via: 'session'`, `scopes: '*'` |
| `token` | **Sólo** la cabecera `Authorization: Bearer …` | `via: 'token'`, `scopes`: los del token que sigan declarados |

La regla que une a los dos: **una petición con `Authorization: Bearer` se juzga sólo por el token**. Si además trae una cookie de sesión, la cookie no cuenta. La razón: el middleware CSRF exime a las peticiones con bearer, así que una cookie que viajara con ellas se colaría por esa exención.

::: tip Como en Laravel
`session` es el guard `web`; `token` es el de Sanctum. La diferencia: aquí el middleware `auth` elige el guard por ti según la petición.
:::

## Instalar el proveedor de auth

En una app creada con `sb new` ya está en `bootstrap/app.ts`:

```ts
import { authProvider } from '@solobrand/auth';

export function providers(): ServiceProvider[] {
  return [
    new DatabaseServiceProvider(),
    // Lee config/auth.ts (la sección `auth`).
    authProvider(),
    new AuthServiceProvider(),
    new AppServiceProvider(),
  ];
}
```

`authProvider(config?, options?)` registra en el contenedor todo lo de `authTokens` (`config`, `hasher`, `sessions`, `tokens`, `accounts`, `gate`, `mailer`), los guards, el middleware con nombre, las rutas bajo `/auth` y los mensajes es/en de cada pieza. La configuración se combina así: **valores por defecto ← sección `auth` de la app (`config/auth.ts`) ← argumento de `authProvider()`**, por secciones, y se valida **una vez, al arrancar**: un valor malo detiene el arranque nombrando su ruta (`auth.config_invalid` con `path`), nunca a mitad de un login.

```ts
authProvider({ throttle: { maxAttempts: 3 } }); // decaySeconds se queda en su valor por defecto
```

### Configuración y valores por defecto

| Clave | Por defecto | Notas |
|---|---|---|
| `appUrl` | `env.APP_URL` | Origen de los enlaces de los correos. Debe ser `https:` salvo `localhost` / `127.0.0.1`. |
| `session.cookie` | `'__Host-sb_session'` | |
| `session.idleMinutes` | `120` | Inactividad máxima. |
| `session.absoluteDays` | `30` | Vida máxima (≤ 400). |
| `session.sameSite` | `'Lax'` | `'Lax'` o `'Strict'`. |
| `tokens.scopes` | `[]` | Alcances que un token puede llevar. |
| `tokens.defaultTtlDays` | `90` | `null` = sin caducidad (desaconsejado). Máx. 3650. |
| `tokens.prefix` | `'sb_'` | `^[a-z][a-z0-9]{0,15}_$`. |
| `passwords.minLength` | `8` | Mínimo permitido: 8; cada app lo sube en `config/auth.ts`. |
| `passwords.rejectCommon` | `false` | Rechazar la lista de contraseñas comunes; `false` = cualquiera de `minLength` ([política](./registration#politica)). |
| `passwords.iterations` | `100000` | PBKDF2-SHA256; es el tope de Cloudflare Workers. |
| `verification.required` | `false` | Exigir correo verificado (ver [Verificación](./verification)). |
| `verification.ttlMinutes` | `1440` (24 h) | |
| `reset.ttlMinutes` | `60` | Máx. 1440. Enlace de un solo uso. |
| `throttle.maxAttempts` | `5` | Intentos de login por correo + IP. |
| `throttle.decaySeconds` | `900` (15 min) | |

La plantilla de la app trae `config/auth.ts`, el equivalente de `config/auth.php`; lo que dice `app.json` en `auth` se refleja ahí al correr `sb generate`.

### Lo que el proveedor añade al kernel

El proveedor aporta al `KernelRegistry` de `@solobrand/http`:

- las rutas `/auth/*` (con nombre `auth.*`);
- el middleware `auth`, `verified`, `guest`, `auth.cookies`, `auth.csrf`;
- las fábricas `auth:<session|token>` y `scope:<name>`;
- los globales `auth.cookies` → `auth.csrf`, **después** de los globales de la app (ponlos tú en `global` si quieres fijar su orden).

Un proveedor no puede reemplazar el middleware ni las rutas de la app.

Para montar `/auth` en otro prefijo, llama tú a `authRoutes(router, { prefix: '/cuenta' })`; el proveedor detecta que ya está montado y no lo repite. Para no usar el registro en absoluto, `authProvider(config, { kernel: false })` y conecta a mano `authRoutes` y `authMiddlewareTable(config)` en `createKernel({ middleware })`.

::: warning `authMiddlewareMap` está obsoleto
Devuelve `{}`. Sigue existiendo para que los `{ ...authMiddlewareMap(config) }` viejos no se rompan, pero ya no hace falta.
:::

### Las rutas

Todas son FormRequests y responden con el sobre `{ data, message? }`.

| Método y ruta | Nombre | Middleware | Qué hace |
|---|---|---|---|
| `POST /auth/register` | `auth.register` | `guest` | Crea la cuenta. Siempre `202`. |
| `POST /auth/login` | `auth.login` | `guest` | Inicia sesión; devuelve `{ user }` y la cabecera `X-CSRF-Token`. |
| `POST /auth/logout` | `auth.logout` | `auth:session` | Cierra esta sesión. |
| `POST /auth/logout-all` | `auth.logout-all` | `auth` | Cierra todas las sesiones del usuario. |
| `POST /auth/forgot-password` | `auth.forgot-password` | — | Pide el enlace de recuperación. Siempre `202`. |
| `POST /auth/password/reset` | `auth.reset-password` | — | Pone la contraseña nueva con el token (no `/auth/reset-password`: ésa es la página del correo). |
| `POST /auth/password` | `auth.password` | `auth:session` | Cambia la contraseña conociendo la actual. |
| `POST /auth/email/verify` | `auth.verification.verify` | — | Consume el token de verificación. |
| `POST /auth/email/resend` | `auth.verification.resend` | `auth:session` | Reenvía el enlace. Siempre `202`. Sólo con sesión del navegador: un token de API recibe 401. |
| `GET /auth/me` | `auth.me` | `auth` | `{ user, via, scopes }`. |
| `GET /auth/session` | `auth.session` | — | Igual que `/auth/me`, pero un invitado recibe `200 { user: null, via: null, scopes: [] }`. |
| `GET /auth/csrf` | `auth.csrf` | — | El token CSRF de la sesión actual; sin sesión, `204` sin token. |
| `GET /auth/tokens` | `auth.tokens.index` | `auth:session` | Lista tus tokens de API. |
| `POST /auth/tokens` | `auth.tokens.store` | `auth:session` | Emite un token (`201`). |
| `DELETE /auth/tokens/:id` | `auth.tokens.destroy` | `auth:session` | Revoca un token. |

Todo el grupo lleva además `auth.cookies`. Con `verification.required` las tres rutas de tokens piden también `verified` (sólo si conectas `authRoutes` tú con `{ verificationRequired: true }`, como hace la plantilla).

## Proteger rutas

Usa el middleware con nombre en tus rutas o grupos:

```ts
// app/routes/api.ts
import { respond, type Router } from '@solobrand/http';

export function apiRoutes(r: Router): void {
  r.get('/api/health', () => respond({ status: 'ok' }));

  r.group({ prefix: '/api', middleware: ['auth'] }, (api) => {
    api.get('/orders', IndexOrderRequest);
    api.post('/orders', StoreOrderRequest).middleware('verified');
    api.get('/reports', IndexReportRequest).middleware('scope:reports:read');
  });
}
```

| Middleware | Pasa cuando | Si no |
|---|---|---|
| `auth` | Hay sesión **o** token válido | `401 unauthenticated` |
| `auth:session` | Hay sesión válida y **no** hay bearer | `401` |
| `auth:token` | Hay token válido | `401` |
| `verified` | El usuario tiene `email_verified_at` | `401` sin usuario, `403` (`auth.email_not_verified`) sin verificar |
| `scope:<alcance>` | El principal tiene el alcance (una sesión los tiene todos) | `401` sin usuario, `403` (`auth.tokens.missing_scope`) |
| `guest` | **No** hay nadie autenticado | `403` (`auth.guest_only`) |

`verified` y `scope:*` autentican por sí mismos, así que también funcionan sin un `auth` delante; ponerlo igual deja la intención clara.

::: tip
Autenticar no es autorizar. Que alguien haya iniciado sesión no le da permiso sobre una fila: eso lo decide el [gate](../authorization). Las rutas que genera `sb generate` hacen las dos cosas.
:::

## Quién inició sesión

Tras el middleware de auth, `ctx.user` es el **principal**:

```ts
interface Principal {
  readonly id: number;
  readonly email: string;
  readonly emailVerifiedAt: string | null;
  /** 'session' | 'token'. Un token lleva sus alcances; una sesión, todos. */
  readonly via: 'session' | 'token';
  readonly scopes: readonly string[] | '*';
}
```

En un FormRequest:

```ts
import { FormRequest, type HttpContext } from '@solobrand/http';

export class WhoAmIRequest extends FormRequest {
  override authorize(ctx: HttpContext): boolean {
    return ctx.user !== null;
  }

  async handle(ctx: HttpContext) {
    const user = ctx.user!; // authorize() ya garantizó que no es null
    return { id: user.id, email: user.email, via: user.via };
  }
}
```

Desde el frontend, `GET /auth/me` devuelve `{ data: { user, via, scopes } }` (nunca `password_hash`) o `401`. `GET /auth/session` devuelve lo mismo con sesión y, para un invitado, `200 { data: { user: null, via: null, scopes: [] } }` (un token Bearer que no autentica sigue siendo `401`): es lo que carga el kit de React en cada página, así una página pública no deja un `401` en la consola (desde 0.1.22; antes el kit cargaba `/auth/me`).

Si necesitas el usuario fuera del middleware (por ejemplo en una ruta pública que cambia si hay sesión), `resolvePrincipal(ctx)` aplica las mismas reglas que `auth` sin rechazar:

```ts
import { resolvePrincipal } from '@solobrand/auth';

const user = await resolvePrincipal(ctx); // Principal | null
```
