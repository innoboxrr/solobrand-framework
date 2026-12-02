---
title: Pruebas
outline: deep
---

# Pruebas

SoloBrand está hecho para probarse. Cada app trae pruebas que pasan desde el primer día, y
`sb generate` escribe una prueba por modelo que cubre el camino feliz, la validación, los
invitados (`401`) y que **otro usuario recibe `404`**. Las pruebas corren contra el kernel
real, con una **D1 nueva por prueba** y las migraciones aplicadas.

Todo lo de esta página viene de `@solobrand/testing`.

## Ejecutar las pruebas

```bash
npm test
```

En la plantilla, `npm test` llama a `sb test` (<Badge type="warning" text="en construcción" />
el comando aún no está en la CLI); mientras tanto, `npx vitest run` hace lo mismo. Las
pruebas viven en `tests/**/*.test.ts` y corren en Node con una D1 en memoria:

```ts
// vitest.config.ts (de la plantilla)
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
```

La plantilla trae `tests/support.ts` (escrito una vez por el generador; después es tuyo) con
ayudantes para todas tus pruebas:

```ts
import { createTestApp, type TestApp } from '@solobrand/testing';
import { kernel } from '../app/kernel.js';
import { allMigrations } from '../database/index.js';

export const TEST_ENV: Record<string, unknown> = { APP_URL: 'http://localhost:8787' };

export async function makeApp(env: Record<string, unknown> = {}): Promise<TestApp> {
  return createTestApp({ kernel, migrations: allMigrations, env: { ...TEST_ENV, ...env } });
}
```

y `createUser(t, email)` y `registerAndLogin(t, email?)` para tener usuarios.

## El cliente de pruebas

`createTestApp({ kernel, migrations, env? })` construye una app nueva en cada llamada y
devuelve un `TestApp`:

```ts
import { assertStatus } from '@solobrand/testing';
import { expect, it } from 'vitest';
import { makeApp, registerAndLogin } from './support.js';

it('registra, inicia sesión, se ve a sí mismo y cierra sesión', async () => {
  const t = await makeApp();
  await registerAndLogin(t, 'ana@example.com');

  const me = await t.request('/auth/me');
  assertStatus(me, 200);
  const body = await me.json<{ data: { user: { email: string } } }>();
  expect(body.data.user.email).toBe('ana@example.com');

  assertStatus(await t.request('/auth/logout', { method: 'POST' }), 200);
  assertStatus(await t.request('/auth/me'), 401);
});
```

| Miembro | Qué es |
|---|---|
| `t.request(path, init?)` | Manda una petición por el kernel (`https://app.test`), guardando cookies entre llamadas como un navegador. |
| `t.actingAs(user, options?)` | Las siguientes peticiones se autentican como ese usuario. Ver [`actingAs`](#actingas). |
| `t.anotherClient()` | Otro navegador: misma app y misma base, sin cookies ni usuario. |
| `t.db` | La base de datos (`Database` de `@solobrand/db`) de esta app. |
| `t.app` | La `Application`: la del kernel si tu fábrica devuelve `{ kernel, app }`. |

Detalles de `request`:

- `json: value` serializa el cuerpo, pone `content-type` y usa `POST` si no das método.
- Manda `accept: application/json` por defecto.
- Las cookies (`Set-Cookie`) persisten entre llamadas, respetando `path`, `Max-Age` y `Expires`.
- El trabajo de `ctx.waitUntil` se espera antes de que `request()` resuelva, así sus efectos se
  ven en la siguiente aserción.
- El cuerpo de la respuesta se puede leer varias veces (`json()`, `text()`).

### CSRF, como el kit de React

El cliente toma el token CSRF **sólo** de la cabecera de respuesta `X-CSRF-Token` (la mandan el
login y `GET /auth/csrf`) y en `POST`/`PUT`/`PATCH`/`DELETE` lo devuelve en `X-CSRF-Token` con
`Origin` y `Sec-Fetch-Site: same-origin`. Una cabecera que pases tú gana, así puedes probar el
`419`:

```ts
const t = await makeApp();
await registerAndLogin(t);
const res = await t.request('/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': 'fake' } });
assertStatus(res, 419);
```

### Aserciones

`assertStatus` es síncrona; las demás son `async` (leen el cuerpo o la base). Todas lanzan
`TestAssertionError` con el cuerpo o las primeras filas de la tabla en el mensaje.

| Aserción | Comprueba |
|---|---|
| `assertStatus(res, 201)` | El código HTTP. |
| `assertJsonPath(res, 'data.items.0.id', 3)` | Igualdad profunda, o un predicado `(v) => boolean`; devuelve el valor. |
| `assertValidationError(res, 'email', key?)` | `422` con `errors.email` no vacío (y que contenga `key`). |
| `assertNoValidationError(res, 'email')` | Que ese campo no tenga errores. |
| `assertDatabaseHas(db, 'posts', { title: 'Hola', deleted_at: null })` | `null` es `IS NULL`; booleanos como 0/1. |
| `assertDatabaseMissing(db, tabla, where)` | Que no exista la fila. |
| `assertDatabaseCount(db, tabla, n, where?)` | Cuántas filas hay. |

```ts
import { assertDatabaseHas, assertJsonPath, assertStatus, assertValidationError } from '@solobrand/testing';

const res = await t.actingAs(ana).request('/api/posts', { json: { title: 'Hola' } });
assertStatus(res, 201);
await assertJsonPath(res, 'data.title', 'Hola');
await assertDatabaseHas(t.db, 'posts', { title: 'Hola', user_id: ana.id });
await assertValidationError(await t.actingAs(ana).request('/api/posts', { json: {} }), 'title');
```

## Factories

`defineFactory(tabla, (seq) => row)` define una factory. `seq` empieza en 1 y nunca se repite
dentro de esa factory.

```ts
import { defineFactory } from '@solobrand/testing';

const posts = defineFactory('posts', (n) => ({ title: `Post ${n}`, user_id: 1 }));

posts.make({ title: 'x' });              // una fila, sin insertar
await posts.create(t.db, { user_id: 2 }); // insertada; devuelve { ...fila, id }
await posts.count(3).createMany(t.db);    // las tres filas con sus ids
posts.count(3).makeMany();                // tres filas, sin insertar
```

| Método | Qué hace |
|---|---|
| `make(overrides?)` | Una fila, sin insertar. |
| `create(db, overrides?)` | La inserta y la devuelve con su `id`. Con `count(n)` inserta n y devuelve la última. |
| `count(n)` | Una vista de la factory para n filas (comparte la secuencia). |
| `makeMany(overrides?)` | Todas las filas de `count(n)`, sin insertar. |
| `createMany(db, overrides?)` | Inserta todas las filas de `count(n)` y las devuelve en orden. |

Los nombres de tabla y columna se validan como identificadores y los valores siempre van
ligados (nada de SQL armado con texto). `sb generate` escribe una factory por modelo en
`database/factories/<Name>Factory.ts`.

## La base de datos en las pruebas

Cada `createTestApp()` trae:

- **Una D1 nueva**: SQLite en memoria detrás de la interfaz `D1Database`, que se comporta como
  D1 donde una prueba lo nota: llaves foráneas encendidas, booleanos como 0/1, `undefined`
  rechazado, `batch()` todo o nada y errores con prefijo `D1_ERROR:`.
- **Las migraciones aplicadas** con `createMigrator(db, migrations).migrate()`. Pasa
  `allMigrations` (las de auth + las tuyas) para tener la tabla `users`.
- **Un `env`** con `SOLOBRAND_TESTING: '1'`, un `SOLOBRAND_TEST_KEY` aleatorio, lo que pases en
  `env` (gana lo tuyo) y `DB`. Pasa `env: { SOLOBRAND_TESTING: '0' }` para correr la app como en
  producción.

`t.db` es un `Database` normal, así que puedes consultar directo:

```ts
const now = new Date().toISOString();
const { lastRowId } = await t.db.execute('insert into users (email, name, password_hash, email_verified_at, created_at, updated_at) values (?, ?, ?, ?, ?, ?)', [
  'ana@example.com', null, 'not-a-real-hash', now, now, now,
]);
```

### En el runtime real de Workers

La SQLite en memoria usa `better-sqlite3`, que es nativo y no carga en `workerd`. Si corres las
pruebas con `@cloudflare/vitest-pool-workers`, dale a `createTestApp` la D1 del pool; con
`isolatedStorage: true` cada prueba tiene su propia copia:

```ts
// vitest.config.ts
import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig({
  test: { poolOptions: { workers: { isolatedStorage: true, wrangler: { configPath: './wrangler.jsonc' } } } },
});
```

```ts
// una prueba
import { env } from 'cloudflare:test';

const t = await createTestApp({ kernel, migrations: allMigrations, env: { DB: env.DB } });
```

El adaptador de SQLite sólo se importa cuando no das `env.DB`; si tu bundler aun así intenta
resolverlo, apunta `better-sqlite3` a un módulo vacío en la configuración de Workers.

El framework mismo se comprueba así en cada push: el paso `workers` de la prueba golden (`golden/workers/`) corre el escenario golden en workerd con D1 y R2 reales —migraciones sobre D1, dos cuentas que no se ven, la API por la entrada real de la app (`SELF`)— con `@cloudflare/vitest-pool-workers` 0.12 (la línea que soporta vitest 3.2). Se corre con `npm run golden -- --only=build,generate,typecheck,test,workers`.

## `actingAs`

`actingAs(user, { via?, scopes? })` hace que las siguientes peticiones de ese cliente vayan
autenticadas, sin pasar por el login. Modifica el cliente y lo devuelve.

```ts
const t = await makeApp();
const ana = await createUser(t, 'ana@example.com');
const bob = await createUser(t, 'bob@example.com');

// sesión (por defecto: todos los alcances)
const res = await t.actingAs(ana).request('/api/bookings', { json: payload });
assertStatus(res, 201);
const { data } = await res.json<{ data: { id: number } }>();

// otro usuario recibe 404, nunca 403
assertStatus(await t.anotherClient().actingAs(bob).request(`/api/bookings/${data.id}`), 404);

// un token de API con sólo un alcance
const api = t.anotherClient().actingAs(ana, { via: 'token', scopes: ['bookings:read'] });
assertStatus(await api.request('/api/bookings'), 200);
```

| Opción | Por defecto | Qué hace |
|---|---|---|
| `via` | sesión | `'token'` usa el guard de tokens. |
| `scopes` | sesión: todos (`*`); token: ninguno | Los alcances del principal. |

El usuario sale verificado («ahora») salvo que traiga `emailVerifiedAt` o `email_verified_at`;
pasa `null` para probar rutas que exigen correo verificado.

::: danger Cómo se protege `actingAs`
`actingAs` no falsifica cookies: manda dos cabeceras, `X-SoloBrand-Test-Principal` y
`X-SoloBrand-Test-Key`. La app sólo las respeta si corre con `env.SOLOBRAND_TESTING === '1'`
(exactamente ese texto) **y** `env.SOLOBRAND_TEST_KEY` tiene al menos 32 caracteres y es igual a la
cabecera (comparación en tiempo constante). `createTestApp` genera una llave nueva por app.
Un despliegue nunca define esas variables, así que en producción las cabeceras no hacen nada.
**Nunca** pongas `SOLOBRAND_TESTING` en las `vars` de `wrangler` de un entorno desplegado.
:::

El lector del lado de la app es `readTestPrincipal(request, env)` de `@solobrand/http`
(re-exportado por `@solobrand/testing`): un guard lo consulta primero y, si devuelve `null`,
sigue con su revisión real. `testPrincipalMiddleware` hace lo mismo como middleware global.
