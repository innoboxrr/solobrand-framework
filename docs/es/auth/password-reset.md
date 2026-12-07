---
title: Recuperar contraseña
outline: deep
---

# Recuperar contraseña

«Olvidé mi contraseña» viene hecho: una ruta pide el enlace, otra pone la contraseña nueva. El enlace es de un solo uso, caduca en una hora y, al usarse, cierra todas las sesiones y revoca todos los tokens de API del usuario.

## Flujo

1. La persona escribe su correo y el frontend hace `POST /auth/forgot-password`.
2. Si la cuenta existe, recibe un enlace a **tu frontend**: `{appUrl}/auth/reset-password?token=<token>`.
3. Esa página pide la contraseña nueva y hace `POST /auth/password/reset` con el token.
4. El servidor consume el token, guarda el hash nuevo, cierra sesiones, revoca tokens, emite `auth.password_reset` y manda el aviso «tu contraseña cambió».
5. La persona inicia sesión con la contraseña nueva.

`/auth/reset-password` es una página del frontend que sirve la SPA (la plantilla la excluye de `run_worker_first`); la API a la que llama vive en otra ruta, `/auth/password/reset`, para que el POST llegue al Worker.

::: tip Antes de 0.1.21
La API era `POST /auth/reset-password`, la misma ruta que la página: ya desplegada, el POST caía en los assets estáticos y respondía `405`, así que ningún «Olvidé mi contraseña» terminaba en Cloudflare. Desde 0.1.21 la ruta es `POST /auth/password/reset` (mismo nombre, `auth.reset-password`, mismo cuerpo) y `@solobrand/react` la usa. Una app que ya montó `POST /auth/password/reset` por su cuenta como parche conserva su ruta (el framework omite la suya); puedes borrar la tuya tras actualizar.
:::

| Ajuste | Por defecto |
|---|---|
| `reset.ttlMinutes` | **60** (máximo 1440) |

## Pedir el enlace

```http
POST /auth/forgot-password
Content-Type: application/json

{ "email": "ana@example.com" }
```

| Campo | Reglas |
|---|---|
| `email` | `required\|string\|email\|max:255` |

- Responde **siempre `202`** con `auth.forgot.sent`, exista o no la cuenta: mismo estado, mismos bytes. Excepción de configuración: si `APP_URL` es local (`http://localhost:8787`, el respaldo de la plantilla) y la petición no, responde `503` con `auth.app_url_missing`, igual para cualquier correo, y no envía nada (ver abajo).
- El trabajo (buscar la cuenta, crear el token, enviar) ocurre **después** de responder, en `waitUntil`: el tiempo tampoco delata nada. Un error ahí se registra (`auth.deferred_failed`), nunca se muestra.
- Por correo, los envíos se limitan con `throttle.maxAttempts` por `throttle.decaySeconds`.
- Un enlace nuevo invalida los anteriores.

```ts
await ctx.container.make(authTokens.accounts).requestPasswordReset(email); // nunca dice si existe
```

Los enlaces se arman siempre sobre `APP_URL`, nunca sobre el host de la petición (una cabecera `Host`
falsificada no debe elegir a dónde va un token). Una app desplegada a la que nunca le llegó `APP_URL`
mandaría enlaces a localhost que no abren; por eso falla claro con `503`. El arreglo: poner `APP_URL`
con el origen público de la app.

## Emitir el enlace sin enviarlo

```ts
const r = await accounts.issuePasswordResetLink!(userId, { origin: ctx.request.url });
// r.value: { link, expires_at } — o not_found / unavailable `auth.app_url_missing`
```

El mismo enlace, tabla, caducidad y efecto que el del correo (gasta los anteriores; al usarlo cierra
todas las sesiones y revoca los tokens de API), devuelto a quien llama del lado del servidor para que
lo entregue: [owner-access `owners.access_link`](../owner-access#owners-access-link). No envía correo y
emite `auth.password_reset_link` con `{ userId }`. Quien llama autoriza y audita; nunca registres el
enlace.

## Restablecer

```http
POST /auth/password/reset
Content-Type: application/json

{ "token": "…", "password": "otra frase larga", "password_confirmation": "otra frase larga" }
```

| Campo | Reglas |
|---|---|
| `token` | `required\|string\|max:256` |
| `password` | `required\|string\|max:1024\|confirmed` + la [política de contraseñas](./registration#contrasenas) |

- Correcto: `200` con `auth.reset.ok`. **No** inicia sesión.
- Token desconocido, caducado o usado: `422` con `errors.token = ['auth.token_invalid']`.
- Contraseña que no cumple la política: `422` con `errors.password`.

Todo el cambio va en **un solo lote de D1** (todo o nada):

1. el hash nuevo en `users`;
2. todos los enlaces de recuperación pendientes del usuario, gastados;
3. todas sus sesiones, borradas;
4. todos sus tokens de API, revocados.

Además se levanta el bloqueo por cuenta del [límite de intentos](./registration#limitacion-de-intentos).

### La página del frontend <Badge type="warning" text="en construcción" />

`@solobrand/react` traerá `ForgotPasswordPage` y `ResetPasswordPage` (y `useAuth().requestPasswordReset` / `resetPassword`). Hasta que el kit esté implementado, la página que recibe `?token=` es tuya y sólo tiene que mandar `token`, `password` y `password_confirmation`.

## Notas de seguridad

- El token son 32 bytes aleatorios; en `password_resets` sólo está su SHA-256. Un volcado de la base no permite restablecer nada.
- **Un solo uso** real: el token se marca usado con un *compare-and-set* atómico sobre `used_at`, y sólo la petición que lo consigue cambia la contraseña. Dos peticiones simultáneas con el mismo enlace: una gana, la otra recibe `422`.
- Usar un enlace más nuevo, o cambiar la contraseña, gasta los anteriores.
- Restablecer echa a cualquiera que tuviera una sesión o un token robado: es la respuesta correcta a «creo que me robaron la cuenta».
- Los enlaces apuntan a `appUrl`, que debe ser `https:` (salvo `localhost`): un enlace nunca viaja en claro. `appUrl` sale de la configuración, nunca de la cabecera `Host` de la petición, así que no se puede envenenar el enlace.
- Los correos sólo contienen claves de traducción y el enlace escapado.
