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
| `mcp` | El Claude (o cualquier cliente MCP) de un usuario de la app | Su token `sb_` con alcances, o su conexión OAuth |
| `solobrand` | El MCP, el orbe y los flujos de SoloBrand | Llamada firmada con la llave de la app |
| `assistant` | El asistente de la app, con quien tiene la sesión abierta | La sesión de esa persona |
| `flow` | Las automatizaciones de la app (fase 2) | — |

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

### Aprobaciones por persona en el MCP de la app

Lo delicado que pide un asistente por `/mcp` lo aprueba una persona **en la app, con su sesión**. La primera llamada
no hace nada y devuelve la vista previa, un `confirmation_id` y `approval_url`, un enlace a «Tus conexiones»
(`/auth/oauth/connections`). Ahí la persona ve qué se va a hacer, sobre qué y con qué datos, y aprueba o rechaza. El
asistente repite entonces la llamada con `confirm: true` y ese id. La aprobación vale una vez, 15 minutos, para esa
llave, esos datos y esa vista previa; lo que nadie contesta caduca a los 3 días. Todo queda en la auditoría.

Leer nunca espera. **Un cambio espera siempre, salvo que su declaración diga `approval: "none"`**: ni un verbo inofensivo ni
unos datos inocentes lo sueltan. `none` no se acepta con `money`, `risk: "confirm"`, lo irreversible ni lo que borra. El CRUD
de un modelo lo dice en `policy.approval` (`{ "store": "none", "update": "none" }`); borrar espera siempre.

Una llave tampoco lo salta por la ruta propia del CRUD (`policy.scopes`): si la acción espera a una persona, ahí
contesta 403, como en la ruta de pantalla de cualquier acción. La sesión de una persona sigue igual.

| `approval` | Qué dice |
|---|---|
| `delete`, `publish`, `write`, `purchase`, `money`, `access` | Espera a una persona, y ésa es la razón que ve |
| `generates` | Sólo crea una propuesta con IA (servicios `ai.*`), dentro del tope: va en dos pasos, sin esperar a nadie |
| `none` | Lo revisaste y corre solo. No se acepta con dinero, `confirm`, lo irreversible o lo que borra |

Si la acción tiene `preview`, que diga lo mismo para lo mismo: una hora o un número al azar harían que lo aprobado
nunca coincida. En la pantalla, en el asistente de la app y en SoloBrand nada cambia.

## Créditos y topes

Una acción que llama servicios de SoloBrand gasta créditos del workspace dueño de la app. Lo que
gastan **los usuarios finales** (MCP, asistente, flujos, y los compradores en cualquier superficie)
necesita un tope por usuario y por día. **Sin tope, la acción no se enciende**: responde
`credit_cap_missing` y no aparece en la lista. Pasado el tope responde `credit_cap_reached`. Los
invitados no gastan, salvo en la acción pública de un plugin que lo declara con su tope
([`public_credits`](plugins.md#una-acción-pública-que-gasta-créditos-public_credits)). El dueño fija el tope desde la consola de SoloBrand.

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

  - Una persona entra con un token `sb_` o **iniciando sesión** (ver abajo).

`/.well-known/solobrand.json` anuncia las dos puertas, pero nunca dice si la puerta B está encendida.

## Conectar un asistente iniciando sesión (OAuth 2.1)

Con la puerta B encendida, una persona agrega la dirección `https://<tu-app>/mcp` en su Claude, entra a
la app con su cuenta y decide qué le permite. No copia ninguna llave. La app es su propio servidor de
autorización: no hay nada que registrar en otro lado.

Para que exista hacen falta tres cosas:

1. `oauth: true` en `appMcp` y sus rutas montadas (`sb new` ya las trae en `app/routes/solobrand.ts`).
2. Alcances declarados en `app.json` → `auth.api_tokens.scopes`. Con `api_tokens: false` no hay OAuth.
   `npx sb scopes` enseña los que faltan y `npx sb scopes --write` los declara (ver abajo).
3. La puerta B encendida para esa persona (equipo o clientes). Apagada, todas estas rutas dan 404.

**Los alcances por omisión.** `sb scopes --write` escribe en app.json `<módulo>:read` para las lecturas y
`<módulo>:write` para lo demás. Quedan a la vista: cámbialos o quítalos. No toca, y te lista, lo que tiene que
decidir una persona: el equipo y las llaves, el dinero, los datos de personas (un modelo con correo o
teléfono, o cualquier campo `secret`), lo que llega a personas de fuera (correo, mensajes, publicaciones), lo de los
compradores y los modelos sin dueño, donde un alcance abriría la acción **también a cualquier usuario con
sesión**. `sb verify` avisa mientras haya acciones esperando el suyo. Para que una acción no llegue a ningún
asistente, quita `mcp` de sus `surfaces`.

Si ninguna acción de la app lleva un alcance declarado, la puerta B no se deja encender (`conflict`,
`no_scoped_actions`): nadie podría conectarse. `mcp.settings.get` dice en `serves` a cuántas acciones llegaría
un asistente, para el equipo y para los compradores.

La página de consentimiento enseña, por cada alcance, **las acciones que esa persona podría correr**, y a
dónde se entrega el acceso. Puede quitar alcances antes de aceptar. Cada quien ve y termina sus conexiones en
`/auth/oauth/connections`.

| Pieza | Regla |
|---|---|
| Acceso | Un token `sboa_` que dura una hora y sólo abre `/mcp` de ese dominio: nunca `/api/*` |
| Renovación | Un token `sbor_` de un solo uso que cambia en cada renovación; usarlo dos veces termina la conexión |
| Duración | 30 días sin renovarse, y 90 en total; después se vuelve a pedir permiso |
| Se termina sola | Al cambiar o recuperar la contraseña, y con `tokens.revokeAll(userId)` al dar de baja a alguien |
| Código | PKCE `S256` obligatorio, 60 segundos, un solo uso |
| Límites y topes | Los mismos: 60 peticiones por minuto por conexión, y el mismo tope de créditos por persona y día, sumado con sus tokens `sb_` |

**A dónde puede ir el acceso.** Cualquiera puede registrar un cliente y ponerle «Claude», así que el nombre no
prueba nada. Lo que protege a la persona es que el acceso sólo se entrega a `claude.ai`, a `claude.com`, a
`chatgpt.com` o a un programa de su propia computadora (`localhost`). Así Claude y ChatGPT se conectan sin
configurar nada. En `chatgpt.com` sólo valen las dos rutas donde ChatGPT recibe el permiso según la documentación
de OpenAI, `/connector_platform_oauth_redirect` y `/connector/oauth/<id>`, sin consulta: ahí también hay páginas
de las personas (chats compartidos, GPTs), y un código que llegara a una de ellas podría leerlo otro. Se compara
el nombre exacto: `www.chatgpt.com`, `chat.openai.com` o `chatgpt.com:8443` no entran.
Para admitir otro cliente web, nombra su dominio exacto:

```ts
const doorB = appMcp({ actions: catalog, name: spec.app, oauth: { redirectHosts: ['chat.ejemplo.com'] } });
// o sólo una ruta de ese dominio (patrones anclados ^\/…$):
const doorB2 = appMcp({ actions: catalog, name: spec.app, oauth: { redirectHosts: [{ host: 'chat.ejemplo.com', paths: [/^\/oauth\/callback$/] }] } });
```

### Los compradores conectan el suyo

Si la app usa `@solobrand/buyers`, sus compradores conectan su asistente igual, con el enlace por correo o el
Google con el que ya entran a la tienda. No hay que montar nada más. Hacen falta dos cosas:

1. El dueño encendió la puerta B para **clientes**.
2. Las acciones de comprador declaran su alcance: `"who": { "buyer": true, "scope": "orders:read" }`, y ese
   alcance está en `auth.api_tokens.scopes`. Sin alcance, ningún asistente las ve.

Un comprador sólo ve acciones con `who.buyer` (y las `public`), sobre **sus** filas: en `handle` y `load` filtra
por `call.principal.id`. `currentBuyer(call.context)` también responde a ese comprador, así que una acción escrita
para la pantalla de la tienda sirve igual. Su tope de créditos es el de siempre, por comprador y por día.
Bloquear a un comprador (`setBuyerBlocked`) termina sus conexiones, y desbloquearlo no las revive.

Una acción con `who.buyer` es **sólo** para compradores, también si declara `scope`. Para que además la corra el
equipo, declara `user` o `permission` a su lado y mira `call.principal.kind`: el comprador 5 y el usuario 5 son
personas distintas.

## El asistente dentro de la app

`<Assistant />` es un botón en la esquina de la app. La persona le habla y él usa las acciones de la app con **la
sesión de ella**: sus permisos, sus filas. `sb new` ya lo trae montado, y no se ve hasta que el dueño lo enciende.

```ts
// app/routes/solobrand.ts
const assistant = appAssistant({ ...doorB.wiring, instructions: 'Vendemos café. No prometas fechas de entrega.' });
router.get('/api/assistant', (ctx) => assistant.handle(ctx));
router.post('/api/assistant', (ctx) => assistant.handle(ctx));
```

```tsx
import { Assistant, useAuth } from '@solobrand/react';

<Assistant client={useAuth().client} />   // en el panel, para los usuarios
<Assistant audience="buyer" />            // en la tienda, para los compradores (@solobrand/buyers)
```

**Nada cambia sin un clic.** Las lecturas corren solas. Un cambio se le enseña a la persona con sus datos y corre
sólo si pulsa «Hacerlo». El modelo no puede decir que sí por ella, aunque un texto de la app se lo pida, y
ninguna declaración quita ese clic.

**Lo paga el dueño, con el mismo tope.** Cada respuesta del modelo es una corrida de la acción
`assistant.send_message`, que gasta créditos (`ai.chat`). Una pregunta puede necesitar varias. Sin tope por persona y
día no se enciende, y al llegar al tope se detiene. El tope es el de siempre: `'*'` o uno propio de esa acción.

Para que funcione hacen falta cuatro cosas:

1. El dueño lo enciende, para su **equipo** y después para sus **clientes**. Es otro interruptor que el de la puerta B
   (`assistant.settings.get` y `assistant.settings.set`, por la puerta A).
2. El tope de créditos.
3. El servicio `ai.chat` ligado a la app, con herramientas encendidas en SoloBrand.
4. Las acciones que quieras darle, con `assistant` en `surfaces` (por omisión, todas).

La conversación vive en el navegador y se olvida al cerrar la página; la auditoría guarda qué acciones corrieron, no lo
que se dijo. Lo que lee en la app (nombres, notas, mensajes) sí llega al modelo, menos los campos `secret`. Si una
persona tiene más de 20 acciones, el asistente las busca en el catálogo en vez de recibirlas todas.

## Automatizaciones: cuando pase esto, haz aquello

Quien administra la app hace automatizaciones en `/app/automations`, sin código: un disparador, condiciones opcionales y
una acción del catálogo con sus valores. `sb new` ya trae la página y su línea en `bootstrap/app.ts`; el enlace del menú
aparece cuando la app tiene algo que automatizar.

```ts
// bootstrap/app.ts → providers()
automationsProvider({ actions: [...actions, ...plugins.actions], models: spec.models, plugins: plugins.plugins, authorize: isManager }),
```

`authorize` dice quién administra: la misma regla que le das a `pluginsProvider`. Si no la pones, vale el permiso
`automations.manage` o `team.manage` de tu gate. Un evento que tu app emite a mano (`crm.sale.paid`) se suma en `events`.

Un evento de un modelo o de una acción corre enseguida. El que un plugin emite dentro de la app (`app.events.emit`, los de
`events.emits`) espera al siguiente tic del cron, hasta 5 minutos. Como un plugin no declara los datos de sus eventos, la
pantalla enseña los nombres de sus campos a partir del primero que pase.

::: v-pre
- **Disparador**: un evento de la app (los `events` de sus modelos y acciones, y los que emiten sus plugins) o un
  horario, cada hora o cada día a una hora (UTC).
- **Condiciones**: hasta 5, todas a la vez, sobre los datos del evento (`data.status` es `paid`).
- **Valores**: fijos o con datos del evento: `Hola {{data.name}}`, `{{contact.email}}`, `{{data.id}}`. Un dato solo
  conserva su tipo. No hay expresiones: lo que trae el evento son datos, y la acción los valida como a cualquiera.
:::

**Corre como la persona que la hizo**, por el mismo ejecutor (superficie `flow`): sus permisos de hoy, sus filas, su
nombre en la auditoría. Si esa persona ya no está o ya no administra la app, la automatización se apaga sola. Otra
persona que administra la app puede apagarla o borrarla, pero no cambiarla, encenderla ni responder por ella.

**Qué corre solo lo decides tú**, en la declaración de cada acción:

| `autonomy` | En una automatización |
|---|---|
| `auto` | corre sola |
| `assisted` (un cambio, por omisión) | se prepara y espera el clic de su persona, hasta 7 días |
| `manual` (`confirm`, por omisión) | no se puede automatizar |

Una acción `confirm` con `autonomy: "assisted"` se puede automatizar, y cada vez pide la confirmación de lo que se
revisó. No se ofrecen las lecturas, ni las acciones sin `flow` en `surfaces`, ni las que necesitan un campo `secret`. Las
del CRUD generado son `assisted`: para que algo corra solo, declara una acción propia con `"autonomy": "auto"`.

**Créditos**: los paga el dueño, con el tope por persona y día de siempre, contado a quien hizo la automatización. Sin
tope, la acción no se ofrece ni corre.

**Los límites**: una corrida por evento, 60 por hora para cada automatización, 100 automatizaciones por app, y cadenas de
hasta tres sin repetir ninguna, para que nunca den vueltas. Lo que encontró algo no disponible se intenta tres veces. Lo
que se cortó a la mitad no se repite: sale en el historial para que alguien lo revise.

::::: v-pre
::: warning Un evento que cualquiera provoca
Un formulario público también emite eventos. Una acción `auto` que escribe a `{{contact.email}}` manda correos a quien
el formulario diga. Déjala `assisted`, o pon el límite en el formulario.
:::
:::::

## El candado: toda ruta que escribe es una acción

Bajo `sb verify --strict` (la revisión que SoloBrand corre antes de desplegar), cada
`post`/`put`/`patch`/`delete` de `app/routes`, y cada una que un plugin registre en `routes` o
`publicRoutes` de `plugins/<id>/app/`, debe cumplir una de estas cosas:

- ser la ruta de una acción (`screenAction(...)` importado de `@solobrand/actions`, o un `resource`
  con las clases generadas);
- estar en `actions_exempt` de `app.json`, con su razón (por ejemplo, el webhook de un proveedor);
- si es el webhook de un plugin, estar en [`actions_exempt` de su `plugin.json`](./plugins#el-webhook-de-un-plugin-actions-exempt);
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

En `app.json`, una acción sobre una tabla propia (no un modelo de `app.json`) declara su `record` y trae su fila en el
hueco `<id>.load` (sin llenarlo responde 404). Toda acción tiene el hueco `<id>.authorize`: corre antes de validar la
entrada, y `false` es un 403. Una acción para compradores (`who.buyer`) lleva su ruta bajo `/api/buyer`, con la sesión
del comprador. `body_limit` sube el tope del cuerpo de su ruta (hasta 64 MiB). Si la acción llama a los servicios de
SoloBrand, pide el cliente con `call.context.container`, no con la app raíz: sólo así lleva `X-SoloBrand-Call`.

Una acción que borra sin devolver nada declara `"status": 204`. Los campos pueden ir en camelCase (`priceCents`). Si
su ruta necesita un límite por IP, lo declara en `"middleware": ["public-form"]`: corre sólo en la pantalla, después de
la sesión y de la puerta del plugin. Un middleware que contesta antes de la acción es código de la app, no del plugin:
revísalo como tal. Los
errores llevan los textos de la app (los de sus plugins incluidos), no la clave. Una acción de comprador responde al
comprador aunque el navegador tenga además una sesión del equipo.

Una acción `review` o `confirm` tiene además el hueco `<id>.preview`: lo que ve quien la confirma fuera de la pantalla
(el MCP, el asistente) antes de decir que sí. Sin llenarlo muestra `{ action, input }`; llénalo con lo que una persona
reconoce (el nombre de la página, no su id). Corre después de `authorize` y de cargar el registro, y no cambia nada.

`sb verify` falla si `app.json` repite una llave (una fusión que deja dos bloques `"actions"` se queda sólo con el
último) y si `.solobrand/orphans/app/actions/` guarda el código de una acción que ya no está en `app.json`: vuelve a
declararla, o borra ese huérfano si la quitaste a propósito.

## Apps existentes

`sb upgrade` a 0.2.0 suma `@solobrand/actions`, la purga diaria y la lista base con las rutas que hoy
escriben sin ser acción, las de la app y las de sus plugins. Si tu app quedó en 0.2.0 sin la lista
(el codemod de 0.2.0 fallaba al subir desde 0.1.x), `sb upgrade` a 0.2.1 la escribe. La base **sólo baja**: cada ruta que migras a una acción sale de ella, y una
ruta nueva fuera de ella hace fallar `--strict`. Las puertas A y B no se montan solas en una app
existente, porque su `app/kernel.ts` es suyo: copia `app/routes/solobrand.ts` de una app nueva y
llama `solobrandRoutes(router)` en el kernel. Suma a tu `app.json` las rutas que ese archivo monta
(`public.routes` y `actions_exempt`), tal como vienen en el de una app nueva. Si ya montaste las puertas antes de
que existiera OAuth, todo sigue igual hasta que sumes `oauth: true` y sus rutas.

::: warning Apps creadas con 0.2.0 a 0.2.3
Su `app/routes/solobrand.ts` no deja que la consola de SoloBrand encienda la puerta B. Es una línea:

```ts
const doorA = solobrandActions({ actions: catalog, actor: manager, operations: mcpSettingsOperations() });
```

`mcpSettingsOperations` se importa de `@solobrand/mcp/runtime`.
:::

**`sb upgrade` a 0.2.6 cablea lo demás** en una app que ya tiene las puertas: el OAuth de la puerta B, el asistente
(rutas, interruptor y botón en el panel) y las automatizaciones (proveedor, página y enlace del menú), administradas por
quien tu `pluginsProvider` diga. Nada se enciende solo, pero OAuth va con el interruptor de la puerta B: **si ya está
encendida, al subir también se podrá conectar iniciando sesión, no sólo con llave**. El asistente tiene su propio
interruptor. Lo que no tenga la forma que escribe `sb new` se deja como está, y la salida dice qué agregar a mano. Después:

- Revisa el equipo del asistente: usa el mismo `member` que la puerta B (`appAssistant(doorB.wiring)`).
- El asistente para compradores no se monta solo: pon `<Assistant audience="buyer" />` en tu tienda.
- Si una prueba tuya fija lo que anuncia `/.well-known/solobrand.json` o qué rutas responden sin sesión, actualízala:
  ahora está `oauth` en `mcp.auth`, y `/api/assistant` responde si está encendido.
- Si tu app ya usa `/api/automations`, monta `automationsProvider` con otro `prefix` y pasa el mismo a
  `<Automations endpoint>`.

**`sb upgrade` a 0.2.7 pone todas las rutas bajo el candado.** Hasta 0.2.6, la prueba de contrato montaba sólo
`app/routes/index.ts` y `--strict` sólo leía `app/routes/`: las rutas de un módulo (`registerAppModule({ routes })`),
las de un proveedor (`registry.routes(…)`) y las puertas no pasaban por el candado. Ahora `app/kernel.ts` exporta
`appRoutes(router)` y la monta (`createKernel({ routes: appRoutes })`), y la prueba de contrato monta esa misma función.
`--strict` falla si el kernel monta sus rutas de otro modo, y lee las de los módulos, las de cualquier función con
`router: Router` y las de `registry.routes`. El codemod:

- pasa el cuerpo de `routes: (router) => { … }` de tu kernel a `appRoutes`, con las mismas rutas en el mismo orden;
- suma a la base las rutas de escritura de módulos y proveedores que todavía no son acciones (existían sin candado; desde
  ahora se listan y la lista sólo baja). Las de `app/routes/` y las de plugins ya estaban bajo el candado: nunca se suman;
- dice cuáles no puede nombrar (un camino que no está escrito literal, como `router.post(ENDPOINT, …)`): escríbelas
  literales. Si la llama un tercero firmado (un webhook), exéntala en `actions_exempt` con su razón.

## Trampas

- **Un middleware contesta antes que la acción.** Un middleware global o de ruta (`middleware: [...]`, el
  `global` del kernel) puede responder a un POST sin que la acción corra, y el candado no lo ve: es una ruta
  más. Revísalo como código de la app; nunca escribas datos en un middleware.
- **`.routes(fn)` de un proveedor.** El registro del kernel monta sus rutas después de las de la app y la
  prueba de contrato no las ve: `--strict` lo rechaza en `app/`. Pon tus rutas en `appRoutes` o en el
  `routes` de un módulo.
- **`src/worker.ts` contesta por el kernel.** `--strict` acepta sólo `return kernelFor(env).fetch(request, env, ctx);`
  o `return (await page(request, env, ctx)) ?? kernelFor(env).fetch(request, env, ctx);`, con un `page` de la app
  (o que llama a una función de la app) cuya primera sentencia es
  `if (request.method !== 'GET' && request.method !== 'HEAD') return null;`.
- **`undone_by` de un plugin.** Una acción de `app.json` puede deshacerse con la de un plugin de la app
  (`"undone_by": "catalog.delete_product"`) con el mismo `who`; si el plugin está apagado, deshacerla no está disponible.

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
