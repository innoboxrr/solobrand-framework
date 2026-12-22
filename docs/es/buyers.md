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

Carrito, pedidos, favoritos… van detrás del middleware `buyer` (desde 0.1.50), o empiezan con `requireBuyer(ctx)`: 401 `buyers.signed_out` sin sesión.

```ts
router.group({ prefix: '/api/buyer', middleware: ['buyer'] }, (r) => {
  r.get('/addresses', listAddresses);
});
```

`sb verify --strict` cuenta `buyer` como sesión iniciada, igual que `auth`; una ruta que sólo llama `requireBuyer` dentro de su handler le parece abierta.
`currentBuyer(ctx)` responde `null` en vez de 401.

## Sólo por invitación (`admit`)

Una tienda B2B decide quién puede ser comprador (P24-137, desde 0.1.33):

```ts
buyersProvider({ admit: async (ctx, email) => isInvited(dbOf(ctx), email) });
```

- Se pregunta sólo por un correo que **todavía no es comprador** (ya normalizado, en minúsculas). Un
  comprador que ya existe y no está bloqueado entra siempre.
- Si dice que no, el enlace por correo responde el mismo `202` de siempre pero no se envía nada (nunca
  revela qué correos existen), y la vuelta de Google no crea nada y lleva a `{landing}?access=closed`.
- Si `admit` lanza un error, cuenta como «no» y queda en el log `buyers.admit_failed`.
- Sin `admit`, cualquiera puede (lo de siempre).

## Bloquear

`setBuyerBlocked(db, id, true, at)` cierra todas sus sesiones; un comprador bloqueado no vuelve a
entrar (`?access=blocked`) hasta que `setBuyerBlocked(db, id, false, at)`.

También termina las conexiones de sus asistentes; desbloquearlo no las revive.

## Su asistente

Con la puerta B encendida para clientes, un comprador conecta su Claude a la app entrando como siempre: ver
[Acciones](./actions). `buyersProvider` lo deja listo; no hay rutas nuevas que montar.

## Aviso al CRM

La primera vez que se crea un comprador sale `user.registered` (id `user.registered:<id>`,
`contact { email, name }`, `data { provider, user_id }`) **sólo si la app lo encendió**
(`events.enabled('user.registered')`, P24-120). Apagado, nada del comprador sale de la app.
