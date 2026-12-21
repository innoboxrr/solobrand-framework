---
title: MCP para IAs
outline: deep
---

# MCP para IAs

`@solobrand/mcp` es el servidor [MCP](https://modelcontextprotocol.io) **de desarrollo** del
framework. Corre por stdio junto a tu app y le da a un asistente de IA (Claude Code, Cursor,
Copilot, Windsurf, Zed…) las reglas del framework, sus recetas y trampas, el contrato de
`app.json`, y el generador con sus comprobaciones, ejecutados sobre el directorio de tu app.
Así la IA trabaja como tú: describe en `app.json`, regenera y escribe sólo dentro de los
huecos.

No confundirlo con el **MCP propio de cada app** (`/mcp`, en su Worker), que opera los *datos* de la
app con los tokens de sus usuarios y nace apagado: ése sale de sus acciones declaradas. Ver
[Acciones](./actions).

::: info Desarrollo, no operación
Este servidor no despliega, no lee logs ni toca la base de datos de producción ni los
secretos. Operar apps alojadas es trabajo del MCP remoto de SoloBrand.
:::

## Qué hace

El servidor se presenta con unas instrucciones que el asistente recibe al conectarse:

> Llama primero a `framework_overview`. La lógica de negocio va sólo dentro de los huecos;
> cambia `app.json` y ejecuta `generate` en vez de escribir a mano el código generado; nunca
> edites archivos del framework; ejecuta `verify`, `guard` y `audit` antes de terminar.

Lo que sabe sale de dos sitios:

- **Esta documentación.** Las páginas Markdown de `docs/` se copian dentro del paquete
  publicado (`knowledge/docs/`), así que el MCP y el sitio nunca se contradicen. Dentro del
  monorepo se lee el `docs/` vivo.
- **Una semilla** de recetas y trampas (`knowledge/seed/`, es y en), para que sea útil desde
  el primer día. Una página de la documentación con el mismo id y el mismo idioma gana a la
  semilla.

Las respuestas son texto corto, en inglés por defecto o en español (argumento `locale` o la
variable `SOLOBRAND_LOCALE=es`). Cada frase es una clave de traducción.

## Conectar un asistente

Instálalo en tu app:

```bash
npm install -D @solobrand/mcp
```

El binario se llama `solobrand-mcp` y trabaja sobre su directorio actual (la raíz de tu app).
Dos variables lo ajustan:

| Variable | Qué hace |
|---|---|
| `SOLOBRAND_APP_DIR` | Directorio de la app, si el asistente no arranca el servidor en ella |
| `SOLOBRAND_LOCALE` | `es` o `en`: el idioma de las respuestas |

::: warning Nombra siempre el paquete
Usa `npx -y -p @solobrand/mcp solobrand-mcp`. Un `npx solobrand-mcp` a secas, fuera de un
proyecto que lo tenga instalado, descargaría cualquier paquete de npm que se llame así.
:::

### Claude Code

Desde la raíz de la app:

```bash
claude mcp add solobrand -- npx -y -p @solobrand/mcp solobrand-mcp
```

O versiona un `.mcp.json` en la raíz, para todo el equipo:

```json
{
  "mcpServers": {
    "solobrand": { "command": "npx", "args": ["-y", "-p", "@solobrand/mcp", "solobrand-mcp"] }
  }
}
```

### Cursor

`.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "solobrand": {
      "command": "npx",
      "args": ["-y", "-p", "@solobrand/mcp", "solobrand-mcp"],
      "env": { "SOLOBRAND_LOCALE": "es" }
    }
  }
}
```

### VS Code (Copilot en modo agente)

`.vscode/mcp.json`:

```json
{
  "servers": {
    "solobrand": { "type": "stdio", "command": "npx", "args": ["-y", "-p", "@solobrand/mcp", "solobrand-mcp"] }
  }
}
```

### Windsurf y Claude Desktop

`~/.codeium/windsurf/mcp_config.json` o `claude_desktop_config.json`. Estos no arrancan en tu
proyecto, así que dales el directorio:

```json
{
  "mcpServers": {
    "solobrand": {
      "command": "npx",
      "args": ["-y", "-p", "@solobrand/mcp", "solobrand-mcp"],
      "env": { "SOLOBRAND_APP_DIR": "/absolute/path/to/my-app" }
    }
  }
}
```

### Zed

`settings.json`:

```json
{
  "context_servers": {
    "solobrand": { "command": { "path": "npx", "args": ["-y", "-p", "@solobrand/mcp", "solobrand-mcp"] } }
  }
}
```

## Herramientas

Once herramientas. Todas aceptan `locale` (`es` | `en`) opcional.

| Herramienta | Entrada | Qué hace |
|---|---|---|
| `framework_overview` | — | Qué es el framework y sus reglas; lista las recetas y las trampas. **Llámala primero.** |
| `framework_recipe` | `topic` | Una receta por id, palabras o etiqueta (`add-model`, `api tokens`, `huecos`, `crm-events`…). Un tema desconocido devuelve la lista. |
| `framework_pitfalls` | `area?` | Errores conocidos de un área (`auth`, `huecos`, `workers`…). Sin área, devuelve las áreas. |
| `spec_schema` | — | El JSON Schema de `app.json` (el de `@solobrand/generator`). |
| `spec_validate` | `spec?` (texto u objeto), `path?` | Valida con `@solobrand/generator` y da cada problema con su ruta JSON. Por defecto lee `./app.json`. |
| `generate` | `write?` | Ejecuta el generador sobre `./app.json`. **En seco por defecto**; `write: true` escribe. Informa de lo escrito, lo igual, lo saltado, los huecos huérfanos y los archivos obsoletos. |
| `verify` | — | Que los archivos estén al día con `app.json` (faltantes, desactualizados). |
| `guard` | — | Que nada generado se haya editado fuera de un hueco (`ruta:línea`). |
| `audit` | — | Rutas, peticiones o políticas que ni se generaron ni llevan la marca `// @a-mano`. |
| `docs_search` | `query`, `limit?` (1–20, 5 por defecto) | Búsqueda BM25 en la documentación, sin distinguir acentos, es y en. |
| `package_list` | — | Los paquetes `@solobrand/*` instalados, con versión y descripción. |

Las listas largas se cortan a 40 elementos e indican cuántos faltan. Es lo mismo que hacen
`sb generate`, `sb verify`, `sb guard` y `sb audit` (ver [CLI](./cli) y
[El generador y app.json](./generator)).

### Reutilizar las herramientas

El paquete exporta la tabla de herramientas para montarla sobre otro transporte o sistema de
archivos (así la reutiliza el MCP remoto):

```ts
import { TOOLS, callTool, createServer, loadKnowledge, type ToolContext } from '@solobrand/mcp';

const ctx: ToolContext = { cwd: '/app', fs: myFileSystem, knowledge: await loadKnowledge(), locale: 'es' };
for (const tool of TOOLS) remote.register(tool.name, tool.inputSchema, (args) => tool.handler(args, ctx));
```

Cada `ToolDefinition` tiene `name`, `title`, `description`, un `inputSchema` en JSON Schema,
`annotations` de MCP y `handler(args, ctx) → { text, isError? }`. `fs` es el puerto
`FileSystem` del generador; `nodeFileSystem` es el adaptador para Node. `createServer(ctx)`
devuelve un `Server` del SDK oficial que puedes conectar a cualquier transporte.

## Seguridad

- **Entradas cerradas.** Cada entrada es un JSON Schema con `additionalProperties: false`. Un
  argumento inválido o una herramienta desconocida vuelve como resultado de error, nunca tumba
  el servidor; un `app.json` con una clave `__proto__` se rechaza sin romper nada.
- **Sólo lectura, salvo `generate`.** Todas las herramientas se anuncian como de sólo lectura
  (`readOnlyHint`), menos `generate`, y ésta no escribe nada si no le pasas `write: true`.
  Ninguna habla con la red (`openWorldHint: false`).
- **No sale del directorio de la app.** `spec_validate` rechaza un `path` que se salga de la
  raíz. Al recorrer la app se saltan `node_modules`, `.git`, `dist` y `.wrangler`.
- **Las mismas reglas que tú.** `guard` y `audit` son la red de seguridad: pídele al asistente
  que los ejecute antes de dar por terminado un cambio, igual que harías antes de un commit.

::: warning
La comprobación de que una ruta queda dentro de la app es léxica: un enlace simbólico dentro
de la app que apunte fuera de ella se sigue. No dejes enlaces así en el directorio de la app.
:::
