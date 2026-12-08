---
title: Migraciones
outline: deep
---

# Migraciones

Las migraciones son el control de versiones de tu base: cada una describe un cambio (`up`) y cómo
deshacerlo (`down`). El constructor de esquemas se lee como el de Laravel —
`Schema.create('tabla', t => { t.id(); t.timestamps(); })`— y genera el DDL de SQLite que entiende
D1. Cada migración se aplica **completa o no se aplica**: su DDL y su registro en la tabla
`_migrations` viajan en un único `db.batch`.

## Crear migraciones

Una migración es un objeto con `name`, `up` y `down`:

```ts
// database/migrations/2026_11_27_100000_create_bookings.ts
import type { Migration } from '@solobrand/db';

export const createBookings: Migration = {
  name: '2026_11_27_100000_create_bookings',
  up: (schema) =>
    schema.create('bookings', (t) => {
      t.id();
      t.foreignId('user_id').constrained().cascadeOnDelete();
      t.string('customer', 120);
      t.money('total_cents');
      t.datetime('date').index();
      t.timestamps();
      t.softDeletes();
    }),
  down: (schema) => schema.drop('bookings'),
};
```

El nombre es el orden: `AAAA_MM_DD_HHMMSS_slug`, en UTC. `migrationName()` lo construye por ti:

```ts
import { migrationName } from '@solobrand/db';

migrationName(new Date('2026-11-27T10:00:00Z'), 'create bookings');
// '2026_11_27_100000_create_bookings'
```

La app junta sus migraciones en `database/index.ts`: primero las tablas de autenticación (vienen de
`@solobrand/auth`), luego las tuyas:

```ts
import { authMigrations } from '@solobrand/auth';
import type { Migration } from '@solobrand/db';
import { migrations } from './migrations/index.js';

export const allMigrations: readonly Migration[] = [...authMigrations, ...migrations];
```

`database/migrations/index.ts` lo escribe `sb generate` a partir de `app.json` (ver
[El generador](../generator)). Los nombres repetidos o mal formados se rechazan al ordenar
(`sortMigrations`).

### `sb make:migration` <Badge type="warning" text="en construcción" />

El comando que crea el archivo con su nombre fechado está anunciado en la CLI pero todavía no está
implementado. Mientras tanto, crea el archivo a mano con `migrationName()` y agrégalo a la lista.

## El constructor de esquemas

| Método | Qué hace |
|---|---|
| `schema.create(tabla, t => …)` | Crea una tabla. |
| `schema.table(tabla, t => …)` | Modifica una tabla existente. |
| `schema.drop(tabla)` | Borra la tabla. |
| `schema.dropIfExists(tabla)` | Borra la tabla si existe. |
| `schema.rename(de, a)` | Renombra la tabla. |
| `schema.toSql()` | Las sentencias acumuladas (lo que el migrador envía en un lote). |

### Modificar tablas

```ts
export const addPhone: Migration = {
  name: '2026_11_28_090000_add_phone_to_bookings',
  up: (schema) => schema.table('bookings', (t) => { t.string('phone', 20).nullable(); }),
  down: (schema) => schema.table('bookings', (t) => { t.dropColumn('phone'); }),
};
```

Cuando SQLite puede, se usa `ALTER TABLE ADD/DROP COLUMN`. Cuando no puede —borrar una columna de
llave foránea o primaria, añadir una columna `NOT NULL` sin default, añadir un `id`— la tabla se
**reconstruye** dentro del mismo lote, conservando filas, índices y llaves foráneas.

::: danger Una reconstrucción nunca borra hijos
Si otra tabla referencia a la que se reconstruye con `ON DELETE CASCADE` o `SET NULL`, el
`DROP TABLE` implícito borraría (o vaciaría) esas filas hijas. SoloBrand **rechaza** esa migración
con `db.schema.rebuild_would_cascade`. Divide el cambio o recrea la relación a mano.
:::

### Índices y llaves foráneas

```ts
schema.create('booking_dining_table', (t) => {
  t.foreignId('booking_id').constrained().cascadeOnDelete();   // → bookings.id
  t.foreignId('dining_table_id').constrained('dining_tables', 'id');
  t.foreignId('waiter_id').nullable().constrained('users').nullOnDelete();
  t.unique(['booking_id', 'dining_table_id']);                          // booking_dining_table_booking_id_dining_table_id_unique
  t.index(['dining_table_id']);
});
```

`constrained()` adivina la tabla por el nombre (`user_id` → `users`). D1 corre siempre con
`PRAGMA foreign_keys = ON`, así que toda llave foránea se hace cumplir. Los índices llevan nombres
al estilo Laravel (`tabla_col_unique`, `tabla_a_b_index`).

## Tipos de columna

Todas las columnas son `NOT NULL` salvo que llames `.nullable()`.

| Blueprint | SQLite | Notas |
|---|---|---|
| `id(name = 'id')` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `string(name, length = 255)` | `TEXT` + `CHECK (length(name) <= length)` | La longitud se hace cumplir. |
| `text(name)` | `TEXT` | |
| `integer(name)`, `bigInteger(name)` | `INTEGER` + `CHECK` de tipo entero | |
| `boolean(name)` | `INTEGER CHECK (name IN (0, 1))` | |
| `datetime(name)`, `date(name)` | `TEXT` | ISO-8601. |
| `json(name)` | `TEXT CHECK (json_valid(name))` | |
| `money(name)` | `INTEGER` + `CHECK` de tipo entero | Unidades menores; `19.99` lo rechaza la base. Ver [Dinero](./money). |
| `foreignId(name)` | `INTEGER` + `CHECK` | Con `constrained()`, `cascadeOnDelete()`, `nullOnDelete()`. |
| `timestamps()` | `created_at`, `updated_at` nullable | |
| `softDeletes()` | `deleted_at` nullable | |
| `unique(cols, name?)`, `index(cols, name?)` | `CREATE [UNIQUE] INDEX` | |
| `dropColumn(name)` | `ALTER TABLE … DROP COLUMN` o reconstrucción | |
| `renameColumn(from, to)` | `ALTER TABLE … RENAME COLUMN` | Sólo en `table()`, antes de lo que se agregue o quite. El estado del esquema la sigue (tipo, nulos, default, índices y las `REFERENCES` de otras tablas pasan al nombre nuevo), así que una migración posterior ve la columna con su nombre nuevo (P24-135). |

Modificadores de columna: `.nullable()`, `.default(value)`, `.unique()`, `.index()`.

Los identificadores deben ser `[A-Za-z_][A-Za-z0-9_]*`: cualquier otro se rechaza (nunca se
«escapa»). Los literales de `default` se escapan; `NaN`, `Infinity` y bytes NUL se rechazan.

::: info No existe (todavía)
`change()`, `renameColumn`, `dropIndex` y `dropForeign` no forman parte del contrato. Para renombrar
una columna, crea la nueva, copia los datos y borra la vieja.
:::

## Ejecutar migraciones

El migrador lleva la cuenta en la tabla `_migrations` (nombre, lote, fecha):

```ts
import { createMigrator } from '@solobrand/db';
import { allMigrations } from '../database/index.js';

const migrator = createMigrator(db, allMigrations);

await migrator.status();     // [{ name, applied, appliedAt }]
await migrator.pending();    // [{ name, sql: [...] }] — lo que migrate() correría, sin correrlo
await migrator.migrate();    // ['2026_11_27_100000_create_bookings']
await migrator.rollback();   // deshace el último lote; rollback(2) los dos últimos
```

- `status()` y `pending()` son de sólo lectura (ni siquiera crean `_migrations`).
- Una migración que falla no deja nada a medias.
- `rollback(steps)` deshace por lotes, como `php artisan migrate:rollback --step`.

Al desplegar, `sb build` mete el SQL de las migraciones pendientes en el bundle y SoloBrand lo aplica
(ver [Desplegar](../deployment)). En las [pruebas](../testing), cada prueba arranca con una D1 nueva
ya migrada.

### `sb migrate` <Badge type="warning" text="en construcción" />

`sb migrate [--rollback] [--pretend]` (el equivalente de `php artisan migrate`) está en el contrato
de la CLI pero aún no implementado. `--pretend` mostrará lo mismo que `migrator.pending()`.
