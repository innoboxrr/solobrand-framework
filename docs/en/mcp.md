---
title: MCP for AI assistants
---

# MCP for AI assistants

SoloBrand is built to be worked on by people and by AI assistants alike. `@solobrand/mcp` is a **development** MCP server: it runs over stdio next to your code and gives an assistant the framework's knowledge (recipes, pitfalls, the `app.json` contract) and its tools (validate the spec, generate, verify, guard, audit) — so the assistant changes `app.json` and fills huecos instead of guessing at the skeleton.

Do not confuse it with **each app's own MCP** (`/mcp`, in its Worker), which operates the app's
*data* with its users' tokens and is born off: that one comes from the app's declared actions. See
[Actions](./actions).

## What it does <Badge type="warning" text="under construction" />

The server's tool list and knowledge format are frozen; the server itself is being built.

Its knowledge comes from **the same Markdown as this documentation site**, so the MCP and the docs never disagree. Each page or recipe becomes a `KnowledgeEntry`:

```ts
export interface KnowledgeEntry {
  readonly id: string;               // 'recipes/auth-api-tokens'
  readonly title: string;
  readonly locale: 'es' | 'en';
  readonly body: string;             // Markdown
  readonly tags: readonly string[];
}
```

This server is for development only. Operating hosted apps — deploys, logs, the database, secrets — is the job of SoloBrand's remote MCP, not this one.

## Connecting an assistant <Badge type="warning" text="under construction" />

The package installs a `solobrand-mcp` binary, a stdio server; the exact client configuration will be documented when the server ships.

Until then, every app created by `sb new` already carries the rules an assistant must follow in `AGENTS.md` (and `CLAUDE.md`): change behaviour through `app.json`, write logic only inside huecos, mark hand-written routes, requests and policies `// @a-mano`, keep security closed, translate every text, and run the checks before saying the work is done:

```bash
npx sb generate     # if app.json changed
npx sb verify       # nothing missing or stale
npx sb guard        # nothing edited outside a hueco
npx sb audit        # nothing hand-rolled without // @a-mano
npm test
```

## Tools

The tool names are frozen in `TOOL_NAMES`:

| Tool | What it gives the assistant |
|---|---|
| `framework_overview` | What SoloBrand is and how an app is laid out |
| `framework_recipe` | A recipe from [Recipes](./recipes) |
| `framework_pitfalls` | The [Known pitfalls](./pitfalls) |
| `spec_schema` | The JSON Schema of `app.json` |
| `spec_validate` | Validates an `app.json`, with every problem at its JSON path |
| `generate` | Runs the generator (see [The generator and app.json](./generator)) |
| `verify` | Missing or stale generated files |
| `guard` | Generated files edited outside their huecos |
| `audit` | Hand-written routes, requests or policies without `// @a-mano` |
| `docs_search` | Searches these docs |
| `package_list` | The `@solobrand/*` packages |

```ts
import { TOOL_NAMES, type ToolName } from '@solobrand/mcp';
```

## Safety

An assistant can be steered by the content it reads, so the tools are built on the same gates as the CLI rather than on trust in the caller:

- **The spec gate runs first.** `spec_validate` and `generate` go through `parseSpec`, which accepts only plain identifiers, refuses `__proto__` / `constructor` / `prototype` keys anywhere in the JSON, and checks every name before it can reach generated code, SQL or a file path. `generate` validates the spec again before any piece runs and refuses unsafe output paths (absolute, `..`, backslashes, the manifest, the orphans).
- **Nothing is lost.** Generation keeps hueco code by name; anything it cannot place goes to `.solobrand/orphans/`.
- **The checks are the referee.** `guard` and `audit` catch an edited skeleton or an unmarked hand-written file, whoever wrote it.
- **No production access.** The development server works on your checkout; it holds no deploy token and touches no hosted app.

Even a hostile key is answered, not crashed on: an `app.json` with a top-level `__proto__` or `constructor` key comes back from `spec_validate` as a validation error at that path, like any other problem (SEC-014, fixed).
