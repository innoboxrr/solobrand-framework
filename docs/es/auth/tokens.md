---
title: Tokens de API y alcances
outline: deep
---

# Tokens de API y alcances

Los tokens de API son para **máquinas**: un script, una integración, otro servicio. Funcionan como los *personal access tokens* de Laravel Sanctum: una persona con sesión crea un token con un nombre y unos **alcances** (*scopes*), lo copia una vez y lo manda en cada petición como `Authorization: Bearer`.

```bash
curl https://mi-app.example.com/api/reports \
  -H "Authorization: Bearer sb_42_Qm9vZ2llLXdvb2dpZS1zZWNyZXQtMzItYnl0ZXM"
```

## Emitir tokens

### El formato

Un token es `<prefijo><id>_<secreto>`, por ejemplo `sb_42_…`:

- `prefijo`: `tokens.prefix`, por defecto `sb_` (sirve para que los escáneres de secretos lo reconozcan);
- `id`: la fila en `api_tokens`;
- `secreto`: 32 bytes aleatorios en base64url. En la base sólo queda `SHA-256(secreto)` en `token_hash`; **ninguna columna contiene el secreto**.

Al verificar se busca la fila por `id` y se compara el hash en tiempo constante. Un id inventado, un secreto equivocado o un token mal formado hacen exactamente el mismo trabajo criptográfico (se compara contra un hash ficticio), así que el tiempo de respuesta no dice nada.

### Por HTTP

Sólo una **persona con sesión** puede crear tokens: un token nunca crea tokens (`authorize()` exige `via === 'session'`).

```http
POST /auth/tokens
Content-Type: application/json
X-CSRF-Token: …

{ "name": "Exportador nocturno", "scopes": ["reports:read"], "ttl_days": 30 }
```

| Campo | Reglas |
|---|---|
| `name` | `required\|string\|max:100` |
| `scopes` | `required\|array`, cada uno un alcance declarado |
| `ttl_days` | `nullable\|integer\|min:1\|max:3650`; sin él, `tokens.defaultTtlDays` (90) |

Respuesta `201`, con `Cache-Control: no-store`:

```json
{
  "data": { "id": 42, "token": "sb_42_…", "scopes": ["reports:read"], "expiresAt": "2026-12-28T10:00:00.000Z" },
  "message": "…"
}
```

::: danger Se muestra una sola vez
`token` sólo aparece en esta respuesta. Si se pierde, revócalo y emite otro.
:::

`GET /auth/tokens` lista los tuyos: `id`, `name`, `scopes`, `lastUsedAt`, `expiresAt` (nunca el secreto ni el hash).

### Desde código

```ts
import { authTokens } from '@solobrand/auth';

const tokens = ctx.container.make(authTokens.tokens);
const issued = await tokens.issue(user.id, 'CLI', ['reports:read'], 30); // ttlDays opcional; null = sin caducidad
if (!issued.ok) return issued; // p. ej. alcance no declarado
issued.value.plainText; // 'sb_42_…', una sola vez
```

`issue` devuelve un `Result<IssuedToken>`: valida el nombre (1–100), el TTL (entero de 1 a 3650 días, o `null`), que el usuario existe y que todos los alcances están declarados. Si algo falla no escribe nada.

## Alcances

Los alcances que un token **puede** llevar se declaran en la configuración (en una app, desde `app.json` → `auth.api_tokens.scopes`):

```ts
// config/auth.ts
tokens: { scopes: ['reports:read', 'orders:write'], defaultTtlDays: 90 },
```

Reglas:

- Un alcance no declarado hace fallar la emisión. `*` sólo vale si lo declaras (no lo hagas sin pensarlo).
- En **cada petición** el token sólo conserva los alcances que *siguen* declarados: si quitas `orders:write` de la configuración, todos los tokens que lo tenían lo pierden al instante. Una columna `scopes` manipulada a mano tampoco escala privilegios.
- La plantilla de la app exige la forma `recurso:verbo` (`^[a-z][a-z0-9_.-]*:[a-z][a-z0-9_.-]*$`).
- Una **sesión** tiene todos los alcances (`scopes: '*'`): los alcances limitan a las máquinas, no a la persona.

Comprueba un alcance a mano con `principalHasScope`:

```ts
import { principalHasScope } from '@solobrand/auth';

if (!principalHasScope(ctx.user!, 'reports:read')) {
  // …
}
```

## Proteger rutas por alcance

```ts
r.group({ prefix: '/api', middleware: ['auth'] }, (api) => {
  api.get('/reports', IndexReportRequest).middleware('scope:reports:read');
  api.post('/orders', StoreOrderRequest).middleware('scope:orders:write');
});

// Sólo tokens (nunca la cookie del navegador):
r.get('/api/export', ExportRequest).middleware('auth:token', 'scope:reports:read');
```

| Caso | Respuesta |
|---|---|
| Sin credencial | `401 unauthenticated` |
| Token válido sin el alcance | `403 forbidden` (`auth.tokens.missing_scope`) |
| Token revocado, caducado o de un usuario borrado | `401` |
| Sesión del navegador | pasa (tiene `*`) |

Con el proveedor conectado al registro del kernel, `scope:<nombre>` es una fábrica: sirve para cualquier nombre. Si conectas el middleware a mano con `authMiddlewareTable(config)`, sólo existen los `scope:*` de los alcances declarados.

El token se lee **sólo** de `Authorization: Bearer`. `?token=`, `?access_token=` y las cookies se ignoran: así no acaba en logs de acceso ni en el historial.

Los alcances también se pueden exigir desde el gate, para que ni una política ni un `before` los salten: ver [Autorización](../authorization#cerrado-por-defecto).

## Revocar

```http
DELETE /auth/tokens/42
X-CSRF-Token: …
```

- Sólo el dueño revoca, y sólo con sesión. El token de otro y uno que no existe responden igual: `404` (`auth.tokens.not_found`).
- La revocación y la caducidad se comprueban en **cada** petición: surten efecto al instante. Un `expires_at` ilegible cuenta como caducado.
- Recuperar la contraseña revoca **todos** los tokens del usuario.

Desde código:

```ts
const revoked = await ctx.container.make(authTokens.tokens).revoke(user.id, tokenId); // boolean
```

`last_used_at` se actualiza como mucho una vez por minuto, y nunca para un token rechazado.

::: info Pendiente
Borrar las filas viejas de tokens revocados o caducados (una tarea programada) todavía no está especificado.
:::
