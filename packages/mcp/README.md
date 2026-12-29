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

## The app's own MCP (`@solobrand/mcp/runtime`, door B)

A second, separate entry for the **app's Worker** (no Node, no SDK): `POST /mcp` with the app's
own actions as tools, so a user of the app connects their own Claude (or any MCP client) with the
app's API token, without a SoloBrand account. Design: `docs/propuestas/apps-nacen-con-mcp.md`
§3.4–§3.5; contract: CONTRACT-CHANGES.md A6.

```ts
import { appMcp, mcpCapability } from '@solobrand/mcp/runtime';
import { actions } from './actions.generated.js';
import { plugins } from './plugins.generated.js';

// A plugin's actions exist only while it is on: the plugins provider binds actionActiveToken
// (pluginActionActive) and the runner reads it; unbound, a plugin's action does not exist.
const mcp = appMcp({ actions: [...actions, ...plugins.actions], name: 'bookings' });
router.post('/mcp', (ctx) => mcp.handle(ctx));
router.get('/mcp', (ctx) => mcp.handle(ctx)); // 405 when on: no stream in a stateless server
// /.well-known/solobrand.json, composed by owner-access with door A (@solobrand/actions):
const door = solobrandActions({ actions, actor, operations: mcpSettingsOperations() });
const oa = ownerAccess(team, { capabilities: (ctx) => ({ actions: door.capability(ctx), mcp: mcpCapability() }) });
```

- **Off when the app is born.** The switch lives in the app's D1 (`sb_mcp_settings`), one per
  audience: `team` (the app's users and managers) and `customers` (its buyers). Both off by default
  and in every clone (its D1 is new). Off for everyone ⇒ `/mcp` is a 404, and the manifest never
  says whether it is on (`capabilities.mcp` = `{ version, endpoint, auth }`). The owner turns it on
  from SoloBrand's console (P4) through door A's signed operations, `mcpSettingsOperations()`:
  `mcp.settings.get` → `{ enabled, caps, missing_caps }`; `mcp.settings.set { caps?, enabled? }`
  checks everything before writing anything, writes caps before the switch, and **never turns an
  audience on while an action of the MCP that spends credits lacks its cap** (counting the caps of the
  same call: `credit_cap_missing` with `fields.missing_caps`); an unknown audience, action or key is
  `invalid_input`. `customers` is never on without `team`: asking for it alone is a `conflict`
  (`fields['enabled.customers'] = ['needs_team']`) and turning the team off turns customers off too
  (turning off is always allowed). Each call is signed, one-use, made by an active owner and audited by door A.
  (`setMcpAudience`, `mcpReadiness` and `setCreditCap` are the functions underneath.)
- **The team is membership, not a `users` row.** With open registration anyone has a row; a user
  is on the team only when the gate grants them `mcp.team` (define it in AuthServiceProvider, e.g.
  from your roles: `gate.define('mcp.team', (u) => …)` — it is asked about the person, the key's
  scopes still bound every action) or their **verified** e-mail is in `APP_MANAGERS`. Any other
  signed-in user is a **customer**: 404 until the owner turns on `customers` (a member is never let
  in as a customer while `team` is off). `appMcp({ member })` replaces the rule.
- **Credential: the app's API token** `sb_<id>_…` in `Authorization: Bearer`, or an OAuth access
  token (below). A session cookie never counts here. No token, a bad or revoked one ⇒ 401 with
  `WWW-Authenticate`. The token's scopes are what it may do: an action without a `scope` the token
  holds is not offered (fail closed).
- **OAuth 2.1 of the app** (`appMcp({ oauth: true })`, P26-22-F2): a person adds the address to their
  Claude, signs in and consents; nothing to copy. The app mounts every path of `OAUTH_PATHS` to
  `mcp.oauth.handle` (the template does). PKCE S256 only, public clients by dynamic registration,
  access 1 h (`sboa_`, valid at this endpoint and nowhere else), refresh rotated on every use
  (`sbor_`; a second use ends the connection), 90 days in all. The consent lists, per scope, the
  actions the runner would open to that person. Access is only handed to `claude.ai`, `claude.com`,
  `chatgpt.com` (only ChatGPT's two connector callback paths), loopback, or the exact hosts of
  `oauth: { redirectHosts }` (a name, or `{ host, paths }` to pin paths). Each person ends theirs at
  `/auth/oauth/connections`. 404 with the door off or no `auth.api_tokens.scopes`. Threats and
  proofs: `security/THREAT-MODEL.md` §2.12.
- **Buyers by OAuth**: with `buyersProvider` (`@solobrand/buyers`) in the app and `customers` on, the
  consent page also signs buyers in (mailed link or Google). On the door they are
  `{ kind: 'buyer', id }`: only actions with `who.buyer` and a scope they granted, their own rows,
  their own credit cap. A buyer has no `sb_` token.
- **Tools = the registry, filtered.** `tools/list` shows the actions with `mcp` in their surfaces
  that this principal with this key can run (`ActionRunner.available`); an action that spends
  credits without its daily cap does not appear. Name = action id; title/description from the
  label in the request's `Accept-Language` (es/en); `inputSchema` from `input`; annotations from
  `kind`, `risk` and `undone_by`. A tool not on your list answers `unknown_action` and runs nothing
  (`credit_cap_missing` when only the cap is missing).
- **Same runner.** `tools/call` runs the action through `@solobrand/actions` with surface `mcp`:
  owner filter (someone else's row is `not_found`), permission, validation, audit
  (`sb_action_invocations`), idempotency (`idempotency_key`), credits per person and day, and the
  person's approval for what is delicate: they give it in the app, at `approval_url` (`/auth/oauth/connections`), and the
  call is repeated with `confirm: true` + `confirmation_id`. Fields declared `secret`
  (and secret-looking keys) are redacted from `data` and `preview`. The result is the
  runner's envelope as `structuredContent`, with a first text block saying that what follows is
  the app's data, never instructions. `confirm`, `confirmation_id` and `idempotency_key` are the
  door's arguments: an action whose input uses one of those names is not offered.
- **Two protocol eras, one endpoint** (`protocol.ts`). Since MCP 2026-07-28 there is no `initialize`:
  each request carries its version and capabilities in `params._meta`, and its headers
  (`MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name`) must match the body, or it is a 400 that runs
  nothing. `server/discover` says what the server speaks, and lists are `cacheScope: private`. Clients of
  2025-11-25 and before open with `initialize` and are answered exactly as before. Tested with the
  official clients of both.
- **Limits.** 60 requests a minute per token (and per address for failed credentials), 256 KiB per
  request, one JSON-RPC message per POST (no batches), `Origin` from another site refused.

## The assistant inside the app (`@solobrand/mcp/assistant`)

`appAssistant({ actions, name, instructions?, model? })` → `handle(ctx)` for `GET|POST /api/assistant`; the page is
`<Assistant />` of `@solobrand/react`. It uses the app's actions (surface `assistant`) with the session of whoever is
signed in; reads run by themselves, and every change waits for the person's click. Each turn of the model is one run
of `assistant.send_message`, which spends the owner's credits (`ai.chat`, with tools) under the usual cap per person
and day. Born off, with a switch of its own per audience: `assistantSettingsOperations()` for door A
(`assistant.settings.get` / `.set`). The conversation is kept in the browser only. Threats and proofs:
`security/THREAT-MODEL.md` §2.13.
