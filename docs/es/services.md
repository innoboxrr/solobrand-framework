---
title: Servicios de SoloBrand
---

# Servicios de SoloBrand <Badge type="warning" text="en construcción" />

::: warning En construcción
`@solobrand/platform` es por ahora un contrato congelado: `createPlatformClient()` lanza
`notImplemented('F8 platform')`. Las firmas de esta página son las definitivas; la
implementación (frente F8) está en curso.
:::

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
    call<O = unknown>(service: string, input: Readonly<Record<string, unknown>>): Promise<Result<O>>;
  };
  readonly mail: {
    send(message: { to: string; subject: string; text: string; html?: string }): Promise<Result<void>>;
  };
}

export const platformToken: Token<PlatformClient>;

export function createPlatformClient(env: Readonly<Record<string, unknown>>, ctx: ExecutionContext): PlatformClient;
```

| Parte | Para qué |
|---|---|
| `events.emit()` | Enviar eventos al CRM. Ver [Eventos y el CRM](./events-crm) |
| `services.call()` | Pedir un servicio de SoloBrand por nombre (IA, imágenes…) |
| `mail.send()` | Mandar un correo desde tu app |

`createPlatformClient(env, ctx)` lee el secreto `SOLOBRAND_APP_TOKEN` del `env` del Worker y usa
el `ExecutionContext` para encolar trabajo con `waitUntil`.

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

`@solobrand/platform` es quien implementará ese puerto con los servicios de SoloBrand. Hasta
entonces, `@solobrand/auth` trae `memoryMailer()` para pruebas y desarrollo, y un mailer por
defecto que no envía nada y no registra ni destinatario ni contenido. Ver
[Verificación de correo](./auth/verification) y [Recuperar contraseña](./auth/password-reset).

## Llamar a un servicio

Resuelve el cliente del contenedor de la petición y llama al servicio por su nombre. Lo que
vuelve es un `Result`: los errores son valores, no excepciones (ver
[Respuestas y errores](./responses)).

```ts
import { platformToken } from '@solobrand/platform';
import type { HttpContext } from '@solobrand/http';

interface Resumen {
  readonly text: string;
}

export async function resumir(ctx: HttpContext, texto: string): Promise<string | null> {
  const platform = ctx.container.make(platformToken);
  const result = await platform.services.call<Resumen>('ai.summarize', { text: texto });

  if (!result.ok) {
    ctx.app.logger.warn('resumen no disponible', { code: result.error.code });
    return null;
  }
  return result.value.text;
}
```

::: info Nombres de servicio
El catálogo de servicios (sus nombres, entradas y salidas) lo publica SoloBrand y todavía no
está fijado en el framework. `'ai.summarize'` es sólo un ejemplo de forma.
:::

### Mandar un correo

```ts
const sent = await ctx.container.make(platformToken).mail.send({
  to: 'cliente@example.com',
  subject: ctx.app.i18n.t('mail.reserva.subject'),
  text: ctx.app.i18n.t('mail.reserva.text', { fecha: '2026-12-01' }),
});

if (!sent.ok) {
  // p. ej. 'unavailable' o 'rate_limited': decide si reintentar o avisar
}
```

Los textos del correo son claves de traducción en `lang/es.json` y `lang/en.json`, como
cualquier texto que lee una persona.

### Dónde poner tu código

Las integraciones que escribes tú (un cliente de otro servicio, una ayuda que envuelve
`services.call`) van en `app/services/`. Nada de esa carpeta se genera, y los huecos pueden
importarlo. Si es un servicio que usan varias partes de la app, regístralo como singleton en tu
`AppServiceProvider` (ver [Contenedor y proveedores](./container)).

## Probar con dobles

En una prueba no quieres llamar a SoloBrand ni gastar créditos. Como todo se pide al
contenedor con `platformToken`, basta con registrar un doble que cumpla `PlatformClient`:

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
expect(fake.events).toContainEqual(expect.objectContaining({ type: 'reserva.creada' }));
```

Ver [Pruebas](./testing) para montar la app y el cliente HTTP de prueba.
