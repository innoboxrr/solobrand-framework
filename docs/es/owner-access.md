---
title: Acceso de dueños (owner-access@1)
outline: deep
---

# Acceso de dueños (`owner-access@1`)

`owner-access@1` es una **capacidad opcional** que una app expone para que SoloBrand le dé dueños
sin que nadie copie un código secreto. SoloBrand pide a la app una invitación de dueño firmada con
una llave que sólo ellos dos conocen. La app la crea con su propio sistema de invitaciones y
devuelve el enlace una sola vez, y SoloBrand se lo hace llegar a la persona.

Esta página es el contrato, y SoloBrand lo consume tal cual. Desde 0.1.27 el framework trae el
manejador (`@solobrand/platform/owner-access`, ver [En la app](#en-la-app-solobrand-platform-owner-access)):
la app sólo aporta su equipo, sus invitaciones y su auditoría.

## Qué es

| | |
|---|---|
| **Nombre y versión** | `owner-access`, versión `1` (se escribe `owner-access@1`) |
| **Quién llama** | SoloBrand (la consola de la app), servidor a servidor |
| **Quién responde** | La app, en su propio Worker |
| **Para qué** | Dar de alta a uno o **varios** dueños por enlace, ver quiénes son, ver y revocar invitaciones pendientes |
| **Qué no hace** | No inicia sesión por nadie: el dueño pone su propia contraseña en la app. SoloBrand nunca ve contraseñas ni sesiones |

La app tiene un **conjunto de dueños**, no uno solo. Cualquier dueño activo puede editar todo e
invitar a otros dueños desde la app. Uno de ellos es el **titular**: el primero que entró. A él le
llegan los registros que nadie tiene asignados, y no se puede desactivar ni degradar.

## Declararla

La app declara sus capacidades en un manifiesto público, en una ruta fija:

```http
GET /.well-known/solobrand.json
```

```json
{
  "app_url": "https://mi-app.example.com",
  "capabilities": {
    "owner-access": {
      "version": 1,
      "endpoint": "/api/solobrand/owner-access",
      "configured": true
    }
  }
}
```

- `app_url` (opcional, agregado dentro de la versión 1): el origen sobre el que la app arma sus
  enlaces (el `APP_URL` resuelto, `config('auth').appUrl`), o `null` si `APP_URL` no está puesto. No es
  secreto: es la dirección pública de la app. SoloBrand lo usa para comprobar, sin mandar correos, que
  los enlaces abrirán: `null` o `localhost` significa que `owners.access_link` y «Olvidé mi contraseña»
  responden 503.
- `version`: la versión mayor del contrato que la app habla. Hoy sólo existe `1`.
- `endpoint`: la ruta de las operaciones (siempre relativa al dominio de la app).
- `configured`: `true` si la app tiene la llave `SOLOBRAND_OWNER_ACCESS_KEY`; `false` si declara
  la capacidad pero todavía no recibió la llave.

El manifiesto no lleva secretos ni datos personales. SoloBrand lo lee después de cada despliegue y,
si hace falta, cuando abre la consola de la app. Un manifiesto que no responde 200 con JSON válido
cuenta como «sin capacidades».

El esquema de `app.json` todavía no tiene una clave `capabilities`. El manifiesto en tiempo de
ejecución es la declaración oficial de la versión 1. Si el framework la agrega al paquete de
despliegue, será una copia de este mismo objeto, no un contrato distinto.

## La llave y la firma

SoloBrand genera la llave y la pone en la app como secreto, igual que `APP_KEY`:

| Variable | Quién la pone | Formato |
|---|---|---|
| `SOLOBRAND_OWNER_ACCESS_KEY` | SoloBrand, al activar la capacidad | 32 caracteres o más, aleatoria, por app. Nunca se reutiliza entre apps |

Cada llamada es un `POST` con cuerpo JSON y la cabecera de firma de SoloBrand. Es **el mismo
formato** que ya firma los eventos del CRM (`@solobrand/platform`, `signEvent` / `verifyEventSignature`),
pero en dirección contraria:

```http
POST /api/solobrand/owner-access
Content-Type: application/json
X-SoloBrand-Signature: t=1795000000,v1=<hex HMAC-SHA256(llave, `${t}.${cuerpo}`)>

{"v":1,"op":"owners.list","id":"01JDXQ7Z8R6K3M2N4P5Q6R7S8T"}
```

- La firma cubre el cuerpo exacto. La app la verifica **antes** de leer el JSON, en tiempo
  constante, y rechaza un `t` con más de 300 s de diferencia.
- El cuerpo siempre trae `v` (la versión, `1`), `op` (la operación) e `id`, un ULID que SoloBrand
  genera por llamada. La app lo devuelve en la respuesta y lo escribe en su auditoría.
- Cada `id` corre una sola vez (desde 0.1.62): la app guarda el `id` de cada llamada 600 s (dos
  veces la ventana de la firma) y responde `409 owner_access.replayed`, sin ejecutarla, a una
  llamada cuyo `id` ya vio. Una llamada firmada que alguien capture y reenvíe ya no obtiene un
  enlace de acceso nuevo con `owners.access_link`. Para reintentar, SoloBrand firma una llamada
  nueva con otro `id`; así las operaciones siguen sin hacer daño al repetirse: las lecturas no
  cambian nada, crear una invitación para el mismo correo reemplaza la anterior y revocar dos
  veces da el mismo resultado.

Respuestas de error (cuerpo `{ "error": { "code": "…" } }`):

| Estado | `code` | Cuándo |
|---|---|---|
| 401 | `owner_access.bad_signature` | Falta la firma, es inválida o el `t` está fuera de la ventana |
| 404 | `owner_access.unknown_op` | `op` no existe en esta versión |
| 409 | `owner_access.version` | `v` no es una versión que la app hable |
| 409 | `owner_access.replayed` | La app ya ejecutó una llamada con ese `id` (un reenvío); no se ejecutó nada |
| 422 | `owner_access.invalid` | Un campo falta o es inválido (`errors` dice cuál) |
| 503 | `owner_access.not_configured` | La app declara la capacidad pero no tiene la llave |
| 503 | `owner_access.no_app_url` | La app no tiene dirección pública para armar un enlace (falta `APP_URL`, o sigue en `localhost` en una app desplegada). Sólo en operaciones que devuelven un enlace |

## Operaciones

### `owners.list`

```json
{"v":1,"op":"owners.list","id":"…"}
```

```json
{
  "id": "…",
  "owners": [
    { "id": 1, "email": "ana@ejemplo.mx", "name": "Ana", "active": true, "titular": true, "since": "2026-11-30T10:00:00.000Z" },
    { "id": 7, "email": "hilde@ejemplo.mx", "name": "Hilde", "active": true, "titular": false, "since": "2026-12-01T09:30:00.000Z" }
  ]
}
```

Lista todos los dueños, activos e inactivos; el titular va primero.

### `invitations.create`

```json
{"v":1,"op":"invitations.create","id":"…","email":"hilde@ejemplo.mx","name":"Hilde","role":"owner"}
```

```json
{
  "id": "…",
  "invitation": { "id": 12, "email": "hilde@ejemplo.mx", "role": "owner", "expires_at": "2026-12-07T09:30:00.000Z" },
  "link": "https://mi-app.ejemplo.mx/invitacion/3q2…k9"
}
```

- `role` es opcional y vale `owner` si no viene. También acepta cualquier otro rol que la app
  ofrezca en su propia pantalla de equipo (la de referencia: `admin`, `agent`). Un rol que la app
  no tiene responde 422.
- `link` sale **una sola vez**. La app guarda sólo el SHA-256 del token, así que SoloBrand
  tampoco puede volver a pedirlo: si se pierde, crea otra invitación.
- La invitación sirve una vez y caduca a los 7 días. Hay una pendiente por correo: invitar otra
  vez al mismo correo reemplaza la anterior y su enlace deja de servir.
- La persona abre el enlace, pone su nombre y su contraseña en la app, y entra con el rol de la
  invitación. Si la app todavía no tenía dueños, ese primer dueño queda como titular y recibe los
  registros que se guardaron sin dueño.
- La contraseña sigue la política propia de la app (`config/auth.ts` → `passwords`: `minLength`,
  `rejectCommon`), igual que registro, recuperación y cambio. La pantalla de aceptación de una app
  la revisa con `passwordProblems(password, config, email)` (o crea la cuenta con
  `accounts.register`), nunca con reglas propias. Ver [Contraseñas](./auth/registration#contrasenas).

### `invitations.list`

```json
{"v":1,"op":"invitations.list","id":"…"}
```

```json
{
  "id": "…",
  "invitations": [
    { "id": 12, "email": "hilde@ejemplo.mx", "role": "owner", "expires_at": "2026-12-07T09:30:00.000Z", "by": "solobrand" }
  ]
}
```

Sólo las pendientes y vigentes, sin enlaces. `by` vale `"solobrand"` o el id del usuario que la
creó desde la app.

### `invitations.revoke`

```json
{"v":1,"op":"invitations.revoke","id":"…","invitation":12}
```

```json
{ "id": "…", "revoked": true }
```

`revoked: false` si ya no estaba pendiente (usada, caducada o revocada). No es un error.

### `owners.access_link`

Opcional (agregada dentro de la versión 1). Una app que no la tiene responde
`404 owner_access.unknown_op`.

```json
{"v":1,"op":"owners.access_link","id":"…","owner":7}
```

```json
{
  "id": "…",
  "link": "https://mi-app.example.com/auth/reset-password?token=Yc1…",
  "expires_at": "2026-12-07T10:30:00.000Z",
  "owner": { "id": 7, "email": "hilde@example.com", "name": "Hilde" }
}
```

Da a un dueño **ya dado de alta** un enlace para poner contraseña nueva, para cuando la perdió o no
recuerda la que puso. Es exactamente el enlace de «Olvidé mi contraseña», devuelto en vez de enviado
por correo:

- `owner` es el `id` de `owners.list`. Tiene que ser un usuario **activo** con rol **owner**.
  Si falta, no es entero, el usuario no existe, está inactivo o tiene otro rol:
  `422 owner_access.invalid` con `errors.owner`. Nunca 404: SoloBrand lee 404 como `unknown_op`
  («actualiza la app»).
- La respuesta repite al dueño (`id`, `email`, `name` o `null`) para que la consola diga para quién es
  el enlace. `link` siempre es absoluto `https://` (SoloBrand trata otra cosa como respuesta inválida).
- Un solo uso; caduca según `auth.reset.ttlMinutes` de la app (60 minutos por defecto). Pedir otro
  gasta los enlaces anteriores de esa persona, incluidos los que mandó «Olvidé mi contraseña».
- Al usarlo se pone la contraseña y **se cierran todas las sesiones y se revocan todos los tokens de
  API** de ese dueño, como en cualquier restablecimiento. Emitirlo no cambia nada más: la contraseña
  actual sigue sirviendo hasta que se use el enlace.
- `link` llega una vez; la app sólo guarda el SHA-256 del token. Si se pierde, se pide otro.
- Se audita como toda operación de SoloBrand (`actor` vacío, el `id` de la llamada, el id del dueño),
  **nunca con el enlace**.
- Se arma sobre el `APP_URL` de la app. Si la app no conoce su dirección pública responde
  `503 owner_access.no_app_url` en vez de un enlace que no abriría (ver abajo).

En la app es una llamada a `@solobrand/auth`:

```ts
const result = await ctx.container.make(authTokens.accounts).issuePasswordResetLink!(owner.id, { origin: ctx.request.url });
if (!result.ok && result.error.messageKey === 'auth.app_url_missing') // → 503 owner_access.no_app_url
// result.value: { link, expires_at }
```

La revisión del rol, la firma y la auditoría se quedan en el manejador de la app, como en las demás
operaciones.

### Enlaces y `APP_URL`

Todo enlace que la app entrega (`invitations.create`, `owners.access_link` y los correos de «Olvidé
mi contraseña») se arma sobre `APP_URL`, nunca sobre el host de la petición: una cabecera `Host`
falsificada no debe decidir a dónde va un token de restablecimiento. La plantilla cae en
`http://localhost:8787` para `sb dev`, así que un despliegue al que nunca le llegó `APP_URL`
entregaría enlaces a localhost. Desde `@solobrand/auth` 0.1.20 el framework se niega: si `APP_URL`
es local y la petición no, `owners.access_link` responde `503 owner_access.no_app_url` y
`POST /auth/forgot-password` responde `503` (`auth.app_url_missing`), igual para cualquier correo y
sin emitir ni enviar nada. El arreglo es del lado del despliegue: poner `APP_URL` con el origen
público de la app.

## En la app: `@solobrand/platform/owner-access`

Desde 0.1.27 el framework trae el manejador (P24-167): la llave, la firma sobre el cuerpo crudo, el
límite de 8 KB, `v`, `id`, el despacho de operaciones, los códigos y la forma de los errores, el
orden «titular primero», el filtro de invitaciones caducadas y `owners.access_link` completo (vía
`@solobrand/auth`, con la revisión `https://` y el 503 `no_app_url`). La app sólo da lo suyo:

```ts
import { ownerAccess, OWNER_ACCESS_ENDPOINT } from '@solobrand/platform/owner-access';

export const oa = ownerAccess<HttpContext>({
  // Todos los dueños (rol owner), activos o no: { id, email, name, active, titular, since }.
  listOwners: async (ctx) => (await listMembers(dbFrom(ctx))).filter((m) => m.role === 'owner').map(toOwner),
  // Valida email, name y role (ya vale 'owner' si no vino) con las reglas de la app; devuelve
  // { invalid: { campo: código } } o { invitation, link }, y audita con via 'solobrand' y call.
  createInvitation: async (ctx, { email, name, role }, call) => { /* … */ },
  listInvitations: async (ctx) => (await pendingInvitations(dbFrom(ctx))).map(toInvitation),
  revokeInvitation: async (ctx, invitation, call) => { /* borra la pendiente y audita; false si no había */ },
  auditAccessLink: (ctx, owner, call, expiresAt) => recordAudit(ctx, { /* nunca el enlace */ }),
});

router.get('/.well-known/solobrand.json', (ctx) => oa.manifest(ctx));
router.post(OWNER_ACCESS_ENDPOINT, (ctx) => oa.handle(ctx));
```

Una app con su propia copia del manejador (las de antes de 0.1.27) sigue funcionando: el contrato no
cambió. Pasarse al export es quitar la copia y dejar sólo esas cinco funciones; las respuestas son las
mismas (las pruebas de `packages/platform/src/owner-access.test.ts` fijan cada código).

## Dueños e invitaciones dentro de la app

La capacidad no sustituye la pantalla de equipo de la app; la complementa. Una app que la declara
también ofrece, dentro de su panel:

- **Invitar por rol**: cualquier rol de la app. Sólo un dueño invita a otro dueño.
- **Varios dueños**: un dueño puede degradar o desactivar a otro dueño, nunca al titular ni a sí
  mismo. Así la app nunca se queda sin dueño activo.
- **Auditoría**: cada invitación, aceptación, cambio de rol y operación de SoloBrand se registra.
  Las operaciones de SoloBrand quedan con `actor` vacío y el `id` de la llamada.

El enlace de alta inicial por código (`/setup#code=…`, con `APP_SETUP_CODE`) sigue funcionando en
apps que no declaran la capacidad. En una app que la declara, SoloBrand prefiere
`invitations.create` con `role: "owner"`, que no necesita compartir un código.

## Sin la capacidad

| La app… | SoloBrand… |
|---|---|
| No sirve `/.well-known/solobrand.json`, o el manifiesto no trae `owner-access` | No muestra los botones de dueños. Si la app tiene `APP_SETUP_CODE`, ofrece el enlace `/setup#code=…` como hasta hoy |
| Declara `owner-access` con `configured: false` | Muestra «Activar acceso de dueños»: genera `SOLOBRAND_OWNER_ACCESS_KEY`, la pone como secreto y vuelve a leer el manifiesto |
| Declara una `version` mayor que la que SoloBrand conoce | No llama. Muestra la capacidad como «versión no compatible» |
| Responde 503 `owner_access.not_configured` | Trata la capacidad como sin llave, igual que `configured: false` |

## Versiones

- La versión es **mayor**: un cambio incompatible (un campo obligatorio nuevo, otro formato de
  firma, una operación que cambia de significado) es `owner-access@2`, con su propio `v: 2`.
- Dentro de la versión 1 se pueden **agregar** operaciones y campos opcionales en las respuestas.
  SoloBrand ignora lo que no conoce y la app responde `owner_access.unknown_op` a lo que no tiene.
- Una app puede hablar dos versiones a la vez durante una migración: el manifiesto declara la mayor
  y el endpoint acepta las dos según `v`.
