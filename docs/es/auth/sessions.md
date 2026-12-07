---
title: Sesiones
outline: deep
---

# Sesiones

Las sesiones son la forma de autenticarse del **navegador de tu propia app**: el frontend React vive en el mismo origen que el Worker, así que una cookie `HttpOnly` es más segura que guardar un token en JavaScript. Las sesiones se guardan en D1 (tabla `sessions`), no en memoria: un Worker no tiene memoria entre peticiones.

## Cómo funcionan las sesiones

1. `POST /auth/login` con correo y contraseña. Si son correctos, el `SessionManager` crea una sesión **nueva** (rotación), deja en `ctx.user` el principal y encola la cookie.
2. El middleware `auth.cookies` escribe la línea `Set-Cookie` en la respuesta. La respuesta lleva además la cabecera `X-CSRF-Token` con el token CSRF ligado a esa sesión.
3. En cada petición siguiente el guard `session` lee la cookie, calcula su SHA-256, busca la fila y comprueba las dos caducidades. Si todo cuadra, `ctx.user` es `{ via: 'session', scopes: '*' , … }`.
4. Toda petición que cambia algo (`POST`, `PUT`, `PATCH`, `DELETE`) con sesión válida debe repetir el token CSRF en la cabecera `X-CSRF-Token` (ver [Seguridad](../security)).

```ts
// El contrato
interface SessionManager {
  /** Rota: el id de sesión anterior queda invalidado (sin fijación de sesión). */
  login(ctx: HttpContext, user: User): Promise<Response | void>;
  logout(ctx: HttpContext): Promise<void>;
  logoutEverywhere(userId: number): Promise<number>;
  /** El token CSRF ligado a esta sesión (doble envío en la cabecera X-CSRF-Token). */
  csrfToken(ctx: HttpContext): Promise<string>;
}
```

Lo obtienes del contenedor con `ctx.container.make(authTokens.sessions)`. Casi nunca lo necesitas: las rutas `/auth/*` ya lo usan.

### Desde el frontend

```ts
// 1. Login: guarda el token CSRF que viene en la cabecera
const res = await fetch('/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  body: JSON.stringify({ email, password }),
});
const csrf = res.headers.get('X-CSRF-Token');

// 2. Cada petición que modifica algo lo repite
await fetch('/api/orders', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf ?? '' },
  body: JSON.stringify(order),
});
```

Tras recargar la página, recupera el token con `GET /auth/csrf` (devuelve `{ data: { csrfToken } }` y la misma cabecera, con `Cache-Control: no-store`). Sin sesión, `GET /auth/csrf` responde `204` sin token ni cuerpo (antes de 0.1.21 era un `401`, que dejaba un error rojo en la consola de cada visitante de un formulario público). El kit de React (`@solobrand/react`) hace todo esto por ti.

## Cookies

| Atributo | Valor | Por qué |
|---|---|---|
| Nombre | `__Host-sb_session` (`session.cookie`) | El prefijo `__Host-` obliga al navegador a `Secure`, `Path=/` y **sin** `Domain`: la cookie queda fijada a este origen exacto. |
| Valor | 32 bytes aleatorios en base64url | En D1 sólo se guarda su SHA-256 (`id_hash`). |
| `HttpOnly` | siempre | JavaScript no puede leerla. |
| `Secure` | siempre | Sólo por HTTPS. |
| `SameSite` | `Lax` (`session.sameSite`, o `Strict`) | |
| `Max-Age` | el tiempo que le queda | |

Defensas que vienen activadas:

- **Cookie duplicada** (*cookie tossing*): si la cabecera `Cookie` trae dos valores distintos con ese nombre, no se lee ninguno.
- **Cookie muerta**: una cookie que no nombra ninguna sesión viva se borra (`Max-Age=0`) en la primera respuesta que la ve.
- Cookies manipuladas, truncadas, enormes o con basura no autentican y no lanzan error.

## Vida y rotación

| Límite | Por defecto | Qué pasa |
|---|---|---|
| Inactividad (`session.idleMinutes`) | 120 min | Sin peticiones durante ese tiempo, la sesión caduca. |
| Absoluta (`session.absoluteDays`) | 30 días | Ni con actividad constante vive más. |

- **Rotación en el login**: iniciar sesión siempre crea una sesión nueva y borra la anterior en el mismo lote de D1. Un id plantado por un atacante (fijación de sesión) muere ahí. También rota al cambiar la contraseña (`POST /auth/password`).
- **El token CSRF rota con la sesión**: es `HMAC-SHA256(token de sesión, 'solobrand.csrf.v1')` y en la fila sólo se guarda su SHA-256.
- `last_seen_at` se escribe como mucho **una vez por minuto**, para no escribir en D1 en cada petición.

```ts
// config/auth.ts — sesiones más cortas para una app sensible
session: { idleMinutes: 30, absoluteDays: 1, sameSite: 'Strict' },
```

## Cerrar sesión

| Ruta | Middleware | Efecto |
|---|---|---|
| `POST /auth/logout` | `auth:session` | Borra **esta** sesión y su cookie. |
| `POST /auth/logout-all` | `auth` | Borra **todas** las sesiones del usuario (y la actual si vino por sesión). Sirve también con un token. |

Desde código:

```ts
import { authTokens } from '@solobrand/auth';

const sessions = ctx.container.make(authTokens.sessions);
await sessions.logout(ctx);                       // esta sesión
const closed = await sessions.logoutEverywhere(userId); // número de sesiones cerradas
```

Recuperar la contraseña y cambiarla cierran también todas las sesiones (ver [Recuperar contraseña](./password-reset)). Una cookie robada deja de servir en cuanto su sesión se cierra.

::: warning Sesiones sobre otro gestor
El proveedor sabe construir el guard de sesión sobre su propio `DatabaseSessionManager`. Si reemplazas `authTokens.sessions` por un gestor propio, tienes que darle también su `sessionGuard`; si no, el arranque falla con `notImplemented('F3 auth: a custom SessionManager needs its own sessionGuard part')`.
:::
