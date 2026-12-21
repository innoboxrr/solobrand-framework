---
title: Propuesta — las apps nacen con MCP
outline: deep
---

# Propuesta: las apps nacen con MCP (acciones declaradas en el framework)

> **Diseño aprobado por el dueño el 2026-12-21** (alternativa B, decisiones en §8). Consola «SB · 7.12».
> Nada de esto está construido ni publicado todavía: los ítems de la fase 1 están en §9.
> Al aprobarse, sus ítems van al roadmap de SoloBrand (`innoboxrr/brandai`, `roadmap/P24-apps.md`)
> y los cambios de contrato a `CONTRACT-CHANGES.md`, uno por uno, como manda `CONTRIBUTING.md` §2.

## 1. Qué pidió el dueño

> «Quiero que las apps en sí mismas también nazcan con MCP; no sé si sea como un plugin o debe ser
> parte de la manera en la que están construidas, es decir que no basta un plugin sino que el MCP
> debe acoplarse a todo el código.» (2026-12-21)

La idea de la padre, que este documento aterriza: **igual que SoloBrand, cada cosa que hace una app
generada es una acción declarada** (contrato, permiso, riesgo, deshacer), y de ese catálogo salen
solos el MCP de la app, su asistente y sus automatizaciones. Nada de una lista de herramientas
escrita a mano.

Es la misma regla que SoloBrand ya se puso a sí mismo (`brandai`, `docs/catalogo-de-acciones.md`):
«una acción, cuatro formas de llamarla», «Ctrl+K, el glosario y el MCP no se mantienen al día: se
generan», y «la deuda de hoy se commitea como base y sólo rompe que crezca».

## 2. Cómo nace hoy una app (lo constatado en el código)

| Pieza | Hoy | Lo que importa para el MCP |
|---|---|---|
| **`app.json`** (`packages/generator/src/contracts.ts`, `AppSpec`) | La fuente de verdad. Cada modelo declara `fields`, `actions` (`index`/`show`/`store`/`update`/`destroy`), `policy` (`owner`, `public`, `scopes`), `events`, `labels`. Arriba: `auth` (sesiones, tokens con `scopes`), `public` (rutas y requests abiertos a propósito). | El CRUD **ya es un catálogo declarado**: falta darle forma de acción (id, riesgo, deshacer, entrada y salida tipadas) y sumar las acciones que no son CRUD. |
| **Generador** (`@solobrand/generator`) | Determinista. Escribe migración, modelo, un FormRequest por acción (huecos `<acción>.before/handle/after`), política, rutas, factory y pruebas de dueño. Manifiesto con hash del esqueleto; `verify`/`guard`/`audit`/`fix`. | Es el sitio natural para **generar** el registro de acciones, el adaptador MCP y sus pruebas de contrato. |
| **Propiedad de archivos** (`ownership@1`) | `generated` (sólo los huecos son de la app), `once`, `adopted`, `protected` (`.github/**`, manifiesto, `src/worker.ts`…). | Lo que se genere para el MCP es `generated`: la app no lo puede «olvidar» ni editar fuera de un hueco. |
| **Rutas a mano** | `app/routes/api.ts` (`// @a-mano`), rutas de plugins. `sb verify --strict` (P24-180, `checks/semantic.ts`) ya lee el TypeScript y **falla si una ruta queda abierta sin declararse** en `public`. | Ese mismo análisis sirve para el candado «toda ruta que escribe es una acción». |
| **Plugins** (`plugin@1`, `@solobrand/plugins`) | Carpeta `plugins/<id>/` con `plugin.json` (`permissions`, `settings`, `services`, `events`, `provides`/`consumes`), rutas montadas detrás de `plugin:<id>` y con sesión por omisión (P24-249). Activar/desactivar en D1 sin compilar. | Un plugin también declara sus acciones; apagado, sus acciones desaparecen del MCP igual que sus rutas dan 404. |
| **Quién entra** | Equipo de la app (sesión con cookie o token `sb_<id>_…` con alcances), administradores (`APP_MANAGERS` → `team.manage`, permisos de `team` 1.1), dueños (`owner-access@1`), compradores (`@solobrand/buyers`, guard `buyer`). | Son los **principales** a los que el MCP de la app sirve, cada uno con su alcance. |
| **SoloBrand → app** | `GET /.well-known/solobrand.json` declara capacidades; `owner-access@1` son llamadas servidor a servidor **firmadas** (HMAC, `t` ±300 s, `id` ULID de un solo uso, llave por app). | El patrón exacto para que el MCP/orbe/flujos de SoloBrand corran acciones de la app. |
| **App → SoloBrand** | Servicios de la plataforma (`@solobrand/platform`, token de la app), eventos al CRM con outbox. En el catálogo de SoloBrand existe la superficie `app` (P24-262). | Una acción de la app que usa servicios gasta créditos del workspace: hay que declararlo. |
| **Runtime** | Cloudflare Workers + D1 (+ R2), Workers for Platforms; un kernel por isolate; dos crons. Sin Durable Objects. | El MCP de la app debe ser **sin estado** (Streamable HTTP, JSON-RPC por petición): cabe en un Worker sin DO. |
| **MCP de hoy** | `@solobrand/mcp` (desarrollo, stdio, en la computadora) y el MCP remoto de SoloBrand (`apps_list`, `app_contract`, `app_map`, `deploy_*`, `spec_publish`, `app_build`…). «Git es la única forma de escribir código» (P24-177). | Ninguno de los dos **opera los datos de la app** (crear una reserva, confirmar un pedido). Ése es el hueco que esta propuesta llena. |
| **Plantillas** (`brandai`, `docs/apps-templates.md`) | Clonar = copia del repo en GitHub + esquema sin datos + declaración de eventos; sin secretos ni variables. Un clon sólo recibe núcleo y seguridad. | El catálogo viaja **en el código**; las llaves no viajan nunca. |

## 3. La propuesta aprobada (alternativa B): la acción es la unidad del framework

### 3.1 Una acción, cinco formas de llamarla

```
                         app.json + plugin.json  (la declaración)
                                   │  sb generate
                                   ▼
   app/actions.generated.ts  ──►  ActionRunner (uno por app, en el Worker)
                                   ▲    ▲     ▲       ▲          ▲
                 pantalla (HTTP) ──┘    │     │       │          │
          MCP propio de la app (/mcp) ──┘     │       │          │
       asistente de la app (P2) ──────────────┘       │          │
  SoloBrand: MCP, orbe, flujos, recetas (firmado) ────┘          │
            tareas programadas / automatizaciones de la app ─────┘
```

Todas pasan por **el mismo ejecutor**, con las mismas puertas y la misma auditoría. Una ruta
HTTP que escribe deja de ser «un handler»: es el adaptador de pantalla de una acción.

### 3.2 Cómo se declara una acción

**El CRUD sale solo.** Cada `actions` de un modelo se vuelve una acción del catálogo, con id
`<módulo>.<verbo>_<sustantivo>` (la misma forma que SoloBrand), donde el módulo es el recurso
(o el último segmento del id de un plugin):

| `app.json` | Acción | `kind` | `risk` por omisión | Se deshace con |
|---|---|---|---|---|
| `index` | `bookings.list_bookings` | `read` | `safe` | — |
| `show` | `bookings.show_booking` | `read` | `safe` | — |
| `store` | `bookings.create_booking` | `change` | `safe` | `bookings.delete_booking` |
| `update` | `bookings.update_booking` | `change` | `review` | sí misma, con `previous` |
| `destroy` | `bookings.delete_booking` | `change` | `confirm` (sin `soft_deletes`) · `review` (con) | `bookings.restore_booking` si `soft_deletes`; si no, irreversible |

Su permiso es el que ya dice `policy` (dueño de la fila, `public`, `scopes` del token); su entrada,
las reglas de `fields`; su salida, los campos del modelo menos los `hidden`; sus eventos, `events`.
Nada se escribe dos veces.

**Lo que no es CRUD se declara arriba**, en una clave nueva `actions` de `app.json` (o en
`plugin.json` para un plugin):

```json
{
  "actions": {
    "bookings.confirm_booking": {
      "label": { "es": "Confirmar reserva", "en": "Confirm booking" },
      "record": "Booking",
      "input": { "note": "string|max:200|nullable" },
      "output": { "status": "enum:pending,confirmed,cancelled", "confirmed_at": "datetime" },
      "who": { "owner": true, "permission": "bookings.manage", "scope": "bookings:write" },
      "risk": "review",
      "autonomy": "assisted",
      "undone_by": "bookings.cancel_booking",
      "credits": "none",
      "surfaces": ["ui", "mcp", "assistant", "solobrand", "flow"],
      "route": "POST /api/bookings/:id/confirm",
      "events": "booking.confirmed"
    }
  }
}
```

| Campo | Regla |
|---|---|
| id | `<módulo>.<verbo>_<sustantivo>`, snake_case, en inglés. **Nunca cambia** (como el id de un plugin): las recetas, los flujos y los clientes MCP lo guardan. |
| `label` | `es` **y** `en` (es lo que lee el modelo y la persona). Una `description` opcional, también en los dos. |
| `kind` | `read` \| `change`. Si no se dice, `change` salvo que la ruta sea `GET`. |
| `record` | El modelo sobre una fila: el ejecutor la carga filtrada por su dueño **antes** de validar (otro usuario: 404, nunca 403, la regla de hoy). |
| `input` / `output` | `FieldSpec` como en `fields`. Un `*_id` de entrada hacia un modelo con dueño se valida con `ownedBy` (sin IDOR, como hoy). `secret: true` en un campo lo tacha en todo lo guardado. |
| `who` | Quién puede: `owner` (la fila es suya), `permission` (de `team` 1.1 o de los `permissions` del plugin), `scope` (de `auth.api_tokens.scopes`), `public`, `buyer`. **Cerrado por defecto**: lo que no se concede se niega. |
| `risk` | `safe` \| `review` (se enseña la vista previa antes) \| `confirm` (pide el sí humano **siempre**, en cualquier superficie). Dinero e irreversible ⇒ `confirm`, obligatorio. |
| `autonomy` | Techo: `manual` < `assisted` < `auto` (las tres de SoloBrand). El dueño de la app sólo lo puede bajar. |
| `undone_by` | La acción que lo deshace, o `"nothing"` (lecturas), o `"irreversible"` (y entonces `risk: confirm`). |
| `credits` | `none` \| `metered` \| `fixed`, y `services: [...]` si llama servicios de SoloBrand (lo paga el workspace que aloja la app). |
| `surfaces` | Dónde aparece. Quitar una se justifica; las de `confirm` nunca llevan `auto`. |
| `route` | Opcional. Si la acción también se llama por HTTP, el generador escribe la ruta y su FormRequest (con sus huecos), igual que el CRUD. |
| `events` | Evento del CRM tras el éxito, como hoy. |

**Lo que escribe el generador** (todo `generated`, con huecos):

| Archivo | Qué es |
|---|---|
| `app/actions/<módulo>/<Verbo><Sustantivo>Action.ts` | La clase de la acción: `authorize`, `rules`, `handle` (hueco `<id>.handle`), `preview` (hueco opcional) y `undoInput`. **La lógica vive aquí**, una vez. |
| `app/http/requests/...Request.ts` | El adaptador de pantalla: valida la petición y llama al ejecutor con superficie `ui`. Ya no tiene lógica propia. |
| `app/actions.generated.ts` | El registro: declaración + clase de cada acción de la app y de sus plugins. |
| `tests/actions.contract.test.ts` | La prueba de contrato de **cada** acción, generada de su declaración (§3.7). |

Una acción escrita a mano (`// @a-mano`) existe, pero se registra con `defineAction({...})`, que
exige la misma declaración: no hay forma de tener una acción sin contrato.

### 3.3 El ejecutor (`ActionRunner`, en el Worker)

Un paquete de runtime nuevo, **`@solobrand/actions`** (corre en Workers: sin `fs` ni Node; WebCrypto
y `fetch`). Las puertas, en este orden (las mismas que SoloBrand, para que nadie tenga que aprender
dos):

1. **Existe** y su plugin está **activo** (si no: `unknown_action`, igual que un 404).
2. **Superficie** permitida (`surface_off`).
3. **Principal** autenticado según `who` (`unauthenticated` 401).
4. **Alcance de la credencial**: el token o la conexión MCP lleva `scopes`; lo que la persona puede
   no es lo que su llave puede (`key_scope`). Falla cerrado: por `mcp` sin alcance, se niega.
5. **Registro**: carga la fila filtrada por su dueño (`not_found`, 404, sin decir si existe).
6. **Permiso** (`forbidden`).
7. **Validación** de la entrada (`invalid_input` con `fields`).
8. **Riesgo**: `confirm` sin el sí ⇒ `needs_confirmation` con la vista previa y un `confirmation_id`
   (D1, 10 min, atado al principal y a la huella de la entrada, de un solo uso). Es el mismo dos
   pasos que ya usa el MCP de SoloBrand.
9. **Idempotencia**: una `idempotency_key` repetida devuelve el resultado guardado.
10. `handle()` → salida comprobada contra `output` → eventos → **auditoría**.

Sobre canónico de respuesta: `{ ok, status, data, error: { code, message, fields }, preview? }`,
los códigos en snake_case y el mensaje por i18n (`es`/`en`). Lo que `handle()` lance sale
normalizado, nunca un 500 con el mensaje interno.

**Auditoría**: tabla `_action_invocations` en la D1 de la app (acción, principal, superficie,
`via` —`app` o `solobrand` con el actor de SoloBrand—, entrada y salida **redactadas**, resultado,
`previous` para deshacer). Las lecturas por pantalla no dejan fila (serían cada carga de una lista);
por MCP, asistente o SoloBrand sí. Se purga con el cron diario (90 días por omisión).

### 3.4 Cómo se genera el MCP de la app

El framework trae el adaptador; **la lista de herramientas no se escribe**: es el registro filtrado.

- **Dónde**: `POST /mcp` en el propio Worker de la app (Streamable HTTP, sin estado; JSON-RPC
  `initialize`, `tools/list`, `tools/call`). Sin Durable Objects. El SDK oficial no hace falta en el
  Worker: el protocolo sin estado son ~300 líneas del framework, probadas contra el inspector de MCP.
- **Qué herramientas**: una por acción con `mcp` en `surfaces`, **filtradas por quien llama**
  (`tools/list` sólo enseña lo que ese principal, con esa credencial, puede correr: un comprador no
  ve acciones de administración). Nombre = id de la acción; descripción = `label` + `description`
  en el idioma de la conexión; `inputSchema` = JSON Schema derivado de `input`; `annotations` de
  MCP derivadas de la declaración (`readOnlyHint` para `read`, `destructiveHint` para
  `irreversible`, `idempotentHint`).
- **`risk: confirm`**: la primera llamada devuelve la vista previa y `confirmation_id`; la segunda,
  con `confirm: true`, corre. Las instrucciones del servidor le dicen al modelo que **nunca confirme
  solo**.
- **Datos no confiables**: todo texto que vino de usuarios de la app (notas, nombres, reseñas) sale
  marcado como dato, nunca instrucción (la misma regla que `deploy_logs`, P24-244).
- **Límites**: por credencial (60/min por omisión), y un tope de lo que una acción con `credits`
  puede gastar por día por principal (§6).
- **Manifiesto**: `/.well-known/solobrand.json` suma dos capacidades, `actions@1` (el catálogo, para
  SoloBrand) y `mcp@1` (`{ "endpoint": "/mcp", "auth": [...] }`, para que un cliente sepa conectar).

### 3.5 Autenticación y alcance: dos puertas

| | **Puerta A — por SoloBrand** | **Puerta B — el MCP propio de la app** |
|---|---|---|
| Quién | El dueño y el equipo del **workspace** de SoloBrand | Los usuarios de la **app**: su equipo, sus administradores y, si el dueño quiere, sus compradores |
| Por dónde | El MCP remoto de SoloBrand, el orbe, los flujos y las recetas | `https://<la-app>/mcp`, con el Claude (o cualquier cliente MCP) de esa persona |
| Credencial | La de SoloBrand (OAuth P24-209 o llave `sbmcp_`), con su alcance por app (`McpGrants` → `resources.app`). SoloBrand llama a la app **firmado** con una llave por app, `SOLOBRAND_ACTIONS_KEY` (el formato de `owner-access@1`: HMAC, `t` ±300 s, `id` de un solo uso) | **Fase 1:** el token personal de la app (`sb_<id>_…`, ya existe, con `scopes`). **Fase 2:** OAuth 2.1 de la app (la app es su propio servidor de autorización sobre su login: PKCE, registro de clientes, consentimiento con los alcances), que es lo que piden claude.ai y Claude Desktop |
| Como quién corre | Como «dueño de la app vía SoloBrand»: la llamada firmada trae el actor (`email` y rol en el workspace); la app lo resuelve a su dueño o administrador y lo anota en `via` | Como el usuario autenticado, con **su** política: su fila, sus permisos, los alcances de su token |
| Herramientas | SoloBrand **no** crea una herramienta por acción de cada app (serían miles): suma dos acciones suyas, `apps.list_app_actions` y `apps.run_app_action` (`app_id`, `action`, `input`), que reusan su ejecutor, su auditoría, su alcance por llave y su `risk`. El orbe y las recetas las ven como cualquier acción | Las acciones de la app, como herramientas propias |
| Encendida | Sí, en cuanto la app declara `actions@1` y tiene su llave | **Apagada al nacer** (decidido, §8). La enciende el dueño de cada app: primero para su equipo; después, para sus clientes |

**Por qué dos puertas y no una.** La puerta A es la que el dueño necesita ya (su Claude o su orbe
operando la app desde SoloBrand, junto con todo lo demás de su negocio). La puerta B es la que hace
que la app **en sí** tenga MCP: un cliente de la app conecta su propio Claude sin cuenta en
SoloBrand. Las dos son adaptadores del mismo ejecutor: no hay dos catálogos.

### 3.6 Cómo convive con el MCP de la plataforma

- El MCP remoto de SoloBrand sigue siendo **operar la app como cosa hospedada** (contrato, mapa,
  logs, despliegue, `app_build`). «Git es la única forma de escribir código» (P24-177) **no cambia**:
  ninguna acción de la app escribe código; escriben **datos** de la app.
- `app_map` ya lista «acciones y sus rutas»: pasa a leer el catálogo `actions@1` (una sola fuente).
- Las dos nuevas acciones de SoloBrand (`apps.list_app_actions`, `apps.run_app_action`) llevan
  superficie `mcp`/`orb`/`flow`, `reachedBy: app_id`, y heredan el `risk` de la acción de la app
  (una `confirm` de la app es `confirm` en SoloBrand). Su auditoría vive en los dos lados: SoloBrand
  sabe que su persona pidió; la app sabe qué se hizo con sus datos.
- Un flujo de SoloBrand puede ya **escuchar** a la app (eventos del CRM); con esto también puede
  **actuar** sobre ella (`apps.run_app_action` como paso de flujo).
- La superficie `app` del catálogo de SoloBrand (la app llamando servicios) no se toca.

### 3.7 Los candados (lo que hace que no sea «de buena voluntad»)

1. **Toda ruta que escribe es una acción** (`write_route_not_action`, `sb verify --strict`). Sobre el
   mismo análisis de TypeScript de `checks/semantic.ts`: cada `post`/`put`/`patch`/`delete` (de la
   app, de un plugin o adoptada) debe apuntar a un adaptador de acción, o estar en
   `app.json` → `actions_exempt` con su razón (el webhook de un proveedor, los de `auth`/`buyers`
   del framework, que vienen exentos de fábrica). Es la revisión que SoloBrand corre antes de
   desplegar un push: **una ruta que escribe sin acción no llega a producción**.
2. **Lo mismo en ejecución**, por si el análisis estático no la ve (una ruta armada en un bucle): el
   router gana una lista de lo registrado (cambio de contrato de `@solobrand/http`) y la prueba
   generada `tests/actions.contract.test.ts` arranca la app y falla si una ruta de escritura no está
   ligada a una acción.
3. **Prueba de contrato por acción**, generada de la declaración (no una por función): un invitado
   recibe 401; otro usuario, 404; la entrada inválida, `invalid_input`; la salida cumple `output`;
   la vista previa no cambia nada; `confirm` sin el sí no corre; deshacer deja lo de antes; nada
   secreto queda en la auditoría; `tools/list` no enseña a un principal lo que no puede.
4. **La declaración completa** (`problems()` del parser de `app.json`/`plugin.json`): id con forma,
   `label` en los dos idiomas, dinero o irreversible ⇒ `confirm`, `confirm` ⇒ nunca `auto`,
   `undone_by` que existe, alcances declarados, superficies válidas.
5. **Base que sólo baja**: `.solobrand/actions-baseline.json` lista las rutas de escritura sin acción
   de una app existente; el candado falla sólo si **crece** (lo mismo que la Fase 0 de SoloBrand).
   Una app nueva nace con la base vacía.

### 3.8 Cómo lo hereda una app clonada de una plantilla

- **El catálogo viaja en el código**: está en `app.json`, `plugin.json` y lo generado. Clonar copia
  el repo, así que el clon nace con las mismas acciones y el mismo MCP. Nada que copiar aparte.
- **Las llaves nunca viajan** (como hoy): `SOLOBRAND_ACTIONS_KEY` la genera SoloBrand para el clon
  (como la de `owner-access`), y los tokens y clientes OAuth de la plantilla no existen en el clon
  (su D1 nace vacía). La puerta B del clon nace **apagada** aunque la plantilla la tuviera encendida:
  es una decisión de su dueño.
- **El ejecutor y el adaptador MCP son núcleo** (`@solobrand/actions`, lo generado): llegan a todo
  clon como actualización de núcleo y seguridad, aunque ya no siga a su plantilla. Una acción nueva
  que la plantilla añada después **no** llega (es lógica de cliente), como hoy.
- Una plantilla anterior a esto recibe la base (`actions-baseline.json`) con su codemod de `sb upgrade`,
  y desde ahí cada ruta que se migra baja la base.

### 3.9 Migración de las apps existentes

1. **Framework (sin romper a nadie)**: `@solobrand/actions`, la clave `actions` de `app.json` y de
   `plugin.json`, el generador de acciones, el adaptador MCP, `actions@1`/`mcp@1`. El CRUD generado
   pasa a ser acción **sin que la app toque nada** (`sb upgrade` + `sb generate`: mismas rutas,
   mismas respuestas, mismas pruebas de dueño).
2. **Base**: el codemod escribe `actions-baseline.json` con las rutas de escritura a mano de cada app.
   La revisión de SoloBrand empieza a exigir sólo que no crezca.
3. **Plugins de SoloBrand primero** (ecommerce: pedidos, catálogo, cupones…): son los que más apps
   comparten; migrarlos una vez migra a todas las que los usan.
4. **Lo propio de cada app**, ruta por ruta, empezando por lo que el dueño quiera operar con su Claude
   o su orbe. El chat del Estudio puede proponer la declaración desde el código existente (lee la
   ruta, propone la acción y mueve la lógica al hueco `handle`), pero la aplica git, como todo.
5. **Puerta A** se enciende por app en cuanto la app tiene `actions@1`; **puerta B** cuando su dueño
   la prenda.

## 4. Las alternativas

| | **A. Un plugin MCP** | **B. La acción como unidad del framework** (recomendada) | **C. Sólo en la plataforma** |
|---|---|---|---|
| Qué es | Un plugin `solobrand.mcp` que monta `/mcp` y expone el CRUD de `app.json` y las herramientas que cada app registre a mano | §3: la declaración genera ejecutor, pantalla, MCP, asistente y pruebas; un candado impide escribir fuera de una acción | SoloBrand lee `app.json` (ya lo hace para `app_map`) y su MCP llama la API REST de la app con un token; la app no cambia |
| Cubre lo que no es CRUD | Sólo si alguien lo registra a mano (y se desactualiza) | Sí, por obligación (el candado) | No: lo escrito a mano es opaco |
| Riesgo, deshacer, auditoría | Lo que cada quien ponga | Declarados y probados | No existen del lado de la app |
| MCP propio de la app (usuarios finales) | Sí | Sí | No: sólo por SoloBrand |
| Lo pidió el dueño | «No basta un plugin» | Sí | No: el MCP no se acopla al código |
| Costo | Bajo (~1 frente, 1–2 semanas) | Alto (§7) | Medio-bajo (~1 frente en `brandai`) |
| Riesgo de deriva | Alto | Bajo (generado + candado) | Medio |

**Recomendación: B.** Es la única que cumple «el MCP debe acoplarse a todo el código»: no es una pieza
que se monta encima, es que **no hay forma de escribir una ruta que cambie datos sin declararla como
acción**, y de la declaración sale el MCP. Reusa lo que ya existe (el generador, `ownership@1`, el
análisis de `--strict`, la firma de `owner-access@1`, los tokens con alcances) y es la misma forma
que el catálogo de SoloBrand, así que una persona —o una IA— aprende una sola regla para los dos.
C puede ser un primer paso barato de la puerta A, pero se reemplaza, no se suma: serían dos formas
de llamar lo mismo.

Descartada también: **exponer cada ruta automáticamente como herramienta** (introspección del
router). Expondría plomería, sin riesgo ni deshacer, y un `DELETE` sería una herramienta que un
modelo puede llamar sin que nadie lo haya decidido.

## 5. Riesgos

| Riesgo | Qué se hace |
|---|---|
| **Inyección de instrucciones**: datos de usuarios de la app (notas, nombres) que llegan al modelo | Toda salida de texto va marcada como dato no confiable; las instrucciones del servidor lo dicen; `confirm` siempre pide el sí humano. |
| **Diputado confundido** en la puerta A (SoloBrand actuando como dueño) | Firma por app, `id` de un solo uso, actor explícito en cada llamada y en las dos auditorías; la acción corre con la política de un dueño de la app, nunca más; las de `scope: platform`/`account` de SoloBrand nunca llegan a una app. |
| **Datos personales hacia el LLM de un tercero** (puerta B) | La puerta B nace apagada; el dueño la enciende sabiendo esto; la app sólo enseña a cada principal lo suyo; campos `hidden`/`secret` nunca salen. |
| **Créditos del workspace gastados por usuarios finales** (acciones con `services`) | `credits` declarado; tope por principal y por día; las `metered` no son `auto` por omisión; el dueño puede quitar `mcp` de una acción con costo. |
| **Explosión de herramientas** (apps con cientos de acciones) | `tools/list` filtrado por principal; en SoloBrand, dos acciones genéricas en vez de una por acción de app. |
| **Romper apps existentes** | El CRUD se vuelve acción sin cambiar respuestas; las rutas a mano quedan en la base; el candado sólo impide crecer. |
| **Ids que cambian** rompen recetas, flujos y clientes MCP | El id es permanente; renombrar = acción nueva + la vieja deprecada un ciclo. |
| **Contratos congelados** | Toca `http` (lista de rutas), `generator` (`AppSpec.actions`, nuevos `FindingKind`), `plugins` (`plugin.json` → `actions`), `platform` (capacidades) y un paquete nuevo: cada uno su propuesta en `CONTRACT-CHANGES.md`. |
| **OAuth propio de cada app** (puerta B, fase 2) es la parte con más superficie de ataque | Va después, con su revisión de seguridad y su modelo de amenazas en `security/`; la fase 1 usa los tokens que ya existen. |
| **Costo en Workers/D1** | Una escritura más por acción (auditoría) y una lectura de confirmación cuando aplica; sin Durable Objects. |

## 6. Créditos y quién paga (decidido)

Regla general del dueño: **«si algo nos cuesta, se cobra en créditos».**

- Una acción **sin servicios** no cuesta créditos: corre en el Worker de la app.
- Una acción que llama servicios de SoloBrand (`ai.*`, correo, etc.) los cobra **al workspace dueño
  de la app**, venga por la puerta A o por la B. Lo que gaste un usuario final lo paga el dueño de la
  app, en créditos.
- **Tope por usuario y por día**, obligatorio: una acción con `credits` distinto de `none` **no se
  enciende** en la puerta B sin su tope puesto (el ejecutor la niega con `credit_cap_missing`, y
  `tools/list` no la enseña). Pasarse del tope es `credit_cap_reached`.
- El **asistente dentro de la app** (fase siguiente) usa un modelo de IA por un servicio de SoloBrand:
  cuesta créditos por conversación, con la misma regla de tope.

## 7. Costo estimado (construcción)

| Pieza | Frente | Tamaño |
|---|---|---|
| Propuestas de contrato (`http`, `generator`, `plugins`, `platform`) y el paquete `@solobrand/actions` (ejecutor, auditoría, confirmación, idempotencia) | F0 + F1 | 1–1,5 semanas |
| Generador: CRUD → acciones, clave `actions`, clases con huecos, registro, pruebas de contrato, `problems()` | F4 | 1–1,5 semanas |
| Candado `write_route_not_action` (estático + en ejecución) y la base | F4 + F5 | 0,5 semana |
| Adaptador MCP sin estado `/mcp` + `actions@1`/`mcp@1` + tokens como credencial (puerta B fase 1) | F7 mcp + F3 | 1 semana |
| Puerta A en SoloBrand: llave por app, `apps.list_app_actions`, `apps.run_app_action`, `app_map` desde el catálogo | `brandai` (Apps) | 1 semana |
| Plugins de ecommerce de SoloBrand migrados | plugins | 1–2 semanas |
| Docs (`es`/`en`), recetas, codemod de `sb upgrade` | F7 docs + F5 | 0,5 semana |
| **Fase 2**: OAuth 2.1 de la app (puerta B completa), asistente dentro de la app, automatizaciones de la app desde el catálogo | varios | 2–3 semanas más |

Fase 1 (A + B con tokens): **~5–7 semanas-frente**, en paralelo por carpetas como manda
`CONTRIBUTING.md` §1. Sin costo de infraestructura nuevo (Workers + D1 que ya hay).

## 8. Lo que decidió el dueño (2026-12-21)

1. **Alternativa B**: la acción es la unidad de la app, con candado.
2. **Puerta B (el MCP propio de la app) apagada al nacer.** La enciende el dueño de cada app: primero
   para su equipo; para sus clientes (compradores, usuarios finales), después.
3. **Tokens primero, OAuth después** (fase 2).
4. **Lo que gaste un usuario final lo paga el dueño de la app en créditos**, con tope por usuario y día;
   **sin tope no se enciende** (§6).
5. **Apps existentes con lista base que sólo baja.**
6. **Asistente dentro de la app en la fase siguiente.**

## 9. Fase 1 en ítems (orden y dependencias)

Cada ítem es chico y de una sola carpeta (`CONTRIBUTING.md` §1). «Fw» = este repo; «SB» = `brandai`.
Los de contrato se escriben primero en `CONTRACT-CHANGES.md` y se deciden uno por uno.

| # | Ítem | Dónde | Depende de |
|---|---|---|---|
| **M1** | Propuestas de contrato: `AppSpec.actions` + `actions_exempt` y `FindingKind` `write_route_not_action` (generator); `Router.routes()` para listar lo registrado y ligar ruta ↔ acción (http); `plugin.json` → `actions` (plugins); capacidades `actions@1` y `mcp@1` en `/.well-known/solobrand.json` (platform) | Fw · `CONTRACT-CHANGES.md` | — |
| **M2** | Paquete `@solobrand/actions`: declaración y `problems()`, registro, `ActionRunner` con sus 10 puertas, sobre canónico y códigos, vista previa | Fw · `packages/actions/` | M1 |
| **M3** | Auditoría `_action_invocations` (redactada, purga diaria), confirmación de dos pasos (`confirmation_id`) e idempotencia en D1 | Fw · `packages/actions/` | M2 |
| **M4** | Créditos en el ejecutor: `credits`/`services` declarados, tope por principal y día, `credit_cap_missing`/`credit_cap_reached` | Fw · `packages/actions/` | M2 |
| **M5** | Generador: el CRUD se vuelve acción (mismas rutas y respuestas); el FormRequest pasa a ser adaptador de pantalla | Fw · `packages/generator/` | M2 |
| **M6** | Generador: la clave `actions` de `app.json` (clase con huecos, ruta opcional, registro `app/actions.generated.ts`) | Fw · `packages/generator/` | M5 |
| **M7** | Prueba de contrato generada por acción (`tests/actions.contract.test.ts`) | Fw · `packages/generator/` + `packages/testing/` | M3, M6 |
| **M8** | Candado `write_route_not_action` estático (`sb verify --strict`) y en ejecución, con `actions_exempt` y `.solobrand/actions-baseline.json` que sólo baja | Fw · `packages/generator/` | M1, M5 |
| **M9** | Acciones de plugins: `plugin.json` → `actions`, apagado = sin acciones | Fw · `packages/plugins/` | M6 |
| **M10** | Endpoint firmado de la puerta A (`/api/solobrand/actions`: catálogo y correr), llave `SOLOBRAND_ACTIONS_KEY`, `id` de un solo uso, actor en `via`; `actions@1` en el manifiesto | Fw · `packages/platform/` | M3 |
| **M11** | Adaptador MCP sin estado `/mcp` (puerta B) con tokens `sb_` y alcances, `tools/list` filtrado, interruptor **apagado al nacer** por app y por tipo de principal (equipo / clientes); `mcp@1` | Fw · `packages/mcp/` (runtime) + `packages/auth/` | M3, M4 |
| **M12** | Plantilla y `sb upgrade`: codemod que genera la base y conecta el ejecutor; `sb new` nace con base vacía y puerta B apagada | Fw · `packages/cli/`, `templates/app/`, `golden/` | M8, M10, M11 |
| **M13** | Docs `es`/`en` (página nueva «Acciones» en `STRUCTURE.md`), recetas y trampas del MCP de desarrollo | Fw · `docs/` | M6, M11 |
| **P1** | SoloBrand: generar y guardar `SOLOBRAND_ACTIONS_KEY` por app (también al clonar; nunca se copia), leer `actions@1` tras cada despliegue | SB · Apps | M10 publicado |
| **P2** | SoloBrand: acciones `apps.list_app_actions` y `apps.run_app_action` (superficies `mcp`/`orb`/`flow`, `reachedBy: app_id`, `risk` heredado, auditoría de los dos lados) | SB · Apps | P1 |
| **P3** | SoloBrand: `app_map` lee el catálogo `actions@1` (una sola fuente) | SB · Apps | P1 |
| **P4** | SoloBrand: la consola de la app enciende la puerta B (equipo, luego clientes) y **exige el tope de créditos** antes; los créditos del usuario final se cobran al workspace | SB · Apps + créditos | M4, M11, P1 |
| **P5** | SoloBrand: el candado entra en su revisión de push (`sb verify --strict` con la base) | SB · Apps (NodeAppWorkbench) | M8, M12 publicado |
| **P6** | Migrar los plugins de ecommerce de SoloBrand a acciones (baja la base de todas las apps que los usan) | Plugins de SoloBrand | M9, M12 |

**Orden**: M1 → M2 → (M3, M4, M5 en paralelo) → (M6, M8, M10) → (M7, M9, M11) → M12 → M13 y
publicación del framework → P1 → (P2, P3, P4, P5) → P6. Fase 2 (después): OAuth 2.1 de la app,
puerta B para clientes por OAuth, asistente dentro de la app, automatizaciones propias desde el
catálogo.
