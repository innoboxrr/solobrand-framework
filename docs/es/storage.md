---
title: Archivos
outline: deep
---

# Archivos <Badge type="warning" text="en construcción" />

Cada app tiene **un** bucket de R2 para los archivos que suben sus usuarios. `@solobrand/storage`
lo envuelve con una API pequeña —`put`, `get`, `delete`, `list` y URLs firmadas— con límites de
tamaño y una lista blanca de tipos MIME en cada subida. Es el equivalente del `Storage` de Laravel,
con un solo disco.

::: warning En construcción
El contrato de `@solobrand/storage` está congelado (lo que ves aquí es su API real), pero
`createStorage()` todavía lanza `notImplemented('F8 storage')`. Las rutas que suben archivos fallarán
hasta que el frente F8 lo implemente.
:::

## Configuración

El bucket es el binding `FILES` de `wrangler.jsonc` (SoloBrand lo crea al desplegar). Su nombre se
configura en `config/database.ts`, junto al de la base:

```ts
export const databaseConfig = defineConfig('database', schema, { binding: 'DB', files: 'FILES' });
```

`app/providers/DatabaseServiceProvider.ts` registra el almacenamiento en el contenedor bajo
`storageToken`. Las URLs firmadas usan el secreto `APP_KEY` (al menos 32 caracteres); si falta, la
app no arranca el almacenamiento (`app.errors.app_key_missing`).

```ts
app.singleton(storageToken, () => createStorage(bucket, secret));
```

En una petición:

```ts
import { storageToken } from '@solobrand/storage';

const storage = ctx.container.make(storageToken);
```

## Guardar archivos

```ts
const result = await storage.put(`avatars/${ctx.user!.id}.png`, await ctx.request.arrayBuffer(), {
  contentType: 'image/png',
  accept: ['image/png', 'image/jpeg'],   // lista blanca de MIME
  maxBytes: 2 * 1024 * 1024,             // 2 MiB (por defecto 10 MiB)
});

if (!result.ok) return result;           // AppError: tipo no permitido, demasiado grande…

result.value;
// { key: 'avatars/7.png', size: 48213, contentType: 'image/png', uploadedAt: '2026-11-28T…Z' }
```

`put` acepta un `ReadableStream`, un `ArrayBuffer` o un `string`, y devuelve un `Result<StoredFile>`
en vez de lanzar: comprueba `ok` (ver [Respuestas y errores](./responses)).

::: tip Claves
Construye la clave tú, con datos que controlas (el id del usuario, un UUID). Nunca uses tal cual el
nombre de archivo que manda el cliente.
:::

## Leer y borrar

```ts
const objeto = await storage.get('avatars/7.png');   // R2ObjectBody | null
if (!objeto) throw new AppError('not_found');
return new Response(objeto.body, { headers: { 'content-type': objeto.httpMetadata?.contentType ?? 'application/octet-stream' } });

await storage.delete('avatars/7.png');

const archivos = await storage.list('avatars/', 50);  // StoredFile[]
```

`get` devuelve el objeto de R2 tal cual (`R2ObjectBody`), listo para pasar su `body` a una
`Response`.

## URLs firmadas

Para que un navegador descargue un archivo privado sin pasar por tu sesión, genera una URL que
**expira**, firmada con HMAC y el secreto de la app:

```ts
const url = await storage.signedUrl('facturas/2026-11-001.pdf', 15 * 60); // válida 15 minutos
```

La URL la sirve tu propia app; una firma alterada o vencida se rechaza.

## Límites

| Límite | Valor |
|---|---|
| Tamaño máximo por archivo | 10 MiB por defecto; `maxBytes` lo cambia por subida |
| Tipos permitidos | Los de `accept` (si lo pasas) |
| Cuerpo de la petición | Además, el kernel HTTP limita el tamaño del cuerpo (`payload_too_large`, 413) — ver [Seguridad](./security) |

Un archivo por encima del límite o con un tipo fuera de la lista se rechaza **antes** de escribirse
en R2.
