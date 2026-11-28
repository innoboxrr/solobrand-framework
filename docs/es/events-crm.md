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

interface UsuarioRegistrado {
  readonly userId: number;
}

export function escuchar(app: Application): void {
  const dejarDeEscuchar = app.events.on<UsuarioRegistrado>('auth.registered', async ({ userId }, app) => {
    app.logger.info('nuevo usuario', { userId });
  });

  // `on()` devuelve la función para quitar el listener (llamarla dos veces no hace nada).
  // dejarDeEscuchar();
}

// En cualquier lugar con acceso a la app:
await app.events.emit('pedido.pagado', { pedidoId: 42 });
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

## Eventos del CRM <Badge type="warning" text="en construcción" />

`@solobrand/platform` todavía es un contrato congelado: `createPlatformClient()` lanza
`notImplemented('F8 platform')`. Lo que sigue describe el contrato que el frente F8 está implementando.

Tu app no guarda claves de ningún proveedor. Habla con SoloBrand con **su propio token** (el
secreto `SOLOBRAND_APP_TOKEN`), y SoloBrand cobra créditos por lo que pide. Para el CRM, tu app
es una fuente de eventos: `events.emit()` envía a SoloBrand un evento **firmado**.

```ts
export interface PlatformEvent {
  /** Declared in the app's event source, e.g. 'reserva.creada', 'crm.sale.paid'. */
  readonly type: string;
  /** Idempotency: the same id twice is counted once. */
  readonly id: string;
  readonly occurredAt: string;
  readonly contact?: { readonly email?: string; readonly phone?: string; readonly name?: string };
  readonly data: Readonly<Record<string, unknown>>;
}

export interface PlatformClient {
  readonly events: {
    /** Fire-and-keep: queued with waitUntil, retried; a failure is logged, never thrown at the user. */
    emit(event: Omit<PlatformEvent, 'id' | 'occurredAt'> & Partial<Pick<PlatformEvent, 'id' | 'occurredAt'>>): Promise<void>;
  };
  // services, mail: ver «Servicios de SoloBrand»
}

export const platformToken: Token<PlatformClient>;
export function createPlatformClient(env: Readonly<Record<string, unknown>>, ctx: ExecutionContext): PlatformClient;
```

### Emitir un evento

El cliente se resuelve del contenedor con `platformToken`:

```ts
import { platformToken } from '@solobrand/platform';
import type { HttpContext } from '@solobrand/http';

export async function marcarPagado(ctx: HttpContext, pedido: { id: number; total: number; email: string }) {
  await ctx.container.make(platformToken).events.emit({
    type: 'crm.sale.paid',
    id: `pedido-${pedido.id}`, // opcional: si no lo das, se genera
    contact: { email: pedido.email },
    data: { pedidoId: pedido.id, total: pedido.total },
  });
}
```

| Campo | Obligatorio | Qué es |
|---|---|---|
| `type` | sí | El nombre del evento, declarado en la fuente de eventos de tu app (`reserva.creada`, `crm.sale.paid`) |
| `data` | sí | Los datos del evento |
| `contact` | no | `email`, `phone` y/o `name` del contacto al que pertenece |
| `id` | no | Clave de idempotencia: **el mismo id dos veces cuenta una sola vez**. Dalo cuando un reintento tuyo pueda repetir el evento |
| `occurredAt` | no | Cuándo pasó (ISO 8601); por defecto, ahora |

### Garantías

- **«Dispara y conserva»**: el envío se encola con `waitUntil` y se reintenta; tu respuesta no lo espera.
- Un fallo **se registra en el log y nunca se lanza al usuario**: emitir un evento no puede
  romper una petición que ya tuvo éxito.
- Con `id` estable, los reintentos no duplican nada en el CRM.

### Eventos desde app.json

No hace falta escribir `emit` a mano para lo más común. En `app.json`, cada modelo puede
declarar qué evento del CRM dispara cada acción:

```json
{
  "models": {
    "Reserva": {
      "fields": { "cliente_email": "email", "inicia_en": "datetime" },
      "actions": ["index", "show", "store", "update", "destroy"],
      "events": { "store": "reserva.creada", "update": "reserva.actualizada" }
    }
  }
}
```

Reglas que comprueba el generador:

- Los nombres van en minúsculas, separados por puntos, con al menos un punto: `reserva.creada`
  (como máximo 128 caracteres; letras, números y `_`).
- La acción debe estar declarada en `actions`.

`sb generate` escribe en el FormRequest de esa acción, **después del éxito**, una llamada a la
ayuda `emit(ctx, 'reserva.creada', result)` de `app/http/support.ts`. Esa ayuda:

- envía el resultado de la acción como `data` (en `destroy`, sólo `{ id }`);
- si no hay un `PlatformClient` registrado en el contenedor, deja un aviso en el log
  (`platform client not bound; event dropped`) y sigue;
- si el envío lanza, lo registra (`event emit failed`) y **nunca** falla la petición.

Más en [El generador y app.json](./generator).

## Medición <Badge type="warning" text="en construcción" />

La medición (visitas, conversiones) es parte del puente con SoloBrand que implementa F8, pero
el contrato congelado de `@solobrand/platform` todavía no expone una API de medición: hoy sólo
están `events`, `services` y `mail`. Mientras tanto, mide con eventos del CRM: un `type` por
cosa que quieras contar (`crm.lead.created`, `reserva.creada`) y su `id` para no contar dos veces.
