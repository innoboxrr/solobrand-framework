# SoloBrand Framework

The full-stack framework for apps on the edge. Laravel's ergonomics on Cloudflare Workers:
service container and providers, FormRequests, a model layer and migrations over D1,
authentication that comes done (cookie sessions, scoped API tokens, verification, password
recovery, closed-by-default policies), a React frontend, and a generator that turns an
`app.json` into every piece — leaving **huecos** where your logic goes, so neither a person
nor an AI has to write the skeleton by hand.

```bash
npx @solobrand/cli new my-app
cd my-app
npx sb dev
```

| Package | |
|---|---|
| `@solobrand/core` | Container, providers, validated config, errors as values, events, i18n |
| `@solobrand/http` | Router, FormRequest, responses, secure headers, CORS, CSRF, rate limits |
| `@solobrand/validation` | Laravel-style rules |
| `@solobrand/db` | Models, query builder and migrations on D1 |
| `@solobrand/auth` | Sessions, API tokens, accounts, gates and policies |
| `@solobrand/storage` | Files on R2 |
| `@solobrand/platform` | SoloBrand: CRM events, services, measurement |
| `@solobrand/react` | Frontend kit and account screens |
| `@solobrand/generator` | `app.json` → code, with a manifest and huecos |
| `@solobrand/cli` | `sb` |
| `@solobrand/mcp` | MCP server for AI assistants |
| `@solobrand/testing` | Tests on the real Workers runtime |

Status: under construction. Contributing: see `CONTRIBUTING.md`. License: MIT.
