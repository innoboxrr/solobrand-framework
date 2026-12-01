---
title: Consultas
outline: deep
---

# Consultas

Cada app de SoloBrand tiene **una** base de datos D1 (SQLite en el edge). `@solobrand/db` la
envuelve con una capa delgada (`Database`) y un constructor de consultas fluido, al estilo del
query builder de Laravel. Una regla atraviesa todo el paquete: **no existe ninguna API que
concatene un valor dentro del SQL**. Todo valor viaja como parámetro y todo identificador
(tabla, columna) se valida y se entrecomilla.

## Ejecutar consultas

La base de datos vive en el contenedor bajo `dbTokens.database`. La plantilla de app la registra
en `app/providers/DatabaseServiceProvider.ts` a partir del binding `DB` de `wrangler.jsonc`
(ver [Configuración](../configuration)). Dentro de una petición, resuélvela desde el contenedor
de la petición:

```ts
import { dbTokens } from '@solobrand/db';

const db = ctx.container.make(dbTokens.database);

const bookings = await db.table('bookings').where('user_id', ctx.user!.id).get();
```

Fuera de la app (un script, una prueba) puedes crearla directamente sobre un binding D1:

```ts
import { createDatabase } from '@solobrand/db';

const db = createDatabase(env.DB);
```

`db.table(name)` devuelve un `QueryBuilder`. Los métodos que **terminan** la consulta son:

| Método | Devuelve |
|---|---|
| `get()` | `Promise<T[]>` — todas las filas |
| `first()` | `Promise<T \| null>` — la primera fila o `null` |
| `firstOrFail()` | `Promise<T>` — o lanza `AppError('not_found')` (un 404) |
| `count()` | `Promise<number>` |
| `paginate(page, perPage?)` | `Promise<Page<T>>` (ver [Paginación](#paginacion)) |
| `insert(values)` | `Promise<number>` — el id de la fila nueva |
| `update(values)` | `Promise<number>` — filas cambiadas |
| `delete()` | `Promise<number>` — filas borradas |

```ts
const id = await db.table('customers').insert({ name: 'Ana', email: 'ana@example.com' });

const changed = await db.table('customers').where('id', id).update({ name: 'Ana María' });

const deleted = await db.table('customers').where('id', id).delete();
```

### Elegir columnas

```ts
const rows = await db.table('customers').select('id', 'name').get();
```

### Ver el SQL

`toSql()` devuelve el SQL y los parámetros que el builder **ejecutaría**, sin ejecutarlo. Úsalo en
pruebas y auditorías:

```ts
db.table('bookings').where('party_size', '>', 4).orderBy('date', 'desc').toSql();
// { sql: 'SELECT * FROM "bookings" WHERE "party_size" > ? ORDER BY "date" DESC', params: [4] }
```

::: tip Errores de la base de datos
Una violación de `UNIQUE` o de `FOREIGN KEY` se convierte en `AppError('conflict')` (HTTP 409) con
la clave `db.errors.unique_violation` o `db.errors.foreign_key_violation`. El mensaje del driver —
con nombres de tablas y columnas— nunca llega al cliente.
:::

## Cláusulas where

```ts
db.table('bookings').where('status', 'confirmed');          // = (dos argumentos)
db.table('bookings').where('party_size', '>=', 2);             // con operador
db.table('bookings').where('status', 'in', ['new', 'confirmed']);
db.table('bookings').where('customer', 'like', '%garcía%');
db.table('bookings').whereNull('cancelled_at');
db.table('bookings').whereNotNull('confirmed_at');
db.table('bookings').where('note', null);                    // → "note" IS NULL
```

Operadores permitidos: `=`, `!=`, `<`, `<=`, `>`, `>=`, `like`, `in`, `not in`, `is`, `is not`.
Cualquier otro se rechaza en tiempo de ejecución (aunque llames desde JavaScript sin tipos).
`in` y `not in` reciben un arreglo; un `in` vacío no coincide con nada.

### orWhere: se agrupa con la condición anterior

::: warning Diferente de Laravel (a propósito)
`orWhere` hace OR **sólo con la condición inmediatamente anterior**:

```ts
db.table('bookings').where('user_id', 7).where('status', 'new').orWhere('status', '=', 'confirmed');
// WHERE "user_id" = ? AND ("status" = ? OR "status" = ?)
```

En Laravel eso sería `(user_id = 7 AND status = 'new') OR status = 'confirmed'`, que de paso
devolvería las reservas confirmadas **de todos los usuarios**. En SoloBrand un `orWhere` nunca puede
ampliar lo que vino antes (hallazgo de seguridad SEC-004).
:::

Para otras formas, usa grupos con una función. Los grupos están en `Builder`, que es lo que
devuelve `Model.query(db)`:

```ts
await Booking.query(db)
  .where('user_id', user.id)
  .where((q) => q.where('customer', 'like', `%${text}%`).orWhere('phone', 'like', `%${text}%`))
  .get();
// WHERE "user_id" = ? AND ("customer" LIKE ? OR "phone" LIKE ?)
```

### El ámbito del dueño: `ownedBy`

`ownedBy(column, value)` añade el filtro «esto es mío» (`user_id = ctx.user.id`) **por fuera** de
todas tus condiciones. Nada lo levanta: ni `orWhere`, ni los grupos, ni `withTrashed()`. Lo llevan
las lecturas, los conteos, las páginas, los `update` y los `delete`. Un dueño `null` se rechaza.

```ts
const mine = await Booking.query(db).ownedBy('user_id', ctx.user!.id).orWhere('status', '=', 'x').get();
// el filtro del dueño va con AND por fuera del orWhere: sólo reservas del usuario
```

::: info `where(fn)`, `ownedBy` y `withHidden`
Existen en `Builder` (lo que devuelve `Model.query()`), pero todavía no en el tipo congelado
`QueryBuilder` que devuelve `db.table()`. Está propuesto en `CONTRACT-CHANGES.md`.
:::

### Subconsultas

`whereInQuery(column, builder)` genera `IN (subconsulta)`. Sólo acepta otro `Builder`, nunca SQL
crudo:

```ts
const active = Customer.query(db).select('id').where('active', true);
await Booking.query(db).whereInQuery('customer_id', active).get();
```

## Orden y límites

```ts
await db.table('bookings')
  .orderBy('date', 'desc')
  .orderBy('id')            // 'asc' por defecto
  .limit(10)
  .offset(20)
  .get();
```

`update()` y `delete()` respetan `limit` y `offset`: sólo tocan esas filas.

## Paginación

```ts
const page = await Booking.query(db).where('user_id', user.id).orderBy('date', 'desc').paginate(2, 20);
```

```json
{
  "data": [{ "id": 21, "customer": "Ana" }],
  "meta": { "page": 2, "perPage": 20, "total": 57, "lastPage": 3 }
}
```

- `page` empieza en 1; un valor inválido cae a 1.
- `perPage` vale 15 por defecto (`DEFAULT_PER_PAGE`) y se acota entre 1 y 100 (`MAX_PER_PAGE`), así
  que un `?perPage=100000` no tumba tu Worker.

## SQL crudo

Cuando el builder no alcanza, `Database` expone el SQL directo — **siempre con parámetros `?`**:

```ts
const rows = await db.select<{ day: string; total: number }>(
  'SELECT date(date) AS day, count(*) AS total FROM bookings WHERE user_id = ? GROUP BY day',
  [user.id],
);

const one = await db.first('SELECT * FROM bookings WHERE id = ?', [id]);

const { changes, lastRowId } = await db.execute('UPDATE bookings SET status = ? WHERE id = ?', ['new', id]);
```

Los parámetros sólo pueden ser `string`, `number`, `boolean` (se guarda como 1/0) o `null`. Un
objeto, `NaN` o `Infinity` se rechazan.

::: danger Nunca interpoles
Un template string con el valor dentro compila, pero abre la puerta a inyección SQL:

```ts
await db.select(`SELECT * FROM bookings WHERE id = ${id}`); // ✗ nunca
await db.select('SELECT * FROM bookings WHERE id = ?', [id]); // ✓
```
:::

## Transacciones y lotes

D1 no tiene transacciones interactivas (`BEGIN … COMMIT`). Su primitiva es el **lote**:
`db.batch()` ejecuta varias sentencias **todo o nada**.

```ts
await db.batch([
  { sql: 'UPDATE accounts SET balance_cents = balance_cents - ? WHERE id = ?', params: [500, source] },
  { sql: 'UPDATE accounts SET balance_cents = balance_cents + ? WHERE id = ?', params: [500, destination] },
  { sql: 'INSERT INTO movements (source, destination, amount_cents) VALUES (?, ?, ?)', params: [source, destination, 500] },
]);
```

Si una falla, ninguna se aplica. Como no puedes leer a mitad de un lote, decide todo antes (lee,
valida, y luego envía el lote completo). Las migraciones y `sync()` de muchos-a-muchos usan este
mismo mecanismo.
