---
title: Registro e inicio de sesión
outline: deep
---

# Registro e inicio de sesión

Las rutas de cuentas vienen montadas bajo `/auth` y detrás están el `AccountService` y el `PasswordHasher`. No escribes controladores de login: los configuras. Esta página explica qué hace cada ruta, cómo se limita la fuerza bruta y cómo se guardan las contraseñas.

```ts
// El contrato (authTokens.accounts)
interface AccountService {
  register(input: { email: string; password: string; name?: string }): Promise<Result<User>>;
  attempt(email: string, password: string, ip: string | null): Promise<Result<User>>;
  sendVerification(userId: number): Promise<void>;
  verifyEmail(token: string): Promise<Result<User>>;
  requestPasswordReset(email: string): Promise<void>;
  resetPassword(token: string, newPassword: string): Promise<Result<User>>;
  changePassword(userId: number, current: string, next: string): Promise<Result<void>>;
}
```

## Registro

```http
POST /auth/register
Content-Type: application/json

{ "name": "Ana", "email": "Ana@Example.com", "password": "una frase larga y propia" }
```

| Campo | Reglas |
|---|---|
| `name` | `nullable\|string\|max:255` |
| `email` | `required\|string\|email\|max:255`; se recorta y se pasa a minúsculas |
| `password` | `required\|string\|max:1024` + la [política de contraseñas](#contrasenas) |

La respuesta es **siempre `202`** con el mensaje `auth.register.check_email` («revisa tu correo»), exista o no la cuenta:

- Si el correo es nuevo: se crea el usuario (sin sesión), se emite `auth.registered` y se envía el enlace de verificación.
- Si el correo **ya existe**: no se toca nada y su dueño recibe un correo «ya tienes una cuenta». Quien registra no se entera de que existía.

Lo único que responde distinto es lo que no depende de que el correo exista: un correo inválido o una contraseña que no cumple la política devuelven `422` con los errores por campo.

::: tip Como en Laravel
Es `Breeze`'s `RegisteredUserController`, pero sin iniciar sesión tras registrar: la persona inicia sesión después, con `POST /auth/login`.
:::

### Modos de registro de `app.json`

`app.json` acepta `auth.registration: "open" | "invite" | "closed"`. El `config/auth.ts` de la plantilla lo pasa a la configuración de auth (`registration`) y `POST /auth/register` lo respeta:

| `auth.registration` | `POST /auth/register` |
|---|---|
| `"open"` (o ausente) | cualquiera puede registrarse, como arriba |
| `"closed"` | `403` con `auth.registration_closed`; no se calcula ningún hash, no se escribe ni se envía nada |
| `"invite"` | igual que `"closed"` por ahora: las invitaciones aún no existen |

El inicio de sesión, el restablecimiento y la verificación funcionan igual en todos los modos, y las cuentas creadas en código (`accounts.register(...)`, un seeder, una ruta de administración propia) no se ven afectadas: así agrega sus usuarios una app cerrada.

::: warning Apps creadas antes de 0.1.1
Su `config/auth.ts` no pasa `registration`, así que `/auth/register` sigue abierto. Agrega `registration?: 'open' | 'invite' | 'closed'` a `AuthSpec`, `registration: z.enum(['open', 'invite', 'closed'])` al esquema y `registration: declared.registration ?? 'open'` a los valores por defecto, como hace ahora la plantilla.
:::

## Inicio de sesión

```http
POST /auth/login
Content-Type: application/json

{ "email": "ana@example.com", "password": "una frase larga y propia" }
```

- Correcto: `200` con `{ data: { user } }`, la cookie de sesión **rotada** y la cabecera `X-CSRF-Token`. Se emite `auth.login`.
- Incorrecto: `422` con `errors.email = ['auth.failed']`. **El mismo cuerpo** para un correo que no existe y para una contraseña equivocada, y el mismo trabajo (para un correo desconocido se verifica un hash ficticio). Se emite `auth.failed`.
- Si el hash guardado usa parámetros más débiles que la configuración actual (`needsRehash`), se vuelve a calcular en ese login.

La ruta lleva `guest`: con una sesión ya abierta responde `403 auth.guest_only`.

Cambiar la contraseña conociendo la actual:

```http
POST /auth/password
X-CSRF-Token: …

{ "current_password": "…", "password": "…", "password_confirmation": "…" }
```

Exige sesión (`auth:session`), está limitado como el login, cierra **todas** las sesiones y abre una nueva rotada para quien la cambió, invalida los enlaces de recuperación pendientes y manda el correo «tu contraseña cambió». Emite `auth.password_changed`.

### Eventos

Todos llevan sólo ids, nunca secretos ni correos:

| Evento | Carga |
|---|---|
| `auth.registered` | `{ userId }` |
| `auth.login` | `{ userId }` |
| `auth.failed` | `{ userId: number \| null }` |
| `auth.lockout` | `{ seconds }` |
| `auth.verified` | `{ userId }` |
| `auth.password_reset` | `{ userId }` |
| `auth.password_changed` | `{ userId }` |

```ts
// app/providers/AppServiceProvider.ts → boot()
app.events.on<{ userId: number }>('auth.registered', async ({ userId }) => {
  // p. ej. crear el perfil inicial
});
```

## Limitación de intentos

El login cuenta los intentos **antes** de verificar la contraseña, de forma atómica en D1 (tabla `auth_attempts`): cincuenta intentos simultáneos no pueden colarse todos leyendo «0 intentos». Hay tres contadores:

| Contador | Clave | Límite (por defecto) |
|---|---|---|
| Correo + IP | `login\|correo\|ip` | `throttle.maxAttempts` = **5** por `decaySeconds` = **15 min** |
| IP | `login-ip\|ip` | 10 × `maxAttempts` = 50 |
| Cuenta | `login-account\|correo` | 10 × `maxAttempts` = 50, venga de las IP que venga |

- Las IPv6 se agrupan por `/64` (cambiar de dirección dentro de tu red no da intentos nuevos).
- Las claves se guardan como SHA-256: en `auth_attempts` no hay correos ni IP.
- La IP es la que vio Cloudflare (`CF-Connecting-IP`), nunca `X-Forwarded-For`.
- Un login correcto borra los contadores de correo + IP y de cuenta, y devuelve el intento a la IP compartida (una oficina detrás de NAT no se bloquea por un usuario torpe).
- Recuperar la contraseña levanta el bloqueo de la cuenta: quien controla el buzón es el dueño.

Al pasarse, la respuesta es `429 rate_limited` (`auth.throttled`, con `seconds` y `retryAfter`) y la cabecera `Retry-After`. Se emite `auth.lockout`.

```ts
// config/auth.ts
throttle: { maxAttempts: 3, decaySeconds: 30 * 60 },
```

::: warning Problema conocido (SEC-011)
El contador por cuenta también bloquea al dueño legítimo: alguien que conozca tu correo puede mantener tu cuenta bloqueada con 50 intentos cada 15 minutos. Está abierto en `security/FINDINGS.md`; mientras tanto, «olvidé mi contraseña» levanta el bloqueo.
:::

El envío de correos de verificación y de recuperación también está limitado por usuario/correo con los mismos `maxAttempts` y `decaySeconds`; al pasarse, simplemente no se envía (la respuesta no cambia).

## Contraseñas

### Política

Cada app define su propia política en `config/auth.ts` → `passwords`, y la usan todos los caminos que ponen una contraseña: registro, enlaces de alta e invitación del dueño (son enlaces de recuperación), recuperación y cambio. Una contraseña nueva se rechaza con estas claves de traducción:

| Clave | Cuándo |
|---|---|
| `auth.password.required` | Vacía o no es texto |
| `auth.password.too_short` | Menos de `passwords.minLength` (**8** por defecto, nunca menos de 8) caracteres, contados en puntos de código; parámetro `min` |
| `auth.password.too_long` | Más de 1024 caracteres |
| `auth.password.too_common` | Está en la lista de ~500 contraseñas comunes (en y es) o es un patrón repetido; sólo con `passwords.rejectCommon: true` (por defecto es `false`) |
| `auth.password.same_as_email` | Es igual al correo |

No hay reglas de «una mayúscula y un símbolo»: la longitud y la lista de comunes protegen más y molestan menos (NIST SP 800-63B). Puedes usarla tú con `passwordProblems(password, config, email)` o `checkPassword(plain, { minLength, rejectCommon })`.

El valor por defecto del framework, el que escribe `sb new`, es «mínimo 8 y que pueda ser lo que sea». Una app que quiere más lo sube:

```ts
// config/auth.ts
passwords: { minLength: 12, rejectCommon: true },
```

El piso de longitud, el tope de 1024 y «no igual al correo» aplican siempre. Las páginas que trae la app (alta del dueño, invitación, registro, recuperación, cambio de contraseña) muestran el mensaje del servidor, con el `minLength` de la app: ninguna tiene un largo propio. Las apps creadas antes de 0.1.20 reciben `rejectCommon` en el esquema de su `config/auth.ts` con `sb upgrade` (el esquema descarta las claves que no declara). Desde 0.1.24 el valor por defecto es 8 / cualquiera: `sb upgrade` cambia a `minLength: 8, rejectCommon: false` un `config/auth.ts` que aún tiene exactamente los valores viejos (`minLength: 12, rejectCommon: true`, como los escribían `sb new` y el codemod de 0.1.20); cualquier otro valor es elección de la app y no se toca.

### Hash

`Pbkdf2PasswordHasher` implementa `PasswordHasher` con **PBKDF2-HMAC-SHA256** de WebCrypto:

| Parámetro | Valor |
|---|---|
| Iteraciones | `passwords.iterations` = **100 000** |
| Sal | 16 bytes aleatorios |
| Clave | 32 bytes |
| Formato | `pbkdf2_sha256$<iteraciones>$<sal b64url>$<hash b64url>` (compatible con OpenSSL) |

```ts
interface PasswordHasher {
  hash(plain: string): Promise<string>;
  /** Tiempo constante. */
  verify(plain: string, hashed: string): Promise<boolean>;
  /** true si el hash guardado usó parámetros más débiles que la config: re-hashear en el login. */
  needsRehash(hashed: string): boolean;
}
```

::: info ¿Por qué 100 000 y no más?
Cloudflare Workers rechaza PBKDF2 por encima de **100 000** iteraciones (`WORKERS_MAX_PBKDF2_ITERATIONS`). El hasher se niega a construirse con más, y un hash plantado con más iteraciones se rechaza en vez de colgar el Worker. Argon2 y bcrypt no están disponibles en WebCrypto.
:::

Un hash mal formado devuelve `false` haciendo el mismo trabajo que uno válido: el tiempo no revela nada.
