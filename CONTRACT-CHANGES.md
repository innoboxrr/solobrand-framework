# Propuestas de cambio a los contratos congelados

Una sección por propuesta: qué, por qué, quién lo necesita. Ver CONTRIBUTING.md §2.

## actions + mcp + generator: aprobaciones por persona en el MCP (propuesta, sin versión)

- **Qué**: `ActionSpec.approval?` y `ActionDeclaration.approval` (`none`, `generates`, `delete`, `publish`, `write`, `purchase`, `money`,
  `access`); `ActionRunnerOptions.approvals?: ApprovalStore` (`requestRunnerOptions` y `d1ActionStores` lo traen);
  `ActionResult.approval?: 'pending' | 'approved'`; `ActionVia` de `app` admite `key` y `approval` (la auditoría los guarda en `via`);
  `ActionAuditEntry.code` admite `approved` y `declined`; `PruneActionsResult.approvals`. En `tools/call`, `approval` y
  `approval_url`. Tabla `sb_action_approvals`, que se crea sola.
- **Dónde se aprueba**: en `/auth/oauth/connections`, que las apps ya montan: sin rutas nuevas, migración ni codemod.
- **Regla**: todo `kind: change` espera, salvo `approval: none` (o `generates`: sólo servicios `ai.*`, con créditos y tope). El CRUD lo declara
  en `policy.approval` del modelo (`store`, `update`). Una llave en la ruta del CRUD (`policy.scopes`) recibe 403 si su acción espera:
  `guardFormRequest` de http, que sólo miran las rutas.
- **Compatibilidad**: los mismos dos pasos y argumentos (`confirm`, `confirmation_id`). Un programa que escribía con un token por la ruta del
  CRUD recibe 403 hasta que el modelo declare `none`; la prueba generada del modelo lo dice. Un framework anterior rechaza un manifiesto con
  `approval`: el banco de SoloBrand sube antes. En el catálogo `actions@1`, `approval` sale sólo cuando su autor lo declaró. Sin OAuth en
  `appMcp`, o con un `runnerOptions` propio sin `approvals`, lo que espera a una persona no corre.
- **Quién lo necesita**: toda app con su MCP encendido.

## core + http + plugins: el estado de los plugins, una vez por petición (0.2.19, P24-317, sí de SB·6)

- **Qué**: `pluginsToken` y `contractsToken` dan un registro por petición, en su contenedor, que lee `_plugin_states` entera una
  sola vez; muere con la petición. Fuera de una petición (el `app` de un script, un `app.scope()` cualquiera) cada pregunta va a D1,
  como antes. `ctx.app` pasa a ser la vista de la app en esa petición (`applicationIn` de core): `make` y `has` salen de
  `ctx.container`, y los oyentes de lo que emite reciben esa misma vista. Registrar algo en ella lo registra en la app, y
  `scope()` sigue siendo un ámbito de la app. El cron usa una vista por tick; cada corrida de una automatización, la suya.
- **Por qué**: una venta de mostrador de sb-app-9 hacía 69 consultas, 30 de ellas a `_plugin_states`; ahora 40 y 1.
- **Frescura**: activar, desactivar y configurar leen de D1 en el momento y olvidan lo leído, así que la petición ve su propio
  cambio y nunca reescribe algo viejo. Lo que cambie otra petición se ve en la siguiente; una petición larga (una respuesta por
  partes) termina con el estado con el que empezó.
- **Compatibilidad**: los contratos no cambian. `ctx.app === app` deja de ser cierto; ningún código del framework ni de sb-app-9 lo
  compara. `Events.emit` acepta un tercer argumento, la vista que reciben los oyentes. Quien escriba `_plugin_states` con SQL
  propio a media petición no lo verá en esa misma petición.
- **Quién lo necesita**: toda app con plugins.

## actions + plugins + generator: una acción pública que gasta créditos (0.2.19, P24-331)

- **Qué**: `ActionSpec.public_credits?: { daily, per_run }` (créditos) y `ActionDeclaration.public_credits`;
  `ActionHandler.paid?(call, input)`, lo único que puede llamar a SoloBrand; `ActionCall.paid?: PaidAnswer`, que recibe `handle`;
  `ActionRunnerOptions.publicCredits?: PublicCreditGate` (`requestRunnerOptions` lo trae). Techos fijos en `declaration.ts`:
  300 créditos al día por app y 5 por corrida (SB·6). Rutas `GET /api/plugins/:id/public-credits` y
  `PUT /api/plugins/:id/public-credits/:action` (administración de plugins). `continuePublicCredits` para la migración de un plugin
  que ya gastaba. `PruneActionsResult.publicCredits`. `sb verify` la lista siempre (`generator.finding.plugin_public_credits`,
  aviso); `FindingKind` no cambia.
- **Por qué**: el buscador con IA de una tienda lo usa cualquiera; hoy es una ruta a mano, exenta del candado, con su propio tope.
- **Compatibilidad**: aditivo. Un framework ≤ 0.2.18 rechaza el manifiesto entero: el banco de SoloBrand que juzga los pushes sube
  antes que cualquier app. Las demás acciones públicas con créditos siguen rechazadas, y las de compradores no cambian.
- **Límite**: `per_run` se aparta antes de llamar, pero SoloBrand no recibe ese máximo: una corrida que cobre más se cuenta después.
  Un `fetch` propio del plugin no pasa por aquí. Ahí lo frena SoloBrand, al mes y por app
  (`apps.services.default_monthly_credits`), no por día.
- **Quién lo necesita**: `solobrand.ecommerce.ai-search` (sb-app-9).

## http + plugins + generator: los límites de un plugin, y el que pide lo que no hay se aparta solo (0.2.18, P24-325)

- **Qué**: `PluginManifest.limits?: Record<string, { max, perSeconds }[]>` (de 1 a 4 ventanas), que sus rutas y acciones usan
  como `limit:<nombre>`; al montarlas pasa a `plugin-limit:<id>/<nombre>`: no choca con la app ni con otro plugin, y un límite
  llamado `auth` no cuenta como sesión. `KernelRegistry.routes(fn, { unresolved })`: rutas opcionales; un middleware o
  limitador que nadie registró deja en 404 la ruta que lo nombra y avisa a su dueño, en vez de fallar el arranque. Sólo
  `pluginsProvider` lo usa: lo que falte en la app o en otro proveedor sigue siendo error de arranque.
  `PluginState.missingMiddleware?`, e `isActive` es falso para ese plugin y los que lo requieren. `sb generate` y
  `sb verify --plugins` fallan antes (`plugins.compose.missing_middleware`, `undeclared_limit`).
- **Por qué**: seis plugins de sb-app-9 (Carrito, Pedidos, Avisos, Preguntas, Tarjetas de regalo, Búsqueda con IA) nombran
  `cart` o `public-form`, que sólo tiene su kernel. En una app sin ellos el kernel no arrancaba y toda petición respondía 500.
- **Compatibilidad**: aditivo. Un framework ≤ 0.2.17 rechaza un manifiesto con `limits`: `framework` no puede admitirlo.
- **Cron**: si algún plugin nombra middleware de la app, la composición trae `kernel` (`CompositionInput.kernel?`) y
  `runPluginTasks` lo construye (`readyKernel` de http) antes de correr tareas: las de un plugin que no arranca no corren, y
  si el kernel no se puede construir no corre ninguna. `src/worker.ts` no cambia. Sin `kernel` en la
  composición (generada antes de esto) el cron no lo puede saber: no corre las tareas de los plugins que piden algo de la app y lo
  registra (`plugins.tasks_unknown`); `sb generate`, que `sb upgrade` ya corre, lo resuelve.
- **Límites**: el verificador lee texto y, en la duda, da por presente el middleware de la app (queda la guarda en
  ejecución).
- **Quién lo necesita**: todo plugin de sb-app-9 que se publique al catálogo.

## plugins + generator: `plugin.json` → `actions_exempt` (0.2.18, P24-323)

- **Qué**: `PluginManifest.actions_exempt?: Record<string, string>` (ruta → razón de 10 a 300 caracteres). Sólo
  `POST /api/public/<módulo del plugin>/webhook(s)[/…]`; `framework` no puede admitir 0.2.17 ni anteriores
  (`plugins.manifest.exempt_route`, `exempt_framework`). `verify` exige que ese plugin la registre literal, sin ser
  acción y sin más middleware que los `limit:` que él mismo declara (`generator.finding.plugin_exempt_stale`, `_guarded`, `_is_action`: errores con y sin `--strict`) y
  lista cada una (`plugin_exempt`, aviso). La prueba de contrato las lee de la composición (`pluginExemptions`,
  `pluginExempts`): la ruta sólo está exenta detrás de `plugin:<id>` del que la declara. `FindingKind` no cambia.
- **Por qué**: instalar Pagos dejaba sin compilar la app hasta agregar a mano la exención en su `app.json`.
- **Compatibilidad**: aditivo. Un framework ≤ 0.2.17 rechaza el manifiesto entero, así que el banco de SoloBrand que juzga
  los pushes sube antes que cualquier app. La exención a mano en `app.json` sigue valiendo.
- **Límite**: que el webhook verifique la firma, o que no lea por su cuenta la cookie de sesión, no se prueba leyendo
  código; por eso `verify` las lista para quien revisa.
- **Quién lo necesita**: `solobrand.commerce.payments` y lo que lo requiere (sb-app-9). No cubre
  `POST /api/buyer/orders/discount`: lleva sesión de comprador.

## auth: `chatgpt.com` entre los hosts de confianza del OAuth de la app (0.2.16, P26-22, pedido de la padre vía 7.32)

- **Qué**: `DEFAULT_REDIRECT_HOSTS` pasa de `['claude.ai', 'claude.com']` a `['claude.ai', 'claude.com',
  { host: 'chatgpt.com', paths: [/^\/connector_platform_oauth_redirect$/, /^\/connector\/oauth\/[A-Za-z0-9_-]{1,128}$/] }]`.
  Su tipo, y el de `redirectHosts` (auth y `appMcp({ oauth })`), pasa a `RedirectHost[]` = `string | { host, paths }`:
  un nombre confía en toda ruta https; `{ host, paths }` sólo en esas rutas, en forma canónica (`href` igual a lo
  registrado) y sin `?`. Las rutas se exigen ancladas `^\/…$` y sin banderas al arrancar. Un nombre suelto que repite
  un host fijado por omisión no lo abre (gana la regla por omisión). SB·6 pidió fijar la ruta: en chatgpt.com hay
  páginas de las personas (chats compartidos, GPTs) cuya URL podría leer un atacante que registra su cliente e inicia
  el flujo él mismo (con su PKCE).
  Según developers.openai.com/apps-sdk/build/auth («Redirect URL»), ChatGPT recibe el código de un conector en
  `https://chatgpt.com/connector_platform_oauth_redirect` si el servidor devuelve `iss` (RFC 9207; el nuestro lo
  anuncia y lo devuelve) o en `https://chatgpt.com/connector/oauth/{callback_id}` si no. Ningún otro host.
- **Por qué**: que una persona conecte ChatGPT a su app como conecta Claude, sin que la app nombre hosts.
- **Compatibilidad**: aditivo para quien pasa nombres; quien leía `DEFAULT_REDIRECT_HOSTS` como `string[]` ve ahora
  una entrada objeto (ninguna app lo hace). Prueba: `attack: where the code goes` (mcp/runtime/oauth.test.ts) acepta
  las dos rutas de ChatGPT de punta a punta y rechaza: otras rutas (`/share/x`, `/g/x`, `/`, `/connector/oauth/a/b`,
  id de 129 o con `.`/`%2F`, barra final o doble), `..` y `%2e%2e`/`%2E%2E`, `?x=1` y `?` vacío, mayúsculas, `:443`,
  punto final, parecidos (`chatgpt.com.evil.test`, `evil-chatgpt.com`, `chatgpt.co`, `www.`/`sub.chatgpt.com`), otros
  hosts (`chat.openai.com`, `openai.com`), otros puertos, `http:`, `@` y fragmento. Otra prueba: una app fija rutas
  propias, y patrones sin anclar o con banderas se rechazan al arrancar.
- **Quién lo necesita**: la padre (ChatGPT de fábrica); SB·6 da el sí.

## auth + http: una llave sólo entra en rutas que piden un alcance (siguiente versión, P26-22-F2, SB·6 alto)

- **Qué**: `RouteInfo` (`ctx.locals[routeKey]`) gana `middleware`, los nombres que corre la ruta (sus grupos
  incluidos). `auth` y `verified` rechazan con 403 (`auth.tokens.route_needs_scope`) un principal `via: 'token'`
  cuando la ruta no pide `auth:token` ni ningún `scope:<x>`. La sesión no cambia; `/mcp` y la puerta A no
  usan `auth` con llave. El generador pone `scope:<x>` en las rutas CRUD de una acción con alcance (`scopes`), en
  grupos aparte, y la policy lo sigue comprobando.
- **Por qué**: con `api_tokens` encendido, una llave `business:read` leía `GET /api/team` (sb-app-9, prueba de 7.32):
  sólo el ejecutor miraba alcances, las rutas a mano no.
- **Compatibilidad**: rompe a quien use llaves sobre rutas `auth` a secas (nota en upgrading). Hoy ninguna app de
  SoloBrand tiene `api_tokens` encendido. `/auth/me` deja de aceptar llaves.
- **Quién lo necesita**: 7.32 (alcances por omisión en la plantilla y su codemod, encima de esto); SB·6.

## actions: cookies declaradas y cuerpo binario en la superficie `ui` (P26-22-P6, 7.14; diseño con sí de SB·6 a 9796e54)

- **Dónde está P6**: los plugins de ecommerce nacieron en sb-app-9 y sólo ella los usa; ya son acciones y su base
  (`.solobrand/actions-baseline.json`) está vacía, igual que la de sb-app-1/7. Lo que queda son rutas exentas cuya
  razón es «una acción aún no puede»: 25 entre las tres apps, de dos clases.
  - **Responde con Set-Cookie**: el carrito (`POST|PUT|DELETE /api/public/cart/items…`, sb-app-9); la entrada y la
    salida del comprador (`/api/buyer/access`, `/api/buyer/logout`, sb-app-1/7); aceptar una invitación
    (`/api/public/invitations/:token`, las tres).
  - **El cuerpo es un archivo**: el PDF legal (`PUT /api/legal/documents/:kind/pdf`, las tres); la biblioteca
    (`POST /api/site/media`, `…/variants`, las tres); fotos y documentos de anuncios (sb-app-1/7).
- **Qué (propuesta, sin código hasta el sí de SB·6)**:
  1. `cookies: ["sb_cart"]` en la declaración. El código pide `call.cookie(name, value, { maxAge })` y sólo
     `screenAction` (superficie `ui`, con navegador) lo pone en la respuesta, siempre `HttpOnly; Secure;
     SameSite=Lax; Path=/`. Un nombre no declarado lanza. En las puertas A y B, el asistente y las automatizaciones
     se ignora, así que la acción no puede depender de él. `problems()` rechaza los nombres de sesión del framework
     (`sb_session`, `sb_buyer`, y el de `auth`): **abrir o cerrar una sesión no se vuelve acción**. La entrada y
     salida del comprador y aceptar una invitación siguen exentas; sólo el carrito migra.
  2. `input: { file: "binary" }` con `binary: { types: [...], max_bytes }` obligatorio. Sólo con `surfaces: ["ui"]`,
     porque la puerta A tiene tope de 64 KiB y un archivo no cabe. `screenAction` lee el cuerpo como bytes cuando no
     es JSON, revisa el tipo por contenido y el tope antes de llamar al código, y los campos que no son el archivo
     van en la consulta. La auditoría guarda sólo `sha256` y tamaño, nunca los bytes. Migran el PDF legal, las
     variantes y las fotos y documentos de anuncios. La subida por partes de un video (`POST /api/site/media`) sigue
     exenta.
- **Por qué**: cada exención es una escritura sin la auditoría, la idempotencia ni la vista previa del ejecutor.
  Al migrar apareció una más en sb-app-1/7 (`PUT /api/documents/:id/file`, reemplazar el archivo de un documento),
  así que son 27: migran 17 (5 en sb-app-9, 6 en sb-app-1 y 6 en sb-app-7) y quedan 10, las que abren o cierran
  una sesión y la subida por partes de la biblioteca. Las puertas, OAuth y los webhooks siguen exentas por su
  propia razón.
- **Quién lo necesita**: P26-22-P6; SB·6, porque toca permisos y cookies.
- **Condiciones de SB·6 (cada una con prueba)**:
  1. Los nombres del framework salen de UNA constante, `FRAMEWORK_COOKIES` de @solobrand/auth (`cookies.ts`), que
     buyers reexporta. `cookieNameProblem` rechaza esos nombres con o sin `__Host-` y en cualquier mayúscula, los
     prefijos `__Host-`/`__Secure-` y lo que no sea token de RFC 6265 (hasta 64). Una prueba de auth falla si un
     nombre de cookie del framework aparece como literal fuera de `cookies.ts`, y otra exige que
     `DEFAULT_SESSION_COOKIE` de http coincida.
  2. `call.cookie` lanza ante un nombre no declarado, un valor que no sea cookie-octet de hasta 256 caracteres
     (`;`, `,`, espacio, CR, LF, comillas) o un `maxAge` fuera de 0 a 30 días.
  3. (De la app, al migrar el carrito) el valor de `sb_cart` es un id opaco aleatorio de 128 bits o más. El precio
     nunca sale de la cookie, y un id ajeno o inventado no abre otro carrito.
  4. La cookie va a un sumidero del adaptador, nunca al resultado, así que nunca entra a la auditoría ni a la caché
     de idempotencia. Una repetición idempotente no corre el código y no pone ninguna cookie. Sólo un éxito pone
     las suyas.
  5. Un `Content-Length` mayor que `max_bytes` da 413 sin leer. Si no, `readLimited` corta en cuanto pasa el tope.
     El kernel ya pone `.bodyLimit(max_bytes)` en la ruta.
  6. `binary.types` es lista cerrada (`BINARY_TYPES`: lo que `sniff` de @solobrand/storage prueba por los bytes).
     Nada de SVG, HTML, XML ni ejecutables. El ejecutor rechaza un archivo cuyo tipo probado no esté declarado, y
     el código recibe `ActionFile.type`, el detectado, para servirlo.
  7. Una acción binaria no puede tener un campo `secret`, porque los demás van en la consulta.
  8. (De la app, al migrar) cada ruta conserva who, módulo, rol y lo que hacía (EXIF/GPS incluidos), con una prueba
     de 403 y otra de tipo o tamaño rechazado.
- **Fuera de actions@1**: `cookies` y `binary` no entran al catálogo (`catalogEntry`), igual que `body_limit`.
- **Después del sí a bd0e904 (SB·6)**: una acción binaria nunca es `who.public` (`actions.spec.binary_public`), y en
  su ruta un invitado recibe 401 del ejecutor antes de leer un byte del cuerpo.
- `ActionFile.arrayBuffer()`: los bytes exactos del archivo como ArrayBuffer, lo que toma `storage.put`.

## auth + platform: `purpose: 'access'` en el correo (siguiente versión, P26-22-F2, 7.35)

- **Qué**: el puerto `Mailer` de @solobrand/auth y `client.mail.send` de @solobrand/platform aceptan
  `purpose?: 'access'` (tipos `MailMessage` / `MailPurpose`). El cliente lo manda a `mail.send` sólo si es
  exactamente `'access'`; cualquier otro valor se rechaza con `platform.mail_invalid` sin llamar a SoloBrand.
  De los correos de cuentas de @solobrand/auth sólo lo ponen verificación y restablecer; «ya existe» (lo dispara
  cualquiera hacia cualquier dirección) y «contraseña cambiada» (aviso) van sin él, para que nadie gaste la cuenta de
  acceso (SB·6). El enlace del comprador (@solobrand/buyers) no pasa por `mail.send` (lo manda `beginIdentity`).
- **Por qué**: SoloBrand topa `mail.send` en 30 correos al día por app y destinatario; el correo de acceso cuenta
  aparte para que el tope nunca deje a alguien fuera de su cuenta. Un SoloBrand sin el tope ignora el campo.
- **Quién lo necesita**: brandai (7.35, rama claude/p26-22-f2-dest); las invitaciones propias de cada app
  (sb-app-1/7) deben poner `purpose: 'access'` al subir; SB·6.

## cli: el codemod de storage reconoce la plantilla de sitio (0.2.11, 7.22)

- **Qué**: el paso `0.2.9-storage` (registrado también bajo 0.2.11) declara `storage.public` cuando todo archivo que
  llama `servePublic` es uno de la plantilla de sitio tal como ella lo escribió: `legal.ts` → `legal/`;
  `public.ts` + `mediaKey` (`site/…`) + `variantKey` (`variants/${owner}/…`) → `site/`, `variants/media/`. Si hay
  otro, o uno cambió, no escribe nada (como en 0.2.9).
- **Por qué**: con el banco en 0.2.9, ninguna app de esa plantilla subía limpia (storage_public_undeclared en sus dos
  archivos), así que 0.2.9/0.2.10 no podían ser versión de seguridad.
- **Quién lo necesita**: la frontera y el banco (7.22); SB·6.

## generator: ownership@1 `except` — `.dev.vars.example` no es protegido (0.2.10, 7.22)

- **Qué**: `conformance/ownership.json` gana `except` (nombres de archivo que nunca son protegidos aunque un patrón
  los atrape): `[".dev.vars.example"]`. `protectedPattern` devuelve null para ellos. `.dev.vars` y los demás
  `.dev.vars.*` siguen protegidos.
- **Por qué**: la plantilla trae `.dev.vars.example` (público, sin valores) y la frontera lo trataba como secreto.
- **Quién lo necesita**: la frontera de SoloBrand (su copia de ownership.json debe ser idéntica), el Estudio; SB·6.

## cli: el replay de `sb upgrade` para la frontera de SoloBrand (0.2.10, P26-22)

- **Qué**: `@solobrand/cli` exporta `replayUpgrade({ files, from, to })`: con los archivos de la app (la base de
  confianza) y sin red, devuelve lo que `sb upgrade` escribe: los pins `@solobrand/*` en `to` (no los locales), los
  codemods del salto (sin los que el registro ya tiene), el `framework` de app.json y `sb generate` de este CLI.
  `files` trae cada archivo cambiado, creado o borrado (null) salvo `.solobrand/codemods.json`; `ledger`, los pasos
  nuevos. Sólo replica un salto a la versión del propio CLI. Determinista.
- **Por qué**: la frontera rechazaba el main de sb-app-9 por los archivos protegidos que escribe `sb upgrade`; con el
  replay los acepta sólo si coinciden byte a byte. Medido contra el `sb upgrade` real: sb-app-9 0.2.8→0.2.9 (6
  archivos), 0.2.5→0.2.9 (47) y sb-app-1 0.2.8→0.2.9 (6), sin una diferencia.
- **Quién lo necesita**: la frontera (7.22, el banco con `op: 'replay'`); SB·6. Corre en un proceso hijo con un
  entorno mínimo (PATH, HOME temporal, NODE_ENV), 180 s de tope y hasta 5 000 archivos / 64 MiB (SB·6).

## storage + generator: el bucket se protege solo (0.2.9, P26-22, SB·6)

- **Qué**: `app.json` gana `storage.public` (prefijos de llaves públicas). `@solobrand/storage`: `StorageOptions.public`,
  `Storage.isPublic?(key)`, `oddKey`, `publicPrefixes`, `servePrivate`; `servePublic` da 404 fuera de la lista y a
  toda llave rara. `FindingKind` gana `storage_exposed`: `verify --strict` falla con `servePublic` sin lista, el
  binding del bucket leído del entorno (o un nombre ilegible), `new Response(x.body)` de un `storage.get`, y
  `servePrivate` de una llave literal bajo un prefijo público.
- **Por qué**: la fuga del 2026-12-22; cada app tiene su bucket y nada impedía servir cualquier llave.
- **Quién lo necesita**: toda app (llega con `sb upgrade`); SB·6; la frontera de SoloBrand (`semantic:storage_exposed`),
  y 7.22 para vigilar r2.dev y dominios públicos del bucket, que el framework no ve.

## generator + cli: el candado lee JS, rechaza `.routes(fn)` y `undone_by` de plugin (0.2.8, SB·6)

- **Qué**: `verify --strict` lee `.js/.mjs/.cjs/.mts/.cts/.jsx` además de `.ts/.tsx` (app/, sus módulos y
  plugins), y los codemods 0.2.0/0.2.7 también. En `app/**` fuera de `app/routes`, `x.routes(arg)` se rechaza con
  `generator.finding.routes_outside_kernel` salvo `m.routes?.(router)` con el `router: Router` de la función que
  lo contiene. `validateSpec`/`parseSpec` aceptan `{ pluginActions }`, y `readSpec` y `generate` las leen de
  `plugins/*/plugin.json`: `undone_by` puede nombrar una acción de plugin. El mensaje del codemod 0.2.7 sin
  `app.json` válido dice que el paso no vuelve a correr. `--strict` exige que `src/worker.ts` sólo delegue en el
  kernel (`generator.finding.worker_not_delegating`), con un `page` previo admitido sólo si su primera sentencia sale
  para todo lo que no es GET/HEAD; `routes: fn` de un módulo se lee donde está `fn` si toma `router: Router`;
  `undone_by` de plugin exige el mismo `who` (`generator.spec.action_undo_who`). Todo `main` de wrangler (también
  `env.<x>.main`) es `src/worker.ts`. Una entrada de `actions_exempt` que no nombra una ruta montada, o que nombra la de
  una acción, falla en `--strict` (`exempt_stale`, `exempt_is_action`) y en la prueba de contrato generada.
- **Por qué**: notas de SB·6 a 0.2.7 (rutas en archivos JS sin leer; rutas del registro del kernel que la
  prueba no monta; mensaje que prometía un reintento que no existe) y `store.import_products` de sb-app-9, que
  se deshace con `catalog.delete_product`.
- **Quién lo necesita**: toda app (llega con `sb upgrade`); SB·6; sb-app-9.

## generator + template: el candado de acciones monta la API entera (0.2.7, 7.19 y SB·6)

- **Qué**: `app/kernel.ts` exporta `appRoutes(router)` y la monta (`createKernel({ routes: appRoutes })`); la prueba de
  contrato generada monta `appRoutes` en vez de `registerRoutes`. `verify --strict` informa
  `generator.finding.routes_not_mounted` si el kernel no la exporta y monta, y aplica el candado a las rutas de módulos
  (`routes`/`publicRoutes`), de funciones con `router: Router` y de `registry.routes(fn)` en todo `app/**`.
  `actionsBaselineFor` no cuenta `routes_not_mounted` como ruta. El codemod `0.2.7-app-routes` mueve el kernel y suma
  a la base sólo las rutas de escritura recién vistas fuera de `app/routes/` y de plugins.
- **Por qué**: en sb-app-1, 66 rutas de escritura de módulos (`appModules()`) no pasaban ni por `--strict` ni por la
  prueba de contrato; en sb-app-9, `POST /api/solobrand/catalog-import`. Las puertas A y B tampoco se montaban en la prueba.
- **Quién lo necesita**: toda app (llega con `sb upgrade`); SB·6; las consolas de sb-app-1 (7.19) y sb-app-9.

## generator: `sb verify` ve las llaves repetidas y el código huérfano; hueco `<id>.preview` (0.2.6)

- **Qué**: `parseSpec`/`readSpec` fallan con `generator.spec.duplicate_key` si `app.json` repite una
  llave en el mismo objeto; `verify` informa `generator.finding.orphaned_action` por cada archivo en
  `.solobrand/orphans/app/actions/`. Las acciones `review`/`confirm` de `app.json` generan el hueco
  `<id>.preview` (por omisión `{ action, input }`, lo mismo que el runner mostraba).
- **Por qué**: en P6 (sb-app-9) una fusión dejó dos bloques `"actions"`; `JSON.parse` se quedó con el
  último, el generador apartó el código de las acciones perdidas y todo quedó en verde. SB·6 pidió
  que quien confirma desde el MCP o el asistente vea algo reconocible, no ids.
- **Quién lo necesita**: toda app (llega con `sb upgrade`); SB·6; las consolas que fusionan ramas de apps.

## auth: verificar el correo exige la sesión de esa cuenta (SB·7.22, seguridad)

- **Qué**: `POST /auth/email/verify` lleva `auth:session` y sólo verifica un enlace de la cuenta
  que tiene la sesión (`verifyEmailFor(token, ctx.user.id)`). Sin sesión: 401; otra cuenta, o un
  `AccountService` que no sabe de quién es el enlace: 422 `auth.token_invalid`. Ninguno gasta el
  enlace. `VerifyEmailPage` pide entrar y vuelve; el correo dice «si no creaste esta cuenta,
  ignóralo». `AccountService.verifyEmail(token)` queda para quien lo llame a propósito.
- **Por qué**: el registro manda el enlace al correo registrado y verificar no exigía sesión. Quien
  registraba primero el correo de un manager (APP_MANAGERS) conservaba la contraseña; un clic del
  manager le daba una cuenta verificada, y con ella `team.manage`, la puerta A y el equipo del MCP:
  el arreglo de M12b (exigir `emailVerifiedAt`) se saltaba.
- **Quién lo necesita**: toda app (llega con `sb upgrade`); SB·6/SB·6b; SoloBrand (P24, upgrade a
  las apps publicadas).

## auth: `passwords.iterations` por defecto 100 000, no 210 000 (F3 passwords+sessions)

- **Qué**: en `packages/auth/src/contracts.ts`, el comentario de `AuthConfig.passwords.iterations`
  dice `default 210_000`. Proponer `default 100_000`.
- **Por qué**: Cloudflare Workers rechaza PBKDF2 por encima de 100 000 iteraciones
  (`deriveBits` lanza). Con 210 000 todo login fallaría en producción. `Pbkdf2PasswordHasher`
  ya lo hace explícito: rechaza en el constructor (al boot) un valor por encima de
  `maxIterations` (100 000 por defecto). El formato `pbkdf2_sha256$it$salt$hash` y
  `needsRehash` permiten subirlo el día que la plataforma lo permita.
- **Quién lo necesita**: quien escriba los defaults de la sección de config de auth
  (provider) y F3 accounts.

## testing: los guards de auth leen el hook de `actingAs()` (F2 testing → F3 auth)

- **Qué**: `TestApp.actingAs()` envía `X-SoloBrand-Test-Principal: base64url(JSON Principal)` y
  `X-SoloBrand-Test-Key`. El lector es `readTestPrincipal(request, env)` en
  `@solobrand/testing/hook` (sin dependencias, apto para Workers): devuelve el `Principal`
  SOLO si `env.SOLOBRAND_TESTING === '1'` y `env.SOLOBRAND_TEST_KEY` (≥ 32 chars, aleatoria
  por app de test) coincide en tiempo constante; si no, `null`. Propuesta: el guard de sesión
  y el de token (y el middleware `auth`) llaman primero a ese lector y siguen con su chequeo
  real cuando da `null`.
- **Por qué**: sin eso `actingAs` no autentica contra el kernel real. `auth` no puede importar
  `@solobrand/testing` (testing depende de auth: ciclo), así que: o el lector (≈ 60 líneas,
  `packages/testing/src/hook.ts`, con sus pruebas) se muda a `@solobrand/http` o `auth` y
  testing lo re-exporta, o F3 copia el protocolo tal cual. Prefiero moverlo a `http`.
- **Quién lo necesita**: F3 (sessions/tokens guard), F5 (plantilla: los tests generados usan
  `actingAs`).

## testing: `Factory.createMany` / `makeMany` (F2 testing)

- **Qué**: añadir a `Factory<T>` `makeMany(overrides?): T[]` y
  `createMany(db, overrides?): Promise<(T & { id: number })[]>`.
- **Por qué**: con el tipo congelado, `count(3).create(db)` sólo puede devolver una fila (la
  última). Mientras tanto `@solobrand/testing` exporta `createMany(factory, db)` y
  `makeMany(factory)` como funciones.
- **Quién lo necesita**: F4/F5 (tests generados).

## testing: el factory del kernel no entrega su `Application` (F2 testing)

- **Qué**: permitir `kernel: (env) => Kernel | { kernel: Kernel; app: Application }` en
  `createTestApp`.
- **Por qué**: `TestApp.app` hoy es otra `Application` sobre el mismo env (con `t.db`
  enlazado), no la que vive dentro del kernel; un test que resuelva un servicio del contenedor
  (p. ej. el Gate) recibe otra instancia.
- **Quién lo necesita**: F5 (plantilla), quien escriba tests de servicios.

## testing: dónde entrega la sesión el token CSRF (F3 sessions)

- **Qué**: fijar un único lugar. El cliente de test hoy lo busca en la cabecera de respuesta
  `X-CSRF-Token`, luego en una cookie cuyo nombre contenga `csrf`/`xsrf`, luego en
  `meta.csrfToken` de un JSON, y lo devuelve en `X-CSRF-Token` (como `csrf()` de http espera).
  Propongo: cabecera `X-CSRF-Token` en la respuesta de login y de `GET /auth/csrf`.
- **Quién lo necesita**: F3 sessions, F6 react (el kit hace lo mismo que el cliente de test).

## validation: exportar un token para el validador (F1 http, routing + kernel)

- **Qué**: en `packages/validation`, exportar `validationTokens: { validator: Token<Validator> }`
  (o similar) para que la app ligue su validador (con `lookup` de D1 para `unique`/`exists`).
- **Por qué**: el kernel debe tomar el validador del contenedor y ningún contrato da un token.
  Mientras tanto `@solobrand/http` exporta `validatorToken` y, si no hay nada ligado, usa
  `createValidator()`. Cuando exista el token oficial, `validatorToken` pasa a ser ese mismo
  símbolo (re-export), sin romper a nadie.
- **Quién lo necesita**: F1 http (kernel), el proveedor de la app / generador (F4/F5) que liga
  el validador con la base de datos.

## db · `ForeignDefinition` should narrow the chained `ColumnDefinition` methods

- **What:** in `packages/db/src/contracts.ts`, `ForeignDefinition` overrides
  `nullable()`, `default()`, `unique()`, `index()` to return `ForeignDefinition`.
- **Why:** Laravel writes `$t->foreignId('team_id')->nullable()->constrained()->nullOnDelete()`.
  Today `nullable()` returns `ColumnDefinition`, so that order does not type-check
  and apps must write `constrained().nullOnDelete().nullable()`. The runtime
  object already is a `ForeignDefinition` (F2 schema), so this is a types-only change.
- **Who:** F2 db (schema), F4 generator (emits migrations from app.json).
- **Aplicado — 48a933c**

## http: un proveedor no puede aportar rutas ni middleware al kernel (F3 auth provider → F1 http)

- **Qué**: que `createKernel` lea, además de `options.routes/middleware/global`, lo que los
  proveedores registraron en el contenedor en `boot()`: p. ej. `httpTokens.routes:
  Token<((r: Router) => void)[]>` y `httpTokens.middleware: Token<Record<string, Middleware>>`
  (o un `KernelRegistry` con `routes(fn)`, `middleware(name, mw)`, `global(name)`), y que los
  nombres `name:arg` se resuelvan con fábricas (`scope:<s>` → `scope(s)`).
- **Por qué**: `authProvider` debe "registrar el middleware con nombre y las rutas bajo /auth",
  pero `createKernel` arma su router y su mapa antes de que el app arranque y no expone dónde
  añadir. Hoy la app tiene que llamar `authRoutes(r)` y `authMiddlewareMap(config)` a mano, y
  `scope:*` sólo existe para los scopes declarados.
- **Quién lo necesita**: F3 auth, F5 plantilla (una línea menos en cada app), F8 platform.

## core/validation: los params de un error de validación viajan dentro de la clave (F1 validation)

- **Qué**: `AppErrorShape.errors` está congelado como `Record<string, readonly string[]>`, así
  que un mensaje con params no tiene dónde llevarlos. `@solobrand/validation` los codifica en
  la misma cadena, estilo query string: `validation.max.string?max=255`,
  `validation.between.numeric?min=1&max=10`, `validation.same?other=password` (nombre y valor
  con `encodeURIComponent`; sin params, la clave sola). Exporta `parseMessageKey(entry)` →
  `{ key, params }`, `formatMessageKey(key, params)` y `translateErrors(errors, t)`. Propuesta,
  una de dos:
  1. **Fijar este formato** como el contrato de `errors` (documentarlo en el comentario de
     `AppErrorShape.errors`) y que `http` y `react` usen `parseMessageKey`/`translateErrors`.
  2. **Cambiar el tipo** a `Record<string, readonly (string | { key: string; params?: Record<string, string | number> })[]>`
     o añadir `errorParams?: Record<string, readonly (Record<string, string | number> | undefined)[]>`
     en paralelo. Rompe a quien hoy trata cada entrada como `string`.
  Prefiero la 1: no rompe nada, la clave sigue siendo una cadena serializable en el sobre
  `{ errors }` y un cliente que no la entienda aún muestra algo con sentido.
- **Por qué**: sin params, «Debe tener al menos {min} caracteres» no se puede renderizar.
  Las claves de reglas propias (`extend`) usan el mismo formato cuando devuelven `params`.
- **Quién lo necesita**: F1 http (renderiza `errors` al responder 422, si traduce en el
  servidor), F6 react (formularios: mostrar el mensaje por campo), F4/F5 (tests generados que
  comparan `errors`).

---

## Decisiones del integrador (2026-11-28)

Todas aceptadas. El dueño del frente indicado aplica el cambio en SU contrato
(el congelamiento se levanta sólo para ese cambio) y marca aquí «Aplicado — <sha>».

| Propuesta | Decisión | Lo aplica |
|---|---|---|
| auth `passwords.iterations` 100 000 | Aceptada — Aplicado — f9b1cde | F3 auth (sesiones y contraseñas) |
| testing: hook de `actingAs()` | Aceptada, opción «mover a http»: `readTestPrincipal` vive en `@solobrand/http` (export nuevo), testing lo re-exporta, los guards de sesión y token lo leen primero | F1 http kernel (mover) + F3 auth sesiones y tokens (leerlo) + F2 testing (re-exportar) |
| testing `Factory.createMany` / `makeMany` | Aceptada (añadir al tipo) | F2 testing — Aplicado — 63d3d1b |
| testing: el kernel entrega su `Application` | Aceptada: `kernel: (env) => Kernel \| { kernel; app }` | F2 testing — Aplicado — 63d3d1b |
| CSRF: dónde se entrega | Aceptada: cabecera `X-CSRF-Token` en la respuesta del login y de `GET /auth/csrf`; el cliente de test y el kit de react leen SÓLO ahí | F3 auth sesiones (+ F2 testing y F6 react lo leen) |
| validation: token del validador | Aceptada: `validationTokens.validator`; `http.validatorToken` pasa a ser ese mismo símbolo | F1 validation (+ F1 http re-exporta)  F1 validation: Aplicado — d89aedf; F1 http: Aplicado — 39da4a1 |
| db `ForeignDefinition` estrecha los métodos encadenados | Aceptada (sólo tipos) · Aplicado — 48a933c | F2 db migraciones |
| http: los proveedores aportan rutas y middleware | Aceptada: `KernelRegistry` en el contenedor (`routes(fn)`, `middleware(name, mw)`, `middlewareFactory(prefix, fn)` para `scope:*`, `global(name)`), leído por `createKernel` al arrancar | F1 http kernel (+ F3 auth provider lo usa) |
| validation: params dentro de la clave | Aceptada la opción 1 (`key?param=value`); se documenta en el comentario de `AppErrorShape.errors`; http y react usan `parseMessageKey` / `translateErrors` | F1 core (comentario) + F1 validation (+ F6 react)  F1 validation: Aplicado — ccd78a8 (formato y helpers) · F1 core: Aplicado — 2ae6181 (comentario en `AppErrorShape.errors`) |

## db: grouping and the owner scope on `QueryBuilder` (F2 db, for SEC-004)

- **Qué**: add to the frozen `QueryBuilder<T>` interface what `Builder` already has:
  `where(group: (q: QueryBuilder<T>) => void)`, `orWhere(group: (q: QueryBuilder<T>) => void)`,
  `ownedBy(column: string, value: Primitive)` and `withHidden()`. Also document in the contract that
  `orWhere` ORs with the condition right before it (`where(A).where(B).orWhere(C)` = `A AND (B OR C)`).
- **Por qué**: SEC-004 (High). The fix lives in `Builder` (and `Model.query()` returns it), but
  `db.table()` is typed as the frozen `QueryBuilder`, so code holding only that type can't group or scope.
- **Quién lo necesita**: F4 generator (owner filter through `ownedBy`, multi-field search in a group),
  huecos, F2 testing factories. Nothing breaks: only additions.
- **Estado**: Aceptada por el integrador (2026-11-28) · Aplicado — 19f5a49 (F2 db).

## platform: `events.sale` en `PlatformClient` (F8 platform)

- **Qué**: añadir a `PlatformClient['events']` `sale: { paid, refunded, failed }` (entrada
  `{ amount_minor, currency, contact?, id?, occurredAt?, ...data }`, tipos `crm.sale.*`), y que
  `createPlatformClient` devuelva ese tipo (hoy devuelve `SoloBrandPlatformClient`, un subtipo).
- **Por qué**: `platformToken` está tipado con el `PlatformClient` congelado, así que quien
  resuelve el cliente del contenedor no ve `events.sale`. Mientras tanto `saleEvents(client)`
  da los mismos helpers para cualquier `PlatformClient`.
- **Quién lo necesita**: F4 (código generado de ventas), F5 (plantilla).

## react: el cliente no debe tirar `meta` de una respuesta paginada (F4 generator frontend → F6 react)

- **Qué**: `createApiClient().get()` desenvuelve `{ data }` con `'data' in json` y devuelve
  sólo `data`. El índice que genera el backend responde `{ data, meta: { page, perPage, total,
  lastPage } }`, y el cliente pierde `meta`. Propuesta: desenvolver sólo cuando `data` es la
  única clave (o devolver el cuerpo entero cuando trae `meta`), y decirlo en el comentario de
  `ApiClient` en `packages/react/src/index.ts`.
- **Por qué**: sin `meta` no hay paginación. Mientras tanto los módulos generados leen los
  índices con su propio `getPage()` (fetch same-origin, GET sin CSRF) en
  `web/src/modules/support.ts`.
- **Quién lo necesita**: F4 generator frontend (las listas), cualquier app que pagine.

## react: las props del kit (F4 generator frontend → F6 react)

- **Qué**: el contrato nombra `Button, Input, Card, Table, Modal, EmptyState, Badge` sin props.
  Los módulos generados usan sólo estas (comprobadas con `tsc` en
  `packages/generator/src/pieces/frontend/typecheck.test.ts`):
  `Button { children, type?, variant?: 'primary' | 'secondary' | 'danger', disabled?, onClick? }`;
  `Input { label, name, type?, value: string, onChange(e: ChangeEvent<HTMLInputElement>), error?: string | undefined, required?, min?, max?, step?: number | string, minLength?, maxLength?, inputMode? }`;
  `Card`, `Table`, `Badge { children }` (`Table` envuelve el `<thead>`/`<tbody>` generado);
  `Modal { open, title, onClose, children }`; `EmptyState { title, description?, action?: ReactNode }`.
- **Por qué**: que el kit y el generador coincidan sin adivinar.
- **Quién lo necesita**: F6 react (el kit), F4 generator frontend.

## plantilla: el `t` de la app debe leer los catálogos de los módulos (F4 generator frontend → F5)

- **Qué**: `web/src/i18n.ts` de la plantilla mira sólo `lang/{es,en}.json`. Propuesta: que mire
  también `messages` de `./modules/messages.js` (generado), y que la plantilla traiga ese archivo
  vacío, byte a byte como lo genera el generador sin modelos:

  ```ts
  // Generated by @solobrand/generator from app.json. Edit only inside huecos.
  import crudEs from './i18n.es.json';
  import crudEn from './i18n.en.json';

  /** Messages of the generated modules, per locale. The app's own keys stay in lang/*.json. */
  export const messages: Readonly<Record<string, Readonly<Record<string, string>>>> = {
    es: { ...crudEs },
    en: { ...crudEn },
  };
  ```

  (más `web/src/modules/i18n.{es,en}.json`, que también genera).
- **Por qué**: `AppLayout` traduce `AppModule.label` (`web.<módulo>.title`) con el `t` de la app,
  y esa clave vive en el catálogo del módulo: el menú muestra la clave. Dentro de los módulos ya
  se traduce todo (su `t` mira primero sus catálogos y luego el de la app).
- **Quién lo necesita**: F5 plantilla.

## Decisiones del integrador, segunda tanda (2026-11-28)

| Propuesta | Decisión | Lo aplica |
|---|---|---|
| react: el cliente conserva `meta` (paginación) | Aceptada | F6 react cliente (+ F4 frontend pasa de `getPage` a `api.get`)  F6 react cliente: Aplicado — 5645896 |
| react: props del kit (`Button`, `Input`, `Card`, `Table`, `Modal`, `EmptyState`, `Badge`) tal como las propone F4 frontend | Aceptada: el kit exporta esos nombres con esas props | F6 react kit |
| plantilla: `t` lee los catálogos de los módulos generados | Aceptada | F5 plantilla |
| platform: `events.sale` en `PlatformClient` | Aceptada | F8 platform |
| db: `where(fn)` / `orWhere(fn)` / `ownedBy` / `withHidden` en `QueryBuilder` | Aceptada (ya decidida) | F2 db consultas |

Y una regla nueva: **el framework corre en Windows también** (el dueño desarrolla en Windows).
Nada de `spawn('npm')` sin `.cmd`/`shell` en win32, nada de rutas con `/` fijas: `node:path`
y prueba que pase en `win32` (los paquetes de Node: cli, mcp, generator).

## core: código de error `unsupported_media_type` → 415 (F1 http, AUD-38) — APLICADO (P24-72)

Aplicado: `ErrorCode` y `STATUS` lo tienen; http lanza `UnsupportedMediaTypeError` con ese código y
el renderer ya no tiene excepción (el estado sale de `STATUS`); `@solobrand/react` lo reconoce (415).

- **Qué**: añadir `'unsupported_media_type'` a `ErrorCode` en `packages/core/src/contracts.ts` y
  `unsupported_media_type: 415` a `STATUS`.
- **Por qué**: un cuerpo en un tipo que el kernel no lee (`text/xml`, `text/plain`) es un 415,
  no un 422. Mientras tanto http lanza `UnsupportedMediaTypeError` (código `validation_failed`,
  `status` 415) y `renderAppError` responde 415 sólo para esa clase suya; el `status` de
  cualquier otro error sigue saliendo de `STATUS[code]`, nunca del objeto.
- **Quién lo necesita**: F1 http (para quitar la excepción del renderer).

## Aplicado en 0.1.1: lo que pidió la primera app (inmobiliaria)

Cambios aditivos (opcionales, sin romper lo congelado), hechos por los defectos que encontró
la primera app real:

- **generator `ModelSpec`**: `plural` (snake_case, cuando la regla del idioma se equivoca:
  `Lead` → `leades`), `on_delete` (`{ "<Padre>": "cascade" | "restrict" }` sobre sus
  `belongs_to`) y `contact` (`{ name?, email?, phone? }`: los campos que forman el contacto
  de los eventos al CRM). Modificador de campo `readonly`: lo escribe sólo el servidor (no es
  `fillable`, no entra en las reglas ni en el formulario).
- **db `Schema.raw(sql)`**: una sentencia SQL cruda dentro del lote de la migración.
- **platform**: `platformProvider()` ya no valida el entorno en `boot()` (con `strict: true`
  sí); `platformExecutionToken`, `platformOutboxToken`, `flushPlatformOutboxOf(app)`.
- **storage**: `servePublic(request, storage, key, { cache, download, crossOrigin })`.
- **http**: `rateLimitMigration`, `slidingRateLimitMigration`.

## Aplicado en 0.1.3: medios y cuerpos grandes (#18, #19)

Cambios aditivos (opcionales, sin romper lo congelado):

- **storage `Storage.get(key, { range? })`**: lee sólo un rango de R2; `servePublic` y
  `serveSigned` contestan `Range` con 206 / 416 y siempre `Accept-Ranges: bytes`.
  `parseRange`, `ByteRange`.
- **storage `PutOptions.length`**: la longitud exacta de un `ReadableStream`; con ella un `put`
  pasa de `HARD_MAX_BYTES` (25 MiB) hasta `maxBytes`, como mucho `STREAM_MAX_BYTES` (100 MiB),
  sin tener el archivo en memoria. Mensaje nuevo `storage.errors.length_mismatch`.
- **storage `INLINE_TYPES`**: más `image/avif`, `video/mp4`, `video/webm`, que además piden sus
  bytes mágicos (`sniff`).
- **http `RouteDefinition.bodyLimit(bytes)`**: el tope de `ctx.body()` de ESA ruta (hasta
  `MAX_ROUTE_BODY`, 16 MiB); las demás siguen con `maxBody` del kernel.

## plugins: `plugin@1` y `theme@1`, paquete nuevo `@solobrand/plugins` (P24-110) — APLICADO

- **Qué**: un paquete nuevo con el contrato de plugins y temas de una app (manifiesto, rangos,
  resolución de dependencias, `_plugin_states`, activar sin compilar, ajustes con secretos
  cifrados, `pluginsProvider` y el middleware `plugin:<id>`). El generador escribe la composición
  (`app/plugins.generated.ts`, `web/src/plugins.generated.ts`, `shared/plugins.generated.ts`)
  sólo cuando la app tiene `plugins/` o `themes/`: una app sin ellos genera exactamente lo mismo
  que antes. El CLI suma `make:plugin` y `make:theme` a su lista de comandos.
- **Por qué**: las apps base de SoloBrand (la tienda primero) traen todos sus módulos y quien las
  revende enciende los que vendió; una agencia escribe los suyos como plugins sin tocar la base.
- **Quién lo necesita**: la app base de comercio electrónico (P24-111) y el marketplace de plugins
  de SoloBrand (P24-116). Contrato en `docs/es/plugins.md`.

## core + plugins + generator: los textos de un plugin se componen solos; `Translator.has` (P24-111) — APLICADO

- **Qué**: `Translator.has(locale, key)` (opcional en el contrato; `createTranslator` lo trae) dice si
  ese idioma, sin respaldo, tiene la clave. `definePlugins` acepta `messages: { es, en }` por plugin
  y tema y expone `PluginSet.messages`; `pluginsProvider` los registra sin pisar los de la app. El
  generador importa `plugins/<id>/lang/{es,en}.json` en `app/plugins.generated.ts` y en
  `web/src/plugins.generated.ts` (`messages` por entrada) y rechaza textos incompletos o fuera de
  `<módulo>.` (`plugins.lang.*`).
- **Por qué**: cada app tenía que cablear a mano el `lang/` de cada plugin, y un plugin podía
  sobrescribir textos ajenos. Que gane la app deja a la agencia cambiar la redacción sin tocar la
  carpeta del plugin (no se la lleva una actualización).
- **Quién lo necesita**: la tienda (P24-111 y sus plugins) y cualquier app con plugins.

## generator: `FindingKind` suma `spanish_identifier` (`sb verify`) — APLICADO

- **Qué**: en `packages/generator/src/contracts.ts`, `FindingKind` suma `'spanish_identifier'`. `sb verify`
  repasa sin ejecutarlas las migraciones de la app (`database/migrations/*.ts`) y de sus plugins
  (`plugins/<id>/migrations/*.ts`), en orden de nombre, y reporta cada tabla, columna o índice con
  nombre del esquema FINAL que lleve una palabra en español (`generator.finding.spanish_identifier`,
  lista en `packages/generator/src/checks/spanish-words.ts`). Escape para un nombre propio:
  `// sb-allow-identifier: <palabra>` en el archivo de la migración.
- **Por qué**: regla del dueño: tablas, columnas, índices y código en inglés; sólo el texto visible en
  español (i18n). Juzga el estado final porque una migración que ya corrió no se edita: se arregla
  con una migración posterior que crea la tabla inglesa y borra (o renombra) la española.
- **Quién lo necesita**: toda app; quien consuma `Finding.kind` con un `switch` exhaustivo (CLI y MCP
  sólo lo imprimen).

## generator: `AppSpec.currency` (`app.json` → `currency.base` / `currency.display`) (P24-136) — APLICADO en 0.1.15

- **Qué**: campo opcional nuevo en `AppSpec` (`packages/generator/src/contracts.ts`) y en
  `schema/app.schema.json`: `currency: { base: string; display?: string[] }`, códigos ISO 4217.
  `display` sin repetidas y sin la base (`generator.spec.currency_display_base`).
- **Por qué**: `@solobrand/platform` (rates.ts) ya documentaba `app.json currency.base/display` como
  la fuente de `refreshExchangeRates`, pero ni el esquema lo aceptaba ni el cron del framework
  (`src/worker.ts`) lo llamaba; cada app tenía que parchearlo (sb-app-9 en su ruta pública).
  Ahora el cron diario llama `refreshExchangeRatesOf(app, db, readAppCurrency(app.json))`.
- **Compatibilidad**: opcional; una app sin `currency` no cambia (el job responde `skipped`).
- **Quién lo necesita**: P24-136 (precios en otras monedas), A.1 / sb-app-9.

## plugins: parte host `currency` (host 1.1, opcional) y precedencia de la moneda (P24-136) — APLICADO en 0.1.17

- **Qué**: `HOST_PARTS.currency` (módulo `@solobrand/host/currency`, Worker): `currencies(container)` →
  `{ base, display } | null`. `HOST_VERSION` pasa a `1.1.0` (aditivo: ninguna parte 1.0 cambia).
  La composición exporta `hostCurrencies` (la función de la parte, o `null`) y el cron diario de
  `src/worker.ts` la pasa a `refreshExchangeRatesOf(app, db, readAppCurrency(app.json), hostCurrencies)`.
- **Precedencia (una sola fuente efectiva)**: 1) la parte host `currency`, si la app la provee (el
  comerciante cambia la moneda en el panel, D1); 2) `currencySourceToken` enlazado (0.1.16, el mismo
  mecanismo a mano); 3) `app.json` → `currency`, sólo como valor por defecto de una app sin esa parte.
  `currenciesView` sigue el mismo orden.
- **Quién lo necesita**: sb-app-9 (moneda del catálogo en ajustes), cualquier app con moneda editable.

## auth: `AccountService.issuePasswordResetLink?` y `requestPasswordReset(email, origin?)` (owner-access `owners.access_link`) — APLICADO en 0.1.20

- **Qué**: en `packages/auth/src/contracts.ts`, `AccountService` suma el método **opcional**
  `issuePasswordResetLink?(userId, { origin? }) → Result<{ link, expires_at }>` (el enlace de «Olvidé mi
  contraseña», devuelto en vez de enviado; mismo token, TTL y efecto) y `requestPasswordReset` un
  segundo parámetro opcional `origin` (la URL de la petición). Con `APP_URL` local y una petición no
  local no se emite enlace (`unavailable` `auth.app_url_missing`); `POST /auth/forgot-password`
  responde 503 en ese caso. Nuevos exportados: `appUrlServes`, `appUrlMissing`.
- **Por qué**: la operación `owners.access_link` de owner-access@1 (la consola de SoloBrand da a un
  dueño un enlace para poner contraseña nueva), y las apps desplegadas sin `APP_URL` mandaban enlaces
  a `http://localhost:8787` que no abrían. El enlace nunca se arma con el host de la petición
  (envenenamiento del enlace de restablecimiento).
- **Quién lo necesita**: las apps con owner-access; un `AccountService` propio sigue compilando (todo
  es opcional).


## auth: `AuthConfig.passwords.rejectCommon?` — la política de contraseñas es de cada app — APLICADO en 0.1.20

- **Qué**: en `packages/auth/src/contracts.ts`, `AuthConfig.passwords` suma el campo **opcional**
  `rejectCommon?: boolean` (por defecto `true` en `resolveAuthConfig`; un valor no booleano falla el
  arranque con `auth.config_invalid` `passwords.rejectCommon`). `PasswordPolicy` (`checkPassword`)
  suma el mismo campo opcional. Con `false` la lista de comunes no aplica; el piso de `minLength` (8),
  el tope de 1024 y «no igual al correo» aplican siempre. Registro, recuperación (y por ella los
  enlaces de alta del dueño), cambio y `passwordProblems` lo leen de la config.
- **Por qué**: orden del dueño: «cada app debe poder definir su propia política de contraseña»; hay
  apps que quieren mínimo 8 y que pueda ser cualquiera.
- **Compatibilidad**: opcional, por defecto igual que antes. La plantilla de `sb new` lo declara en
  `config/auth.ts`; el codemod 0.1.20 de `@solobrand/cli` lo agrega en apps existentes.
- **Quién lo necesita**: las apps con política de contraseña propia.

## Las apps nacen con MCP — contratos de la fase 1 (M1, diseño aprobado por el dueño el 2026-12-21)

Diseño: `docs/propuestas/apps-nacen-con-mcp.md` (alternativa B: la acción es la unidad de la app).
Las seis propuestas de abajo son las que ese diseño necesita; el dueño aprobó el diseño completo el
2026-12-21, así que cada una se **aplica** en el ítem que la usa (columna «Se aplica en») y su sección
pasa a decir «APLICADO» con la versión. Todo es **aditivo**: ningún campo existente cambia de tipo ni
de significado, y una app que no declara acciones genera exactamente lo mismo que antes hasta M5.

| # | Paquete | Qué | Se aplica en |
|---|---|---|---|
| A1 | nuevo `@solobrand/actions` | Contrato del paquete (declaración, principal, sobre, códigos) | M2 |
| A2 | `generator` | `AppSpec.actions`, `AppSpec.actions_exempt`; `FindingKind` `write_route_not_action` | M6, M8 |
| A3 | `http` | `Router.routes()` y la marca ruta ↔ acción | M8 |
| A4 | `plugins` | `plugin.json` → `actions` | M9 |
| A5 | `platform` | `actions@1` (puerta A firmada) y capacidad en `/.well-known/solobrand.json` | M10 |
| A6 | `mcp` + `platform` | `mcp@1` (puerta B, `/mcp`) y su capacidad, apagada al nacer | M11 |

### A1 · `@solobrand/actions` (paquete nuevo, runtime de Workers) — APLICADO (M2, sin publicar)

- **Qué**: un paquete nuevo con su `src/contracts.ts`:
  - `ActionDeclaration` — `id` (`<módulo>.<verbo>_<sustantivo>`, snake_case, inglés, permanente),
    `label`/`description?` `{ es, en }`, `kind` `read|change`, `record?` (modelo de una fila),
    `input`/`output` (`FieldSpec` como en `app.json`), `who` (`owner?`, `permission?`, `scope?`,
    `public?`, `buyer?` — **cerrado por defecto**), `risk` `safe|review|confirm`, `autonomy`
    `manual|assisted|auto` (techo), `undone_by` (`<id>` | `nothing` | `irreversible`), `credits`
    `none|metered|fixed` + `services?`, `surfaces` (`ui|mcp|assistant|solobrand|flow`),
    `route?`, `events?`, `plugin?`.
  - `ActionPrincipal` — quién llama: `{ kind: 'user'|'buyer'|'guest', id, permissions, scopes|null,
    owner?: boolean }` más `via` (`app` | `solobrand` con su actor). `scopes: null` = sesión de
    pantalla (sin alcance de llave); una credencial de `mcp`/`solobrand` siempre trae alcances.
  - `ActionResult` — el sobre canónico `{ ok, status, data?, error?: { code, message, fields? },
    preview?, confirmation_id? }`.
  - `ActionErrorCode` — `unknown_action`, `surface_off`, `unauthenticated`, `key_scope`,
    `not_found`, `forbidden`, `invalid_input`, `needs_confirmation`, `confirmation_invalid`,
    `idempotency_conflict`, `credit_cap_missing`, `credit_cap_reached`, `conflict`, `rate_limited`,
    `unavailable` (los tres últimos: un `AppError` de `handle` con ese sentido), `output_invalid`, `failed`.
  - Al aplicarse (M2): `confirm` en la superficie `ui` no pide un segundo paso (la persona que
    aprieta el botón es el sí), y por eso `ui` es **sólo sesión** (`scopes: '*'`, `via: app`): una
    llave en `ui` es `surface_off` (SB·6). Un invitado no usa `idempotency_key` ni recibe
    `confirmation_id` (no hay identidad a la que atarlos); `who` es la conjunción de lo que declara (`owner` lo cumple el
    `load` filtrado, `permission` el `can` de la app, `scope` la llave); una llave (`scopes` ≠ `'*'`)
    sólo corre acciones que declaran su `scope`.
  - Al aplicarse (M3): las tablas son del framework y llevan su prefijo, como `sb_owner_access_calls`:
    `sb_action_invocations` (lo que el diseño llamó `_action_invocations`), `sb_action_confirmations`
    y `sb_action_idempotency`, creadas en el primer uso. La idempotencia se consulta antes de la
    confirmación: el reintento de una llamada ya confirmada devuelve lo guardado sin pedir otro sí.
  - Al aplicarse (M4): `CreditGate` es `configured(action)` + `hold(call)` (atómico, devuelve
    `CreditHold`) + `release(call, held)`. El tope es por principal y día UTC, en créditos; cada
    llamada retiene `perCall` (la estimación que pone el dueño); aplica en `mcp`, `assistant` y
    `flow` (lo que gastan los usuarios finales) y, en cualquier superficie, a compradores (topados) e
    invitados (no gastan): sólo el equipo en su pantalla gasta sin tope (SB·6b; desde M10 la puerta A,
    `solobrand`, también exige tope por persona del workspace). Tablas
    `sb_action_credit_caps` y `sb_action_credit_spend`.
  - Al aplicarse (M5): `who.user` (cualquier miembro del equipo con sesión o llave; el `authorize`
    propio de la acción decide — la política generada) y `ActionHandler.rules` puede devolver `null`
    (el handler valida su entrada: un FormRequest, con el `lookup` de la app). **El CRUD por pantalla
    sigue entrando por su FormRequest** (mismas rutas, respuestas, huecos y pruebas de dueño; un
    token por REST sigue igual): el FormRequest es el adaptador de pantalla. Las demás superficies
    corren el CRUD por el ejecutor, que llama **el mismo** `runFormRequest` con un contexto derivado
    (`formRequestAction`), así que política, reglas, filtro de dueño y huecos son los mismos.
    `@solobrand/http` exporta `runFormRequest` (aditivo). El generador escribe
    `app/actions.generated.ts`. `destroy` es `confirm`/`irreversible` aun con `soft_deletes` hasta
    que exista una acción de restaurar; un `store` sin `destroy` también es `confirm`/`irreversible`.
  - Al aplicarse (M10): `ActionVia` de SoloBrand suma `call?` (el `id` de la llamada firmada: las dos
    auditorías nombran la misma llamada), y la superficie `solobrand` también exige el tope de créditos
    por persona y día (sin tope, `credit_cap_missing`): un modelo en el orbe o un flujo no puede gastar
    los créditos del workspace en un bucle.
  - `ActionRunner.run(id, input, { principal, surface, confirm?, confirmation_id?,
    idempotency_key? })` con las 10 puertas en el orden del diseño (§3.3).
  - `declarationProblems(decl)` — las reglas de §3.7.4 (forma del id, `label` en los dos idiomas,
    dinero o irreversible ⇒ `confirm`, `confirm` ⇒ nunca `autonomy: auto`, `undone_by` existente…).
- **Por qué**: una sola definición de «qué es una acción» para el generador, los plugins, la
  pantalla, la puerta A y el MCP. Corre en Workers (WebCrypto, sin `fs`/`Buffer`/`process`).
- **Compatibilidad**: paquete nuevo; nadie lo usa hasta M5.
- **Quién lo necesita**: M2–M12; SoloBrand (P2) lee el mismo sobre por la puerta A.

### A2 · generator: `AppSpec.actions`, `AppSpec.actions_exempt`, `FindingKind` `write_route_not_action` — `AppSpec.actions` APLICADO (M6), `actions_exempt` y `write_route_not_action` estático APLICADOS (M8), sin publicar

- **Qué**: en `packages/generator/src/contracts.ts` y en `schema/app.schema.json`:
  - `AppSpec.actions?: Record<string, ActionSpec>` — las acciones que no son CRUD (mismos campos
    que `ActionDeclaration` sin `id`, que es la clave). El CRUD de cada modelo se vuelve acción solo
    (tabla de §3.2) y **no** se repite aquí.
  - `AppSpec.actions_exempt?: Record<string, string>` — `"POST /api/webhooks/stripe": "<razón>"`: rutas
    de escritura que a propósito no son acción. Razón obligatoria, no vacía.
  - `FindingKind` suma `'write_route_not_action'` (`sb verify --strict`): una ruta
    `post`/`put`/`patch`/`delete` que no apunta a un adaptador de acción, no está exenta y no está en
    `.solobrand/actions-baseline.json`. La base sólo baja: una ruta que sale de ella no puede volver.
  - Los problemas de una declaración salen como `spec_invalid` (claves `generator.spec.action_*`).
- **Por qué**: el candado que hace que «toda ruta que escribe es una acción» no sea de buena voluntad.
- **Compatibilidad**: opcionales. Quien consuma `Finding.kind` con un `switch` exhaustivo suma un
  caso (CLI y MCP sólo lo imprimen). Una app sin base y con rutas a mano recibe la base con el
  codemod de `sb upgrade` (M12) antes de que `--strict` la exija.
- **Quién lo necesita**: M6 (generar acciones), M8 (candado), P5 (revisión de push de SoloBrand).
- **Al aplicarse `actions` (M6)**: `sb generate` escribe por acción `app/actions/<módulo>/<Verbo><Sustantivo>Action.ts`
  (el contrato y el `load` filtrado por dueño son esqueleto; el código va en el hueco `<id>.handle`, que nace
  lanzando `not_implemented`), la registra en `app/actions.generated.ts` y, si declara `route`, escribe
  `app/routes/actions.ts` con `screenAction` (sólo sesión: una llave en pantalla es `surface_off`; las llaves
  usan el MCP de la app). La spec rechaza: redeclarar un CRUD, un `record` que no es modelo, `who.owner` sin
  `policy.owner`, `owner` con `buyer`, un `scope` fuera de `auth.api_tokens.scopes`, un `undone_by` que no
  existe, rutas fuera de `/api/`, `:id` que falta o sobra y rutas repetidas. La ruta de una acción
  `who.public` cuenta como declarada pública para `--strict`. El ejecutor emite el `events` declarado tras
  el éxito (`emit`, nunca falla la acción).
- **Al aplicarse el candado (M8)**: bajo `--strict`, cada `post`/`put`/`patch`/`delete`/`any` de `app/routes`
  debe ser `screenAction(…)` (el CRUD por `resource` ya es acción), estar en `actions_exempt` (con razón de
  3–300 caracteres) o en `.solobrand/actions-baseline.json` (`{ "version": 1, "routes": [...] }`; una base
  ilegible cuenta como vacía). Una ruta nueva que escribe fuera de eso falla: la deuda sólo baja. La base
  está en `PROTECTED_PATHS` (sólo la escriben y la encogen las herramientas del framework, M12); una entrada
  cuya ruta ya no existe sale como aviso. `screenAction` cuenta sólo si viene importado de
  `@solobrand/actions` en ese archivo; un camino o verbo no literal (`g.post(P, …)`, plantillas, `g['post']`)
  es `write_route_not_action` sin exención posible; un `resource` a mano escribe sólo con las clases
  generadas (importadas de su ruta) de un modelo que declara esa acción; sin `typescript`, `--strict` falla
  (SB·6b). La mitad en ejecución (`Router.routes()`, A3) va con la prueba de contrato (M7).

### A3 · http: `Router.routes()` y la marca ruta ↔ acción — APLICADO (M7, sin publicar)

- **Qué**: en `packages/http/src/contracts.ts`:
  - `Router.routes?(): readonly RegisteredRoute[]` (opcional en el contrato; el router del
    framework lo trae) con `RegisteredRoute = { method, path, name: string | null, middleware:
    readonly string[], action: string | null }`. `path` es el completo, con los prefijos de grupo.
  - `action` es el id de la acción de la que la ruta es adaptador: lo lee de la propiedad estática
    `action` del handler (`class ConfirmBookingRequest extends ActionRequest { static readonly action
    = 'bookings.confirm_booking' }`), o `null`. `http` no importa `@solobrand/actions`: la marca es un
    string.
- **Por qué**: el candado en ejecución (§3.7.2) — una ruta armada en un bucle que el análisis estático
  no ve — y el catálogo `actions@1` que dice por qué ruta se llama cada acción.
- **Compatibilidad**: opcional; un `Router` propio sigue compilando.
- **Quién lo necesita**: M7 (prueba de contrato), M8 (candado en ejecución), M10.
- **Al aplicarse (M7)**: `RegisteredRoute` también trae `handler`. La marca `action` es informativa; lo que
  decide es la identidad: `adaptedAction(handler, actions)` de `@solobrand/actions` reconoce sólo la clase
  FormRequest de un `formRequestAction` o el handler de un `screenAction` del registro de la app (una clase
  con el mismo nombre o un handler que sólo dice la marca no cuentan). La prueba generada
  `tests/actions.contract.test.ts` falla si una ruta registrada que escribe —aunque se haya registrado con
  el verbo sacado del router— no adapta una acción del registro, ni está exenta ni en la base.

### A4 · plugins: `plugin.json` → `actions` — APLICADO (M9, sin publicar)

- **Qué**: `PluginManifest.actions?: Record<string, ActionSpec>` (la misma forma que `app.json`). El id
  de cada acción empieza por el último segmento del id del plugin (`solobrand.store.orders` →
  `orders.confirm_order`); `who.permission` debe estar en sus `permissions`, `credits.services` en sus
  `services`, y `events` en sus `events.emits`. Plugin desactivado ⇒ sus acciones no existen
  (`unknown_action`, igual que sus rutas dan 404).
- **Por qué**: un plugin que escribe datos también es acción; migrar los de SoloBrand (P6) migra a
  todas las apps que los usan.
  - Al aplicarse (M9): el código va en la entrada del plugin por id (`defineAppPlugin({ actions: {
    '<id>': pluginAction({ load?, handle }) } })`), nunca repite la declaración; `definePlugins` une las
    dos mitades en `PluginSet.actions` (cada una con su `plugin`) y falla si falta código, sobra, o una
    con `record` no trae `load`, o dos plugins declaran el mismo id. `undone_by` es una acción del mismo
    plugin. La `route` de una acción la monta `pluginsProvider` detrás de `plugin:<id>` y con sesión por
    omisión, y la corre el ejecutor (superficie `ui`, `pluginActionRoute` = `screenAction`, que `adaptedAction` reconoce; marcada con su `action` para
    `Router.routes()`); por eso la ruta va bajo `/api/`, nunca es un `GET` que escribe, va bajo
    `/api/public` justo cuando `who.public` y bajo `/api/buyer` justo cuando es de compradores (el
    comprador lo dice `PluginsProviderOptions.actions.buyer`, p. ej. `currentBuyer`), y lleva `:id` si
    tiene `record`. `pluginActionActive` es la puerta 1 de todo ejecutor de la app. `sb generate`
    rechaza una acción de plugin con el id de una de la app. En `@solobrand/actions`, `who.permission`
    acepta el módulo con `-` de un plugin (`ai-search.manage`), y `screenAction` acepta quién llama
    (`principal`, para el comprador de una ruta `/api/buyer`). La ruta de una acción de plugin sólo lleva
    `:id` como parámetro (la entrada va en el cuerpo o la consulta), y una acción `public` no gasta
    créditos (un invitado nunca gasta: la declaración no serviría).
- **Compatibilidad**: opcional; un `plugin.json` sin `actions` vale igual y genera la misma composición.
- **Quién lo necesita**: M9, M10/M11 (sus ejecutores reciben `plugins.actions` y `active:
  pluginActionActive`), M8 (una ruta de plugin que viene de `actions` ya es acción), P6.

### A5 · platform: `actions@1` (puerta A) y su capacidad — APLICADO (M10, sin publicar)

- **Qué**: `@solobrand/platform/actions` (subruta, como `owner-access`):
  - `POST /api/solobrand/actions`, firmado como `owner-access@1` (`X-SoloBrand-Signature`,
    HMAC-SHA256 con `SOLOBRAND_ACTIONS_KEY` ≥ 32 caracteres, `t` ±300 s, cuerpo ≤ 64 KiB, `v: 1`,
    `id` de un solo uso en `sb_actions_calls`). Operaciones: `actions.list` (el catálogo con
    `solobrand` en `surfaces`) y `actions.run` (`action`, `input`, `actor: { email, role }`,
    `confirm?`, `confirmation_id?`, `idempotency_key?`) → el sobre de A1.
  - Corre como **dueño de la app vía SoloBrand**: el `actor.email` debe ser un dueño o administrador
    activo de la app (si no, `forbidden`); queda en la auditoría con `via: 'solobrand'`.
  - `/.well-known/solobrand.json` suma `capabilities.actions = { version: 1, endpoint, configured }`.
  - La llave es **distinta** de la de `owner-access` (otro alcance; filtrarse una no abre la otra).
- **Por qué**: que el MCP, el orbe y los flujos de SoloBrand operen los datos de la app sin una
  herramienta por acción en SoloBrand (P2: `apps.list_app_actions`, `apps.run_app_action`).
- **Compatibilidad**: aditivo; sin la llave la capacidad dice `configured: false` y el endpoint
  responde 503 `actions.not_configured`.
- **Quién lo necesita**: P1–P4 en `brandai`. **Firma y llave: revisión de SB·6 antes de fusionar.**
- **Al aplicarse (M10)**:
  - **Vive en `@solobrand/actions`** (`solobrandActions({ actions, actor })`), no en
    `@solobrand/platform/actions`: corre el ejecutor, y `@solobrand/actions` ya depende de
    `@solobrand/platform` (lo inverso es un ciclo de paquetes). `platform` aporta lo compartido:
    `claimSignedCall(db, tabla, id, ahora)` (el registro de un solo uso de toda puerta firmada, ahora
    también el de owner-access, cada una con su tabla `sb_…`), `OWNER_ACCESS_KEY_ENV` en la entrada
    principal, y `ownerAccess(team, { capabilities })` para que `capabilities.actions` salga en el mismo
    `/.well-known/solobrand.json` (no puede reemplazar a `owner-access`).
  - La llave es **otra**: si `SOLOBRAND_ACTIONS_KEY` es igual a cualquier otra `SOLOBRAND_*KEY` de la app
    (`SOLOBRAND_OWNER_ACCESS_KEY`; `SOLOBRAND_EVENTS_KEY`, que firma en este mismo formato los eventos que
    la app envía, SB·6b) cuenta como que no hay (`configured: false`, 503). Sin la puerta de plugins en
    el contenedor, las acciones de plugin ni se listan ni corren (la regla del ejecutor, 37c1b59). El cuerpo se lee hasta 64 KiB y no más (aunque no diga su
    largo); un cuerpo que no es UTF-8 es `bad_signature`.
  - `actions.list` sin `actor` = el catálogo (para P1/P3); con `actor`, lo que esa persona puede correr
    (P2). Cada entrada es la declaración (sin código).
  - `actor(ctx, { email, role })` lo da la app (`actorAmongOwners(team.listOwners)` para sus dueños
    activos); si responde un usuario con otro correo, se niega. El ejecutor ve a ese usuario como desde
    una sesión (`via: 'session'`, `scopes: '*'`: su política, nunca más) y `body()` vacío.
  - Respuesta (alineada con P1, 7.18): los rechazos de la puerta (no corrió nada) son
    `{ error: { code, errors? } }` con códigos `actions.*` (413 `actions.too_large` pasado 64 KiB);
    `actions.list` es `200 { v: 1, id, hash, actions }` (`hash` = SHA-256 del JSON canónico del
    catálogo; `catalogEntry(decl)` es el serializador, también para `tools/list` de M11) y
    `actions.run` es `200 { v: 1, id, result }` con el sobre de A1.
  - Una salida `secret` (y toda clave con forma de secreto) sale `[REDACTED]` por la puerta A: lo que
    pasa por ella termina en un modelo (SB·6). Un «mostrar una vez» a la persona se abrirá con una
    marca explícita cuando SoloBrand lo tenga.
  - Un actor que no es de la app deja fila en la auditoría (`forbidden`, entrada redactada).
  - **Operaciones firmadas extra** (aditivo, para P4): `solobrandActions({ …, operations })` suma
    operaciones con nombre (`mcp.settings.get`/`set`, que da `@solobrand/mcp/runtime`) a la misma
    puerta: firma, `id` de un solo uso, actor obligatorio resuelto a un dueño activo (si no,
    `forbidden` sin correrla), auditoría de cada llamada y `200 { v, id, result }`. Nombres `a.b` o
    `a.b.c`, nunca `actions.*`, validados al arrancar. Vive aquí porque `mcp` depende de `actions`.

### A6 · `mcp@1`: el MCP propio de la app (puerta B), apagado al nacer — APLICADO (M11, sin publicar)

- **Qué**: un adaptador MCP **sin estado** (Streamable HTTP, JSON-RPC por petición: `initialize`,
  `tools/list`, `tools/call`, `ping`) en `POST /mcp`, como subruta de runtime de Workers
  (`@solobrand/mcp/runtime`; el binario stdio de desarrollo no cambia).
  - Credencial de la fase 1: el token personal `sb_<id>_…` con sus `scopes` (`Authorization:
    Bearer`). Sin alcances ⇒ se niega (`key_scope`). OAuth 2.1 es la fase 2.
  - Interruptor por app **y por tipo de principal** — `team` (usuarios y administradores) y
    `customers` (compradores) — guardado en D1 (`sb_mcp_settings`), **los dos apagados al nacer** y
    al clonar. Apagado ⇒ 404 en `/mcp` (no se anuncia).
  - `tools/list` = las acciones con `mcp` en `surfaces` que **ese** principal con **esa** credencial
    puede correr; una acción con `credits` distinto de `none` sin tope por principal y día no aparece
    y se niega (`credit_cap_missing`).
  - `/.well-known/solobrand.json` suma `capabilities.mcp = { version: 1, endpoint: '/mcp', auth:
    ['token'], enabled: { team, customers } }`. (Sin `enabled` desde M12 parte 2: el dueño lee el
    interruptor firmado con `mcp.settings.get`.)
  - **Consola del dueño (P4)**: `mcpSettingsOperations()` da `mcp.settings.get` (`{ enabled, caps,
    missing_caps }`) y `mcp.settings.set` (`{ caps?: { '<acción>'|'*': { daily, per_call } | null },
    enabled?: { team?, customers? } }`) como operaciones firmadas de la puerta A
    (`solobrandActions({ …, operations })`): firma, `id` de un solo uso, dueño activo y auditoría los
    pone la puerta. `set` valida todo antes de escribir nada (una audiencia, acción o clave desconocida
    es `invalid_input`), escribe los topes antes que el interruptor y **nunca enciende una audiencia
    mientras una acción del MCP que gasta créditos no tenga tope**, contando los de la misma llamada
    (`credit_cap_missing` con `fields.missing_caps`, 403 como en el ejecutor). `customers` nunca sin `team` (7.14):
    pedirlo solo es `conflict` (`needs_team`, 409) y apagar `team` apaga también `customers`. Apagar
    siempre se puede.
- **Por qué**: que la app **en sí** tenga MCP: un usuario de la app conecta su propio Claude sin
  cuenta en SoloBrand. Decisiones del dueño: apagada al nacer; primero equipo, luego clientes; tokens
  primero.
- **Compatibilidad**: aditivo; nada cambia hasta que el dueño de la app lo enciende.
- **Quién lo necesita**: M11, P4. **Tokens y alcances: revisión de SB·6 antes de fusionar.**
- **Al aplicarse (M11)**: `appMcp({ actions, name })` → `{ handle(ctx), capability(ctx) }` en
  `@solobrand/mcp/runtime` (sin Node ni SDK; el paquete suma `actions`, `auth`, `db` y `http`). Orden:
  interruptor (todo apagado ⇒ 404) → `Origin` de otro sitio ⇒ 403 → **sólo** token `sb_` (una cookie
  de sesión nunca cuenta; 401 con `WWW-Authenticate`) → la audiencia del principal encendida (si no,
  404) → para `team`, **pertenencia real** (SB·6): el gate concede `mcp.team` a la persona (la app lo
  define con sus roles) o su correo **verificado** está en `APP_MANAGERS`; una fila en `users` no
  basta (con registro abierto cualquiera la tiene): cualquier otro usuario cuenta como `customers`
  y recibe 404 mientras `customers` esté apagado (SB·6b); un miembro no entra como cliente con
  `team` apagado; se reemplaza con `appMcp({ member })` → 60 peticiones/min por token (y por dirección para credenciales fallidas) → JSON-RPC (un
  mensaje por POST, sin lotes; ≤ 256 KiB; `GET`/`DELETE` ⇒ 405). Interruptor: `mcpSwitch`,
  `setMcpAudience(db, 'team'|'customers', on)` (una fila que falta o ilegible = apagado) y
  `mcpReadiness(db, declaraciones)` (acciones con créditos sin tope, para la consola de P4). Una
  herramienta que no está en la lista de ese principal responde `unknown_action` sin correr nada
  (`credit_cap_missing` si sólo le falta el tope). `confirm`, `confirmation_id` e
  `idempotency_key` son argumentos de la puerta: una acción cuyo `input` usa uno de esos nombres no
  se ofrece. Cada resultado lleva el sobre de A1 en `structuredContent` y un primer bloque de texto
  que marca lo que sigue como dato, nunca instrucción; `data` y `preview` salen redactados (campos
  `secret` de la declaración y llaves con forma de secreto). Los logs guardan sólo el nombre del
  error. Fase 1: los compradores aún no tienen credencial (OAuth, fase 2), así que `customers` sólo
  deja entrar a usuarios de la app que no son del equipo.

### F2.1 · OAuth 2.1 de la app para la puerta B (P26-22-F2, pieza 1, sin publicar) — A6, auth

- **Qué**: la app es su propio servidor de autorización para `/mcp`. `@solobrand/auth` suma `OAuthServer` (clientes
  públicos, códigos con PKCE S256, acceso de 1 h, refresh rotatorio, revocación) y `signIn(ctx, email, password)`;
  `@solobrand/mcp/runtime` suma `appMcp({ oauth: true | { redirectHosts } })` y `mcp.oauth.handle(ctx)` para las rutas
  de `OAUTH_PATHS`: `/.well-known/oauth-protected-resource{,/mcp}`, `/.well-known/oauth-authorization-server`,
  `/auth/oauth/{register,authorize,token,revoke,connections}`. Bajo `/auth/` porque ese prefijo siempre llega al Worker.
- **A6**: `capabilities.mcp.auth` es `['token', 'oauth']` cuando la app lo monta. El 401 de `/mcp` suma
  `resource_metadata` y `scope`. Sin `oauth`, nada cambia.
- **auth**: `TokenManager.revokeAll(userId)` termina también las conexiones OAuth (mismo valor de retorno);
  `PruneResult` suma `oauth`. Un cambio o recuperación de contraseña las termina por `users.auth_version`.
- **D1**: `sb_oauth_clients`, `sb_oauth_grants`, `sb_oauth_codes`, `sb_oauth_tokens`, creadas al primer uso (sin
  migración); los secretos sólo como SHA-256. `sb_oauth_grants` ya distingue `user` y `buyer` para la pieza 2.
- **Decisiones** (con revisión de SB·6): registro dinámico abierto, pero el código sólo se entrega a `claude.ai`,
  `claude.com`, loopback o los hosts que la app nombre (contra el phishing de consentimiento); sólo clientes públicos;
  sin periodo de gracia al reusar un refresh (se termina la conexión); con la puerta apagada todo es 404; sin alcances
  declarados no hay OAuth.
- **Especificación**: MCP vigente 2026-07-28. Marca el registro dinámico como obsoleto (se mantiene al menos doce meses)
  y prefiere Client ID Metadata Documents. Claude usa el registro dinámico cuando el servidor no anuncia CIMD. CIMD queda
  fuera de esta pieza: obliga a la app a descargar una URL que elige un desconocido.
- **Compatibilidad**: aditivo. Una app que ya montó las puertas no cambia hasta que suma la opción y las rutas.

### F2.2 · La puerta B para compradores, por OAuth (P26-22-F2, pieza 2, sin publicar) — A1, A6, auth, buyers

- **Qué**: un comprador de `@solobrand/buyers` conecta su asistente entrando con su enlace o su Google. `@solobrand/auth`
  define el puerto `OAuthBuyers` (`oauthBuyersToken`); `buyersProvider` lo registra y `appMcp({ oauth })` lo usa si existe.
  Sin rutas nuevas. En `/mcp` el principal es `{ kind: 'buyer', id, scopes }`, con la audiencia `customers`.
- **A1, cambio de comportamiento**: una acción `who: { buyer: true, scope }` sin `user`, `owner` ni `permission` ya **no**
  la corre un usuario del equipo que tenga ese alcance (`forbidden`, y no se lista). Antes el `scope` lo dejaba pasar, con su
  id de usuario en el lugar del id de comprador. Sin `scope` ya era así. Para los dos públicos: `user: true` a su lado.
- **buyers**: `currentBuyer(ctx)` responde al comprador de la conexión en `/mcp`, y a nadie si la conexión es de un usuario
  (una cookie que viaje al lado no cuenta); `setBuyerBlocked` termina sus conexiones; `safeNext` admite la página de
  consentimiento de la propia app.
- **Quién decide** cuando el navegador tiene las dos sesiones (la dueña comprando en su tienda): la página lo pregunta
  (`?as=user|buyer`) y exige el token CSRF de cada sesión.
- **Compatibilidad**: aditivo salvo el cambio de A1. Con la puerta B ya encendida para clientes, los compradores pueden
  conectarse en cuanto una acción suya declare un `scope`.

### F2.1b · La puerta B habla MCP 2026-07-28 y las versiones anteriores (P26-22-F2, sin publicar) — A6

- **Qué**: `/mcp` atiende las dos épocas del protocolo, petición por petición. Con `_meta` moderno (o la cabecera
  `MCP-Protocol-Version: 2026-07-28`): `server/discover`, `tools/list` y `tools/call`, con `resultType`, `serverInfo` y
  `ttlMs`/`cacheScope: private` en la lista; las cabeceras que no coinciden con el cuerpo dan 400 (`-32020`) y no corren
  nada; una versión desconocida, 400 (`-32022`) con las que habla. Sin él, todo como antes (`initialize`, `ping`…).
- `MCP_PROTOCOL_VERSIONS` sigue siendo la lista de las que abren con `initialize`; se suman `MCP_MODERN_VERSION`,
  `MCP_SUPPORTED_VERSIONS` y `MCP_TOOLS_TTL_MS`.
- **Compatibilidad**: aditivo. Único cambio para un cliente viejo: una `MCP-Protocol-Version` desconocida sigue siendo 400,
  ahora con código `-32022` y la lista de versiones (antes `-32600`).
- **Dependencia de desarrollo**: `@modelcontextprotocol/client` (el cliente oficial v2), sólo para probar contra él.

### F2.3 · El asistente dentro de la app (P26-22-F2, pieza 3, sin publicar) — A1, A5, react

- **Qué**: `@solobrand/mcp/assistant` (`appAssistant`, `assistantSettingsOperations`) y `<Assistant />` / `useAssistant` en
  `@solobrand/react`. `GET|POST /api/assistant`: una petición es un turno del modelo (`{ messages, decisions }` →
  `{ append, state: more|ask|done|error, asks, ran, next }`). Superficie `assistant`, con la sesión de la persona (usuario, o
  comprador con `?as=buyer`); un token no cuenta.
- **El sí es de la persona**: todo cambio espera un clic, también uno con `autonomy: auto`. El modelo no recibe
  `confirmation_id` ni puede mandar los argumentos de la puerta.
- **Créditos**: cada turno del modelo es la acción `assistant.send_message` (`metered`, `ai.chat`) corrida por el ejecutor:
  el mismo tope por persona y día. Su propio interruptor (`sb_assistant_settings`), apagado al nacer.
- **SoloBrand (falta, en brandai)**: la consola tiene que ofrecer `assistant.settings.get|set`, y `ai.chat` con
  herramientas (`apps_service_ai_chat_tools`) nace apagado allí. Sin eso el asistente queda montado y apagado.
- **Compatibilidad**: aditivo. `mcp` suma `@solobrand/platform` como dependencia.
- **A6, dos notas de SB·6**: en `/mcp`, `Mcp-Method` y `Mcp-Name` tienen que coincidir también en la época anterior si
  llegan; el cuerpo se lee acotado en bytes.

### F2.4 · Automatizaciones propias (P26-22-F2, pieza 4, sin publicar) — A1, core, platform, plugins, react

- **Qué**: `@solobrand/actions/automations` (`automationsProvider`, `automationEvents`) y `<Automations />`, `useAutomations`,
  `useAutomationsAccess` en `@solobrand/react`. Oye los eventos que salen al CRM y los que los plugins se dicen por
  `app.events` (`events.emits`). Un disparador (evento de la app u horario) corre una acción del catálogo por
  el ejecutor, superficie `flow`, como la persona que la hizo. Tablas `sb_automations` y `sb_automation_runs`, creadas al
  primer uso.
- **Quién**: `authorize` del proveedor (la regla que la app le da a `pluginsProvider`), o `automations.manage` o `team.manage`
  del gate; comprobado otra vez en cada corrida. El proveedor monta `/api/automations` con `auth`. `autonomy` decide: `auto` corre sola,
  `assisted` espera el clic de su persona, `manual` no se automatiza. `flow` ya tenía tope de créditos.
- **`platform`**: `app.events` recibe `platform.event_emitted` (`PLATFORM_EVENT_EMITTED`) por cada evento que la app emite
  con `platformProvider`, esté o no ligada a SoloBrand; lo que se lee es lo mismo que sale, sin secretos. No cambia lo que se envía.
- **`plugins`**: `runPluginTasks` emite `schedule.tick` (`SCHEDULE_TICK` de `@solobrand/actions`) cuando hay algo que hacer:
  una tarea de un plugin, un horario que llegó, una corrida en cola, o el cron diario. Si no, no arranca la app: una pregunta
  a D1 (`automationsDue`) es todo el tic. `src/worker.ts`, que es de la app, no cambia. Medido en workerd (golden): 2 consultas
  y unos 5 ms sin trabajo; 4 consultas y unos 12 ms con un evento pendiente.
- **`platform`, arreglo**: `flushPlatformOutboxOf` no hacía nada en el cron. Buscaba el outbox antes de arrancar la app, así
  que un evento que SoloBrand no tomó a la primera nunca se reenviaba. Ahora pregunta a D1 si hay algo pendiente
  (`cronPeek`) y sólo entonces arranca y envía. Sólo los de las últimas 72 horas (`outboxMaxAgeDays`, 3 por omisión, en
  `platformProvider`; null, sin límite): a los más viejos se les borra el cuerpo (contacto y datos) y quedan tipo, id y
  fechas con `last_error = 'expired'`, y sus dueños reciben un correo con cuántos
  (`owners`; por omisión, `APP_MANAGERS`). También se avisa en `app.events` (`platform.events_expired`).
  `FlushOutboxResult` suma `expired`; `EventOutbox.expire` es opcional: sin él, nada vence.
- **Compatibilidad**: aditivo. Una app existente no cambia hasta que suma `automationsProvider`.

### F2.5 · `sb upgrade` cablea la fase 2 (P26-22-F2, sin publicar) — cli, mcp

- **Codemod `0.2.6-assistant-automations`** de `@solobrand/cli`: en una app con las puertas suma el OAuth de la puerta B, el
  asistente y las automatizaciones, con sus rutas en `app.json` y sus pantallas. Cada parte entra completa o no entra, y lo
  que no encaja se avisa. No enciende nada.
- **`mcp`**: `appMcp(...).wiring` (`actions`, `name`, `member`, `runnerOptions`) para `appAssistant(doorB.wiring)`: el mismo
  equipo en los dos sitios. Aditivo.

### F2.6 · El outbox no guarda datos de personas pasado el plazo (SB·6, sin publicar) — platform, generator

- Al mismo plazo (`outboxMaxAgeDays`), los eventos rechazados o agotados también pierden el cuerpo; conservan tipo, id, fechas
  y motivo. Una app sin ligar al CRM vence los suyos igual: sólo queda en el log, sin correo.
- **Cambio de comportamiento**: lo que una app sin ligar acumuló ya no espera sin fin. Al ligarla sale lo de las últimas 72 h.
- `sb verify` avisa (`outbox_unlimited`, no falla) cuando el plazo es `null`. `maxAgeDays` rechaza un número no finito.

### M12 · plantilla y `sb upgrade` (parte 1, sin publicar)

- Codemod `@solobrand/cli` `0.2.0-actions` (la clave de versión supone que la próxima versión es 0.2.0, porque los
  changesets de la fase son `minor`; si se publica con otra versión, se renombra la clave). Hace tres cosas:
  dependencia `@solobrand/actions`, `pruneActions(app)` en el cron diario de `src/worker.ts` (lo mismo que escribe
  `sb new`) y `.solobrand/actions-baseline.json` con las rutas que escriben sin ser acción (`actionsBaselineFor`
  del generador; nunca toca una base existente; una ruta con camino calculado se reporta y no se agrega).
- `sb new`: la plantilla nace con la base vacía, y `app/routes/api.ts` explica que lo que cambia datos es una acción.
- Rutas del framework exentas de fábrica (no pasan por el candado): `/auth/*`, `/api/buyer/*` (`@solobrand/buyers`) y
  la administración de plugins `/api/plugins/*` (SB·6b, para la doc de M13).
- Queda para la parte 2, cuando entren M10 y M11: montar en la plantilla la puerta A (`/api/solobrand/actions`,
  `actions@1` en el manifiesto) y la puerta B (`/mcp`, apagada al nacer y al clonar), y comprobar que un clon no lleva llaves.

### M12 · plantilla (parte 2, sin publicar)

- `sb new` nace con las dos puertas montadas en `app/routes/solobrand.ts` (archivo de la app, `// @a-mano`):
  `GET /.well-known/solobrand.json` (`actions` + `mcp`), la puerta A `POST /api/solobrand/actions`
  (`solobrandActions`, como uno de los `APP_MANAGERS` con fila en `users` y **correo verificado**: con registro
  abierto, alguien podría registrar primero el correo de un manager, SB·6b) y la puerta B `/mcp` (`appMcp`). Las dos
  sirven el catálogo de la app más el de sus plugins. Su `app.json` las declara en `public.routes` y en
  `actions_exempt` con su razón, y pasa `sb verify --strict` sin hallazgos (golden).
- La puerta B nace apagada y se apaga al clonar: el interruptor vive sólo en la D1 de la app y la plantilla no
  lo toca. La puerta A nace sin llave (503): `SOLOBRAND_ACTIONS_KEY` la genera SoloBrand por app al desplegar
  (P1), y ningún archivo del repo lleva un valor de llave ni de token (prueba `cli/new/doors.test.ts`).
- **Cambio en A6** (decisión del dueño vía la padre, recomendación de 7.15/7.16): `capabilities.mcp` ya no
  publica `enabled`. Una puerta apagada no se anuncia; SoloBrand lee el interruptor por el canal firmado.
  `mcpCapability()` es síncrona: `{ version, endpoint, auth }`.
- `team.manage` de la plantilla exige también correo verificado; el codemod 0.2.0 lo corrige en las apps
  existentes cuando la línea es la que escribió `sb new` (si no, lo avisa).
- Una app existente no recibe las puertas con `sb upgrade`: se montan a mano siguiendo la doc (M13), porque su
  `app/kernel.ts` es suyo.

### 0.2.2 · lo que dejó ver la migración de sb-app-9 (P6) — A1, A2, A4

- **A1/A4 · parámetros con nombre en la ruta de una acción.** Además del `:id` del registro, la ruta puede llevar
  otros parámetros (`PUT /api/catalog/products/:id/variants/:variant`), si cada uno es un campo que la acción
  declara en `input` (nombre en minúsculas). `screenAction` los pasa como entrada **por encima** del cuerpo o la
  consulta: lo que nombra la ruta es lo que corre. `app.json` (`generator.spec.action_route_params`) y
  `plugin.json` (`plugins.manifest.action_route_params`) aplican la misma regla. Antes, sólo `:id`.
- **A1 · `status` declarado.** `ActionSpec.status` (200 por omisión, 201 o 202): con eso responde un éxito en su
  ruta de pantalla, así una ruta que hoy da 201 lo sigue dando. No entra en el catálogo `actions@1`
  (`SolobrandCatalogEntry` lo omite): es cosa de la pantalla de la app.
- **A4 · compatibilidad 0.x de los plugins.** `PLUGIN_CONTRACT_SAME_AS = { '0.2': '0.1.71' }`: el contrato de
  plugins de 0.2 es el de 0.1.71, sin cambios (`actions` es opcional). Un plugin con `"framework": "^0.1.13"` cabe
  en una app en 0.2.x (`frameworkFits`). Una línea que cambie el contrato simplemente no se lista. A cambio, un
  plugin que **declara** `actions` no puede admitir 0.1 (`plugins.manifest.actions_framework`).
- `pluginsMessages` trae los textos de `actions.spec.*`: `sb verify --plugins` ya no muestra claves crudas.

### 0.2.3 · más de P6 (las tres consolas que migran sb-app-9) — A1, A4

- **A1 · textos de la app.** `requestRunnerOptions` pasa `translate` con el traductor de la app (sus textos y los de
  sus plugins). El runner usa lo que el traductor conoce y, si devuelve la clave tal cual, cae a los textos propios y
  a los de validación. Así un 409 conserva «El pedido no puede pasar a ese estado.», no su clave. Los textos de
  quién-puede y de no-existe siguen siendo genéricos (SB·6b).
- **A1 · `status` 204**: un éxito sin cuerpo (un DELETE que respondía 204 lo sigue haciendo).
- **A1 · campos en camelCase**: un nombre de campo empieza con minúscula y lleva letras, dígitos y `_`
  (`priceCents`, `product_id`); igual en los parámetros con nombre de la ruta.
- **A1/A4 · `middleware`**: lista (hasta 8, sin repetir) de middleware con nombre de la app que corre también la ruta
  de pantalla de la acción, después de la puerta del plugin y con la sesión de siempre (p. ej. `public-form`, un
  límite por IP). Sólo en la pantalla; el MCP y la puerta A tienen sus propios límites. Fuera del catálogo `actions@1`.
- **A4 · comprador primero en una acción de comprador**: su ruta vive en `/api/buyer`, así que el comprador de la
  petición es quien llama aunque haya una sesión del equipo abierta en el mismo navegador.
- **upgrade-deps@1 · `lockstep`** (con 7.22, vía B de SoloBrand): un `@solobrand/*` sólo aparece en `requires`, con el valor
  exacto `"lockstep"`: el salto lo añade con la misma versión exacta que todos los demás `@solobrand/*` del push.
  `"0.2.0": { "requires": { "@solobrand/actions": "lockstep" } }`. Nunca en `allows`, nunca con un rango.

### 0.2.4 · puerta A y P6 — A1, A5

- **A5 · `X-SoloBrand-Call`** (P26-22-P4b, con 7.31 y SB·6): dentro de `actions.run` de la puerta A, todo
  `services.call` de esa petición lleva `X-SoloBrand-Call: <id del cuerpo firmado>`, también lo que quede en
  `waitUntil` y en una vista previa. La marca vive en el contenedor de la petición (`markSolobrandCall`, que sólo
  llama la puerta A tras verificar la firma y reclamar el id) y la lee el cliente de plataforma de ese contenedor;
  no es una opción del cliente. Una cola u otra invocación no la lleva. `capabilities.actions.call_header: true` en
  `/.well-known/solobrand.json`. Si el gasto pasa el tope de la llave, SoloBrand responde 402 `reason: "no_credits"`.
- **A1 · un 409 conserva sus `errors`**: un `AppError` `conflict` (o `rate_limited`, `unavailable`) con texto propio
  devuelve también sus campos, traducidos con los textos de la app y con `attribute` = el campo, como el kernel.
  `forbidden`, `not_found` y `unauthenticated` siguen genéricos y sin campos.
- **A1 · arreglo de seguridad** (hallado por 7.32, sí de SB·6 en su rama): una acción `who: { buyer, scope }` dejaba
  pasar a un usuario del equipo con ese alcance, y el runner leía su id como el de un comprador. El alcance es lo que
  necesita una llave, no quién puede: en una acción de compradores nunca deja entrar a un usuario (`forbidden`, y no
  aparece en `available`). Publicado en 0.2.3; en 0.2.4, arreglado.

### 0.2.5 · acciones de app.json para las rutas que quedan (P6) y el interruptor de la puerta B — A1, A2

- **A2 · `record` de tablas propias**: una acción de `app.json` puede nombrar en `record` una tabla que no es modelo
  de `app.json`; su fila la trae el hueco `<id>.load`, que sin llenar responde `null` (404). Con `who.owner` sigue
  haciendo falta un modelo (el load generado filtra por su dueño).
- **A2 · hueco `<id>.authorize`** en toda acción de `app.json`: corre antes de validar la entrada (puerta 6 del
  runner); `false` es un 403. Por omisión `true`, igual que sin él.
- **A2 · acciones de comprador en `app.json`**: su ruta va bajo `/api/buyer` (`generator.spec.action_route_buyer`), en un
  grupo con `middleware: ['buyer']`, y quien llama es el comprador de la petición (`buyerOrSession(currentBuyer)`).
- **A1 · `body_limit`** (bytes, 1..64 MiB): el tope del cuerpo de su ruta de pantalla (`.bodyLimit()`), para app.json y
  plugins. Fuera del catálogo `actions@1`.
- La prueba generada espera `forbidden` (no `key_scope`) cuando una llave del equipo llama a una acción sólo de
  compradores (coherente con el arreglo buyer+scope de 0.2.4).
- **Plantilla (7.32)**: la puerta A de `sb new` monta `mcpSettingsOperations()`; el codemod 0.2.5 lo añade a las apps
  que tienen `app/routes/solobrand.ts` como lo escribió `sb new` (y avisa a las demás).
