# Docs structure (shared by `docs/es/**` and `docs/en/**`)

Both locales follow this list **1:1**: every path below exists as `docs/es/<path>.md` **and**
`docs/en/<path>.md`, with the same headings in the same order (`##` level), so the language
switch lands on the same section. Only F7 docs (owner of `docs/.vitepress/**`) edits this file;
the `en` console proposes changes by appending to «Proposed changes» at the bottom.

Rules for both locales:

- Write against the frozen contracts (`packages/*/src/contracts.ts`, `index.ts`). No invented APIs.
- Anything still `notImplemented('F…')` gets the badge `<Badge type="warning" text="en construcción" />`
  (en: `text="under construction"`) next to its heading, plus one sentence of what is pending.
- Code blocks: always with a language (`ts`, `tsx`, `bash`, `json`, `sql`), copyable as-is.
- Internal links are relative and locale-local: `[Rutas](./routing)` / `[Routing](./routing)`;
  from a sub-folder `../routing`.
- Frontmatter: only `title` (and `outline: deep` on long pages).

## Pages

The sidebar groups are in this order; inside each group, pages in this order.

| # | Path | es title | en title | Group (es / en) |
|---|---|---|---|---|
| 1 | `introduction` | Introducción | Introduction | Primeros pasos / Getting started |
| 2 | `installation` | Instalación | Installation | Primeros pasos / Getting started |
| 3 | `structure` | Estructura de una app | Directory structure | Primeros pasos / Getting started |
| 4 | `deployment` | Desplegar en SoloBrand | Deploying to SoloBrand | Primeros pasos / Getting started |
| 5 | `lifecycle` | Ciclo de vida de una petición | Request lifecycle | Arquitectura / Architecture concepts |
| 6 | `container` | Contenedor y proveedores | Container and providers | Arquitectura / Architecture concepts |
| 7 | `configuration` | Configuración | Configuration | Arquitectura / Architecture concepts |
| 8 | `routing` | Rutas | Routing | Lo básico / The basics |
| 9 | `validation` | FormRequests y validación | FormRequests and validation | Lo básico / The basics |
| 10 | `responses` | Respuestas y errores | Responses and errors | Lo básico / The basics |
| 11 | `storage` | Archivos | File storage | Lo básico / The basics |
| 12 | `database/queries` | Consultas | Queries | Base de datos / Database |
| 13 | `database/models` | Modelos | Models | Base de datos / Database |
| 14 | `database/migrations` | Migraciones | Migrations | Base de datos / Database |
| 15 | `database/money` | Dinero | Money | Base de datos / Database |
| 16 | `auth/index` | Autenticación | Authentication | Seguridad / Security |
| 17 | `auth/sessions` | Sesiones | Sessions | Seguridad / Security |
| 18 | `auth/tokens` | Tokens de API y alcances | API tokens and scopes | Seguridad / Security |
| 19 | `auth/registration` | Registro e inicio de sesión | Registration and login | Seguridad / Security |
| 20 | `auth/verification` | Verificación de correo | Email verification | Seguridad / Security |
| 21 | `auth/password-reset` | Recuperar contraseña | Password reset | Seguridad / Security |
| 22 | `authorization` | Autorización (gates y políticas) | Authorization (gates and policies) | Seguridad / Security |
| 23 | `security` | Seguridad (CSRF, CORS, cabeceras, límites) | Security (CSRF, CORS, headers, limits) | Seguridad / Security |
| 24 | `events-crm` | Eventos y el CRM de SoloBrand | Events and the SoloBrand CRM | SoloBrand / SoloBrand |
| 25 | `services` | Servicios de SoloBrand | SoloBrand services | SoloBrand / SoloBrand |
| 25b | `owner-access` | Acceso de dueños (owner-access@1) | Owner access (owner-access@1) | SoloBrand / SoloBrand |
| 26 | `frontend` | Frontend (React) | Frontend (React) | Frontend / Frontend |
| 27 | `generator` | El generador y app.json | The generator and app.json | Herramientas / Tooling |
| 27b | `actions` | Acciones | Actions | Herramientas / Tooling |
| 28 | `cli` | CLI (`sb`) | CLI (`sb`) | Herramientas / Tooling |
| 29 | `mcp` | MCP para IAs | MCP for AI assistants | Herramientas / Tooling |
| 30 | `testing` | Pruebas | Testing | Herramientas / Tooling |
| 31 | `upgrading` | Actualizar | Upgrading | Herramientas / Tooling |
| 32 | `recipes` | Recetas | Recipes | Más / More |
| 33 | `pitfalls` | Trampas conocidas | Known pitfalls | Más / More |

Home pages (not in the sidebar): `docs/index.md` (language picker, F7), `docs/es/index.md`
(F7), `docs/en/index.md` (en console) — VitePress `layout: home`.

## Headings per page (`##`, same order in both locales)

- **introduction**: What it is · Why Workers for Platforms · What comes done · Packages · Status
- **installation**: Requirements · Create an app · Run it locally · Next steps
- **structure**: The tree · `app.json` · `src/` · `migrations/` · `.solobrand/` · Huecos
- **deployment**: What a deploy is · Who deploys (SoloBrand) · Environments and secrets · Rollback
- **lifecycle**: Overview · Entry point · Providers boot · The HTTP kernel · Middleware · The response
- **container**: Bindings · Resolving · Tokens · Service providers · Register and boot
- **configuration**: Defining config · Validated config · Environment and secrets · Reading config
- **routing**: Basic routes · Parameters · Groups and prefixes · Middleware · Named middleware
- **validation**: FormRequests · Authorize · Rules · Available rules (every rule) · Error messages · Validating outside a request
- **responses**: Responses · JSON · Result and AppError · Error rendering · Error codes
- **storage**: Configuration · Storing files · Reading and deleting · Signed URLs · Limits
- **database/queries**: Running queries · Where clauses · Ordering and limits · Pagination · Raw SQL · Transactions/batches
- **database/models**: Defining models · Reading · Creating and updating · Hidden attributes · Ownership scopes · Relationships
- **database/migrations**: Creating migrations · Schema builder · Column types · Running migrations
- **database/money**: Why integers · The money helpers · Formatting · Pitfalls
- **auth/index**: Overview · Guards · Installing the auth provider · Protecting routes · Who is logged in
- **auth/sessions**: How sessions work · Cookies · Lifetime and rotation · Logout
- **auth/tokens**: Issuing tokens · Scopes · Protecting routes by scope · Revoking
- **auth/registration**: Registration · Login · Throttling · Passwords
- **auth/verification**: Flow · Sending the link · Verifying · Requiring verified users
- **auth/password-reset**: Flow · Requesting a reset · Resetting · Security notes
- **authorization**: Gates · Policies · Closed by default · Using in FormRequests · Using in routes
- **security**: Defaults · CSRF · CORS · Secure headers · Body and rate limits · Reporting a vulnerability
- **events-crm**: Events · Listeners · CRM events · Measurement
- **owner-access**: What it is · Declaring it · The key and the signature · Operations · Owners and invitations inside the app · Without the capability · Versions
- **actions**: What an action is · Declaring one in app.json · The CRUD is already actions · The gates · Risk and confirmation · Credits and caps · The app's doors: SoloBrand and its own MCP · The lock: every route that writes is an action · Plugins · Existing apps · Pitfalls
- **services**: What SoloBrand provides · Calling a service · Testing with fakes
- **frontend**: The React kit · Account screens · Calling the API · Translations
- **generator**: `app.json` · Generating · Huecos · The manifest · verify / guard / audit / fix · Regenerating safely
- **cli**: Installing · Every command (one `###` per command)
- **mcp**: What it does · Connecting an assistant · Tools · Safety
- **testing**: Running tests · The test client · Factories · Database in tests · `actingAs`
- **upgrading**: Versioning · `sb outdated` · `sb upgrade` · Codemods · Upgrade guides
- **recipes**: (one `##` per recipe; same recipes in both locales)
- **pitfalls**: (one `##` per pitfall; same pitfalls in both locales)

## Proposed changes

(append here; F7 docs merges them into the tables above)

- **(en console, 2026-11-28) — notes for `docs/es/`, no structure change.** The en
  `recipes`/`pitfalls` mirror the es `##` lists 1:1. While writing them we found three
  things the es pages may want to fix: (1) «Limitar una ruta»: `.throttle('x')` needs a
  middleware named `throttle` (`throttle(new D1RateLimitStore(env.DB))`, table via
  `ensureTable()`/`RATE_LIMIT_MIGRATION`) — neither the template nor the auth provider
  registers one, so the route fails the kernel build without it; (2) the CSRF pitfall
  says the React kit sends the header, but `@solobrand/react` is still a stub (today the
  test client does); (3) «Abrir la API a tu frontend en otro dominio»: cookie sessions
  from another origin also need `authProvider(config, { trustedOrigins: [...] })` for
  `auth.csrf`, besides CORS.

- **(P24-24, app side, 2026-11-30) — new page `owner-access` (es + en), group SoloBrand, after `services`.** The contract of the optional, versioned capability `owner-access@1` (owners by signed invitation, list owners, invitations) that SoloBrand consumes. Added to `structure.ts` and the tables above as row 25b; F7 may renumber.

- **(P26-22 M13, 2026-12-21) — new page `actions` (es + en), group Tooling, after `generator`.** The action as the unit of an app (design `docs/propuestas/apps-nacen-con-mcp.md`): declaration, CRUD as actions, the gates, confirmation, credits, doors A and B, the lock and its baseline. Added to `structure.ts` and the tables above as row 27b.
