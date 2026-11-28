# SoloBrand Framework — English documentation

These are the English pages of the documentation site. They follow
[`docs/STRUCTURE.md`](../STRUCTURE.md) 1:1, page for page and heading for heading, so the
language switch always lands on the same section of the Spanish pages (`docs/es/`). The
home page is [`index.md`](./index.md).

## Pages

| Group | Pages |
|---|---|
| Getting started | [Introduction](./introduction.md) · [Installation](./installation.md) · [Directory structure](./structure.md) · [Deploying to SoloBrand](./deployment.md) |
| Architecture concepts | [Request lifecycle](./lifecycle.md) · [Container and providers](./container.md) · [Configuration](./configuration.md) |
| The basics | [Routing](./routing.md) · [FormRequests and validation](./validation.md) · [Responses and errors](./responses.md) · [File storage](./storage.md) |
| Database | [Queries](./database/queries.md) · [Models](./database/models.md) · [Migrations](./database/migrations.md) · [Money](./database/money.md) |
| Security | [Authentication](./auth/index.md) · [Sessions](./auth/sessions.md) · [API tokens and scopes](./auth/tokens.md) · [Registration and login](./auth/registration.md) · [Email verification](./auth/verification.md) · [Password reset](./auth/password-reset.md) · [Authorization](./authorization.md) · [Security](./security.md) |
| SoloBrand | [Events and the SoloBrand CRM](./events-crm.md) · [SoloBrand services](./services.md) |
| Frontend | [Frontend (React)](./frontend.md) |
| Tooling | [The generator and app.json](./generator.md) · [CLI (`sb`)](./cli.md) · [MCP for AI assistants](./mcp.md) · [Testing](./testing.md) · [Upgrading](./upgrading.md) |
| More | [Recipes](./recipes.md) · [Known pitfalls](./pitfalls.md) |

## Writing rules

- Accurate to the frozen contracts (`packages/*/src/contracts.ts`, `index.ts`) and to what is
  implemented on `main`. No invented APIs.
- Anything still `notImplemented('F…')` carries `<Badge type="warning" text="under construction" />`
  next to its heading and one sentence on what is pending.
- Code identifiers are never translated.
