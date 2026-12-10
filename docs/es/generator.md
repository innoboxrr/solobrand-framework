---
title: El generador y app.json
outline: deep
---

# El generador y `app.json`

En una app de SoloBrand casi todo el esqueleto **se genera**: describes tus modelos en
`app.json` y `sb generate` escribe la migración, el modelo, los FormRequests, la política,
las rutas, las factories y las pruebas. Tu lógica de negocio va **sólo dentro de los huecos**
que deja el generador, así que puedes cambiar `app.json` y regenerar las veces que quieras sin
perder tu código.

El generador es determinista: el mismo `app.json` produce siempre los mismos bytes. Vive en
`@solobrand/generator` y lo usan la CLI, el [MCP](./mcp) y tus pruebas.

## `app.json`

`app.json` es **la fuente de verdad** de la app. Un ejemplo real (la app de reservas con la que
se prueba el framework de punta a punta):

```json
{
  "$schema": "./node_modules/@solobrand/generator/schema/app.schema.json",
  "app": "bookings",
  "locales": ["en", "es"],
  "auth": {
    "sessions": true,
    "api_tokens": { "scopes": ["bookings:read", "bookings:write"] },
    "verify_email": false,
    "registration": "open"
  },
  "models": {
    "Service": {
      "fields": {
        "name": "string|max:120",
        "duration_minutes": "integer|min:5|max:480",
        "price": "money",
        "active": "boolean"
      },
      "actions": ["index", "show", "store", "update", "destroy"],
      "policy": { "owner": "user_id", "public": ["index", "show"] },
      "has_many": ["Booking"],
      "searchable": ["name"]
    },
    "Booking": {
      "fields": {
        "customer_name": "string|max:120",
        "customer_email": "email",
        "starts_at": "datetime",
        "status": "enum:pending,confirmed,cancelled",
        "notes": "text|nullable"
      },
      "belongs_to": ["Service"],
      "actions": ["index", "show", "store", "update", "destroy"],
      "policy": {
        "owner": "user_id",
        "scopes": {
          "index": "bookings:read",
          "show": "bookings:read",
          "store": "bookings:write",
          "update": "bookings:write",
          "destroy": "bookings:write"
        }
      },
      "events": { "store": "booking.created", "update": "booking.updated" },
      "soft_deletes": true
    }
  }
}
```

::: tip Autocompletado
Apunta `"$schema"` a `schema/app.schema.json` del paquete `@solobrand/generator`: tu editor (y
cualquier IA) valida y autocompleta `app.json` mientras escribes.
:::

### Claves de primer nivel

| Clave | Tipo | Qué es |
|---|---|---|
| `$schema` | `string` | Opcional. Ruta al JSON Schema. |
| `app` | `string` | Nombre en kebab-case; se vuelve el nombre del paquete. |
| `framework` | `string` | Opcional. Rango semver de `@solobrand/*` para el que se escribió. |
| `locales` | `("es" \| "en")[]` | Idiomas de la app. El primero decide los plurales de las tablas, salvo con `naming: "en"`. |
| `naming` | `"en" \| "locale"` | Opcional (P24-135). `"en"`: los modelos se pluralizan en inglés, como todo identificador (`Contact` → `contacts`), sea cual sea el idioma. Sin la clave (o `"locale"`): la regla del primer idioma, como antes (`Contact` → `contactes` en una app `es`), para que las tablas de las apps que ya existen no se muevan. `sb new` escribe `"en"`. El `plural` de un modelo sigue mandando. |
| `currency` | `{ base, display? }` | Monedas ISO 4217: `base`, en la que guarda y cobra; `display`, las otras en que también muestra precios (sólo conversión para mostrar, sin la base ni repetidas). El cron diario de `src/worker.ts` mantiene sus tipos de cambio en `exchange_rates` con el servicio `fx.rates` de SoloBrand (sin costo); `readExchangeRates` y `convert` de `@solobrand/core` los usan. Sin `currency`, o sin la app enlazada a SoloBrand, el cron no hace nada. Si las monedas cambian en el panel (un ajuste en D1), la app provee la parte host `currency` (host 1.1) y el cron la usa antes que `app.json`, que queda como valor por defecto (precedencia: parte host → `currencySourceToken` → `app.json`); `currenciesView` arma la respuesta pública (base, monedas a elegir, tasas con `stale`) y refresca en segundo plano. En el navegador, `useCurrencies(url)`, `<Converted>` y `<ChargedIn>` de `@solobrand/react` muestran el precio convertido («≈», con la fecha de su tasa) y en qué moneda se cobra. Una app anterior recibe el cron con `sb upgrade` (codemod 0.1.18 de `src/worker.ts`). |
| `public` | `{ routes?, requests? }` | Lo que la app abre a cualquiera a propósito (desde 0.1.50): `routes` lista rutas a mano como `"MÉTODO /ruta"` (la ruta como la escribe su archivo, con los prefijos de los grupos de ese archivo: `"GET /api/health"`); `requests`, nombres de FormRequest cuyo `authorize` devuelve `true`. Con `sb verify --strict`, la revisión que corre SoloBrand antes de desplegar un push, cualquier otra ruta a mano fuera de `auth`/`buyer` o request abierto es error, y el error imprime la entrada exacta que hay que añadir. `sb new` lista `GET /api/health`. |
| `auth` | objeto | Qué partes de la autenticación se encienden (abajo). |
| `models` | objeto | Un modelo por clave, en PascalCase singular (`Booking`, `Customer`). |

La validación es **estricta**: una clave desconocida es un error, no se ignora.

### `auth`

| Clave | Valores | Qué hace |
|---|---|---|
| `sessions` | `boolean` | Sesiones con cookie para el navegador. |
| `api_tokens` | `false` \| `{ "scopes": [...] }` | Tokens de API y los alcances que existen (`recurso[:verbo]`, p. ej. `bookings:read`). |
| `verify_email` | `boolean` | Exige verificar el correo. |
| `registration` | `"open"` \| `"invite"` \| `"closed"` | Quién puede registrarse. |

Más en [Autenticación](./auth/) y [Tokens de API y alcances](./auth/tokens).

### Un modelo

| Clave | Tipo | Qué es |
|---|---|---|
| `fields` | `{ campo: FieldSpec }` | Columnas, en snake_case. Ver «Tipos de campo». |
| `belongs_to` | `string[]` | Modelos padre (crea `<padre>_id`). `User` apunta a la tabla de usuarios de auth sin declararla. |
| `has_many` | `string[]` | Modelos hijos. |
| `actions` | `("index" \| "show" \| "store" \| "update" \| "destroy")[]` | Qué endpoints existen. |
| `policy.owner` | `string` | La columna con el id del usuario dueño. Sólo el dueño ve y cambia la fila; otro usuario recibe **404, nunca 403**. |
| `policy.public` | acciones | Acciones que cualquiera puede llamar, sin sesión. |
| `policy.scopes` | `{ acción: alcance }` | El alcance que necesita un token de API para cada acción. |
| `events` | `{ acción: evento }` | Evento del CRM emitido **después** de que la acción sale bien (`booking.created`). Ver [Eventos y el CRM](./events-crm). |
| `soft_deletes` | `boolean` | Borrado suave (`deleted_at`): las filas borradas no existen para la API. |
| `searchable` | `string[]` | Campos para `?q=` en el `index` (hoy se busca en el primero). |
| `ui` | `boolean` | Por defecto `true`: genera también el módulo de React. |
| `labels` | objeto | Opcional (P24-135). Lo que lee una persona, por idioma: `{ "es": { "title": "Contactos", "singular": "Contacto", "fields": { "name": "Nombre" }, "enum": { "status": { "active": "Activo" } } } }`. Los identificadores siguen en inglés y cada catálogo generado (`web/src/modules/<módulo>/i18n.<idioma>.json`) dice su palabra; lo que no diga queda con el identificador humanizado («Name»). Un campo, un enum o un valor que el modelo no tiene es un error. |

::: warning Cerrado por defecto
Lo que `policy` no concede, se niega. No hay forma de «abrir todo»: cada acción pública,
de dueño o por alcance se declara aquí.
:::

### Tipos de campo

Un `FieldSpec` es un texto: el **tipo** primero y luego **modificadores** y **reglas**
separados por `|`: `"string|max:120"`, `"integer|min:1"`, `"money"`, `"enum:a,b,c"`,
`"datetime|nullable"`.

| Tipo | Alias | Notas |
|---|---|---|
| `string` | | Texto corto. |
| `text` | | Texto largo. |
| `email` | | |
| `url` | | |
| `phone` | `phone_e164` | Teléfono en formato E.164. |
| `uuid` | | |
| `integer` | `int` | |
| `bigint` | | |
| `boolean` | `bool` | |
| `date` | | |
| `datetime` | | |
| `json` | | |
| `money` | | Entero en unidades menores (centavos). Ver [Dinero](./database/money). |
| `enum:a,b,c` | | Valores: letras, dígitos, `_ . -`, sin repetir. |

**Modificadores** que entiende el generador: `nullable`, `unique`, `index`, `hidden`,
`min:n`, `max:n`, `default:v`, `required`.

**Reglas** que pasan tal cual al FormRequest: `sometimes`, `between`, `in`, `not_in`, `regex`,
`confirmed`, `same`, `different`, `alpha`, `alpha_num`, `alpha_dash`, `starts_with`,
`ends_with`, `exists`, `numeric`. Ver [todas las reglas](./validation).

Una regla desconocida es un **error**, no un paso silencioso: un `nulable` mal escrito no se
convierte en regla.

### Lo que `app.json` no acepta

`parseSpec` revisa el significado, no sólo la forma, y cada problema trae su ruta JSON
(`models.Booking.fields.total`):

- nombre de app que no sea kebab-case; modelos que no sean PascalCase (≤ 64) o que sean un
  nombre reservado (`Model`, `Promise`, `Request`, `User`…);
- campos que no sean snake_case (≤ 64), que sean una palabra reservada, `id` o las marcas de
  tiempo, o una llave foránea de `belongs_to`;
- declarar la columna `owner` como campo (el dueño sale **siempre** de la sesión);
- relaciones a modelos que no existen; alcances que no estén en `auth.api_tokens.scopes`;
  eventos o acciones de `policy` que no estén en `actions`; `searchable` sobre campos que no
  existen;
- claves `__proto__`, `constructor` o `prototype` en cualquier parte del JSON; valores de
  `enum` o `default` con comillas, barras invertidas o saltos de línea.

```ts
import { parseSpec } from '@solobrand/generator';

const spec = parseSpec(appJsonText); // Result<AppSpec>
if (!spec.ok) {
  // error.code === 'validation_failed'; errors por ruta JSON:
  // { 'models.Booking.fields.total': ['generator.spec.unknown_type?type=…'] }
  console.error(spec.error.errors);
}
```

## Generar

```bash
npx sb generate
```

<Badge type="warning" text="en construcción" /> El comando `sb generate` (alias `sb import`)
todavía no está registrado en la CLI; el motor que llama sí está hecho y probado. Mientras
tanto puedes usarlo desde código:

```ts
import { parseSpec, generate } from '@solobrand/generator';

const spec = parseSpec(appJsonText);
if (spec.ok) {
  const report = await generate(spec.value, fs, { root: '.' });
  // report: { written, unchanged, skipped, orphans, obsolete, files }
}
```

`fs` es un `FileSystem` (`read`, `write`, `list`): el generador no toca el disco por su
cuenta, así corre igual en Node, en el MCP y en pruebas (`memoryFileSystem()`). Con
`{ dryRun: true }` no escribe nada y devuelve lo que cambiaría.

### Qué escribe, por modelo

| Pieza | Archivo | Tipo |
|---|---|---|
| `migration` | `database/migrations/2026_01_01_1000NN_create_<tabla>.ts` | generated |
| `model` | `app/models/<Name>.ts` | generated |
| `request` | `app/http/requests/<nombre>/<Acción><Nombre>Request.ts` (uno por acción) | generated |
| `policy` | `app/policies/<Name>Policy.ts` | generated |
| `routes` | `app/routes/<name>.ts` | generated |
| `factory` | `database/factories/<Name>Factory.ts` | generated |
| `test` | `tests/<name>.test.ts` | generated |

Y una vez por app: `app/http/support.ts`, `database/migrations/index.ts`,
`app/routes/index.ts`, `app/policies/index.ts` y `tests/support.ts` (este último `once`).

- **`generated`**: se regenera cada vez; los huecos se conservan.
- **`once`**: se escribe sólo si falta. Después es tuyo y el generador no lo vuelve a tocar.

<Badge type="warning" text="en construcción" /> Las piezas de frontend (el módulo de React
de cada modelo, `ui: true`) todavía no están en `main`; el generador las salta hasta que lleguen.

### Convenciones del código generado

- Los recursos viven en `/api/<recurso>` (kebab plural): `GET /api/bookings`,
  `GET /api/bookings/:id`, `POST`, `PATCH /api/bookings/:id`, `DELETE` (responde `204`).
- `index` responde `{ data, meta }` y acepta `?page`, `?per_page` (≤ 100) y `?q`.
- Las tablas son el plural en snake_case según el primer idioma: `es` → `Cliente` →
  `clientes`, `Profesional` → `profesionales`; `en` → `Category` → `categories`. Con
  `naming: "en"` siempre en inglés (`Contact` → `contacts`).
- Las migraciones tienen fecha fija y van padres primero, así la salida es idéntica byte a
  byte. Se ordenan después de las de auth (que crean `users`).

### Lo que el código generado garantiza

- **Negar por defecto.** La política sólo concede lo que `app.json` concede.
- **Otro usuario recibe 404.** Las acciones sobre una fila la cargan filtrada por la columna
  del dueño y preguntan al gate con `{ hide: true }`.
- **El dueño sale de la sesión.** La columna `owner` nunca es asignable ni está en las reglas.
- **Sin IDOR por llave foránea.** Un `belongs_to` hacia un modelo con dueño se valida con
  `ownedBy(...)`: el padre debe ser del mismo usuario, o la petición es `422`.
- **Lista blanca de asignación.** La entrada pasa por `pick(input, Model.fillable)` después
  de validar.
- **Toda acción no pública va detrás de `auth`.**
- **Eventos sólo tras el éxito**: un fallo al emitir nunca tumba la petición.

## Huecos

Un hueco es un bloque con nombre dentro de un archivo generado donde va **tu** código:

```ts
// @hueco store.handle
...tu código...
// @fin-hueco
```

Cada FormRequest generado tiene tres huecos por acción: `<acción>.before`,
`<acción>.handle` (precargado con la implementación por defecto) y `<acción>.after`. Así se ve
`app/http/requests/booking/StoreBookingRequest.ts`:

```ts
// Generated by @solobrand/generator from app.json. Edit only inside huecos.
export class StoreBookingRequest extends FormRequest {
  override readonly status = 201;

  override authorize(ctx: HttpContext): Promise<boolean> {
    return allows(ctx, 'store', Booking);
  }

  override rules(ctx: HttpContext): RuleSet {
    return {
      customer_id: ['required', 'integer', ownedBy(ctx, 'customers', 'user_id')],
      date: 'required|datetime',
      party_size: 'required|integer|min:1|max:20',
      total: 'required|money',
      status: 'required|string|in:pending,confirmed,cancelled',
      notes: 'nullable|string',
    };
  }

  override async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>): Promise<Record<string, unknown>> {
    const db = ctx.container.make(dbTokens.database);
    let data = pick<BookingAttrs>(input, Booking.fillable);
    let result: Record<string, unknown>;
    // @hueco store.before
    // @fin-hueco
    // @hueco store.handle
    const at = now(ctx);
    const id = await Booking.query<BookingAttrs>(db).insert({ ...data, user_id: userOf(ctx).id, created_at: at, updated_at: at });
    const row = await Booking.query<BookingAttrs>(db).where('id', id).firstOrFail();
    result = new Booking(row).toJSON();
    // @fin-hueco
    // @hueco store.after
    // @fin-hueco
    await emit(ctx, 'booking.created', result);
    return result;
  }
}
```

Las marcas también existen en otros estilos de comentario, según el archivo: `{/* @hueco … */}`
en JSX, `/* … */`, `#` y `<!-- … -->`.

Reglas de los huecos:

- Fuera de un hueco, un archivo que empieza con `// Generated by @solobrand/generator` es del
  generador: ni formato, ni imports.
- Pon tus ayudantes en archivos tuyos (`app/services/…`) y cárgalos desde el hueco:

  ```ts
  // @hueco store.before
  const { quote } = await import('../../../services/pricing.js');
  data = { ...data, total: await quote(data) };
  // @fin-hueco
  ```
- Un hueco se conserva **por nombre**. Si renombras una acción o un modelo y un hueco ya no
  existe, su contenido no se pierde: va a `.solobrand/orphans/<route>/<name>.txt` y el reporte
  lo dice. Un archivo con marcas rotas se guarda entero como `__file__.txt`.
- Un archivo generado que se editó **fuera** de sus huecos (su esqueleto ya no coincide con el
  manifiesto) nunca se sobrescribe en silencio: `generate` se niega y no escribe nada (`refused` en
  el reporte). Con `--force` (y siempre en `sb fix`) el archivo entero se guarda antes en
  `.solobrand/orphans/<route>/__file__.txt`.
- Los archivos con CRLF (Git para Windows con `core.autocrlf=true`) se leen como LF: los hashes, los
  huecos y `guard` no ven el fin de línea, y un archivo reescrito conserva el que tenía. Los archivos
  nuevos son LF; la plantilla trae un `.gitattributes` con `* text=auto eol=lf`.
- El código de un hueco es código de confianza; el límite son las pruebas de dueño (`sb test`). Ver
  [Trampas](./pitfalls).

## El manifiesto

`.solobrand/manifest.json` registra cada archivo generado:

```json
{
  "version": 1,
  "framework": "0.0.0",
  "spec": "<sha256 de app.json canónico>",
  "files": {
    "app/http/requests/booking/StoreBookingRequest.ts": {
      "hash": "<sha256 con los huecos vacíos>",
      "kind": "generated",
      "generator": "request",
      "huecos": ["store.before", "store.handle", "store.after"]
    }
  }
}
```

El `hash` se calcula **con los huecos vaciados**. Por eso `guard` distingue «cambió el código
dentro de un hueco» (permitido) de «alguien editó el esqueleto» (rechazado). `framework` es la
versión de `@solobrand/generator` que lo escribió. No lo edites a mano.

## verify / guard / audit / fix

Cuatro revisiones que corres antes de cada commit (y que la plantilla trae en
`npm run verify`). Cada hallazgo trae `kind`, `path`, `line` cuando se sabe y un mensaje
traducible.

```bash
npx sb verify   # nada falta ni está desactualizado
npx sb guard    # nadie editó fuera de un hueco
npx sb audit    # nada escrito a mano sin // @a-mano
npx sb fix      # rehace los esqueletos desde app.json, conservando los huecos
```

<Badge type="warning" text="en construcción" /> Los comandos `sb verify | guard | audit | fix`
aún no están registrados en la CLI; las funciones `verify`, `guard`, `audit` y `fix` de
`@solobrand/generator` sí están hechas y probadas.

| Revisión | Hallazgos (`FindingKind`) | Qué detecta |
|---|---|---|
| `verify` | `missing_file`, `stale`, `spec_invalid`, `spanish_identifier` | Archivos que faltan; `app.json` inválido (con ruta JSON y línea); `app.json` cambió y no regeneraste (cada archivo cuyo esqueleto cambiaría, los no generados, los obsoletos); una tabla, columna o índice del esquema final con una palabra en español (ver abajo). |
| `guard` | `edited_outside_hueco`, `unknown_hueco` | Un archivo generado editado fuera de los huecos (con la primera línea distinta); un hueco «colado» que el generador no conoce; marcas rotas; un hueco con llaves desbalanceadas o que toca la clase (`prototype`, `static { … }`; `sb verify` también los reporta). Los archivos `once` son tuyos y no se revisan. |
| `audit` | `hand_rolled_without_mark` | Archivos en `app/routes`, `app/http/requests` o `app/policies` que no vienen del manifiesto y no dicen `// @a-mano`. |
| `fix` | — | Regenera los esqueletos desde `app.json` conservando los huecos; devuelve qué arregló y qué queda. |

Una ruta, FormRequest o política que escribes a mano lleva la marca en su primera línea:

```ts
// @a-mano
import { FormRequest } from '@solobrand/http';
```

Desde código:

```ts
import { verify, guard, audit, fix } from '@solobrand/generator';

const findings = [...(await verify(fs, '.')), ...(await guard(fs, '.')), ...(await audit(fs, '.'))];
for (const f of findings) console.log(`${f.path}:${f.line ?? 1} ${f.kind} ${f.message}`);
```

### El esquema va en inglés (`spanish_identifier`)

Tablas, columnas, índices y código van en inglés; sólo el texto que lee el usuario va en español, por `lang/`. `sb verify` repasa sin ejecutarlas todas las migraciones de la app (`database/migrations/*.ts` y `plugins/<id>/migrations/*.ts`, no las del framework), en orden de nombre, a través de `create`, `table`, `drop`, `dropIfExists`, `rename`, `dropColumn`, `renameColumn` y el DDL común de `raw(sql)` (`CREATE TABLE`, `ALTER TABLE … ADD/DROP/RENAME`, `DROP TABLE`, `CREATE INDEX`). Juzga el esquema **final**, no la historia: una migración que ya corrió en producción no se edita ni se borra, así que una tabla en español se arregla con una migración posterior que crea la inglesa, copia las filas y borra la vieja (o la renombra), y desde ese momento `verify` pasa. Cada hallazgo dice el archivo y la línea de la migración, la tabla, el identificador y la palabra. Una migración que no se puede leer sin ejecutarla (un nombre calculado, un helper que arma las tablas) se salta.

Un `drop`/`dropIfExists` dentro de un bucle se sigue cuando recorre un arreglo literal: `for (const t of ['a', 'b'])`, `for (const t of TABLES)` con un `const TABLES = [...]` del mismo archivo, o `.forEach`. Si el arreglo no se puede leer sin ejecutarlo, `verify` no adivina: lo que existía antes de esa migración quizá ya no está, así que esos nombres no se juzgan y sale **un aviso** `schema_unverifiable` (amarillo, no falla) con cuántos nombres en español quedaron sin juzgar. Escribe el drop con nombres literales y se vuelven a juzgar.

La lista de palabras está en `packages/generator/src/checks/spanish-words.ts` (palabras completas, sin mayúsculas ni acentos, con su plural regular; deja fuera las que también son inglés, como `total`, `color` o `general`). Un nombre propio de verdad se declara en el archivo de la migración que lo introduce:

```ts
// sb-allow-identifier: monterrey
```

## Huecos como datos: `sb huecos`, `sb edit` y quién lee cada contrato

Para que el chat de SoloBrand, el estudio de la app y el Claude del cliente editen el repositorio de
una app sin tocar el esqueleto (P24-121/122, desde 0.1.30):

| Contrato | Qué es | Quién lo produce | Quién lo lee |
|---|---|---|---|
| `huecos@1` (`sb huecos --json`) | Cada archivo del manifiesto con su dueño (`generated`: sólo sus huecos son de la app; `once`: entero de la app), sus huecos (nombre, líneas de apertura y cierre, número de líneas, sha256 del cuerpo), marcadores rotos, huecos desconocidos o faltantes y si el esqueleto fue editado. Todo archivo fuera del manifiesto es de la app | el generador | SoloBrand (estudio y chat, para saber qué puede editar) y la Action de compilación |
| `sb edit --from edits.json` | Ediciones `{file, hueco, body}` (cuerpo de un hueco de un archivo generado) o `{file, contents}` (un archivo entero de la app), aplicadas **todas o ninguna**; luego `guard` sobre el resultado. Rechazos con código estable: `invalid_edit`, `path_not_allowed` (rutas absolutas, `..`, `.solobrand/`, `.git/`, `node_modules/`, `app.json`), `skeleton_is_generated`, `file_missing`, `not_generated`, `broken_markers`, `unknown_hueco`, `duplicate_edit`. Salida 0 aplicado, 1 rechazado, 2 entrada inválida | la CLI | la Action: el chat empuja una rama, la Action corre `sb edit` (si trae `edits.json`), `sb guard`, `sb build` y sólo entonces se fusiona y despliega. No es un servicio de SoloBrand |
| `sb guard --json` | Hallazgos `{kind, path, line, messageKey, params, message}` con salida 0/1 | la CLI | la Action de la app (informativa) y el verificador de SoloBrand (`--strict`) |
| `sb verify --json --strict`, `sb guard --json --strict` (desde 0.1.49) | El mismo sobre (`ok`, `exitCode`, `data.findings`) más `data.framework`, la versión del generador que juzgó; con `--strict` una comprobación que no pudo correr (`semantic_unchecked`) falla en vez de pasar. Un fallo del propio comando también es `ok: false` | la CLI | el verificador de SoloBrand (NodeAppWorkbench), que lo corre sobre el árbol empujado con su CLI fijada: la condición para desplegar un push |
| `conformance/huecos.json` (`@solobrand/generator/conformance/huecos.json`) | Vectores: un texto → sus huecos (nombre, línea, cuerpo, sha256), problemas de marcadores y el esqueleto que hashea el manifiesto | el generador (una prueba lo fija a `scanHuecos`) | la prueba PHP de SoloBrand (`Support/Framework/Huecos.php`), que sólo sirve para la vista previa rápida del editor y debe leer exactamente igual |
| `conformance/ownership.json` (`@solobrand/generator/conformance/ownership.json`, `ownership@1`, desde 0.1.47) | Las rutas protegidas que una app nunca cambia (`.github/**`, el manifiesto, `src/worker.ts`, `.dev.vars*`, `.env*`, `*.pem`) y cómo se lee el estado de un archivo: `protected`, `app`, `generated`, `edited` (cambiado fuera de sus huecos, sin adoptar), `adopted` (un generado que la app tomó: tipo `adopted` en el manifiesto con `base`, el sha256 del último texto del framework, guardado en `.solobrand/base/<ruta>`) y `merge_pending` (existe `.solobrand/merges/<ruta>`) | el generador (una prueba lo fija a `ownershipState` y `protectedPattern`) | el Estudio y su chat, como aviso rápido; la autoridad son `sb guard` y la revisión de SoloBrand antes de desplegar un push |

`sb huecos --json` reporta un archivo adoptado con tipo `adopted` (todas sus líneas son de la app).

La **autoridad es la Action**: la vista previa del editor puede equivocarse, el `guard` de la
compilación no. Un marcador de hueco es una línea entera que **empieza** con un comentario (`//`,
`/*`, `{/*`, `#`, `<!--`) seguido de `@hueco <nombre>` o `@fin-hueco`; un `@hueco` después de código o
sin comentario no es marcador.

## Regenerar sin miedo

El flujo de trabajo de todos los días:

1. Cambia `app.json` (un campo nuevo, una acción, un alcance).
2. `npx sb generate`.
3. Revisa el diff: sólo cambió el esqueleto; tus huecos siguen ahí.
4. `npx sb verify && npx sb guard && npx sb audit && npm test`.

Lo que el motor garantiza (y prueba):

- Generar dos veces seguidas produce **bytes idénticos**.
- Un archivo `once` nunca se sobrescribe.
- Lo que escribiste dentro de un hueco sobrevive a la regeneración.
- Un hueco que ya no existe, o un archivo que `app.json` ya no produce, va a
  `.solobrand/orphans/`: **nunca se pierde ni se sobrescribe** (un segundo huérfano distinto
  se numera).
- Rutas inseguras de una pieza (`../`, absolutas, el manifiesto, los huérfanos) se rechazan, y
  `generate()` vuelve a validar el spec antes de que corra cualquier pieza.
- Los archivos obsoletos se reportan en `obsolete` pero no se borran solos. La CLI los borra sólo con un sí: `sb generate --prune`, o «s» a su pregunta en una terminal interactiva. Antes copia cada uno a `.solobrand/orphans/<cuándo>/<ruta>`, y un «no» queda anotado en `.solobrand/obsolete.json` para un `--prune` posterior (P24-67).

::: tip Para IAs
Una IA que trabaja en tu app sigue las mismas reglas (`AGENTS.md` y `CLAUDE.md` vienen en la
plantilla): cambia comportamiento en `app.json`, escribe sólo en huecos y no da por terminado
nada hasta que `verify`, `guard`, `audit` y las pruebas pasen. Ver [MCP para IAs](./mcp).
:::
