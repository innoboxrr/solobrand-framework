---
title: Contenedor y proveedores
outline: deep
---

# Contenedor y proveedores

El contenedor de servicios es donde la app guarda **cómo construir** cada cosa: la base de
datos, el gate, tu servicio de facturas. Los proveedores de servicios son donde se le enseña.
Es el mismo modelo de Laravel, con una diferencia de TypeScript: en lugar de nombres de clase
como clave, usas **tokens tipados**.

## Bindings

Un binding asocia un token con una fábrica. Hay tres formas:

```ts
import { token, type Application } from '@solobrand/core';

interface Mailer {
  send(to: string): Promise<void>;
}

const mailer = token<Mailer>('mail.mailer');

function registrar(app: Application) {
  // Una instancia nueva en cada make().
  app.bind(mailer, (c) => new SmtpMailer(c.make(tokens.config).get('mail.from')));

  // Una sola instancia por contenedor.
  app.singleton(mailer, (c) => new SmtpMailer(c.make(tokens.config).get('mail.from')));

  // Un valor ya construido.
  app.instance(mailer, fakeMailer);
}
```

| Método | Laravel | Qué hace |
|---|---|---|
| `bind(token, factory)` | `$this->app->bind()` | Llama a la fábrica en cada `make()` |
| `singleton(token, factory)` | `$this->app->singleton()` | Una instancia por contenedor |
| `instance(token, value)` | `$this->app->instance()` | Registra un valor ya construido |

La fábrica recibe el contenedor (`Factory<T> = (container: Container) => T`), así que puede
resolver sus propias dependencias.

## Resolver

```ts
const m = app.make(mailer);   // tipo Mailer, sin casts
if (app.has(mailer)) {
  // ...
}
```

`make()` de un token sin binding lanza `AppError('internal')` con la clave
`errors.container.unbound`, que nombra el token. Una dependencia circular lanza
`errors.container.circular` con el camino completo. En los dos casos falla fuerte y al
principio, no con un `undefined` más adelante.

### El contenedor de la petición

`scope()` crea un contenedor hijo: ve los bindings del padre, pero **sus singletons son
suyos**. El kernel abre uno por petición (`ctx.container`), así que un singleton registrado en
él muere con la petición.

```ts
const request = app.scope();
request.instance(httpTokens.context, ctx);
```

Las reglas, para que nada se filtre entre peticiones:

- Un singleton del **padre** se comparte con todos los hijos y se construye con el padre:
  nunca ve datos de una petición.
- Un singleton registrado en el **hijo** es por hijo.
- Un `bind` del padre resuelto desde un hijo recibe al hijo, así que puede usar lo de la petición.

## Tokens

Un token es un `symbol` con su tipo pegado: `Token<T>`. Lo creas con `token<T>('nombre')`; el
nombre sólo sirve para los mensajes de error.

```ts
import { token, type Token } from '@solobrand/core';

export const invoiceNumbers: Token<InvoiceNumbers> = token<InvoiceNumbers>('app.invoiceNumbers');
```

Los paquetes del framework exportan los suyos:

| Token | Paquete | Qué resuelve |
|---|---|---|
| `tokens.app`, `tokens.config`, `tokens.events`, `tokens.i18n`, `tokens.clock`, `tokens.logger` | `@solobrand/core` | La aplicación y sus servicios base |
| `httpTokens.context`, `httpTokens.router` | `@solobrand/http` | El `HttpContext` y el router (en el contenedor de la petición) |
| `dbTokens.database` | `@solobrand/db` | La base de datos D1 |
| `authTokens.gate`, … | `@solobrand/auth` | El gate y las piezas de auth |
| `storageToken` | `@solobrand/storage` | Los archivos en R2 |
| `platformToken` | `@solobrand/platform` | El cliente de SoloBrand |

`Application` también expone los servicios base como propiedades: `app.config`, `app.env`,
`app.events`, `app.i18n`, `app.clock` y `app.logger`.

## Proveedores de servicios

Un proveedor es un objeto con un `name`, un `register()` y, si lo necesita, un `boot()`:

```ts
export interface ServiceProvider {
  readonly name: string;
  register(app: Application): void | Promise<void>;
  boot?(app: Application): void | Promise<void>;
}
```

La app trae tres en `app/providers/`, y `bootstrap/app.ts` los lista en orden:

```ts
import { authProvider } from '@solobrand/auth';
import { createApplication, type Application, type ServiceProvider } from '@solobrand/core';

export function providers(): ServiceProvider[] {
  return [
    new DatabaseServiceProvider(), // DB y FILES
    authProvider(),                // lee config/auth.ts
    new AuthServiceProvider(),     // registra las políticas
    new AppServiceProvider(),      // el tuyo
  ];
}

export function createApp(env: Readonly<Record<string, unknown>>): Application {
  return createApplication({ env, sections: configSections, messages, locale: 'es', providers: providers() });
}
```

`createApplication()` acepta `env`, `providers`, `config` (valores crudos), `locale`,
`sections` (secciones de configuración), `messages` (traducciones por idioma), `clock` y
`logger`.

`AppServiceProvider` es tuyo; el generador nunca lo toca:

```ts
import type { Application, ServiceProvider } from '@solobrand/core';
import { dbTokens } from '@solobrand/db';

export class AppServiceProvider implements ServiceProvider {
  readonly name = 'app';

  register(app: Application): void {
    app.singleton(invoiceNumbers, (c) => new InvoiceNumbers(c.make(dbTokens.database)));
  }

  boot(app: Application): void {
    app.events.on('auth.registered', async ({ userId }: { userId: number }) => {
      // ...
    });
  }
}
```

Para crear uno nuevo: `npx sb make:provider Billing` <Badge type="warning" text="en construcción" />
y añádelo a la lista de `bootstrap/app.ts`.

## Registrar y arrancar

Igual que en Laravel:

- **`register()` sólo registra.** No resuelvas nada de otros proveedores aquí: puede que todavía
  no estén.
- **`boot()` puede usar todo** lo que los demás registraron.

`app.boot()` corre `register()` de **todos** los proveedores, después valida la configuración,
después corre `boot()` de cada uno en orden. Más detalles:

- `boot()` es idempotente: llamarlo dos veces no hace nada la segunda; `app.booted` es `true`
  sólo al final.
- Registrar el mismo proveedor (o uno con el mismo `name`) dos veces no hace nada.
- Un `register()` puede registrar más proveedores.
- `app.register()` **después** del arranque lanza `invalid_state`: no se arranca a medias.
- Si un proveedor falla, se registra en el log (`app.boot_failed`) y el arranque queda fallido.

Un proveedor también puede aportar rutas, middleware y límites al kernel a través del
`KernelRegistry` de `@solobrand/http`. Así es como `authProvider()` monta `/auth`:

```ts
import { kernelRegistry } from '@solobrand/http';

const billing: ServiceProvider = {
  name: 'billing',
  register(app) {
    const k = kernelRegistry(app);
    k.routes((r) => r.group({ prefix: '/api/billing', middleware: ['auth'] }, billingRoutes));
    k.middleware('billing.active', requireActiveSubscription);
    k.middlewareFactory('plan', (plan) => requirePlan(plan));   // 'plan:pro'
    k.limiter('billing', { max: 10, perSeconds: 60 });
  },
};
```

Un proveedor **no** puede reemplazar el middleware ni las rutas de la app: un nombre con dos
dueños es un error de arranque, y los middleware globales que aporta van después de los de la
app. Ver [Ciclo de vida de una petición](./lifecycle).
