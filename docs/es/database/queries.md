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

const reservas = await db.table('reservas').where('user_id', ctx.user!.id).get();
```

Fuera de la app (un script, una prueba) puedes crearla directamente sobre un binding D1:

```ts
import { createDatabase } from '@solobrand/db';

const db = createDatabase(env.DB);
```

`db.table(nombre)` devuelve un `QueryBuilder`. Los métodos que **terminan** la consulta son:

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
const id = await db.table('clientes').insert({ nombre: 'Ana', email: 'ana@example.com' });

const cambiadas = await db.table('clientes').where('id', id).update({ nombre: 'Ana María' });

const borradas = await db.table('clientes').where('id', id).delete();
```

### Elegir columnas

```ts
const filas = await db.table('clientes').select('id', 'nombre').get();
```

### Ver el SQL

`toSql()` devuelve el SQL y los parámetros que el builder **ejecutaría**, sin ejecutarlo. Úsalo en
pruebas y auditorías:

```ts
db.table('reservas').where('personas', '>', 4).orderBy('fecha', 'desc').toSql();
// { sql: 'SELECT * FROM "reservas" WHERE "personas" > ? ORDER BY "fecha" DESC', params: [4] }
```

::: tip Errores de la base de datos
Una violación de `UNIQUE` o de `FOREIGN KEY` se convierte en `AppError('conflict')` (HTTP 409) con
la clave `db.errors.unique_violation` o `db.errors.foreign_key_violation`. El mensaje del driver —
con nombres de tablas y columnas— nunca llega al cliente.
:::

## Cláusulas where

```ts
db.table('reservas').where('estado', 'confirmada');          // = (dos argumentos)
db.table('reservas').where('personas', '>=', 2);             // con operador
db.table('reservas').where('estado', 'in', ['nueva', 'confirmada']);
db.table('reservas').where('cliente', 'like', '%garcía%');
db.table('reservas').whereNull('cancelada_en');
db.table('reservas').whereNotNull('confirmada_en');
db.table('reservas').where('nota', null);                    // → "nota" IS NULL
```

Operadores permitidos: `=`, `!=`, `<`, `<=`, `>`, `>=`, `like`, `in`, `not in`, `is`, `is not`.
Cualquier otro se rechaza en tiempo de ejecución (aunque llames desde JavaScript sin tipos).
`in` y `not in` reciben un arreglo; un `in` vacío no coincide con nada.

### orWhere: se agrupa con la condición anterior

::: warning Diferente de Laravel (a propósito)
`orWhere` hace OR **sólo con la condición inmediatamente anterior**:

```ts
db.table('reservas').where('user_id', 7).where('estado', 'nueva').orWhere('estado', '=', 'confirmada');
// WHERE "user_id" = ? AND ("estado" = ? OR "estado" = ?)
```

En Laravel eso sería `(user_id = 7 AND estado = 'nueva') OR estado = 'confirmada'`, que de paso
devolvería las reservas confirmadas **de todos los usuarios**. En SoloBrand un `orWhere` nunca puede
ampliar lo que vino antes (hallazgo de seguridad SEC-004).
:::

Para otras formas, usa grupos con una función. Los grupos están en `Builder`, que es lo que
devuelve `Model.query(db)`:

```ts
await Reserva.query(db)
  .where('user_id', user.id)
  .where((q) => q.where('cliente', 'like', `%${texto}%`).orWhere('telefono', 'like', `%${texto}%`))
  .get();
// WHERE "user_id" = ? AND ("cliente" LIKE ? OR "telefono" LIKE ?)
```

### El ámbito del dueño: `ownedBy`

`ownedBy(columna, valor)` añade el filtro «esto es mío» (`user_id = ctx.user.id`) **por fuera** de
todas tus condiciones. Nada lo levanta: ni `orWhere`, ni los grupos, ni `withTrashed()`. Lo llevan
las lecturas, los conteos, las páginas, los `update` y los `delete`. Un dueño `null` se rechaza.

```ts
const mias = await Reserva.query(db).ownedBy('user_id', ctx.user!.id).orWhere('estado', '=', 'x').get();
// el filtro del dueño va con AND por fuera del orWhere: sólo reservas del usuario
```

::: info `where(fn)`, `ownedBy` y `withHidden`
Existen en `Builder` (lo que devuelve `Model.query()`), pero todavía no en el tipo congelado
`QueryBuilder` que devuelve `db.table()`. Está propuesto en `CONTRACT-CHANGES.md`.
:::

### Subconsultas

`whereInQuery(columna, builder)` genera `IN (subconsulta)`. Sólo acepta otro `Builder`, nunca SQL
crudo:

```ts
const activos = Cliente.query(db).select('id').where('activo', true);
await Reserva.query(db).whereInQuery('cliente_id', activos).get();
```

## Orden y límites

```ts
await db.table('reservas')
  .orderBy('fecha', 'desc')
  .orderBy('id')            // 'asc' por defecto
  .limit(10)
  .offset(20)
  .get();
```

`update()` y `delete()` respetan `limit` y `offset`: sólo tocan esas filas.

## Paginación

```ts
const pagina = await Reserva.query(db).where('user_id', user.id).orderBy('fecha', 'desc').paginate(2, 20);
```

```json
{
  "data": [{ "id": 21, "cliente": "Ana" }],
  "meta": { "page": 2, "perPage": 20, "total": 57, "lastPage": 3 }
}
```

- `page` empieza en 1; un valor inválido cae a 1.
- `perPage` vale 15 por defecto (`DEFAULT_PER_PAGE`) y se acota entre 1 y 100 (`MAX_PER_PAGE`), así
  que un `?perPage=100000` no tumba tu Worker.

## SQL crudo

Cuando el builder no alcanza, `Database` expone el SQL directo — **siempre con parámetros `?`**:

```ts
const filas = await db.select<{ dia: string; total: number }>(
  'SELECT date(fecha) AS dia, count(*) AS total FROM reservas WHERE user_id = ? GROUP BY dia',
  [user.id],
);

const una = await db.first('SELECT * FROM reservas WHERE id = ?', [id]);

const { changes, lastRowId } = await db.execute('UPDATE reservas SET estado = ? WHERE id = ?', ['nueva', id]);
```

Los parámetros sólo pueden ser `string`, `number`, `boolean` (se guarda como 1/0) o `null`. Un
objeto, `NaN` o `Infinity` se rechazan.

::: danger Nunca interpoles
Un template string con el valor dentro compila, pero abre la puerta a inyección SQL:

```ts
await db.select(`SELECT * FROM reservas WHERE id = ${id}`); // ✗ nunca
await db.select('SELECT * FROM reservas WHERE id = ?', [id]); // ✓
```
:::

## Transacciones y lotes

D1 no tiene transacciones interactivas (`BEGIN … COMMIT`). Su primitiva es el **lote**:
`db.batch()` ejecuta varias sentencias **todo o nada**.

```ts
await db.batch([
  { sql: 'UPDATE cuentas SET saldo_cents = saldo_cents - ? WHERE id = ?', params: [500, origen] },
  { sql: 'UPDATE cuentas SET saldo_cents = saldo_cents + ? WHERE id = ?', params: [500, destino] },
  { sql: 'INSERT INTO movimientos (origen, destino, monto_cents) VALUES (?, ?, ?)', params: [origen, destino, 500] },
]);
```

Si una falla, ninguna se aplica. Como no puedes leer a mitad de un lote, decide todo antes (lee,
valida, y luego envía el lote completo). Las migraciones y `sync()` de muchos-a-muchos usan este
mismo mecanismo.
