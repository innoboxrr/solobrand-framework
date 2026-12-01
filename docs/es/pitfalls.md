---
title: Trampas conocidas
outline: deep
---

# Trampas conocidas

Cosas que muerden a quien llega de Laravel (o de Node) a una app de SoloBrand sobre
Cloudflare Workers. Cada una dice qué pasa, por qué y qué hacer. Las que vienen de un
hallazgo del equipo rojo llevan su identificador (`SEC-nnn`, ver `security/FINDINGS.md`).

## Workers no es Node

El código de tu app (y los paquetes de runtime: `core`, `validation`, `http`, `db`, `auth`,
`storage`, `platform`) corre en el runtime de Workers. No hay `node:fs`, `node:path`,
`Buffer` ni `process`, y una dependencia nativa no se puede cargar.

- Variables y secretos: llegan en `env` (el objeto que el Worker recibe) y la app los expone
  como `app.env`. Nunca `process.env`.
- Criptografía: `crypto.subtle` y `crypto.getRandomValues`, no `node:crypto`.
- Bytes: `Uint8Array`, `TextEncoder`/`TextDecoder`, `btoa`/`atob`, no `Buffer`.

```ts
// ✗ en un Worker esto revienta al desplegar
const key = process.env.APP_KEY;

// ✓
const key = String(app.env.APP_KEY ?? '');
```

`cli`, `mcp` y `generator` corren en Node y sí pueden usar todo eso: la regla es para lo que
se despliega.

## PBKDF2 tiene un tope de 100 000 iteraciones

Workers rechaza PBKDF2 por encima de 100 000 iteraciones (`deriveBits` lanza). Por eso
`auth.passwords.iterations` vale `100_000` por defecto y el hasher **rechaza al arrancar** un
valor mayor: no subas el número "para más seguridad", porque cada inicio de sesión fallaría en
producción. El formato `pbkdf2_sha256$it$salt$hash` y `needsRehash` permiten subirlo el día que
la plataforma lo deje; los hashes viejos se rehacen al iniciar sesión.

## `orWhere` se une a la condición anterior

En el constructor de consultas, `orWhere` hace OR **con la condición justo antes**, no con
todo lo anterior:

```ts
// A AND (B OR C)
Post.query(db).where('published', true).where('title', 'like', '%a%').orWhere('body', 'like', '%a%');
```

Si filtras por dueño y luego añades una búsqueda con `orWhere`, agrupa la búsqueda con
`where(fn)` y aplica el dueño con `ownedBy(...)`, que se une con AND **fuera** de cualquier
grupo: ningún `orWhere` puede escaparse del dueño (SEC-004, corregido).

```ts
Post.query(db)
  .ownedBy('user_id', user.id)
  .where((q) => q.where('title', 'like', term).orWhere('body', 'like', term));
```

::: warning
`where(fn)`, `orWhere(fn)`, `ownedBy` y `withHidden` están en `Builder` (lo que devuelve
`Model.query()`); el tipo congelado `QueryBuilder` de `db.table()` todavía no los declara
(propuesta en `CONTRACT-CHANGES.md`). Para datos de usuarios, consulta a través del modelo.
:::

Más en [Consultas](./database/queries).

## Las columnas `hidden` y `withHidden()`

Las columnas `hidden` de un modelo (p. ej. `password_hash`) se quitan de **toda** lectura
de `Model.query()` (`get`, `first`, `paginate`) y al serializar (SEC-005, corregido).
`withHidden()` las conserva para código interno: no la uses en una consulta cuyo resultado
vaya a una respuesta. Ver [Modelos](./database/models).

## El dinero no es un `number` con decimales

`0.1 + 0.2 !== 0.3`. Guarda importes como **enteros en la unidad menor** (centavos) y
formatea sólo al mostrar. En `app.json` el tipo de campo es `money`. Ver [Dinero](./database/money).

## Editar fuera de un hueco

Lo que el generador escribe se regenera. Tu código va **dentro** de un hueco:

```ts
// @hueco store.handle
// …tu código…
// @fin-hueco
```

- Un cambio fuera de un hueco en un archivo generado lo detecta `sb guard`, y **no** se pierde
  en silencio: `sb generate` (y `sb upgrade`, y la herramienta `generate` del MCP) se niega a
  sobrescribir un archivo cuyo esqueleto ya no coincide con el manifiesto, y no escribe nada.
  Mueve el cambio a un hueco, o corre `sb generate --force`, que antes guarda el archivo entero en
  `.solobrand/orphans/<route>/__file__.txt` (AUD-41). `sb fix` hace lo mismo que `--force`.
- El código dentro de un hueco es **código de confianza**: corre con todo el poder de la petición,
  y un hueco aún podría reasignar la consulta que recibe. `sb guard` / `sb verify` señalan las fugas
  obvias —un hueco con llaves desbalanceadas (cierra el método que lo rodea) o que toca la clase
  (`prototype`, `__proto__`, `setPrototypeOf`, `static { … }`)— y el filtro de dueño y el de borrado
  suave de `index` viven en el esqueleto, fuera del hueco, donde `guard` los ve (AUD-42). El límite
  de verdad son las pruebas de dueño generadas: corre `sb test`, que comprueba que otro usuario
  recibe 404 y no ve ninguna de tus filas.
- Un hueco que ya no existe en la nueva versión del archivo no se borra: queda en
  `.solobrand/orphans` para que lo muevas a mano.
- Los archivos que son sólo tuyos (proveedores, `app/routes/api.ts`, `config/`,
  `web/src/App.tsx`) nunca se sobrescriben.

Corre `sb verify && sb guard` antes de cada commit. Ver [El generador y app.json](./generator).

## `unique` y `exists` necesitan una conexión a la base de datos

El kernel valida un `FormRequest` con el validador que esté enlazado en
`validationTokens.validator`. El validador por defecto no tiene `lookup` (no sabe consultar
D1), así que una regla `unique:...` o `exists:...` termina en un `500`
(`validation.lookup_unavailable`) en vez de validar. Enlaza un validador con `lookup` sobre tu
base de datos antes de usarlas; la receta está en [FormRequests y validación](./validation).

## La configuración falla al arrancar, no a medias

Cada sección de configuración se valida **una vez**, en `app.boot()`. Un valor inválido
tumba el arranque con la ruta exacta (`errors.config.invalid?path=…`), nunca a mitad de una
petición. Dos consecuencias:

- `config.get('a.b')` **lanza** si la ruta no existe (`errors.config.missing`); pregunta antes
  con `config.has('a.b')`.
- Registrar un proveedor después de `boot()` lanza `invalid_state`: regístralos todos en
  `bootstrap/app.ts`.

Ver [Configuración](./configuration) y [Contenedor y proveedores](./container).

## El token CSRF viaja en una cabecera

Las peticiones que llevan la cookie de sesión y cambian algo (`POST`, `PUT`, `PATCH`,
`DELETE`) necesitan el token CSRF. Se entrega en la cabecera de respuesta `X-CSRF-Token` del
login y de `GET /auth/csrf`, y se devuelve en la cabecera `X-CSRF-Token`. Sin él, la respuesta
es `419 csrf_mismatch`. Una petición con `Authorization: Bearer` se juzga **sólo** por el
token de API y no necesita CSRF. El kit de React lo hace por ti. Ver
[CSRF, CORS, cabeceras y límites](./security).

## Sin orígenes no hay CORS

Con `cors.origins` vacío la app es *same-origin*: el middleware `cors` ni siquiera se monta.
Es lo seguro por defecto. Si tu frontend vive en otro dominio, añade su origen exacto en
`config/cors.ts`; `config/cors.ts` no acepta `'*'` (y el middleware `cors` sólo lo admite sin `credentials`); no hay patrones ni sufijos: cada origen se escribe entero.

## Los mensajes son claves, no frases

Todo texto que lee una persona es una clave de traducción con su versión en `lang/es.json` y
`lang/en.json`. Un `AppError` lleva `messageKey`, nunca una frase. Los errores de validación
llevan sus parámetros dentro de la clave, al estilo query string:

```json
{ "errors": { "title": ["validation.max.string?max=255"] } }
```

Usa `parseMessageKey` / `translateErrors` de `@solobrand/validation` (o el kit de React) para
mostrarlos; no los partas a mano. Ver [Respuestas y errores](./responses).

## La clave `APP_KEY` del ejemplo <Badge type="warning" text="abierto: SEC-012" />

`.dev.vars.example` trae `APP_KEY=change-me-to-32-or-more-random-characters`, que mide más de
32 caracteres y hoy **pasa** la comprobación. Si llega a un despliegue, cualquiera puede firmar
URLs de tus archivos. `sb dev` crea un `.dev.vars` con una clave aleatoria: úsala, y en
producción genera otra:

```bash
node -e "console.log(crypto.randomBytes(32).toString('base64url'))"
```

```bash
npx wrangler secret put APP_KEY
```

## Nunca `SOLOBRAND_TESTING` en un despliegue <Badge type="warning" text="abierto: SEC-013" />

`actingAs()` de las pruebas funciona con dos cabeceras (`X-SoloBrand-Test-Principal`,
`X-SoloBrand-Test-Key`) que los guards leen **sólo** si `SOLOBRAND_TESTING=1` y
`SOLOBRAND_TEST_KEY` está puesta. Si alguien pone esas dos variables en una app desplegada
"para depurar", quien conozca la clave puede hacerse pasar por cualquier usuario. Esas
variables viven sólo en la configuración de pruebas. Ver [Pruebas](./testing).

## El bloqueo por cuenta también bloquea al dueño <Badge type="warning" text="abierto: SEC-011" />

Además del límite por correo + IP, hay un contador por cuenta (`maxAttempts × 10` por
ventana) que se revisa **antes** de comprobar la contraseña. Un atacante con varias IPs puede
llenarlo y dejar fuera al dueño, aun con la contraseña correcta, durante la ventana. Está
pendiente de corregir en `@solobrand/auth`; mientras tanto, vigila los eventos de bloqueo y
ofrece la recuperación de contraseña. Ver [Registro e inicio de sesión](./auth/registration).
