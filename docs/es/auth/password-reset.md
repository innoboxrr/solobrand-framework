---
title: Recuperar contraseña
outline: deep
---

# Recuperar contraseña

«Olvidé mi contraseña» viene hecho: una ruta pide el enlace, otra pone la contraseña nueva. El enlace es de un solo uso, caduca en una hora y, al usarse, cierra todas las sesiones y revoca todos los tokens de API del usuario.

## Flujo

1. La persona escribe su correo y el frontend hace `POST /auth/forgot-password`.
2. Si la cuenta existe, recibe un enlace a **tu frontend**: `{appUrl}/auth/reset-password?token=<token>`.
3. Esa página pide la contraseña nueva y hace `POST /auth/reset-password` con el token.
4. El servidor consume el token, guarda el hash nuevo, cierra sesiones, revoca tokens, emite `auth.password_reset` y manda el aviso «tu contraseña cambió».
5. La persona inicia sesión con la contraseña nueva.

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

- Responde **siempre `202`** con `auth.forgot.sent`, exista o no la cuenta: mismo estado, mismos bytes.
- El trabajo (buscar la cuenta, crear el token, enviar) ocurre **después** de responder, en `waitUntil`: el tiempo tampoco delata nada. Un error ahí se registra (`auth.deferred_failed`), nunca se muestra.
- Por correo, los envíos se limitan con `throttle.maxAttempts` por `throttle.decaySeconds`.
- Un enlace nuevo invalida los anteriores.

```ts
await ctx.container.make(authTokens.accounts).requestPasswordReset(email); // nunca dice si existe
```

## Restablecer

```http
POST /auth/reset-password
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
