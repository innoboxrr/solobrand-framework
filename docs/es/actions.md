---
title: Acciones
outline: deep
---

# Acciones

En una app de SoloBrand, **todo lo que lee o cambia datos es una acción declarada**: quién puede
correrla, qué tan riesgosa es, cómo se deshace, qué gasta y desde dónde se puede llamar. De esa
declaración salen la ruta de la pantalla, el MCP propio de la app, lo que SoloBrand (su MCP, su
orbe y sus flujos) puede hacer en ella, y las pruebas que lo garantizan. No hay una lista de
herramientas escrita a mano: el catálogo es el código.

## Qué es una acción

Una acción tiene un id permanente con la forma `<módulo>.<verbo>_<sustantivo>`, en snake_case y en
inglés (`bookings.confirm_booking`). Las recetas, los flujos y los clientes MCP guardan ese id, así
que **nunca cambia**: para renombrarla se declara una acción nueva y la vieja se deprecia.

Todas las formas de llamar a una acción pasan por **el mismo ejecutor** (`@solobrand/actions`):

| Superficie | Quién llama | Credencial |
|---|---|---|
| `ui` | La pantalla de la app (una persona que aprieta un botón) | Sólo sesión, nunca una llave |
| `mcp` | El Claude (o cualquier cliente MCP) de un usuario de la app | Su token `sb_` con alcances |
| `solobrand` | El MCP, el orbe y los flujos de SoloBrand | Llamada firmada con la llave de la app |
| `assistant`, `flow` | El asistente y las automatizaciones de la app (fase 2) | — |

Cada resultado tiene la misma forma en todas las superficies:

```json
{ "ok": false, "status": 404, "error": { "code": "not_found", "message": "No encontrado." } }
```

## Declararla en app.json

Lo que no es CRUD se declara en la clave `actions` de `app.json`:

```json
{
  "actions": {
    "bookings.confirm_booking": {
      "label": { "es": "Confirmar reserva", "en": "Confirm booking" },
      "record": "Booking",
      "input": { "note": "string|max:200|nullable" },
      "output": { "status": "enum:pending,confirmed,cancelled" },
      "who": { "owner": true },
      "risk": "review",
      "undone_by": "bookings.update_booking",
      "route": "POST /api/bookings/:id/confirm",
      "events": "booking.confirmed"
    }
  }
}
```

`sb generate` escribe `app/actions/bookings/ConfirmBookingAction.ts`. El contrato y la carga de la
fila (filtrada por su dueño) son esqueleto; tu código va en el hueco:

```ts
async handle(call, input, record) {
  // @hueco bookings.confirm_booking.handle
  const db = call.context.container.make(dbTokens.database);
  await Booking.query<BookingAttrs>(db).where('id', record?.id ?? 0).update({ status: 'confirmed' });
  return { status: 'confirmed' };
  // @fin-hueco
},
```

| Campo | Regla |
|---|---|
| `label` / `description` | `es` **y** `en` |
| `kind` | `read` o `change` (por omisión `read` si la ruta es `GET`) |
| `record` | El modelo de la fila; la acción recibe `id` sin declararlo |
| `input` / `output` | Campos con la sintaxis de `fields`; `secret` tacha el campo en todo lo que se guarda. Sólo los campos de `output` salen |
| `who` | `user`, `owner`, `permission`, `scope`, `public`, `buyer`. Cerrado por defecto; se exige todo lo declarado |
| `risk` | `safe`, `review` o `confirm`. Dinero o irreversible ⇒ `confirm` |
| `autonomy` | `manual`, `assisted` o `auto`; `confirm` nunca es `auto` |
| `undone_by` | La acción que la deshace, `nothing` (lecturas) o `irreversible` |
| `credits` / `services` | `none`, `metered` o `fixed`, con los servicios de SoloBrand que llama |
| `surfaces` | Por omisión, todas |
| `route` | Bajo `/api/`; `:id` sólo si hay `record` |

`sb generate` rechaza una declaración incompleta, un `record` que no existe, `owner` sin
`policy.owner`, un `scope` fuera de `auth.api_tokens.scopes` o un `undone_by` que no está declarado.

## El CRUD ya son acciones

Cada `index`/`show`/`store`/`update`/`destroy` de un modelo es una acción sin escribir nada:
`bookings.list_bookings`, `bookings.show_booking`, `bookings.create_booking`,
`bookings.update_booking` y `bookings.delete_booking`. Están en `app/actions.generated.ts` y las
corre el mismo FormRequest que usa la ruta, con la misma política, las mismas reglas y los mismos
huecos. La pantalla sigue igual: mismas rutas y mismas respuestas. Borrar es `confirm` aunque el
modelo tenga borrado suave, hasta que exista una acción para restaurar.

## Las puertas

El ejecutor aplica estas puertas en orden, en todas las superficies:

1. **Existe**, y su plugin está encendido (`unknown_action`).
2. **Superficie** permitida (`surface_off`).
3. **Principal**: un invitado sólo corre acciones `public` (`unauthenticated`).
4. **Alcance de la llave**: una llave sólo corre acciones que declaran su `scope` (`key_scope`).
5. **La fila**, filtrada por su dueño: la de otro es `not_found`, igual que una que no existe.
6. **Permiso** (`forbidden`).
7. **Entrada** válida (`invalid_input`, con `fields`).
8. **Confirmación** cuando aplica.
9. **Idempotencia** (`idempotency_key`).
10. **Créditos**, y después `handle`, la salida comprobada y la **auditoría**.

Lo que lanza `handle` nunca sale tal cual: el que llama recibe `failed`, y el error va a los logs.

## Riesgo y confirmación

Una acción `confirm` siempre pide el sí de una persona. En pantalla, el clic es ese sí. En cualquier
otra superficie, la primera llamada devuelve la vista previa y un `confirmation_id`, sin correr
nada; la segunda, con `confirm: true` y ese id, la corre. El id sirve **una sola vez**, está atado a
quien lo pidió y exactamente a esa entrada, y caduca a los diez minutos.

La auditoría (`sb_action_invocations`) guarda cada llamada que no es una lectura de pantalla, con
los campos `secret` tachados. Se purga a los 90 días en el cron diario (`pruneActions`).

## Créditos y topes

Una acción que llama servicios de SoloBrand gasta créditos del workspace dueño de la app. Lo que
gastan **los usuarios finales** (MCP, asistente, flujos, y los compradores en cualquier superficie)
necesita un tope por usuario y por día. **Sin tope, la acción no se enciende**: responde
`credit_cap_missing` y no aparece en la lista. Pasado el tope responde `credit_cap_reached`. Los
invitados nunca gastan. El dueño fija el tope desde la consola de SoloBrand.

## Las puertas de la app: SoloBrand y su propio MCP

`sb new` monta dos puertas en `app/routes/solobrand.ts`:

- **Puerta A**, `POST /api/solobrand/actions`: SoloBrand corre las acciones a nombre de uno de los
  `APP_MANAGERS` de la app **con su correo verificado** (con registro abierto, alguien podría
  registrar primero el correo de un manager), con llamadas firmadas con `SOLOBRAND_ACTIONS_KEY`. SoloBrand genera esa
  llave por app al desplegarla. Sin llave, la puerta responde 503, y también si la llave es igual a
  cualquier otra `SOLOBRAND_*KEY` de la app: una llave filtrada nunca abre dos puertas. **Nunca copies
  la llave de otra app**: un clon recibe la suya. Todo `services.call` que haga la acción dentro de esa llamada
  (también lo que deje en `waitUntil`, y en la vista previa) lleva `X-SoloBrand-Call` con el id que SoloBrand
  firmó: SoloBrand cobra ese gasto a la llamada y al tope de su llave. Fuera de la puerta A nunca se manda, y el
  manifiesto lo anuncia con `capabilities.actions.call_header: true`.
- **Puerta B**, `/mcp`: el MCP propio de la app, para la IA de sus usuarios, con sus tokens `sb_`.
  **Nace apagada** y un clon también nace apagado. El dueño la enciende desde SoloBrand, primero para
  su **equipo** y después para sus **clientes**:
  - **Equipo** es quien tiene `mcp.team` en el gate de la app (la app lo define con sus roles) o un
    correo **verificado** en `APP_MANAGERS`. Tener cuenta en la app no basta.
  - **Clientes** son todos los demás usuarios de la app, incluidos los que se registran solos
    (registro abierto), no sólo los compradores. Todo lo que gastan en créditos va con tope.

`/.well-known/solobrand.json` anuncia las dos puertas, pero nunca dice si la puerta B está encendida.

## El candado: toda ruta que escribe es una acción

Bajo `sb verify --strict` (la revisión que SoloBrand corre antes de desplegar), cada
`post`/`put`/`patch`/`delete` de `app/routes`, y cada una que un plugin registre en `routes` o
`publicRoutes` de `plugins/<id>/app/`, debe cumplir una de tres cosas:

- ser la ruta de una acción (`screenAction(...)` importado de `@solobrand/actions`, o un `resource`
  con las clases generadas);
- estar en `actions_exempt` de `app.json`, con su razón (por ejemplo, el webhook de un proveedor);
- estar en `.solobrand/actions-baseline.json`, si la app es anterior a las acciones.

Una ruta con el camino calculado nunca pasa. La prueba generada `tests/actions.contract.test.ts`
comprueba lo mismo en ejecución, también para las rutas de los plugins. Las rutas que montan los
proveedores del framework (`/auth/*`, las de compradores de `@solobrand/buyers`, `/api/plugins/*`)
no entran en ninguna de las dos revisiones. Un plugin cuyo `routes` es una función definida en otro
lado no se puede leer y no pasa: escríbela en la entrada.

## Plugins

Un plugin declara sus acciones en `plugin.json` (`actions`), con su código en la entrada de la app.
Con el plugin apagado, sus acciones no existen en ninguna superficie, igual que sus rutas dan 404.

La ruta de una acción lleva el `:id` del registro y, si hace falta, otros parámetros con nombre en minúsculas
(`/variants/:variant`), cada uno declarado en `input`: el parámetro de la ruta gana sobre el cuerpo. Una acción que
crea algo declara `"status": 201` y su ruta responde 201, como antes.

Un plugin escrito para 0.1 (`"framework": "^0.1.13"`) sigue cabiendo en una app en 0.2: el contrato de plugins
no cambió. Un plugin que declara `actions` pide `^0.2`.

Una acción que borra sin devolver nada declara `"status": 204`. Los campos pueden ir en camelCase (`priceCents`). Si
su ruta necesita un límite por IP, lo declara en `"middleware": ["public-form"]`: corre sólo en la pantalla, después de
la sesión y de la puerta del plugin. Un middleware que contesta antes de la acción es código de la app, no del plugin:
revísalo como tal. Los
errores llevan los textos de la app (los de sus plugins incluidos), no la clave. Una acción de comprador responde al
comprador aunque el navegador tenga además una sesión del equipo.

## Apps existentes

`sb upgrade` a 0.2.0 suma `@solobrand/actions`, la purga diaria y la lista base con las rutas que hoy
escriben sin ser acción, las de la app y las de sus plugins. Si tu app quedó en 0.2.0 sin la lista
(el codemod de 0.2.0 fallaba al subir desde 0.1.x), `sb upgrade` a 0.2.1 la escribe. La base **sólo baja**: cada ruta que migras a una acción sale de ella, y una
ruta nueva fuera de ella hace fallar `--strict`. Las puertas A y B no se montan solas en una app
existente, porque su `app/kernel.ts` es suyo: copia `app/routes/solobrand.ts` de una app nueva y
llama `solobrandRoutes(router)` en el kernel.

::: warning Apps creadas con 0.2.0 a 0.2.3
Su `app/routes/solobrand.ts` no deja que la consola de SoloBrand encienda la puerta B. Es una línea:

```ts
const doorA = solobrandActions({ actions: catalog, actor: manager, operations: mcpSettingsOperations() });
```

`mcpSettingsOperations` se importa de `@solobrand/mcp/runtime`.
:::

## Trampas

- **Una llave en la pantalla**: una ruta de acción con un token responde `surface_off`; las llaves
  usan `/mcp`.
- **Un `load` que no filtra por dueño** deja ver filas ajenas. El generado filtra; si lo escribes a
  mano, filtra tú y devuelve `null` (404), nunca 403.
- **Una acción `who.user` sin `scope`** no se puede correr con ninguna llave (falla cerrado).
- **Un correo en `APP_MANAGERS` sin verificar no da nada**: ni la puerta A ni `team.manage` ni el
  equipo de la puerta B.
- **La salida `secret` sale tachada** por las puertas A y B (también en la auditoría y en lo guardado
  para idempotencia); sólo la pantalla la entrega.
- **`confirm`, `confirmation_id` e `idempotency_key`** son argumentos de las puertas: una acción cuyo
  `input` usa esos nombres no se ofrece por MCP.
