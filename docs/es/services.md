---
title: Servicios de SoloBrand
---

# Servicios de SoloBrand

Una app de SoloBrand **nunca guarda la clave de un proveedor**. No hay `OPENAI_API_KEY`, ni
`SMTP_PASSWORD`, ni cuenta de un servicio de imágenes en tus secretos. El correo, la IA, las
imágenes y la medición se le piden a SoloBrand con el token de la propia app, y SoloBrand
cobra créditos al dueño de la app por lo que usa.

## Qué ofrece SoloBrand

El puente es un único cliente, `PlatformClient`, que se registra en el contenedor bajo
`platformToken`:

```ts
import type { Result, Token } from '@solobrand/core';

export interface PlatformClient {
  readonly events: {
    emit(event: Omit<PlatformEvent, 'id' | 'occurredAt'> & Partial<Pick<PlatformEvent, 'id' | 'occurredAt'>>): Promise<void>;
  };
  readonly services: {
    call<O = unknown>(service: string, input: Readonly<Record<string, unknown>>, options?: { idempotencyKey?: string }): Promise<Result<O>>;
    wait<O = unknown>(operationId: string, options?: { timeoutMs?: number; intervalMs?: number }): Promise<Result<O>>;
  };
  readonly mail: {
    send(message: { to: string; subject: string; text: string; html?: string }): Promise<Result<void>>;
  };
}

export const platformToken: Token<PlatformClient>;

export function createPlatformClient(
  env: Readonly<Record<string, unknown>>,
  ctx: ExecutionContext,
  options?: PlatformClientOptions, // fetch, retries, backoffMs, timeoutMs, maxResponseBytes…
): SoloBrandPlatformClient; // un PlatformClient con además events.sale.paid / refunded / failed
```

| Parte | Para qué |
|---|---|
| `events.emit()` | Enviar eventos al CRM. Ver [Eventos y el CRM](./events-crm) |
| `services.call()` | Pedir un servicio de SoloBrand por nombre (IA, imágenes…) |
| `services.wait()` | Esperar una operación que quedó `pending` (sondea `operations.get`, gratis) |
| `mail.send()` | Mandar un correo desde tu app |

Lo normal es registrar `platformProvider()` en `bootstrap/app.ts`, que enlaza `platformToken`. Los
servicios sólo piden `SOLOBRAND_SERVICES_URL` y `SOLOBRAND_APP_TOKEN`; si falta alguna,
`services.call` y el correo responden `platform.env_missing` con su nombre, y los eventos del CRM
siguen saliendo (piden sólo `SOLOBRAND_EVENTS_URL` y `SOLOBRAND_EVENTS_KEY`). Cómo se activa, en
[Eventos y el CRM](./events-crm#activar-el-puente).

### Servicios lentos: idempotencia y `wait()`

Una petición a SoloBrand se corta a los 10 s, pero hay servicios que tardan más (una imagen, una
respuesta larga). Cada llamada es una **operación** en SoloBrand y su resultado se guarda, así que lo
que se pagó nunca se pierde:

- Manda `idempotencyKey`: la misma clave dos veces es UNA operación (una reserva, un cobro). Una
  llamada cortada por el tiempo se repite tal cual con la misma clave.
- Un servicio que no termina a tiempo contesta `{ status: 'pending', operation_id }`. Léelo después
  con `services.wait(operation_id)`, que sondea `operations.get` (gratis) hasta que termine, falle o
  pase `timeoutMs` (20 s por omisión); entonces responde `platform.pending` y lo intentas más tarde.

```ts
const key = `cover-${post.id}`;
const start = await platform.services.call<{ status: string; operation_id: string }>('ai.image', { prompt }, { idempotencyKey: key });
if (!start.ok) throw new AppError(start.error.code, start.error.messageKey);
const done = start.value.status === 'pending' ? await platform.services.wait(start.value.operation_id) : start;
```

### Quién llama: `X-SoloBrand-Caller`

`services.call(service, input, { caller })` manda la cabecera `X-SoloBrand-Caller` (minúsculas,
dígitos y `:._-`, hasta 140). Los plugins la ponen solos (`plugin:<id>`, ver
[Plugins](./plugins#servicios-de-solobrand-en-un-plugin)); SoloBrand la lee para atribuir el gasto
dentro de la app. No cambia qué se autoriza ni quién paga: eso lo deciden el token de la app y los
créditos del workspace.

### El token de la app

`SOLOBRAND_APP_TOKEN` es un **secreto**, como `APP_KEY`: en local va en `.dev.vars` (que nunca
se commitea) y en producción es un secreto del Worker. Nunca lo escribas en
`wrangler.jsonc` ni en el código. Ver [Configuración](./configuration) y
[Desplegar en SoloBrand](./deployment).

### El correo de la autenticación

`@solobrand/auth` no manda correos por sí mismo: habla con un **puerto** `Mailer` cuya firma es
la misma que `mail.send()`:

```ts
export interface Mailer {
  send(message: { to: string; subject: string; text: string; html?: string }): Promise<Result<void>>;
}
```

`platformMailer(client)` implementa ese puerto con el servicio de correo de SoloBrand. Enlázalo
en tu `AppServiceProvider` para que los correos de verificación y de recuperación salgan de verdad:

```ts
import { authTokens } from '@solobrand/auth';
import { platformMailer, platformToken } from '@solobrand/platform';

register(app: Application): void {
  app.singleton(authTokens.mailer, (c) => platformMailer(c.make(platformToken)));
}
```

Sin eso, `@solobrand/auth` usa un mailer por defecto que no envía nada y no registra ni
destinatario ni contenido; para pruebas y desarrollo trae `memoryMailer()`. Ver
[Verificación de correo](./auth/verification) y [Recuperar contraseña](./auth/password-reset).

## Llamar a un servicio

Resuelve el cliente del contenedor de la petición y llama al servicio por su nombre. Lo que
vuelve es un `Result`: los errores son valores, no excepciones (ver
[Respuestas y errores](./responses)).

```ts
import { platformToken } from '@solobrand/platform';
import type { HttpContext } from '@solobrand/http';

interface Summary {
  readonly text: string;
}

export async function summarize(ctx: HttpContext, text: string): Promise<string | null> {
  const platform = ctx.container.make(platformToken);
  const result = await platform.services.call<Summary>('ai.summarize', { text: text });

  if (!result.ok) {
    ctx.app.logger.warn('resumen no disponible', { code: result.error.code });
    return null;
  }
  return result.value.text;
}
```

`services.call(name, input)` hace `POST ${SOLOBRAND_SERVICES_URL}/${name}` con
`Authorization: Bearer ${SOLOBRAND_APP_TOKEN}`, sin seguir redirecciones, con 10 s de tiempo
límite y leyendo como mucho 1 MiB de respuesta. El nombre usa el mismo patrón que los tipos de
evento (sin `/`, `..`, `@`, `:`, `%` ni espacios); uno inválido no llega a hacer la petición.

::: info Nombres de servicio
El catálogo de servicios (sus nombres, entradas y salidas) lo publica SoloBrand y todavía no
está fijado en el framework. `'ai.summarize'` es sólo un ejemplo de forma.
:::

### Los errores

Lo que SoloBrand responde se traduce a un `AppError` estable, que puedes mostrar con su clave:

| SoloBrand responde | `code` / `messageKey` |
|---|---|
| HTTP 402, o `reason: no_credits` | `unavailable` / `platform.no_credits` |
| HTTP 429, o `reason: rate_limited` | `rate_limited` / `platform.rate_limited` |
| HTTP 400/422, o `reason: invalid_input` | `validation_failed` / `platform.invalid_input` (con `errors` si vienen bien formados) |
| HTTP 403, o `reason: forbidden` | `forbidden` / `platform.forbidden` |
| HTTP 401 | `internal` / `platform.unauthorized` (el token de la app está mal: no es culpa del usuario) |
| HTTP 404, o `reason: not_found` | `internal` / `platform.service_not_found` |
| 5xx, error de red, tiempo agotado | `unavailable` / `platform.unavailable` |
| 3xx, 2xx que no es JSON, respuesta demasiado grande | `unavailable` / `platform.bad_response` |
| `{ ok: false }` con otra razón | `unavailable` / `platform.service_failed` (la razón no se repite) |
| Nombre de servicio inválido | `internal` / `platform.service_invalid` (sin petición) |

### Mandar un correo

```ts
const sent = await ctx.container.make(platformToken).mail.send({
  to: 'customer@example.com',
  subject: ctx.app.i18n.t('mail.booking.subject'),
  text: ctx.app.i18n.t('mail.booking.text', { date: '2026-12-01' }),
});

if (!sent.ok) {
  // p. ej. 'unavailable' o 'rate_limited': decide si reintentar o avisar
}
```

`mail.send` usa el servicio `mail.send` de SoloBrand. Una dirección inválida o un salto de línea
en `to` o en `subject` devuelve `validation_failed` / `platform.mail_invalid` sin llamar a SoloBrand.

Los textos del correo son claves de traducción en `lang/es.json` y `lang/en.json`, como
cualquier texto que lee una persona.

### Dónde poner tu código

Las integraciones que escribes tú (un cliente de otro servicio, una ayuda que envuelve
`services.call`) van en `app/services/`. Nada de esa carpeta se genera, y los huecos pueden
importarlo. Si es un servicio que usan varias partes de la app, regístralo como singleton en tu
`AppServiceProvider` (ver [Contenedor y proveedores](./container)).

### Autopost: `socialService` (P24-262, desde 0.1.66)

Publicar en las redes sociales del dueño, con `social.post` y `social.compose` y el token de la app. Sólo en el servidor (el token nunca llega al navegador): la app expone sus propias rutas a su panel.

```ts
import { socialService } from '@solobrand/platform';
const social = socialService(ctx.container.make(platformToken));
const targets = await social.targets();   // [{ account_id, platform, name, placements }]
const formats = await social.formats();   // por red: caption_max, max_images, placements…
const text = await social.compose({ about: { title, price }, platforms: ['instagram'], locale: 'es' }); // medido, puede estar apagado (503)
const sent = await social.post({ targets: [{ account_id: 7, placement: 'feed' }], caption, hashtags, media, when: 'draft', ref: `listing-${id}` });
```

- Cada respuesta se revisa; una publicación o un pedido de texto fuera de los límites del contrato (1–20 cuentas, texto ≤ 5000, ≤ 30 hashtags sin `#`, ≤ 10 medios https, `scheduled_at` con `schedule`, `ref` `[A-Za-z0-9:._-]{1,100}`) se rechaza con `validation_failed` y `errors` por campo antes de enviar nada.
- `when` es `draft` por omisión. El mismo `ref` dos veces no publica dos veces.
- `error.params.detail` dice qué caso es un rechazo: `no_social_accounts` (409: «conecta tus redes en Publicación de SoloBrand»), `direct_posting_off` (403 con `when: 'now'`), `service_not_linked`, `not_publishable` (422, con los mensajes por campo de SoloBrand, ya redactados para la persona; no se crea nada).

## Probar con dobles

En una prueba no quieres llamar a SoloBrand ni gastar créditos. `@solobrand/platform` no trae un
doble propio, pero como todo se pide al contenedor con `platformToken`, basta con registrar uno
que cumpla `PlatformClient`:

```ts
import { ok, type Result } from '@solobrand/core';
import type { PlatformClient, PlatformEvent } from '@solobrand/platform';

export function fakePlatform() {
  const events: Array<Partial<PlatformEvent>> = [];
  const mails: Array<{ to: string; subject: string }> = [];

  const client: PlatformClient = {
    events: {
      async emit(event) {
        events.push(event);
      },
    },
    services: {
      async call<O>(_service: string, _input: Readonly<Record<string, unknown>>): Promise<Result<O>> {
        return ok({ text: 'resumen de prueba' } as O);
      },
    },
    mail: {
      async send(message) {
        mails.push({ to: message.to, subject: message.subject });
        return ok(undefined);
      },
    },
  };

  return { client, events, mails };
}
```

Regístralo en la app de prueba con `app.instance(platformToken, fake.client)` y comprueba
después qué se emitió o se envió:

```ts
expect(fake.events).toContainEqual(expect.objectContaining({ type: 'booking.created' }));
```

Para probar el cliente real sin red, `createPlatformClient(env, ctx, options)` acepta su propio
`fetch` (y `sleep`, para no esperar entre reintentos):

```ts
const calls: Request[] = [];
const client = createPlatformClient(env, ctx, {
  fetch: async (input, init) => {
    calls.push(new Request(input, init));
    return Response.json({ ok: true, value: { text: 'hola' } });
  },
  sleep: async () => {},
});
```

Ver [Pruebas](./testing) para montar la app y el cliente HTTP de prueba.
