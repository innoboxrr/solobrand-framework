# SoloBrand Framework — English documentation

These are the English pages of the documentation site. They follow
[`docs/STRUCTURE.md`](../STRUCTURE.md) 1:1, page for page and heading for heading, so the
language switch always lands on the same section of the Spanish pages (`docs/es/`). The
home page is [`index.md`](./index).

## Pages

| Group | Pages |
|---|---|
| Getting started | [Introduction](./introduction) · [Installation](./installation) · [Directory structure](./structure) · [Deploying to SoloBrand](./deployment) |
| Architecture concepts | [Request lifecycle](./lifecycle) · [Container and providers](./container) · [Configuration](./configuration) |
| The basics | [Routing](./routing) · [FormRequests and validation](./validation) · [Responses and errors](./responses) · [File storage](./storage) |
| Database | [Queries](./database/queries) · [Models](./database/models) · [Migrations](./database/migrations) · [Money](./database/money) |
| Security | [Authentication](./auth/) · [Sessions](./auth/sessions) · [API tokens and scopes](./auth/tokens) · [Registration and login](./auth/registration) · [Email verification](./auth/verification) · [Password reset](./auth/password-reset) · [Authorization](./authorization) · [Security](./security) |
| SoloBrand | [Events and the SoloBrand CRM](./events-crm) · [SoloBrand services](./services) |
| Frontend | [Frontend (React)](./frontend) |
| Tooling | [The generator and app.json](./generator) · [CLI (`sb`)](./cli) · [MCP for AI assistants](./mcp) · [Testing](./testing) · [Upgrading](./upgrading) |
| More | [Recipes](./recipes) · [Known pitfalls](./pitfalls) |

## Writing rules

- Accurate to the frozen contracts (`packages/*/src/contracts.ts`, `index.ts`) and to what is
  implemented on `main`. No invented APIs.
- Anything still `notImplemented('F…')` carries `<Badge type="warning" text="under construction" />`
  next to its heading and one sentence on what is pending.
- Code identifiers are never translated.

## Status

- **Implemented**: every page in `docs/STRUCTURE.md` (33) plus the home page, with the
  `##` headings of STRUCTURE.md in order; Recipes and Known pitfalls carry the same `##`
  list as `docs/es/`. Written against `main` as of 2026-11-28, including the security
  fixes (SEC-001…SEC-014; only SEC-011 is open and badged).
- **Checked**: headings vs STRUCTURE.md by script; code blocks all have a language; links
  are locale-local without `.md`; claims about behaviour taken from the code and the package
  READMEs, SQL and outputs in the database pages run against the built packages.
- **Under construction** (badged): `@solobrand/storage`, `@solobrand/platform` (CRM events,
  services, mail, measurement), `@solobrand/react`, `@solobrand/mcp`, and every `sb` command
  except `build` and `deploy`.
- **Left**: update the badged pages as those packages land; `docs/upgrade/<major>.md` guides
  start with the first breaking release.

Status: TERMINADO 2026-11-28 (en).
