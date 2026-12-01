# @solobrand/mcp

The **development** MCP server of the SoloBrand framework: it runs over stdio next to your
app and gives an AI assistant the framework's rules, recipes and pitfalls (the same Markdown
as the docs site), the `app.json` contract, and the generator and its checks, run against the
app directory. Operating hosted apps (deploy, logs, DB, secrets) is SoloBrand's remote MCP.

Part of the [SoloBrand framework](../../README.md). Frozen contract: `src/index.ts`
(`KnowledgeEntry`, `TOOL_NAMES`), see CONTRIBUTING.md.

## Tools

| Tool | Input | What it does |
|---|---|---|
| `framework_overview` | `locale?` | What the framework is and the rules: write only in huecos, change app.json then regenerate, never edit framework files, run verify/guard/audit. Lists recipes and pitfalls. **Call first.** |
| `framework_recipe` | `topic`, `locale?` | A recipe by id, words or tag (`add-model`, `api tokens`, `huecos`, `crm-events`…). Unknown topic → the list. |
| `framework_pitfalls` | `area?`, `locale?` | Known mistakes by area (`auth`, `huecos`, `workers`…). No area → the areas. |
| `spec_schema` | — | The JSON Schema of `app.json` (from `@solobrand/generator/schema/app.schema.json`). |
| `spec_validate` | `spec?` (text/object), `path?`, `locale?` | Validates with `@solobrand/generator`; every problem with its JSON path. Default: `./app.json`. `path` can't leave the app dir. |
| `generate` | `write?`, `locale?` | Runs the generator on `./app.json`. **Dry run by default**; `write: true` writes. Reports written/unchanged/skipped, orphan huecos, obsolete files. |
| `verify` | `locale?` | Files in sync with app.json (missing, stale). |
| `guard` | `locale?` | Nothing generated edited outside a hueco (path:line). |
| `audit` | `locale?` | Routes/requests/policies neither generated nor marked `// @a-mano`. |
| `docs_search` | `query`, `limit?`, `locale?` | BM25 over the docs, accent-insensitive, es/en. |
| `package_list` | `locale?` | Installed `@solobrand/*` with versions and descriptions. |

Every input is a JSON Schema with `additionalProperties: false`; bad arguments come back as an
error result (never a crash). Answers are short text, in `en` by default or `es`
(`locale` argument, or `SOLOBRAND_LOCALE=es`). Every sentence is a translation key
(`src/messages.ts`).

## Install and configure

```bash
npm install -D @solobrand/mcp
```

Always name the package (`-p @solobrand/mcp`): a bare `npx solobrand-mcp` outside a project
that has it installed would fetch whatever npm package is called `solobrand-mcp`.

The server runs against its working directory (your app root). Override with
`SOLOBRAND_APP_DIR`; set `SOLOBRAND_LOCALE=es` for Spanish answers.

**Claude Code** (from the app root):

```bash
claude mcp add solobrand -- npx -y -p @solobrand/mcp solobrand-mcp
```

or commit `.mcp.json` at the app root:

```json
{
  "mcpServers": {
    "solobrand": { "command": "npx", "args": ["-y", "-p", "@solobrand/mcp", "solobrand-mcp"] }
  }
}
```

**Cursor** — `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "solobrand": { "command": "npx", "args": ["-y", "-p", "@solobrand/mcp", "solobrand-mcp"], "env": { "SOLOBRAND_LOCALE": "es" } }
  }
}
```

**VS Code (Copilot agent mode)** — `.vscode/mcp.json`:

```json
{
  "servers": {
    "solobrand": { "type": "stdio", "command": "npx", "args": ["-y", "-p", "@solobrand/mcp", "solobrand-mcp"] }
  }
}
```

**Windsurf** — `~/.codeium/windsurf/mcp_config.json`, **Claude Desktop** —
`claude_desktop_config.json` (these don't start in your project, so give the directory):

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

**Zed** — `settings.json`:

```json
{
  "context_servers": {
    "solobrand": { "command": { "path": "npx", "args": ["-y", "-p", "@solobrand/mcp", "solobrand-mcp"] } }
  }
}
```

## Knowledge

- `docs/**/*.md` of the framework repo is copied into `knowledge/docs/` by
  `scripts/copy-knowledge.mjs` (`npm run build` and `prepack` in this package), so the
  published package carries the docs. Inside the monorepo the live `docs/` is read instead.
- `knowledge/seed/` holds seed recipes and pitfalls (es and en), so the server is useful
  before the docs land. A docs page with the same id and locale wins over the seed.
- A page's locale: front matter `locale:`, else a `.es.md` / `.en.md` suffix, else an
  `es/` / `en/` path segment, else `es`. Its id: the path without the locale and `.md`
  (`recipes/add-model`). Recipes live under `recipes/` (or `recetas/`, `guides/`, `guias/`),
  pitfalls under `pitfalls/` (or `trampas/`, `errores/`). Front matter `title:` and
  `tags: [a, b]` are optional (the title defaults to the first `#` heading).
- The docs' single-page `recipes.md` and `pitfalls.md` are split into one entry per `##`
  section (`recipes/rate-limit-a-route`). Both locales share headings in the same order
  (`docs/STRUCTURE.md`), so section *i* takes its id from the English heading in es and en.
  `STRUCTURE.md` and `.vitepress/` are skipped.

## Reusing the tool table (SoloBrand's remote MCP)

```ts
import { TOOLS, callTool, loadKnowledge, type ToolContext } from '@solobrand/mcp';

const ctx: ToolContext = { cwd: '/app', fs: myFileSystem, knowledge: await loadKnowledge(), locale: 'es' };
for (const tool of TOOLS) remote.register(tool.name, tool.inputSchema, (args) => tool.handler(args, ctx));
```

Each `ToolDefinition` has `name`, `title`, `description`, a plain JSON Schema `inputSchema`,
MCP `annotations` (only `generate` is not read-only) and `handler(args, ctx) → { text, isError? }`.
`fs` is the generator's `FileSystem` port, so the remote can run them over R2 or memory.
`createServer(ctx)` returns an SDK `Server` you can connect to any transport.

## Status

**TERMINADO** (F7, 2026-11-28)

**Implemented**
- stdio server on the official `@modelcontextprotocol/sdk` (low-level `Server`), binary
  `solobrand-mcp`, server instructions with the rules.
- The 11 tools of `TOOL_NAMES`, exported as `TOOLS` / `TOOLS_BY_NAME` / `callTool`.
- Knowledge loader (front matter, locale detection, docs-over-seed precedence, sectioned
  recipes/pitfalls pages split per `##`), copy script, seed (4 recipes, 3 pitfall areas,
  es + en), BM25 search with accent folding and es/en stopwords.
- Node `FileSystem` adapter (`nodeFileSystem`, with `realpath`) for the generator's port.
- es/en messages for every answer.
- Windows: paths go through `node:path`, with `win32` or `posix` chosen from the app root
  (`pathApi`): a `C:\…` / UNC / backslash root gets Windows rules (drives, case, `\`), a
  POSIX root (in-memory or remote app) behaves the same on every host.
- Paths the tools read (`spec_validate`'s `path`) must stay inside the app dir both
  lexically (`insideRoot`) and after resolving symlinks (`resolveInside`, realpath of the
  file and of the root): a link inside the app pointing outside is refused.

**Tested** (67 tests, ~99 % lines): every tool handler with fixtures (the `bookings`
spec, an in-memory app), argument validation and unknown tools, path traversal refused in
`spec_validate` on POSIX and win32 roots (parent dirs, other drives, drive-relative, rooted,
UNC), symlink/junction escapes refused on the real file system, an app root reached through a
link, win32 `package_list`, `__proto__` spec refused, dry run writes nothing, generate →
verify/guard/audit clean, guard catches an edit outside a hueco, audit catches an unmarked
hand-rolled route, orphan/obsolete reporting, file-system errors become error results; the
server over an in-memory MCP client; the built binary end to end over real stdio.

**Notes**
- No `fix` tool (not in `TOOL_NAMES`).
- The root `npm run build` runs `tsc -b` only; run `npm run build -w @solobrand/mcp` (or
  publish, via `prepack`) to refresh `knowledge/docs/`.
