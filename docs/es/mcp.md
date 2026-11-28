---
title: MCP para IAs
---

# MCP para IAs <Badge type="warning" text="en construcción" />

SoloBrand trae un **servidor MCP de desarrollo** (`@solobrand/mcp`) para que un asistente de
IA (Claude Code, Cursor, cualquier cliente MCP) trabaje en tu app con el mismo conocimiento y
las mismas revisiones que tú: recetas, trampas conocidas, el contrato de `app.json`, generar y
verificar.

::: warning En construcción
Hoy está congelado el **contrato** del MCP (los nombres de sus herramientas y la forma de su
conocimiento); el servidor todavía no está implementado ni publica su ejecutable. Esta página
describe lo acordado.
:::

## Qué hace

- Corre **junto al código**, por stdio, en tu máquina (o en la de la IA). No opera apps
  desplegadas: el despliegue, los logs, la base de datos y los secretos de una app alojada son
  cosa del MCP remoto de SoloBrand.
- Su conocimiento sale **del mismo Markdown que este sitio** (`docs/`), así el MCP y la
  documentación nunca se contradicen. Cada entrada es un `KnowledgeEntry`:

```ts
import type { KnowledgeEntry } from '@solobrand/mcp';

const entry: KnowledgeEntry = {
  id: 'recipes/auth-api-tokens',
  title: 'Tokens de API con alcances',
  locale: 'es',
  body: '## …',          // Markdown
  tags: ['auth', 'tokens'],
};
```

- Usa el mismo generador que la CLI: `generate`, `verify`, `guard` y `audit` de
  `@solobrand/generator`, así una IA no puede «saltarse» las reglas de los huecos.

## Conectar un asistente

El paquete declara el ejecutable `solobrand-mcp` (servidor stdio). Cuando se publique, la
configuración típica de un cliente MCP será:

```json
{
  "mcpServers": {
    "solobrand": {
      "command": "npx",
      "args": ["@solobrand/mcp"]
    }
  }
}
```

Con Claude Code, desde la carpeta de la app:

```bash
claude mcp add solobrand -- npx @solobrand/mcp
```

Aunque no conectes el MCP, la plantilla trae `AGENTS.md` y `CLAUDE.md` con las reglas para IAs:
cambiar comportamiento en `app.json`, escribir sólo dentro de huecos, no tocar archivos del
framework y no terminar sin que `sb verify`, `sb guard`, `sb audit` y las pruebas pasen.

## Herramientas

Los nombres están congelados (`TOOL_NAMES` en `@solobrand/mcp`):

| Herramienta | Para qué |
|---|---|
| `framework_overview` | Un resumen del framework y de cómo trabajar en una app. |
| `framework_recipe` | Una receta por id (p. ej. `recipes/auth-api-tokens`). Ver [Recetas](./recipes). |
| `framework_pitfalls` | Las trampas conocidas. Ver [Trampas conocidas](./pitfalls). |
| `spec_schema` | El JSON Schema de `app.json`. |
| `spec_validate` | Valida un `app.json` y devuelve los errores por ruta JSON. |
| `generate` | Corre el generador (puede ser en seco). |
| `verify` | Nada falta ni está desactualizado. |
| `guard` | Nadie editó fuera de un hueco. |
| `audit` | Nada escrito a mano sin `// @a-mano`. |
| `docs_search` | Busca en esta documentación. |
| `package_list` | Los paquetes `@solobrand/*` y para qué sirve cada uno. |

```ts
import { TOOL_NAMES, type ToolName } from '@solobrand/mcp';

const tool: ToolName = 'spec_validate';
console.log(TOOL_NAMES.includes(tool)); // true
```

## Seguridad

- **Sólo desarrollo.** El MCP no tiene credenciales de SoloBrand ni de producción; no
  despliega ni lee datos de apps alojadas.
- **Mismas puertas que una persona.** `generate` pasa por `parseSpec`, que rechaza nombres
  inseguros, claves `__proto__` y rutas que escapan de la app, y vuelve a validar antes de que
  corra cualquier pieza. `guard` y `audit` encuentran lo que una IA haya editado fuera de un hueco.
- **Seguridad cerrada por defecto.** Ninguna herramienta abre una política ni un `authorize()`:
  lo que se concede, se concede en `app.json` (`policy.owner`, `policy.public`,
  `policy.scopes`), y queda en el diff.
- Revisa siempre el diff que deja una IA antes de hacer commit, como harías con el de una persona.
