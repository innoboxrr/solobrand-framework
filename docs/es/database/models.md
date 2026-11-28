---
title: Modelos
outline: deep
---

# Modelos

Un modelo es una clase con metadatos estáticos, como un modelo Eloquent: su tabla, qué columnas se
pueden asignar en masa, cuáles nunca se serializan y cómo se convierte cada columna. Sobre él tienes
el mismo builder de las [consultas](./queries), con los *casts*, el borrado lógico y los atributos
ocultos ya aplicados.

## Definir modelos

```ts
import { Model } from '@solobrand/db';

export interface ReservaAttrs {
  id: number;
  user_id: number;
  cliente: string;
  fecha: Date;
  personas: number;
  total_cents: number;
  confirmada: boolean;
  extras: Record<string, unknown> | null;
  nota_interna: string | null;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
}

export class Reserva extends Model<ReservaAttrs> {
  static override table = 'reservas';
  static override fillable = ['cliente', 'fecha', 'personas', 'total_cents', 'confirmada', 'extras'];
  static override hidden = ['nota_interna'];
  static override casts = {
    fecha: 'datetime',
    total_cents: 'money',
    confirmada: 'boolean',
    extras: 'json',
  } as const;
  static override softDeletes = true;
}
```

| Estático | Por defecto | Qué hace |
|---|---|---|
| `table` | `''` (obligatorio) | La tabla. Sin ella: `db.errors.model_without_table`. |
| `primaryKey` | `'id'` | La llave primaria. |
| `fillable` | `[]` | Lista blanca de asignación masiva: lo demás **se descarta, nunca se escribe**. |
| `hidden` | `[]` | Columnas que nunca se serializan (`password_hash`, tokens…). |
| `casts` | `{}` | Conversión por columna (tabla abajo). |
| `timestamps` | `true` | Escribe `created_at` / `updated_at` (UTC, ISO-8601). |
| `softDeletes` | `false` | `delete()` pone `deleted_at` en vez de borrar. |
| `relations` | `{}` | Relaciones para *eager loading* (ver [Relaciones](#relaciones)). |

### Casts

| Cast | En la base | En tu código |
|---|---|---|
| `string` | `TEXT` | `string` |
| `integer` | `INTEGER` | `number` (entero seguro) |
| `boolean` | `0` / `1` | `boolean` |
| `datetime` | texto ISO-8601 UTC | `Date` |
| `json` | texto JSON | objeto / arreglo |
| `money` | `INTEGER` (unidades menores) | `number` entero — ver [Dinero](./money) |

Un valor que no encaja con su cast (`12.5` en una columna `money`, por ejemplo) se rechaza con
`validation_failed`; nunca se redondea en silencio.

### Configurar logger y reloj

Una vez al arrancar, la app le pasa a los modelos su logger y su reloj (la plantilla ya lo hace):

```ts
import { configureModels } from '@solobrand/db';

configureModels({ logger, dev: env.APP_ENV === 'development', now: () => clock.now() });
```

Con `dev: true`, cada clave descartada por `fillable` se reporta como `db.mass_assignment.discarded`
en el log: así descubres un campo que olvidaste permitir.

## Leer

```ts
const reserva = await Reserva.find(db, 12);          // Reserva | null
const otra = await Reserva.findOrFail(db, 12);       // o AppError('not_found') → 404

const pagina = await Reserva.query<ReservaAttrs>(db)
  .where('confirmada', true)
  .orderBy('fecha', 'desc')
  .paginate(1);
```

`Model.query(db)` devuelve un `Builder` con todos los métodos de [consultas](./queries) más:

- **Borrado lógico**: las filas con `deleted_at` no existen, salvo que pidas `withTrashed()` (todas)
  u `onlyTrashed()` (sólo las borradas). También tiene `restore()` y `forceDelete()` masivos.
- **Casts** aplicados a cada fila.
- **`hidden` fuera**: las filas llegan sin las columnas ocultas (ver abajo).

Para construir instancias a partir de filas que ya tienes: `Reserva.hydrate(db, fila)` y
`Reserva.hydrateMany(db, filas)`.

## Crear y actualizar

```ts
const reserva = await Reserva.create(db, input);   // sólo las claves de `fillable`
await reserva.update({ personas: 4 });             // fillable otra vez; toca updated_at
await reserva.delete();                            // lógico si softDeletes, si no real
reserva.trashed();                                 // true
await reserva.restore();
await reserva.forceDelete();                       // borrado real, siempre
await reserva.refresh();                           // vuelve a leer de la base
reserva.getKey();                                  // 12
```

`id`, `created_at`, `updated_at` y `deleted_at` **nunca** son asignables en masa, aunque los pongas
en `fillable`. `create()` devuelve la fila tal como quedó guardada.

::: tip Igual que Laravel
`fillable` es el `$fillable` de Eloquent. No existe `$guarded`: la lista es siempre blanca.
:::

## Atributos ocultos

`hidden` protege lo que nunca debe salir en una respuesta:

- Las **filas** que devuelven `Model.query(db)`, `hasMany` y `belongsToMany` llegan **sin** esas
  columnas (hallazgo SEC-005). Si código interno las necesita, pídelas explícitamente con
  `.withHidden()`.
- Las **instancias** (`find`, `create`, relaciones cargadas) guardan los atributos, pero `toJSON()` —
  y por tanto `JSON.stringify` y las respuestas JSON — los omite. Las fechas salen en ISO.

```ts
const r = await Reserva.findOrFail(db, 12);
JSON.stringify(r);                                  // sin nota_interna

const filas = await Reserva.query(db).withHidden().get(); // con nota_interna — sólo uso interno
```

::: warning `db.table()` no conoce modelos
`db.table('reservas')` no sabe qué es oculto ni qué está borrado lógicamente: no oculta nada y no
filtra `deleted_at`. Para datos que van a un cliente, usa el modelo.
:::

## Ámbitos de dueño

La mayoría de los recursos de una app pertenecen a un usuario. Filtra siempre con `ownedBy`, que
nada puede levantar (ni `orWhere`, ni grupos, ni `withTrashed()`):

```ts
const mias = await Reserva.query(db).ownedBy('user_id', ctx.user!.id).paginate(1);
await Reserva.query(db).ownedBy('user_id', ctx.user!.id).where('id', id).delete();
```

En `app.json` el dueño se declara en la política del recurso (`"policy": { "owner": "user_id" }`) y
el [generador](../generator) lo usa en lo que escribe. La regla de quién puede hacer qué vive en las [políticas](../authorization).

## Relaciones

### Relaciones al vuelo

```ts
const cliente = await reserva.belongsTo(Cliente);          // reservas.cliente_id → clientes.id
const reservas = await cliente!.hasMany(Reserva).get();    // un builder: .where(), .paginate()…
```

Las llaves salen del nombre de la clase (`Cliente` → `cliente_id`). Puedes pasarlas:
`belongsTo(Cliente, 'cliente_id', 'id')`, `hasMany(Reserva, 'cliente_id', 'id')`.

### Eager loading

Declara las relaciones en `static relations` y cárgalas con `with()`; los nombres con punto anidan:

```ts
import { Model, belongsTo, hasMany, belongsToMany } from '@solobrand/db';

class Post extends Model {
  static override table = 'posts';
  static override relations = {
    cliente: belongsTo(() => Cliente),        // posts.cliente_id → clientes.id
    comentarios: hasMany(() => Comentario),   // comentarios.post_id → posts.id
    tags: belongsToMany(() => Tag),           // pivote post_tag (post_id, tag_id)
  };
}

const posts = await Post.query(db).with('cliente', 'tags', 'comentarios.autor').paginate(1);
posts.data[0].cliente;          // instancia de Cliente (o null); hasMany / belongsToMany: arreglos

await post.load('tags');        // sobre una instancia
```

Se hace **una consulta por nivel de relación**, nunca una por fila (sin N+1), con las llaves en
trozos de 90 para no pasar el límite de 100 parámetros de D1. Un nombre de relación desconocido falla
antes de consultar.

### Muchos a muchos

```ts
const tags = post.belongsToMany(Tag);   // un builder: .where(...).get(), .count()…
await tags.attach([1, 2]);              // omite vínculos que ya existen
await tags.detach(2);                   // detach() sin ids desvincula todo
await tags.sync([2, 3]);                // → { attached: [3], detached: [1] }, en un solo lote
await tags.relatedIds();
```

La tabla pivote por defecto son los dos nombres de clase en snake_case, ordenados y unidos con `_`
(`post_tag`). Para otros nombres:
`belongsToMany(() => Tag, { table, foreignPivotKey, relatedPivotKey, parentKey, relatedKey })`;
`belongsTo` acepta `{ foreignKey, ownerKey }` y `hasMany` `{ foreignKey, localKey }`.

### Lo que aún no hay <Badge type="warning" text="en construcción" />

No hay `hasOne`, relaciones polimórficas, columnas extra en la pivote, restricciones en el eager
loading (`with({ tags: q => … })`), `increment` ni iteración por trozos.

::: warning Trampas
- Si tu bundle minifica nombres de clase, las llaves por defecto cambian: pásalas explícitas.
- Una relación con el mismo nombre que una columna sobrescribe ese atributo al cargarse.
- `refresh()` descarta las relaciones cargadas; vuelve a llamar a `load()`.
:::
