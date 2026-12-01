---
title: Respuestas y errores
outline: deep
---

# Respuestas y errores

Toda respuesta JSON de una app SoloBrand tiene la misma forma, la misma que usa la plataforma
SoloBrand: un **sobre** `{ data, message?, errors?, meta? }`. Los errores no se escriben a mano:
se devuelven o se lanzan como `AppError`, con un **código estable** y una **clave de
traducción**, y el kernel los convierte en la respuesta correcta en el idioma de quien pregunta.

## Respuestas

Desde una [FormRequest](./validation) casi nunca construyes un `Response`: devuelves datos y el
kernel los envuelve.

```ts
export class ShowInvoiceRequest extends FormRequest {
  override authorize(ctx: HttpContext) {
    return ctx.user !== null;
  }

  async handle(ctx: HttpContext) {
    const db = ctx.container.make(dbTokens.database);
    const invoice = await Invoice.query(db).where('id', Number(ctx.params.id)).firstOrFail();
    return invoice;                     // → 200 { "data": { …la factura… } }
  }
}
```

| Desde `handle` | Respuesta |
|---|---|
| Datos | `{ "data": … }` con `status` (200 por defecto, `201` si lo pones en la clase) |
| `undefined` | `{ "data": null }` |
| `status = 204` | `204` sin cuerpo |
| Un `Response` | Pasa tal cual: tú decides cabeceras, tipo y cuerpo |
| Un `AppError` lanzado | La respuesta de error (ver abajo) |

Un handler suelto (`(ctx) => …`) funciona igual, con estado 200.

### Cualquier otra respuesta

Devuelve un `Response` estándar de la plataforma web cuando necesitas otra cosa: un archivo,
una redirección, texto.

```ts
async handle(ctx: HttpContext) {
  const pdf = await renderInvoicePdf(ctx);
  return new Response(pdf, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="factura.pdf"',
    },
  });
}
```

```ts
return Response.redirect(new URL('/dashboard', ctx.url).toString(), 303);
```

Las [cabeceras de seguridad](./security#cabeceras-de-seguridad) se añaden igual a cualquier
respuesta, también a las tuyas.

## JSON

`respond(data, status?, extra?)` construye el sobre a mano. Úsalo en handlers sueltos o cuando
quieras añadir `message` o `meta`:

```ts
import { respond } from '@solobrand/http';

router.get('/api/health', () => respond({ status: 'ok' }));

return respond(invoices, 200, { meta: { exported: invoices.length } });
return respond(invoice, 201, { message: ctx.app.i18n.t('invoices.created') });
```

El sobre (`Envelope<T>`):

| Campo | Tipo | Cuándo |
|---|---|---|
| `data` | `T` | Siempre (`null` en errores) |
| `message` | `string` | Opcional; en errores, el mensaje traducido |
| `errors` | `Record<string, string[]>` | Errores por campo (validación) |
| `meta` | `Record<string, unknown>` | Opcional: paginación, totales… |

### Paginación

`paginate()` de la [base de datos](./database/queries) devuelve `{ data, meta }`
(`page`, `perPage`, `total`, `lastPage`). Devuélvelo desde `handle` y el cliente recibe
`{ "data": { "data": […], "meta": {…} } }`; si prefieres `meta` al nivel del sobre, usa
`respond`:

```ts
const page = await Invoice.query(db).orderBy('id', 'desc').paginate(Number(ctx.query.get('page') ?? 1), 20);
return respond(page.data, 200, { meta: page.meta });
```

## Result y AppError

SoloBrand trata los errores **como valores**. Una operación que puede fallar de forma esperada
devuelve un `Result<T>`:

```ts
import { ok, err, AppError, type Result } from '@solobrand/core';

async function cancelInvoice(invoice: Invoice): Promise<Result<Invoice>> {
  if (invoice.status === 'paid') {
    return err(new AppError('invalid_state', 'invoices.errors.already_paid'));
  }
  // …
  return ok(invoice);
}

const result = await cancelInvoice(invoice);
if (!result.ok) throw result.error;   // el kernel la convierte en 409
return result.value;
```

`Result<T, E = AppErrorShape>` es `{ ok: true, value }` o `{ ok: false, error }`. El validador,
por ejemplo, devuelve `Result<Validated>`: nunca lanza por un dato malo.

### `AppError`

```ts
new AppError(code, messageKey = `errors.${code}`, { params?, errors? })
```

| Propiedad | Qué es |
|---|---|
| `code` | Un [`ErrorCode`](#codigos-de-error) estable |
| `status` | El estado HTTP que corresponde al código |
| `messageKey` | Una **clave de traducción**, nunca una frase |
| `params` | Parámetros para la traducción (<code v-pre>{param}</code>) |
| `errors` | Campo → claves (validación) |

```ts
throw new AppError('not_found');                                   // errors.not_found
throw new AppError('forbidden', 'invoices.errors.not_yours');
throw new AppError('conflict', 'invoices.errors.number_taken', { params: { number: 'F-001' } });
```

::: tip Lanzar o devolver
Dentro de `handle`, **lanzar** un `AppError` es lo más corto: el kernel lo atrapa y responde.
En tus servicios y dominio, **devuelve** `Result` para que quien llama tenga que decidir qué
hacer con el fallo.
:::

### Claves, no frases

El texto que lee una persona nunca va en el código: pon la clave y su traducción en
`lang/es.json` y `lang/en.json`.

```json
{
  "invoices.errors.number_taken": "Ya existe una factura con el número {number}."
}
```

### Errores para desarrolladores

`internalError(messageKey, params, message, errors?)` crea un `AppError('internal')` cuyo
`message` es una línea legible en inglés para los logs, mientras la clave sigue siendo estable.
Nunca llega a la respuesta.

## Cómo se muestran los errores

El kernel convierte todo lo que se lanza en una respuesta:

- **Un `AppError`** → el sobre con `data: null`, `message` traducido y, si los hay, `errors`
  traducidos campo por campo:

  ```json
  {
    "data": null,
    "message": "Los datos enviados no son válidos.",
    "errors": { "email": ["Debe ser un correo electrónico válido."] }
  }
  ```

- **Cualquier otra cosa** (un `TypeError`, un fallo de D1…) → `500` con el mensaje de
  `errors.internal`. El error y su *stack* van al log (`app.logger`), **nunca** a la respuesta.

El idioma sale de `Accept-Language` (`es` o `en`); si no viene ninguno de los dos, el de la app.
Si un error trae cabeceras propias (un `RateLimitError` trae `Retry-After` y `X-RateLimit-*`),
se copian a la respuesta. Las cabeceras de seguridad se añaden también a los errores, porque el
middleware global envuelve todo.

::: info Si hasta el traductor falla
Si renderizar el error falla (por ejemplo, un traductor roto), la respuesta es un 500 fijo con
`message: "errors.internal"`. Nunca se filtra nada.
:::

## Códigos de error

Los códigos son **estables**: un cliente puede ramificar con ellos y nunca se renombran. `STATUS`
de `@solobrand/core` es el único mapa de código a estado.

| `code` | Estado | Clave por defecto | Cuándo |
|---|---|---|---|
| `validation_failed` | 422 | `errors.validation_failed` (el validador usa `validation.failed`) | Un FormRequest no valida |
| `unauthenticated` | 401 | `errors.unauthenticated` | Hace falta iniciar sesión o un token |
| `forbidden` | 403 | `errors.forbidden` | `authorize` o una política dicen que no |
| `not_found` | 404 | `errors.not_found` | No existe la ruta o el registro (`firstOrFail`) |
| `conflict` | 409 | `errors.conflict` | Choca con el estado actual (un duplicado) |
| `invalid_state` | 409 | `errors.invalid_state` | La operación no se puede hacer en este estado |
| `csrf_mismatch` | 419 | `errors.csrf_mismatch` | Falta el token CSRF o no coincide |
| `payload_too_large` | 413 | `errors.payload_too_large` | El cuerpo pasa del límite |
| `unsupported_media_type` | 415 | `errors.unsupported_media_type` | Un cuerpo en un tipo que el kernel no lee (`text/xml`, `text/plain`) |
| `rate_limited` | 429 | `errors.rate_limited` | Demasiadas peticiones (con `Retry-After`) |
| `unavailable` | 503 | `errors.unavailable` | Un servicio del que dependes no responde |
| `internal` | 500 | `errors.internal` | Un fallo del servidor; el detalle sólo en el log |

Los mensajes de todos los códigos vienen traducidos en `es` y `en` en `@solobrand/core`.
