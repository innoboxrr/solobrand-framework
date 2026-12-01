# Compradores (`@solobrand/buyers`)

Las cuentas de quien compra o pregunta en el sitio de una app, separadas del equipo que trabaja
en el panel. Se entra con un enlace por correo o con Google **a través de SoloBrand** (`identity.*`,
ver `auth/identity`): sin contraseña, sin cliente OAuth propio, y SoloBrand no guarda la cuenta.
La app guarda al comprador (`buyers`) y su sesión (`buyer_sessions`, cookie `sb_buyer`).

## Instalar

```ts
import { buyerMigrations, buyersProvider } from '@solobrand/buyers';

// bootstrap/app.ts, antes del AppServiceProvider (los textos de la app ganan)
buyersProvider({ landing: '/mi-cuenta', throttle: ['public-form'] });

// database/index.ts
export const allMigrations = [...authMigrations, ...platformMigrations, ...buyerMigrations, ...migrations];
```

Necesita el proveedor de plataforma (`platformProvider`) con los servicios `identity.login` e
`identity.verify` ligados a la app. Sin ellos, `GET /api/buyer/access/options` responde
`{ google: false, email: false }` y la página del comprador lo dice.

Una app que ya tenía sus tablas de compradores no corre `buyerMigrations`: agrega lo que le falte
de `BUYER_COLUMNS` (por ejemplo `blocked_at`) en su propia migración.

## Rutas

| Ruta | Qué hace |
|---|---|
| `GET /api/buyer/access/options` | `{ google, email }`: si se puede entrar aquí |
| `POST /api/buyer/access/email` `{ email, next }` | 202: SoloBrand manda el enlace; nunca dice si el correo existía |
| `GET /api/buyer/access/google?next=` | 302 a Google por SoloBrand |
| `GET /api/buyer/access/callback` | canjea el código una vez: cookie de sesión y 302 a `next` |
| `POST /api/buyer/logout` | termina la sesión |
| `GET /api/buyer/me` | el comprador (401 sin sesión) |
| `PUT /api/buyer/me` `{ name?, phone? }` | su nombre y su teléfono E.164 |

Un fallo vuelve a la página del comprador con `?access=failed|cancelled|unverified|blocked|unavailable`.
`next` sólo puede ser una ruta de este sitio (nunca otro host, `/app` ni `/api`).

## Las rutas de la app para compradores

Carrito, pedidos, favoritos… empiezan con `requireBuyer(ctx)` (401 `buyers.signed_out` sin sesión).
`currentBuyer(ctx)` responde `null` en vez de 401.

## Bloquear

`setBuyerBlocked(db, id, true, at)` cierra todas sus sesiones; un comprador bloqueado no vuelve a
entrar (`?access=blocked`) hasta que `setBuyerBlocked(db, id, false, at)`.

## Aviso al CRM

La primera vez que se crea un comprador sale `user.registered` (id `user.registered:<id>`,
`contact { email, name }`, `data { provider, user_id }`) **sólo si la app lo encendió**
(`events.enabled('user.registered')`, P24-120). Apagado, nada del comprador sale de la app.
