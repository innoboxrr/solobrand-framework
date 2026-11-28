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
