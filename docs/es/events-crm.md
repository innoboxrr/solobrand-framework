---
title: Eventos y el CRM de SoloBrand
outline: deep
---

# Eventos y el CRM de SoloBrand

Una app de SoloBrand tiene **dos tipos de eventos**, y conviene no confundirlos:

| | Dónde vive | Quién lo escucha | Para qué |
|---|---|---|---|
| **Eventos de la app** | `app.events` (`EventBus` de `@solobrand/core`) | Tus *listeners*, dentro del mismo Worker | Reaccionar a algo dentro de tu app: mandar un correo de bienvenida, actualizar un contador |
| **Eventos del CRM** | `PlatformClient.events` (`@solobrand/platform`) | SoloBrand | Que el CRM se entere: un contacto nuevo, una venta, una reserva creada |

Los primeros son como los eventos de Laravel (`Event::dispatch` / `Event::listen`). Los
segundos no tienen equivalente en Laravel: **tu app es una fuente de eventos del CRM de
SoloBrand**, y cada evento que emites llega firmado a la cuenta de su dueño.

## Eventos

`app.events` es un bus de eventos en proceso. Se escucha con `on()` y se dispara con `emit()`:

```ts
import type { Application } from '@solobrand/core';

interface UserRegistered {
  readonly userId: number;
}

export function listen(app: Application): void {
  const stopListening = app.events.on<UserRegistered>('auth.registered', async ({ userId }, app) => {
    app.logger.info('nuevo usuario', { userId });
  });

  // `on()` devuelve la función para quitar el listener (llamarla dos veces no hace nada).
  // stopListening();
}

// En cualquier lugar con acceso a la app:
await app.events.emit('order.paid', { orderId: 42 });
```

El contrato (congelado) es éste:

```ts
export type Listener<P> = (payload: P, app: Application) => void | Promise<void>;

export interface EventBus {
  on<P>(event: string, listener: Listener<P>): () => void;
  /** Listeners run in order; one that throws is reported and the rest still run. */
  emit<P>(event: string, payload: P): Promise<void>;
}
```

### Cómo se comporta `emit`

- Los listeners corren **en orden**, uno después de otro, y `emit` espera a que terminen todos
  (`await app.events.emit(...)`).
- Si un listener lanza un error (o su promesa se rechaza), se registra en el log como
  `events.listener_failed` —con el nombre del evento y el índice del listener— y **los
  demás siguen corriendo**. `emit` nunca se rechaza.
- Cada `emit` toma una foto de los listeners: si uno añade o quita listeners mientras se emite,
  el cambio cuenta a partir del siguiente `emit`.
- No hay comodines (`auth.*`): escuchas un nombre exacto.

::: tip Los payloads llevan ids, no datos personales
Los eventos de `@solobrand/auth` sólo llevan ids (`{ userId }`), nunca un correo o una
contraseña. Haz lo mismo con los tuyos: el listener puede leer lo que necesite de la base de datos.
:::

### Eventos que emite la autenticación

`@solobrand/auth` emite estos eventos en `app.events`. Los nombres están exportados como
`accountEvents`:

| `accountEvents.*` | Evento | Payload |
|---|---|---|
| `registered` | `auth.registered` | `{ userId }` |
| `login` | `auth.login` | `{ userId }` |
| `failed` | `auth.failed` | `{ userId }` (`null` si el correo no existe) |
| `lockout` | `auth.lockout` | `{ seconds }` |
| `verified` | `auth.verified` | `{ userId }` |
| `passwordReset` | `auth.password_reset` | `{ userId }` |
| `passwordChanged` | `auth.password_changed` | `{ userId }` |

```ts
import { accountEvents } from '@solobrand/auth';

app.events.on<{ userId: number }>(accountEvents.registered, async ({ userId }) => {
  // ...
});
```

Un listener que falla nunca rompe un inicio de sesión ni un registro.

## Listeners

El lugar para registrar listeners es el `boot()` de un proveedor —normalmente tu
`app/providers/AppServiceProvider.ts`, que es tuyo y el generador nunca sobrescribe—. En
`boot()` ya puedes usar todo lo que los demás proveedores registraron (ver
[Contenedor y proveedores](./container)):

```ts
// app/providers/AppServiceProvider.ts
import type { Application, ServiceProvider } from '@solobrand/core';
import { accountEvents } from '@solobrand/auth';

export class AppServiceProvider implements ServiceProvider {
  readonly name = 'app';

  register(_app: Application): void {
    // Aquí sólo se registran bindings.
  }

  boot(app: Application): void {
    app.events.on<{ userId: number }>(accountEvents.registered, async ({ userId }, app) => {
      app.logger.info('bienvenida pendiente', { userId });
    });
  }
}
```

::: warning El bus vive lo que vive la petición
Un Worker no tiene colas ni procesos en segundo plano: un listener corre **dentro** de la
petición que emitió el evento y alarga su respuesta. Mantenlo corto. Para trabajo que no debe
hacer esperar a nadie, usa `ctx.execution.waitUntil(promesa)` en tu handler.
:::

En las pruebas, `fakeClock` y un bus real bastan: registra un listener que acumule los payloads
en un arreglo y compruébalo después de la petición (ver [Pruebas](./testing)).

## Eventos del CRM

Tu app no guarda claves de ningún proveedor. Habla con SoloBrand con **su propio token** (el
secreto `SOLOBRAND_APP_TOKEN`), y SoloBrand cobra créditos por lo que pide. Para el CRM, tu app
es una fuente de eventos: `events.emit()` envía a SoloBrand un evento **firmado**.

### Activar el puente

`@solobrand/platform` viene en las dependencias de la plantilla, pero el puente se activa a
mano: registra `platformProvider()` en `bootstrap/app.ts`. El proveedor enlaza `platformToken`
(un cliente por contenedor), añade sus mensajes en es y en, y en `boot()` comprueba el `env`.

```ts
// bootstrap/app.ts
import { platformProvider } from '@solobrand/platform';

// `currentExecutionContext`: el ExecutionContext que recibió el fetch del Worker
app.register(platformProvider({ ctx: () => currentExecutionContext }));
```

`ctx` es el `ExecutionContext` del Worker (o una función que lo devuelve): con él, la entrega de
eventos corre en `waitUntil`. Sin él, la entrega se inicia y se deja correr, lo que basta en
pruebas, pero en producción el Worker podría terminar antes de que salga el evento.

Las variables van en dos partes independientes:

| Variable | Parte | Qué es |
|---|---|---|
| `SOLOBRAND_EVENTS_URL` | eventos | A dónde se envían los eventos (`https`; `http` sólo a `localhost`) |
| `SOLOBRAND_EVENTS_KEY` | eventos | La clave con que se firman los eventos (secreto, 16 caracteres o más) |
| `SOLOBRAND_SERVICES_URL` | servicios | La base de la capa de servicios (`https`) |
| `SOLOBRAND_APP_TOKEN` | servicios | El token de la app (secreto); sólo viaja a los servicios, como `Authorization: Bearer` |

Los **eventos** (`events.emit`, `events.sale.*`, el outbox y su cron) sólo piden las dos de
eventos; los **servicios** (`services.call`, el correo) sólo las dos de servicios. Una app que sólo
es fuente de eventos del CRM manda sus eventos sin las de servicios.

Si a una parte le falta algo, o algo está mal, sólo esa parte se degrada. Los eventos se guardan
en el outbox (el cron manda los de las últimas 72 horas cuando la parte esté completa) o se descartan con un aviso; los
servicios y el correo responden `platform.env_missing`, que nombra **las que faltan** de su
parte (nunca sus valores). Una URL que no es `https`, que lleva usuario, contraseña, query o
fragmento, o una clave corta, da `platform.env_invalid`. `createPlatformClient(env, ctx,
options?)` rechaza al momento una variable puesta pero mal (y lanza si no hay ninguna de las dos partes); `platformProvider({ strict:
true })` exige las cuatro al arrancar.

### Los eventos que no salieron a la primera

Un evento que SoloBrand no tomó queda en el outbox de la app y el cron lo reintenta cada 5 minutos. Se envían los de las
últimas **72 horas**: uno más viejo podría disparar mensajes del CRM por algo que ya pasó, o traer de vuelta a alguien que
pidió que lo borraran. Ése no se manda: se borran su contacto y sus datos, quedan su tipo, su id y sus fechas con
`last_error = 'expired'`, y los dueños de la app reciben un correo que dice cuántos fueron.

El mismo plazo vale para lo que SoloBrand rechazó y para una app que aún no está ligada al CRM: no se envía ni se avisa por
correo, pero sus datos tampoco se quedan. Con `null` se quedarían para siempre, y `sb verify` lo avisa.

```ts
platformProvider({
  outbox: (a) => databaseOutbox(a.make(dbTokens.database)),
  outboxMaxAgeDays: 7,                        // en días; por omisión 3; null, sin límite
  owners: async (app) => ownerEmails(app),    // por omisión, los correos de APP_MANAGERS
}),
```

Tu app también se entera por `app.events.on('platform.events_expired', ({ count, oldest, days }) => …)`.

### Emitir un evento

El cliente se resuelve del contenedor con `platformToken`:

```ts
import { platformToken } from '@solobrand/platform';
import type { HttpContext } from '@solobrand/http';

export async function notifyBooking(ctx: HttpContext, booking: { id: number; email: string; party_size: number }) {
  await ctx.container.make(platformToken).events.emit({
    type: 'booking.created',
    contact: { email: booking.email },
    data: { bookingId: booking.id, party_size: booking.party_size },
  });
}
```

| Campo | Obligatorio | Qué es |
|---|---|---|
| `type` | sí | El nombre del evento, declarado en la fuente de eventos de tu app: minúsculas, números, `_` y `-`, en segmentos separados por puntos (`booking.created`, `crm.sale.paid`) |
| `data` | sí | Los datos del evento |
| `contact` | no | `email`, `phone` y/o `name` del contacto al que pertenece |
| `id` | no | Clave de idempotencia: **el mismo id dos veces cuenta una sola vez**. Si no lo das, se genera un ULID |
| `occurredAt` | no | Cuándo pasó (ISO 8601); por defecto, ahora |

### Ventas

Para las ventas hay ayudas que emiten `crm.sale.paid`, `crm.sale.refunded` y `crm.sale.failed`.
El importe va en la unidad menor (centavos) y la moneda es un código ISO 4217:

```ts
import { platformToken, saleEvents } from '@solobrand/platform';

const platform = ctx.container.make(platformToken);
await saleEvents(platform).paid({
  amount_minor: 1999,
  currency: 'MXN',
  sale_id: 's_1',
  contact: { email: 'customer@example.com' },
});
```

Un `amount_minor` que no es entero o es negativo, o una moneda que no es ISO 4217, se registra
en el log (`platform.event_invalid`) y no se envía. Ver [Dinero](./database/money).

### Garantías

- **«Dispara y conserva»**: `emit()` resuelve en seguida y **nunca lanza**; la entrega corre en
  `waitUntil`. Un fallo se registra en el log y nunca llega al usuario.
- **Reintentos**: hasta 3, ante un 5xx, un 429 o un error de red, con espera de 250 ms, 500 ms y
  1 s (opciones `retries` y `backoffMs`). Otro 4xx no se reintenta, y las redirecciones no se siguen.
- **Idempotencia**: el `id` y el cuerpo son **los mismos** en cada reintento (cabecera
  `Idempotency-Key`), así que un reintento no duplica nada en el CRM.
- **Firma**: cada envío lleva
  `X-SoloBrand-Signature: t=<segundos unix>,v1=<HMAC-SHA256 de "t.cuerpo" con SOLOBRAND_EVENTS_KEY>`.
  Quien recibe verifica el cuerpo crudo con `verifyEventSignature()` (en tiempo constante, rechaza
  un `t` a más de 300 s) y descarta ids repetidos.
- **Sin secretos ni datos personales en el log**: los avisos (`platform.event_retry`,
  `platform.event_failed`) sólo llevan `type`, `id`, el intento y el estado. Antes de enviar,
  `data` y `contact` se copian sin las claves con nombre de secreto (`password*`, `*token`,
  `*secret*`, `api_key`, `authorization`, `cookie`, `*_hash`, `cvv`, `card_number`…).
- Un `type`, `id` u `occurredAt` inválido se registra (`platform.event_invalid`) y no se envía.

### Eventos desde app.json

No hace falta escribir `emit` a mano para lo más común. En `app.json`, cada modelo puede
declarar qué evento del CRM dispara cada acción:

```json
{
  "models": {
    "Booking": {
      "fields": { "customer_email": "email", "starts_at": "datetime" },
      "actions": ["index", "show", "store", "update", "destroy"],
      "events": { "store": "booking.created", "update": "booking.updated" }
    }
  }
}
```

Reglas que comprueba el generador:

- Los nombres van en minúsculas, separados por puntos, con al menos un punto: `booking.created`
  (como máximo 128 caracteres; letras, números y `_`).
- La acción debe estar declarada en `actions`.

`sb generate` escribe en el FormRequest de esa acción, **después del éxito**, una llamada a la
ayuda `emit(ctx, 'booking.created', result)` de `app/http/support.ts`. Esa ayuda:

- envía el resultado de la acción como `data` (en `destroy`, sólo `{ id }`);
- si no hay un `PlatformClient` registrado en el contenedor (no registraste
  `platformProvider()`), deja un aviso en el log (`platform client not bound; event dropped`) y sigue;
- si el envío lanza, lo registra (`event emit failed`) y **nunca** falla la petición.

Más en [El generador y app.json](./generator).

## Medición <Badge type="warning" text="en construcción" />

La medición (visitas, conversiones) es parte del puente con SoloBrand, pero `@solobrand/platform`
todavía no expone una API de medición: hoy sólo están `events`, `services` y `mail`. Mientras tanto, mide con eventos del CRM: un `type` por
cosa que quieras contar (`crm.lead.created`, `booking.created`) y su `id` para no contar dos veces.
