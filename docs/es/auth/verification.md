---
title: Verificación de correo
outline: deep
---

# Verificación de correo

Verificar el correo demuestra que quien se registró controla ese buzón. SoloBrand envía el enlace al registrarse y te da un middleware, `verified`, para cerrar las rutas que lo exigen. Como en Laravel con `MustVerifyEmail`, pero sin tener que implementar nada en el modelo.

## Flujo

1. `POST /auth/register` crea el usuario con `email_verified_at = NULL` y envía el correo de verificación.
2. El correo lleva un enlace a **tu frontend**: `{appUrl}/auth/verify-email?token=<token>`.
3. Esa página hace `POST /auth/email/verify` con el token.
4. El servidor consume el token (un solo uso), pone `email_verified_at` y emite `auth.verified`.

El token son 32 bytes aleatorios; en `email_verifications` sólo se guarda su SHA-256, con `expires_at` y `used_at`.

| Ajuste | Por defecto |
|---|---|
| `verification.ttlMinutes` | 1440 (24 h) |
| `verification.required` | `false` |

## Enviar el enlace

El primer envío es automático al registrarse. Para reenviarlo:

```http
POST /auth/email/resend
X-CSRF-Token: …
```

- Exige usuario autenticado (`auth`); responde **siempre `202`** (`auth.verify.sent`).
- El trabajo se hace después de responder (`waitUntil`), así que el tiempo de respuesta no dice nada.
- Si el usuario ya está verificado, o pidió demasiados en la ventana de `throttle`, no se envía nada (la respuesta es la misma).
- Un enlace nuevo invalida los anteriores.

Desde código:

```ts
import { authTokens } from '@solobrand/auth';

await ctx.container.make(authTokens.accounts).sendVerification(userId);
```

### El correo

Los correos salen por el puerto `Mailer` (`authTokens.mailer`):

```ts
interface Mailer {
  send(message: { to: string; subject: string; text: string; html?: string }): Promise<Result<void>>;
}
```

Asunto y texto son claves de traducción (`auth.mail.verify.*`, en es y en); el único valor libre es el enlace, escapado en el HTML. En pruebas y en desarrollo usa `memoryMailer()`, que guarda lo enviado en `sent`.

### El servicio de correo de SoloBrand

El `Mailer` de producción es `platformMailer(client)` de `@solobrand/platform`: el correo se pide a SoloBrand con el token de la app. Enlázalo en tu `AppServiceProvider` con `app.singleton(authTokens.mailer, (c) => platformMailer(c.make(platformToken)))` (ver [Servicios de SoloBrand](../services#el-correo-de-la-autenticacion)). Si no lo enlazas, el mailer por defecto no envía: registra `auth.mailer_not_configured` (sin destinatario ni cuerpo) y devuelve `unavailable`. Los flujos siguen respondiendo igual.

## Verificar

```http
POST /auth/email/verify
Content-Type: application/json

{ "token": "…" }
```

- Correcto: `200` con `{ data: { user } }` (`auth.verify.ok`).
- Token desconocido, caducado o ya usado: `422` con `errors.token = ['auth.token_invalid']`.
- **Si hay una sesión abierta, el token tiene que ser de ese usuario.** Un usuario con sesión no puede gastar (ni quemar) el enlace de otro.
- El consumo es un *compare-and-set* atómico sobre `used_at`: dos peticiones simultáneas con el mismo token no lo usan dos veces.

### La página del frontend <Badge type="warning" text="en construcción" />

`@solobrand/react` traerá `VerifyEmailPage`, que lee `?token=` y llama a `POST /auth/email/verify`. El kit de React todavía no está implementado; hasta entonces, la página es tuya:

```tsx
export function VerifyEmail() {
  const token = new URLSearchParams(location.search).get('token') ?? '';
  const [state, setState] = useState<'idle' | 'ok' | 'error'>('idle');

  useEffect(() => {
    fetch('/auth/email/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ token }),
    }).then((r) => setState(r.ok ? 'ok' : 'error'));
  }, [token]);

  return <p>{t(`verify.${state}`)}</p>;
}
```

## Exigir usuarios verificados

Pon `verified` en las rutas que lo necesitan:

```ts
r.group({ prefix: '/api', middleware: ['auth', 'verified'] }, (api) => {
  api.post('/orders', StoreOrderRequest);
});
```

| Caso | Respuesta |
|---|---|
| Sin usuario | `401 unauthenticated` |
| Usuario sin verificar | `403 forbidden` (`auth.email_not_verified`) |
| Verificado | pasa |

`verification.required: true` (en `app.json`, `auth.verify_email`) hace además que **crear, listar y revocar tokens de API** pidan un correo verificado. No impide iniciar sesión: el usuario entra y ve lo que no exige `verified` (por ejemplo, el botón de reenviar).

::: warning Sin verificación obligatoria
Con `verification.required` en `false`, quien acaba de registrarse puede averiguar si el correo ya existía probando a iniciar sesión con su contraseña. Si eso importa en tu app, actívalo.
:::
