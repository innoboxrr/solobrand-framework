---
title: Actualizar
---

# Actualizar

Una app de SoloBrand se actualiza como un proyecto de Laravel con `composer update`: subes la
versión del framework y unos **codemods** reescriben lo que cambió. Tu código vive en huecos y
en archivos tuyos, y los archivos generados se regeneran desde `app.json`, así actualizar no
significa reescribir la app.

## Versionado

**Versionado semántico, una sola versión para todo el framework.** Todos los paquetes
`@solobrand/*` se publican juntos con el mismo número: tu app depende de «SoloBrand 0.4.2», nunca
de una combinación de versiones por paquete (como `laravel/framework`).

| Cambio | Cuándo |
|---|---|
| **patch** (`0.4.1 → 0.4.2`) | Arreglos de errores y de seguridad. Ningún contrato público cambia. |
| **minor** (`0.4 → 0.5`) | Funciones nuevas compatibles: campos opcionales, exports, reglas, opciones del generador. |
| **major** (`1.x → 2.0`) | Lo que puede romper una app que compilaba y pasaba sus pruebas: un export cambiado o quitado, un contrato congelado distinto, un valor por defecto que afloja o cambia el comportamiento, una migración que la app debe correr, o un cambio en lo que el generador escribe fuera de los huecos. |

::: warning 0.x
Mientras la versión sea `0.x`, un **minor puede romper** (`0.3 → 0.4`) y un patch nunca. La
`1.0.0` sale cuando la app de referencia (`golden/`) construye, despliega y pasa de punta a
punta en CI, y la documentación cubre toda la API pública.
:::

- Los arreglos de seguridad salen como patch en cada línea soportada (ver `SECURITY.md`).
- Las pre-versiones (`1.0.0-rc.1`) se publican con la etiqueta de npm `rc`, nunca `latest`.
- Cada paquete tiene un `CHANGELOG.md` escrito para quien actualiza una app: qué cambió, por
  qué le importa y qué tiene que hacer. Un cambio que rompe empieza con **Breaking:** y nombra
  el codemod que lo resuelve (o el paso manual si no hay).
- Lo que se va a quitar se anuncia como obsoleto en un minor (aviso en tiempo de ejecución y
  en el changelog) al menos un minor antes del major que lo quita.

### Soporte (desde la 1.0)

| Línea | Arreglos | Arreglos de seguridad |
|---|---|---|
| Major actual | hasta el siguiente major + 6 meses | hasta el siguiente major + 12 meses |
| Major LTS (uno de cada dos, anunciado al salir) | 18 meses | 3 años |
| `0.x` | sólo el último minor | sólo el último minor |

Un major nuevo sale como mucho una vez al año y siempre trae codemods para lo que rompe.

## `sb outdated` <Badge type="warning" text="en construcción" />

```bash
npx sb outdated
```

Como `composer outdated`: muestra la versión de SoloBrand que tiene tu app y la última
publicada. El comando todavía no está en la CLI; mientras tanto, `npm outdated` lista los `@solobrand/*` (y el resto) que tienen versión nueva:

```bash
npm outdated
```

## `sb upgrade` <Badge type="warning" text="en construcción" />

```bash
npx sb upgrade
```

Tras los codemods regenera con el `sb` **recién instalado** (el que empezó la actualización sigue
siendo el código viejo en memoria y sellaría la versión vieja en la composición de plugins y en el
manifiesto). Una app sin modelos todavía, como la deja `sb new`, regenera sólo su composición de
plugins y `.solobrand/manifest.json` (`sb generate --plugins`); antes de 0.1.21 no regeneraba nada y
hacía falta un `sb generate` a mano. Un `sb` de 0.1.20 o anterior regeneraba una app con modelos con
su propio generador viejo, y dejaba `app/plugins.generated.ts` y el manifiesto en la versión vieja:
desde 0.1.24, `sb upgrade` en una app que ya está en la versión destino pero cuyo manifiesto dice una
anterior la regenera con el `sb` nuevo (tras una actualización que empezó en 0.1.20 o antes, corre
`npx sb upgrade` una vez más; su codemod lo avisa).

Desde 0.1.27 (para subidas desde 0.1.27 o anteriores, con el codemod 0.1.31: el `sb` que corre una
subida es el que ya estaba instalado), `sb upgrade` también sube `"framework"` de `app.json` cuando su rango se quedó atrás
(`"^0.1.3"` en una app que ya necesita 0.1.25 pasa a `"^<versión destino>"`), y regenera por ello:
la consola de SoloBrand y los plugins leen ahí qué versión pide la app. Un rango igual o más nuevo,
o uno que no sea `^x.y.z`, `~x.y.z`, `>=x.y.z` o `x.y.z`, se queda como está.

Instala la nueva versión de todos los `@solobrand/*` y corre los codemods que los paquetes
declaran para cada versión intermedia. El comando todavía no está en la CLI (el
ejecutor de codemods sí está hecho y probado). Mientras tanto, el camino manual es:

```bash
npm install @solobrand/auth@latest @solobrand/core@latest @solobrand/db@latest @solobrand/http@latest @solobrand/platform@latest @solobrand/react@latest @solobrand/storage@latest @solobrand/validation@latest
npm install -D @solobrand/cli@latest @solobrand/testing@latest
```

y después los codemods (abajo), `npx sb generate` para regenerar los archivos generados con la
nueva versión del generador, y tus revisiones:

```bash
npx sb verify && npx sb guard && npx sb audit && npm test
```

## Codemods

Un codemod es un módulo que hace en tu app el cambio de código que exige una versión. Los corre
`sb upgrade`: después de instalar la versión nueva, aplica cada codemod que los paquetes
declaran para las versiones entre la que tenías y la que instalaste, en orden, y luego
regenera desde `app.json`. `sb upgrade --dry-run` muestra el plan sin tocar nada. Es el único
ejecutor (P24-68); todavía ningún paquete trae codemods.

Lo que el ejecutor garantiza (y prueba):

- **Todo o nada**: las escrituras se guardan en memoria y se aplican sólo si el codemod
  termina; uno que lanza un error deja la app intacta.
- **Sólo dentro de la app**: rutas que escapan se rechazan; `node_modules`, `dist`, `.git`,
  `.wrangler`, `.solobrand` y `coverage` nunca se listan.
- **Nunca dos veces**: cada codemod aplicado queda en `.solobrand/codemods.json` y no se vuelve a correr.
- **Respeta los huecos**: un codemod no reescribe el interior de un `// @hueco … // @fin-hueco`
  salvo por el renombre exacto para el que existe.

### Escribir un codemod (para autores de paquetes)

Un paquete declara sus codemods en su `package.json`. La clave es la versión que **introduce**
el cambio: corre al actualizar cruzándola (`from < key <= to`), en orden de versión y luego
de nombre de paquete.

```json
{
  "files": ["dist", "codemods", "README.md"],
  "solobrand": {
    "codemods": { "0.3.0": "./codemods/0.3.0-rename-gate.mjs" }
  }
}
```

```js
export const description = 'Rename gate() to policy()';

export default async function (api) {
  for (const file of await api.files(/\.tsx?$/)) {
    const src = await api.read(file);
    const next = src.replaceAll('gate(', 'policy(');
    if (next !== src) await api.write(file, next);
  }
}
```

`api` = `{ cwd, dryRun, files(filter?), read(path), write(path, text), log(msg) }`, con rutas
relativas a la app y separadas por `/`. Un codemod debe ser **idempotente** (correrlo dos veces
no cambia nada) y tocar sólo lo que el cambio necesita.

Desde código: `runCodemods({ cwd, from, to, dryRun?, packages?, only?, log? })` devuelve
`{ ran, skipped, changed }`; también hay `planCodemods(packages, from, to)` e
`installedPackages(cwd)`.

## Guías de actualización

Cada major trae su guía, con cada cambio que rompe, el codemod que lo resuelve y los pasos
manuales que queden.

::: info Todavía no hay guías
SoloBrand está en su primera versión `0.x` y aún no hay ningún cambio que rompa ni ningún
paquete que publique un codemod. La primera guía aparecerá aquí con la primera versión que lo
necesite.
:::

## 0.1.59: zod 4 y react-router 7

zod 3 tiene un advisory sin parche (GHSA-mrhx-c7xc-m3w5), así que `@solobrand/*` pasó a zod ^4.6.7 y `sb upgrade` (codemod 0.1.59) sube el `zod` de la app con él; corre `npm install` después. Tu propio código de zod sigue funcionando salvo que use algo que zod 4 quitó: `z.record(valor)` con un solo argumento (escribe `z.record(z.string(), valor)`), `errorMap`, o los códigos `invalid_enum_value`/`invalid_literal` (ahora `invalid_value`); `tsc` nombra el archivo. react-router-dom 6 también tiene advisories sin parche (un open redirect con `\` en `<Link>`/`useNavigate`): `@solobrand/react` acepta 6 y 7, `sb new` escribe ^7.18.7, y una app sube con `npm install react-router-dom@^7.18.7` y sus E2E.

Las dependencias que un upgrade cambia se publican como dato: `@solobrand/cli/upgrade-deps.json` (contrato `upgrade-deps@1`, desde 0.1.60), por versión del framework, `requires` (el upgrade escribe exactamente ese rango) y `allows` (la app puede moverse a exactamente ese rango en el mismo upgrade). La revisión de SoloBrand antes de desplegar un push la lee para aceptar esos cambios, y sólo ésos, en el push de ese upgrade. 0.1.59: requiere `zod ^4.6.7`, permite `react-router-dom ^7.18.7`.

## 0.1.61: zod sin su prueba de eval en el navegador

zod 4 prueba `new Function('')` en su primer parse. La CSP de la página (`createPageSecurity`, sin `'unsafe-eval'`) lo rechaza, y el navegador envía un informe de violación de CSP en cada carga donde corre zod (el código `shared/` de un plugin, por ejemplo). `sb new` escribe `web/src/zod-config.ts` (`config({ jitless: true })`), importado primero por `web/src/main.tsx`; `sb upgrade` (codemod 0.1.61) añade ambos a una app existente, y deja intacto un `main.tsx` que ya fija `jitless`.

## 0.1.62: cuatro valores por omisión que nacen cerrados (P24-249)

- **Las rutas de un plugin piden sesión por omisión.** Toda ruta fuera de `/api/public/…` y `/api/buyer/…` cuyo grupo no pida ya sesión (`auth`, `auth:<guard>`, `buyer`) recibe `auth`. Una ruta que deba responder sin sesión en otro lugar (el webhook de un proveedor) pasa a `publicRoutes` de la entrada. Un plugin que ya pone `auth` en sus rutas del equipo no cambia nada.
- **owner-access: cada `id` de llamada corre una sola vez.** Un `id` repetido dentro de 600 s responde `409 owner_access.replayed` y no ejecuta nada. La tabla (`sb_owner_access_calls`) se crea en el primer uso.
- **Tokens de API sólo si app.json los declara.** Con `auth.api_tokens: false` (o sin declarar) no hay rutas `/auth/tokens` y ningún token bearer inicia sesión. `sb upgrade` (codemod 0.1.62) añade `tokens.enabled` a `config/auth.ts`. Al desactivar a un miembro del equipo, llama además a `ctx.container.make(authTokens.tokens).revokeAll(userId)`.
- **Una respuesta con sesión es privada.** Sin un `Cache-Control` propio, toda respuesta a una petición con `ctx.user` lleva `private, no-store`.

## 0.2.14: una llave sólo entra en rutas que piden un alcance (P26-22-F2)

Con `auth.api_tokens` encendido, una llave `sb_` (`Authorization: Bearer`) entraba en cualquier ruta con `auth` o `verified`, aunque la ruta no pidiera ningún alcance: una llave `business:read` leía `GET /api/team`. Ahora `auth` y `verified` responden 403 (`auth.tokens.route_needs_scope`) a una llave en una ruta que no pide `auth:token` ni `scope:<x>` (en la ruta o en su grupo). La sesión no cambia, y `/mcp` y la puerta A tampoco, porque reciben llaves por su cuenta. Las rutas que genera `sb generate` para una acción con alcance (`scopes` en app.json) ya llevan `scope:<x>`. Una ruta escrita a mano que deba aceptar llaves añade `.middleware('scope:<x>')` o `.middleware('auth:token')`. `/auth/me` es del panel y ya no acepta llaves.

**Los alcances por omisión.** Un asistente sólo ve acciones con un alcance declarado. Una app con `auth.api_tokens: false` podía encender su propio MCP y nadie podía conectarse. `sb upgrade` (codemod 0.2.14) declara `<módulo>:read` y `<módulo>:write` en app.json si la app monta su MCP y aún no declaró ninguno, y lista lo que no toca: equipo, dinero, datos de personas, compradores y modelos sin dueño. Eso enciende `auth.api_tokens` (con sus rutas `/auth/tokens`); la puerta B sigue como estaba. Si no lo quieres, vuelve a `"api_tokens": false` y quita los `scope`. Una app que ya declaraba los suyos no cambia: `sb scopes` lista lo que falta.

- `mcp.settings.set` niega encender la puerta B (`conflict`, `no_scoped_actions`) si ninguna acción tiene alcance; `mcp.settings.get` responde `serves`.
- `sb verify --strict` rechaza una ruta escrita a mano con `auth:token` y sin `scope:<x>`: dejaría entrar a cualquier llave.
