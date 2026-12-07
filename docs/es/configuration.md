---
title: Configuración
outline: deep
---

# Configuración

La configuración de una app de SoloBrand vive en `config/`, un archivo por sección, como en
Laravel. La diferencia importante: **cada sección tiene un esquema y se valida una sola vez,
al arrancar**. Un valor malo detiene la app nombrando su ruta (`app.url`), nunca a la mitad
de una petición.

## Definir la configuración

Una sección es una clave, un esquema de [zod](https://zod.dev) y sus valores por defecto. Se
crea con `defineConfig(key, schema, defaults)`:

```ts
// config/mail.ts
import { defineConfig } from '@solobrand/core';
import { z } from 'zod';

const schema = z.object({
  from: z.string().email(),
  replyTo: z.string().email().nullable(),
});

export type MailConfig = z.output<typeof schema>;

export const mailConfig = defineConfig('mail', schema, (env) => ({
  from: typeof env['MAIL_FROM'] === 'string' ? env['MAIL_FROM'] : 'hola@example.com',
  replyTo: null,
}));
```

`defaults` puede ser un objeto o una función que recibe el `env` del Worker; así una sección
lee las variables sin tocar `process.env` (que en Workers no existe).

Luego añádela a la lista de `config/index.ts`, que `bootstrap/app.ts` pasa a
`createApplication({ sections })`:

```ts
import type { ConfigSection } from '@solobrand/core';

export const configSections: readonly ConfigSection[] = [appConfig, authConfig, corsConfig, databaseConfig, mailConfig];
```

Un proveedor también puede registrar las suyas con `registerConfig(app, ...sections)` en su
`register()`:

```ts
import { registerConfig, type ServiceProvider } from '@solobrand/core';

export const mailProvider: ServiceProvider = {
  name: 'mail',
  register(app) {
    registerConfig(app, mailConfig);
  },
};
```

### Las secciones de la plantilla

| Archivo | Sección | Laravel | Qué configura |
|---|---|---|---|
| `config/app.ts` | `app` | `config/app.php` | `name`, `title`, `url`, `locale` (`es`/`en`), `debug` |
| `config/auth.ts` | `auth` | `config/auth.php` | Sesiones, tokens y alcances, contraseñas, verificación, recuperación, *throttle* |
| `config/cors.ts` | `cors` | `config/cors.php` | `origins` exactos, `credentials`, `maxAge` |
| `config/database.ts` | `database` | `config/database.php` | Los nombres de los bindings: `binding` (D1, `DB`) y `files` (R2, `FILES`) |

Los valores por defecto de `config/auth.ts`:

```ts
export const authConfig = defineConfig('auth', schema, (env) => ({
  appUrl: typeof env['APP_URL'] === 'string' ? env['APP_URL'] : 'http://localhost:8787',
  session: { idleMinutes: 120, absoluteDays: 30, sameSite: 'Lax' as const },
  tokens: { scopes: [], defaultTtlDays: 90 },
  passwords: { minLength: 12, rejectCommon: true },
  verification: { required: false, ttlMinutes: 24 * 60 },
  reset: { ttlMinutes: 60 },
  throttle: { maxAttempts: 5, decaySeconds: 15 * 60 },
}));
```

::: tip Lo que dice app.json
Parte de `config/auth.ts` sale de `app.json` (`auth.api_tokens.scopes`, `auth.verify_email`).
Cámbialo en `app.json` y corre `npx sb generate` para que los dos sigan iguales.
:::

## Configuración validada

Al arrancar, la app junta los valores crudos (`createApplication({ config })`) **encima** de
los valores por defecto de cada sección, valida el resultado con su esquema y lo congela.

Si algo no pasa, el arranque falla con `AppError('internal')` y la clave
`errors.config.invalid`, con **cada** ruta mala en `errors`:

```text
errors.config.invalid?path=app.url&issue=https_required
```

Así es como la plantilla exige `https` en producción:

```ts
url: z
  .string()
  .url()
  .refine(
    (u) => u.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.replace(/\/$/, '')),
    { message: 'https_required' },
  ),
```

Y así exige que los orígenes de CORS sean exactos (nada de patrones ni `*`):

```ts
const origin = z
  .string()
  .url()
  .refine((o) => new URL(o).origin === o, { message: 'exact_origin' });
```

::: info Seguro con JSON ajeno
La mezcla descarta las claves `__proto__`, `constructor` y `prototype` en cualquier nivel y
sólo lee claves propias. Una sección cuya clave sea una de ellas se rechaza.
:::

## Entorno y secretos

Los valores salen del `env` del Worker:

| Dónde | Qué va ahí |
|---|---|
| `wrangler.jsonc` → `vars` | Variables locales: `APP_URL`, `APP_LOCALE`, `APP_DEBUG` |
| `.dev.vars` | Secretos locales: `APP_KEY`. **Nunca** se commitea |
| Ajustes de la app en SoloBrand | Variables y secretos en producción |

```jsonc
// wrangler.jsonc
"vars": {
  "APP_URL": "http://localhost:8787",
  "APP_LOCALE": "es",
  "APP_DEBUG": "true"
}
// Los secretos (APP_KEY, …) van en .dev.vars, nunca aquí.
```

Un secreto se lee igual que una variable, desde `env` (en una sección) o desde `app.env`:

```ts
const key = app.env['APP_KEY'];
if (typeof key !== 'string' || key.length < 32) {
  throw new AppError('internal', 'app.errors.app_key_missing');
}
```

::: warning Los secretos no van en la configuración
No copies secretos a una sección de configuración: la configuración se puede leer desde
cualquier parte de la app. Léelos de `app.env` justo donde los necesitas. El logger de
SoloBrand, además, censura por defecto las claves que parecen secretos (`password`, `token`,
`secret`, `authorization`, `cookie`, …) y no se puede desactivar.
:::

Ver la lista completa de variables en [Desplegar en SoloBrand](./deployment#entornos-y-secretos).

## Leer la configuración

```ts
import { tokens } from '@solobrand/core';

// Por ruta, con el tipo que digas:
const url = app.config.get<string>('app.url');

// La sección entera, ya tipada por su esquema:
const auth = app.config.section(authConfig);
auth.session.idleMinutes; // number

// ¿Existe?
if (app.config.has('mail.replyTo')) {
  // ...
}

// Desde el contenedor:
const config = app.make(tokens.config);
```

| Método | Devuelve |
|---|---|
| `get<T>(path)` | El valor en esa ruta. **Lanza** `errors.config.missing` si no existe: falla fuerte |
| `section(section)` | La sección validada, con el tipo `z.output` de su esquema |
| `has(path)` | `true` si la ruta existe |

Como `get()` lanza si la ruta falta, usa `has()` cuando un valor es opcional. Los valores
validados están congelados: no se pueden modificar en tiempo de ejecución.
