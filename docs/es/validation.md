---
title: FormRequests y validación
outline: deep
---

# FormRequests y validación

En SoloBrand una ruta apunta a una **FormRequest**: una clase con `rules`, `authorize` y
`handle`. Es la `FormRequest` de Laravel con el controlador dentro: la petición se autoriza, se
valida y se maneja en el mismo archivo, así que no hay un controlador gordo que se desvíe de
sus reglas. Las reglas son las de Laravel (`'required|email|max:255'`) y los errores son
**claves de traducción** por campo, que la respuesta traduce a `es` o `en`.

## FormRequests

```ts
// app/http/requests/StoreInvoiceRequest.ts
import { FormRequest, type HttpContext } from '@solobrand/http';
import type { RuleSet } from '@solobrand/validation';

export class StoreInvoiceRequest extends FormRequest {
  override readonly status = 201;

  override rules(): RuleSet {
    return {
      customer_email: 'required|email|max:254',
      total: 'required|money|min:1',
      due_on: 'nullable|date',
      notes: 'sometimes|string|max:2000',
    };
  }

  override authorize(ctx: HttpContext): boolean {
    return ctx.user !== null;
  }

  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>) {
    // input sólo tiene customer_email, total, due_on y notes — ya validados y convertidos.
    return { id: 1, ...input };
  }
}
```

`sb make:request StoreInvoice` escribe el esqueleto en `app/http/requests/`. Las que salen de
`app.json` las escribe [el generador](./generator), con huecos para tu lógica.

### El pipeline

El kernel corre cada `FormRequest` en este orden:

1. **`authorize(ctx)`** — si no devuelve exactamente `true`, la respuesta es `403 forbidden`.
2. **`rules(ctx)`** — si hay reglas, se lee el cuerpo (una vez) y se valida.
3. **Validación** — la *query string* y el cuerpo (el cuerpo gana) contra las reglas. Si falla:
   `422 validation_failed` con los errores por campo.
4. **`handle(ctx, input)`** — recibe sólo los campos con reglas, congelados.

::: info Autorizar antes de validar
A diferencia de Laravel, `authorize` corre **antes** de validar y no ve el `input`. Así quien
no está autorizado no puede usar los errores de validación (por ejemplo, de `unique`) para
sondear qué datos existen.
:::

### Lo que devuelve `handle`

| `handle` devuelve | Respuesta |
|---|---|
| Datos (objeto, lista, `null`…) | `{ "data": … }` con el estado `status` (200 por defecto) |
| `undefined` | `{ "data": null }` |
| Datos con `status = 204` | `204` sin cuerpo |
| Un `Response` | Pasa tal cual |

```ts
override readonly status = 201;   // store
override readonly status = 204;   // destroy: sin cuerpo
```

Ver [Respuestas y errores](./responses) para el sobre `{ data, message?, errors?, meta? }`.

### El cuerpo de la petición

`ctx.body()` lee el cuerpo **una vez** (y lo guarda) en JSON, `application/x-www-form-urlencoded`
o `multipart/form-data`. El tamaño se cuenta sobre el *stream*, así que un `Content-Length` falso
no lo salta: por encima de `maxBody` (1 MiB por defecto) la respuesta es `413`. Las claves
repetidas (o `key[]`) se juntan en listas, y `__proto__` es una clave más, nunca un prototipo.

## Autorizar

`authorize` es **cerrado por defecto**: la clase base devuelve `false`. Una `FormRequest` que
olvida `authorize` responde 403 a todo el mundo, nunca queda abierta.

```ts
override authorize(ctx: HttpContext): boolean {
  return ctx.user !== null;          // cualquier usuario autenticado
}
```

Puede ser asíncrono, y es el sitio natural para preguntar a una
[política o gate](./authorization):

```ts
override async authorize(ctx: HttpContext): Promise<boolean> {
  return ctx.user !== null && ctx.user.emailVerifiedAt !== null;
}
```

::: warning Exactamente `true`
Un valor «truthy» que no es `true` (`1`, `'yes'`, un objeto) cuenta como **no autorizado**.
:::

Para una ruta pública, dilo explícitamente:

```ts
override authorize(): boolean {
  return true; // público a propósito
}
```

## Reglas

`rules()` devuelve un `RuleSet`: campo → reglas. Las reglas de un campo son un **string con
barras** o una **lista** que mezcla strings y objetos `Rule`:

```ts
override rules(): RuleSet {
  return {
    name: 'required|string|max:120',
    email: ['required', 'email', unique('users', 'email')],
    age: 'nullable|integer|between:13,120',
    password: 'required|string|min:8|confirmed',
    code: ['required', 'regex:/^(A|B)-\\d+$/'], // en una lista, cada string es UNA regla
  };
}
```

`rules(ctx)` recibe el contexto y puede ser asíncrono, por si las reglas dependen de la petición
(por ejemplo, ignorar el registro actual en `unique` al actualizar).

### Cómo se aplican

- **Asignación masiva imposible**: sólo los campos con reglas llegan a `input`. Una clave que no
  está en `rules()` no pasa nunca. Las claves se leen como propiedades propias: `constructor`,
  `toString` o `__proto__` nunca «existen» por herencia.
- **Primer fallo**: cada campo se detiene en su primera regla que falla (así `unique` nunca
  consulta un valor que ni siquiera es un correo). Se informan **todos** los campos que fallan.
- **Conversiones**: `integer`, `numeric` y `money` convierten strings numéricos en números;
  `boolean` convierte `true/false/1/0/'1'/'0'/'true'/'false'`. `input` lleva el valor convertido.
- **Tamaños**: `min`, `max` y `between` comparan el **valor** si el campo tiene `integer`,
  `numeric` o `money` (en cualquier posición), el **número de elementos** en listas y los
  **caracteres** (puntos de código, no unidades UTF-16) en strings.
- **Un cuerpo que no es objeto** (lista, string, `null`) no tiene campos.

### Presencia: `required`, `nullable`, `sometimes`

| El campo… | sin marcas | `required` | `nullable` | `sometimes` |
|---|---|---|---|---|
| no viene | se omite | **error** `validation.required` | se omite | se omite (aunque lleve `required`) |
| es `null` | corre las reglas | **error** | pasa como `null` | corre las reglas |
| es `''` o sólo espacios | corre las reglas | **error** | pasa como `null` | corre las reglas |
| es `[]` | corre las reglas | **error** | corre las reglas | corre las reglas |

Las marcas cuentan estén donde estén en la lista del campo.

::: tip `''` sin `nullable`
Sin `nullable`, un string vacío corre las reglas: `''` pasa `string` pero falla `email`. Si un
campo de formulario puede venir vacío, ponle `nullable`.
:::

## Reglas disponibles

Todas las reglas que trae `@solobrand/validation`. Cada una indica su clave de mensaje (con sus
parámetros entre llaves); los textos en `es` y `en` vienen en el paquete.

### Presencia

#### `required`

El campo debe venir y no estar vacío (`null`, string en blanco o lista vacía fallan).
Clave: `validation.required`.

#### `nullable`

`null` y los strings en blanco pasan como `null` y el resto de reglas no corre.

#### `sometimes`

Si el campo no viene, se omite siempre (incluso con `required`). Si viene, se valida.

#### `bail`

No hace nada: cada campo ya se detiene en su primer fallo. Existe para que las reglas copiadas
de Laravel funcionen tal cual.

### Tipos y conversiones

#### `string`

Debe ser un string. Clave: `validation.string`.

#### `integer`

Un entero seguro (número o string como `"42"`, `"-3"`); se convierte a `number`. Activa la
comparación numérica de `min`/`max`/`between`. Clave: `validation.integer`.

#### `numeric`

Un número finito (número o string como `"3.14"`, `"1e3"`); se convierte a `number`. Activa la
comparación numérica. Clave: `validation.numeric`.

#### `boolean`

`true`, `false`, `1`, `0`, `'1'`, `'0'`, `'true'`, `'false'`; se convierte a `boolean`.
Clave: `validation.boolean`.

#### `array`

Debe ser una lista. Clave: `validation.array`.

#### `money`

Un importe en **unidades menores** (un entero: centavos), nunca decimales; se convierte a
`number`. Activa la comparación numérica. Ver [Dinero](./database/money). Clave:
`validation.money`.

```ts
total: 'required|money|min:1'   // "1999" → 1999 (19,99)
```

#### `json`

Un string que es JSON válido (el valor no se parsea). Clave: `validation.json`.

### Formatos

#### `email`

Un correo válido, de hasta 254 caracteres (parte local de hasta 64, sin puntos al principio,
al final o dobles). Clave: `validation.email`.

#### `url`

Una URL `http` o `https` con host, sin espacios, de hasta 2048 caracteres. `javascript:` y
`data:` no pasan. Clave: `validation.url`.

#### `uuid`

Un UUID en formato `8-4-4-4-12` hexadecimal. Clave: `validation.uuid`.

#### `date`

Una fecha `AAAA-MM-DD` que existe en el calendario (`2026-02-30` falla). Clave:
`validation.date`.

#### `datetime`

Fecha y hora ISO 8601: `2026-11-28T10:30`, `2026-11-28 10:30:00`, con segundos, fracciones y
zona (`Z`, `+02:00`) opcionales. Clave: `validation.datetime`.

#### `phone_e164`

Un teléfono en formato internacional E.164: `+` y de 2 a 15 dígitos (`+5215512345678`).
Clave: `validation.phone_e164`.

#### `alpha`

Sólo letras (Unicode, con acentos). Clave: `validation.alpha`.

#### `alpha_num`

Sólo letras y números (Unicode). Clave: `validation.alpha_num`.

#### `alpha_dash`

Letras, números, guiones y guiones bajos. Clave: `validation.alpha_dash`.

#### `regex:patrón`

El valor (texto o número) debe cumplir el patrón. Admite `/patrón/flags` con los flags `i`,
`m`, `s`, `u`, `v`. Clave: `validation.regex`.

```ts
code: ['required', 'regex:/^[A-Z]{3}-\\d{4}$/i']
```

::: warning Usa la forma de lista
En un string con barras, `|` separa reglas. Si tu patrón tiene `|`, pon la regla como un
elemento de una lista: `['regex:/^(a|b)$/']`.
:::

#### `starts_with:a,b,…`

Debe empezar con alguno de los valores. Clave: `validation.starts_with` <code v-pre>{values}</code>.

#### `ends_with:a,b,…`

Debe terminar con alguno de los valores. Clave: `validation.ends_with` <code v-pre>{values}</code>.

### Tamaño

`min`, `max` y `between` miden según el campo: el **valor** si el campo tiene `integer`,
`numeric` o `money`; los **elementos** de una lista; los **caracteres** de un string. La clave
lleva el tipo de medida al final (`.numeric`, `.string`, `.array`).

#### `min:n`

Al menos `n`. Claves: `validation.min.string`, `validation.min.numeric`,
`validation.min.array` <code v-pre>{min}</code>.

#### `max:n`

Como mucho `n`. Claves: `validation.max.string`, `validation.max.numeric`,
`validation.max.array` <code v-pre>{max}</code>.

#### `between:a,b`

Entre `a` y `b`, ambos incluidos (`a` no puede ser mayor que `b`). Claves:
`validation.between.string`, `validation.between.numeric`, `validation.between.array`
<code v-pre>{min} {max}</code>.

```ts
age: 'required|integer|between:13,120',   // compara el número
tags: 'required|array|max:5',             // cuenta elementos
title: 'required|string|between:3,120',   // cuenta caracteres
```

### Listas y comparaciones

#### `in:a,b,…`

El valor debe ser uno de los de la lista (se compara como texto). Si el valor es una lista, no
vacía, **todos** sus elementos deben estar. Clave: `validation.in`.

```ts
status: 'required|in:draft,sent,paid'
```

#### `not_in:a,b,…`

El valor no puede ser ninguno de la lista (en una lista, ninguno de sus elementos). Clave:
`validation.not_in`.

#### `confirmed`

Debe venir un campo `<campo>_confirmation` con el mismo valor (como el de contraseñas).
Clave: `validation.confirmed`.

```ts
password: 'required|string|min:8|confirmed'   // exige password_confirmation
```

#### `same:otro`

Debe ser igual al campo `otro`. Clave: `validation.same` <code v-pre>{other}</code>.

#### `different:otro`

Debe ser distinto del campo `otro` (que debe venir). Clave: `validation.different`
<code v-pre>{other}</code>.

### Base de datos

#### `unique:tabla,columna[,ignorarId[,columnaId]]`

No puede existir ya una fila con ese valor. Para actualizar, ignora la fila actual. También
como objeto: `unique(tabla, columna, { ignore, idColumn })`. Clave: `validation.unique`.

```ts
import { unique } from '@solobrand/validation';

override rules(ctx: HttpContext): RuleSet {
  return {
    email: ['required', 'email', unique('users', 'email', { ignore: ctx.params.id })],
  };
}
```

#### `exists:tabla,columna`

Debe existir una fila con ese valor. Con una lista (hasta 100 valores), deben existir **todos**
los valores distintos. También como objeto: `exists(tabla, columna)`. Clave:
`validation.exists`.

```ts
import { exists } from '@solobrand/validation';

customer_id: ['required', 'integer', exists('customers', 'id')],
```

Las dos reglas mandan SQL parametrizado (`SELECT COUNT(*) FROM "t" WHERE "c" = ?`), nunca
concatenan el valor. Los nombres de tabla y columna deben ser identificadores simples
(`^[A-Za-z_][A-Za-z0-9_]{0,63}$`) o la regla falla al definirse. Un valor que no es escalar
falla sin consultar.

::: warning Necesitan una consulta a la base de datos
`unique` y `exists` consultan a través de `ValidationContext.lookup`. Si el validador no tiene
`lookup`, lanzan `AppError('internal', 'validation.lookup_unavailable')` (un 500, no un 422).
El kernel usa el validador ligado en `validationTokens.validator` (si no hay, uno sin
`lookup`), así que liga uno que pase la consulta a tu D1. Ver la receta
[en «Validar fuera de una petición»](#un-validador-con-acceso-a-d1).
:::

### Reglas propias

`extend(nombre, fábrica)` registra una regla que puedes usar por nombre en los strings. Los
nombres son identificadores en minúscula y no puedes reemplazar una regla incorporada. Una
regla puede devolver un valor convertido (`{ ok: true, value }`).

```ts
import { createValidator, type Rule } from '@solobrand/validation';

const validator = createValidator();
validator.extend('slug', (): Rule => ({
  name: 'slug',
  validate: (value) =>
    typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
      ? { ok: true }
      : { ok: false, messageKey: 'app.validation.slug' },
}));

// 'required|slug'
```

También puedes poner un objeto `Rule` directamente en la lista de un campo, sin registrarlo.
Añade el texto de su clave en `lang/es.json` y `lang/en.json`.

### Lo que no hay todavía <Badge type="warning" text="en construcción" />

Esta versión no trae campos anidados ni comodines (`address.city`, `items.*`), reglas
condicionales (`required_if`, `required_with`), reglas de archivo (`file`, `image`) ni valores
con comas entre comillas en `in:`. Valida esos casos en `handle` o con una regla propia.

## Mensajes de error

Un fallo de validación es un `AppError('validation_failed')` (422) cuyo `errors` es
`campo → claves[]`. Cada entrada es una clave de traducción con sus parámetros en estilo
*query string*:

```text
validation.required
validation.max.string?max=255
validation.between.numeric?min=1&max=10
validation.same?other=password
```

El kernel las traduce según `Accept-Language` (`es` o `en`) antes de responder, con
`attribute` = nombre del campo:

```json
{
  "data": null,
  "message": "Los datos enviados no son válidos.",
  "errors": {
    "email": ["Debe ser un correo electrónico válido."],
    "title": ["No debe tener más de 120 caracteres."]
  }
}
```

### Cambiar un texto

Los textos están en el paquete (`messages`, `es`, `en`; también `messages/es.json` y
`messages/en.json`) y usan <code v-pre>{param}</code>. Los del framework sólo se añaden donde
tu app no tiene los suyos, así que para cambiar uno basta con definir la misma clave en
`lang/es.json` / `lang/en.json`:

```json
{
  "validation.required": "No puedes dejar este campo vacío."
}
```

### Trabajar con las claves

```ts
import { formatMessageKey, parseMessageKey, translateErrors } from '@solobrand/validation';

formatMessageKey('validation.max.string', { max: 255 }); // "validation.max.string?max=255"
parseMessageKey('validation.max.string?max=255');        // { key: 'validation.max.string', params: { max: '255' } }
translateErrors(error.errors, app.i18n.t.bind(app.i18n)); // campo → textos
```

En el frontend, `@solobrand/react` muestra los errores que ya llegan traducidos en la
respuesta (ver [Frontend](./frontend)).

## Validar fuera de una petición

El validador es una pieza normal: créalo con `createValidator()` y llama a `validate(input,
rules, ctx?)`. Devuelve un `Result`: nunca lanza por un dato malo.

```ts
import { createValidator } from '@solobrand/validation';

const validator = createValidator();
const result = await validator.validate(row, {
  email: 'required|email',
  total: 'required|money',
});

if (!result.ok) {
  return result;              // AppError('validation_failed') con errors por campo
}
result.value.data;            // sólo email y total, ya convertidos
```

Una regla mal escrita (`max:abc`, una regla que no existe, una tabla con `;`) **no** es un error
de entrada: es un fallo de tu código y lanza `AppError('internal')`.

### Un validador con acceso a D1

Para que `unique` y `exists` funcionen dentro de las FormRequests, liga en un proveedor un
validador que pase siempre un `lookup` sobre tu base de datos:

```ts
// app/providers/AppServiceProvider.ts (dentro de register)
import { createValidator, validationTokens, type Validator } from '@solobrand/validation';
import { dbTokens, type Primitive } from '@solobrand/db';

app.singleton(validationTokens.validator, (c): Validator => {
  const base = createValidator();
  const lookup = async (sql: string, params: readonly unknown[]): Promise<number> => {
    const row = await c.make(dbTokens.database).first(sql, params as readonly Primitive[]);
    return Number(row ? Object.values(row)[0] : 0);
  };
  return {
    extend: (name, factory) => base.extend(name, factory),
    validate: (input, rules, ctx = {}) => base.validate(input, rules, { lookup, ...ctx }),
  };
});
```

`validatorToken` de `@solobrand/http` es el mismo símbolo que `validationTokens.validator`: lo
que ligues en uno lo ve el otro.
