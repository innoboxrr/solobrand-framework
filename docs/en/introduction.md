---
title: Introduction
---

# Introduction

SoloBrand is a full-stack TypeScript framework for apps that run on the edge. If you have
written a Laravel application, you already know how a SoloBrand app is put together: a service
container with providers, validated configuration, FormRequests with `rules`, `authorize` and
`handle`, models and migrations, policies, and authentication that comes done.

## What it is

A SoloBrand app is one Cloudflare Worker, its static frontend, one D1 database and one R2
bucket. You write it in TypeScript with Laravel's semantics, and you describe most of it in
an `app.json` file that the generator turns into code:

```ts
import { FormRequest, type HttpContext } from '@solobrand/http';

export class StorePostRequest extends FormRequest {
  override readonly status = 201;

  override authorize(ctx: HttpContext): boolean {
    return ctx.user !== null; // the default is false: a request that forgets it is closed
  }

  override rules() {
    return { title: 'required|string|max:120', body: 'nullable|string' };
  }

  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>) {
    // `input` holds only the validated fields, never anything else the client sent.
    return { ...input };
  }
}
```

The generator writes the skeleton — migration, model, FormRequests, policy, routes, tests and
the React module for each model — and leaves a *hueco* (Spanish for "gap") wherever your
business logic goes:

```ts
// @hueco store.handle
// ...your code...
// @fin-hueco
```

Regenerate as often as you like; the code inside the huecos is kept, and `sb guard` tells you
whether anyone, a person or an AI, edited the generated skeleton outside them. See
[The generator and app.json](./generator).

## Why Workers for Platforms

SoloBrand deploys every app as its own script on Cloudflare Workers for Platforms, with its own
D1 database and R2 bucket. That gives you:

- **Isolation per app.** Each app has its own code, its own database and its own files; one
  app's data is never a `WHERE` clause away from another's.
- **No servers.** The Worker runs close to your users and scales to zero. There is no process
  to keep alive and nothing to patch.
- **One runtime everywhere.** The runtime packages use only WebCrypto, `fetch`, `Request` and
  `Response` — no Node APIs, no native dependencies — so the same code runs under
  `wrangler dev`, in tests and in production.
- **Nothing to provision.** On deploy, SoloBrand creates the app's D1 and R2 and binds them as
  `DB` and `FILES`. See [Deploying to SoloBrand](./deployment).

## What comes done

Security is configured, never written by the app:

- **Authentication**: cookie sessions, scoped API tokens, registration, e-mail verification
  and password reset, all mounted under `/auth`. See [Authentication](./auth/).
- **Authorization**: gates and policies that deny by default; another user's rows answer
  404, never 403. See [Authorization](./authorization).
- **Request security**: secure headers with a nonce-based CSP, CSRF protection, an exact CORS
  allowlist, body size limits and rate limits. See [Security](./security).
- **Data safety**: every query is parameterized, every identifier is checked, mass assignment
  is an allowlist, `hidden` columns never leave the model, money is integer minor units.
- **Errors as values**: expected failures travel as `Result<T>` and become an `AppError` with a
  stable code. See [Responses and errors](./responses).
- **Translations**: every text a person reads is a translation key with `es` and `en` messages.

Every security rule in the framework has a test that would break if the rule did.

## Packages

| Package | What it gives you |
|---|---|
| `@solobrand/core` | Container, providers, validated config, `Result`/`AppError`, events, i18n |
| `@solobrand/http` | Router, FormRequest, responses, secure headers, CORS, CSRF, rate limits |
| `@solobrand/validation` | Laravel-style rules: `'required\|email\|max:255'` |
| `@solobrand/db` | Query builder, models and migrations on D1 |
| `@solobrand/auth` | Sessions, API tokens, accounts, gates and policies |
| `@solobrand/storage` | Files on the app's R2 bucket |
| `@solobrand/platform` | SoloBrand: CRM events, services, mail |
| `@solobrand/react` | Frontend kit and account screens |
| `@solobrand/generator` | `app.json` → code, with a manifest and huecos |
| `@solobrand/cli` | The `sb` command |
| `@solobrand/mcp` | A development MCP server for AI assistants |
| `@solobrand/testing` | Test apps with a fresh D1, factories, `actingAs`, assertions |

All packages share one version: an app depends on "SoloBrand 0.4.2", never on a matrix of
package versions. See [Upgrading](./upgrading).

## Status <Badge type="warning" text="under construction" />

SoloBrand is being built in the open and is not published to npm yet. `core`, `validation`,
`http`, `db`, `auth`, `generator` and `testing` are implemented and tested; `storage`,
`platform`, `react`, `mcp` and most `sb` commands are still stubs behind their frozen contracts.
Each page marks what is pending with the same badge.
