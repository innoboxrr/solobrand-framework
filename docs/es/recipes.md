---
title: Recetas
outline: deep
---

# Recetas

Soluciones cortas a tareas comunes, escritas contra la API pública. Cada receta enlaza a la
página que explica sus piezas a fondo.

## Un endpoint a mano con su FormRequest

Para una acción que no es CRUD (enviar una factura, archivar algo), escribe un `FormRequest`
y apúntale una ruta en `app/routes/api.ts`. `authorize` es **falso** por defecto: una petición
que lo olvida queda cerrada, no abierta.

```ts
// app/http/requests/SendInvoiceRequest.ts
import { AppError } from '@solobrand/core';
import { dbTokens } from '@solobrand/db';
import { FormRequest, type HttpContext } from '@solobrand/http';
import { Invoice } from '../../models/Invoice.js';

export class SendInvoiceRequest extends FormRequest<{ sent: true }> {
  rules() {
    return { email: 'required|email' };
  }

  authorize(ctx: HttpContext) {
    return ctx.user !== null;
  }

  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>) {
    const db = ctx.container.make(dbTokens.database);
    const invoice = await Invoice.query(db)
      .ownedBy('user_id', ctx.user!.id)
      .where('id', Number(ctx.params.id))
      .first();
    if (!invoice) throw new AppError('not_found');
    // …enviar a input.email…
    return { sent: true as const };
  }
}
```

```ts
// app/routes/api.ts
router.group({ prefix: '/api', middleware: ['auth'] }, (r) => {
  r.post('/invoices/:id/send', SendInvoiceRequest).name('invoices.send');
});
```

`handle` devuelve datos (la respuesta los envuelve en `{ data }`) o un `Response`. Más en
[FormRequests y validación](./validation) y [Rutas](./routing).

## Responder con un error de negocio

Lanza un `AppError` con un código estable; el kernel lo convierte en la respuesta con su
estado HTTP y su clave de mensaje.

```ts
import { AppError } from '@solobrand/core';

if (booking.status === 'cancelled') {
  throw new AppError('conflict', 'bookings.already_cancelled');
}
```

```json
// lang/es.json
{ "bookings.already_cancelled": "La reserva ya estaba cancelada." }
```

Códigos y estados en [Respuestas y errores](./responses).

## Un servicio propio en el contenedor

Crea un token tipado, regístralo en `AppServiceProvider` y resuélvelo donde lo necesites.

```ts
// app/services/invoiceNumbers.ts
import { token } from '@solobrand/core';
import type { Database } from '@solobrand/db';

export class InvoiceNumbers {
  constructor(private readonly db: Database) {}
  async next(): Promise<string> {
    const row = await this.db.first<{ n: number }>('SELECT COUNT(*) AS n FROM invoices');
    return `F-${String((row?.n ?? 0) + 1).padStart(6, '0')}`;
  }
}

export const invoiceNumbers = token<InvoiceNumbers>('app.invoiceNumbers');
```

```ts
// app/providers/AppServiceProvider.ts
register(app: Application): void {
  app.singleton(invoiceNumbers, (c) => new InvoiceNumbers(c.make(dbTokens.database)));
}
```

```ts
// en un FormRequest
const numbers = ctx.container.make(invoiceNumbers);
```

Más en [Contenedor y proveedores](./container).

## Reaccionar a un registro

Escucha el evento en `boot()`: ahí ya está todo registrado.

```ts
// app/providers/AppServiceProvider.ts
boot(app: Application): void {
  app.events.on<{ userId: number }>('auth.registered', async ({ userId }) => {
    app.logger.info('user registered', { userId });
  });
}
```

Un listener que lanza se reporta y los demás siguen corriendo. Más en
[Eventos y el CRM](./events-crm).

## Buscar sólo en lo del usuario

Combina el filtro del dueño con una búsqueda en varias columnas sin que el `orWhere` se
escape del dueño:

```ts
const term = `%${String(ctx.query.get('q') ?? '')}%`;
const page = await Booking.query(db)
  .ownedBy('user_id', ctx.user!.id)
  .where((q) => q.where('customer_name', 'like', term).orWhere('customer_email', 'like', term))
  .paginate(Number(ctx.query.get('page') ?? 1));
```

Por qué así en [Trampas conocidas](./pitfalls#orwhere-se-une-a-la-condicion-anterior) y en
[Consultas](./database/queries).

## Varias escrituras, todo o nada

En D1 la transacción es el *batch*: o se aplican todas las sentencias, o ninguna.

```ts
await db.batch([
  { sql: 'UPDATE accounts SET balance_cents = balance_cents - ? WHERE id = ?', params: [500, from] },
  { sql: 'UPDATE accounts SET balance_cents = balance_cents + ? WHERE id = ?', params: [500, to] },
]);
```

Importes siempre en centavos: ver [Dinero](./database/money).

## Limitar una ruta

Declara un limitador con nombre en el kernel y aplícalo a la ruta con `throttle(...)`. Al
pasarse, la respuesta es `429 rate_limited`.

```ts
// app/kernel.ts
return createKernel({
  app,
  routes,
  middleware,
  global,
  limiters: { exports: { max: 5, perSeconds: 60 } }, // por usuario, si no por IP
});
```

```ts
r.post('/reports/export', ExportReportRequest).throttle('exports');
```

Más en [CSRF, CORS, cabeceras y límites](./security).

## Abrir la API a tu frontend en otro dominio

Por defecto la app es *same-origin* y no hay CORS. Para un frontend en otro origen, añádelo
entero en `config/cors.ts`:

```ts
// config/cors.ts — sólo orígenes exactos (sin patrones ni '*'); o la variable CORS_ORIGINS separada por comas
origins: ['https://app.example.com'],
credentials: true,
```

## Una API para otra máquina

Para un script o una integración, emite un token de API con sólo los alcances que necesita y
protege las rutas por alcance:

```ts
router.group({ prefix: '/api', middleware: ['auth:token', 'scope:bookings:read'] }, (r) => {
  r.get('/bookings', IndexBookingRequest);
});
```

El cliente lo envía en `Authorization: Bearer <token>`; con bearer no hace falta CSRF. Más en
[Tokens de API y alcances](./auth/tokens).
