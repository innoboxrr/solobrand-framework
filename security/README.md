# @solobrand/security-suite (private, never published)

The red team's workspace: a threat model, the findings, and black-box attack tests that run
against the **public APIs** of every `@solobrand/*` package. It never edits another front's
code; it proves what is broken and the owning front fixes it.

| File | |
|---|---|
| [`THREAT-MODEL.md`](THREAT-MODEL.md) | Threats `T-<area>-<n>` for apps on the framework (multi-tenant WfP, huecos, sessions + tokens, D1, R2, CRM) mapped to OWASP ASVS 4.0.3 L2 and the API Security Top 10 (2023), each with the owning package and the test that must prove it. |
| [`FINDINGS.md`](FINDINGS.md) | `SEC-nnn`: severity, file:line, failing test, suggested fix. Plus what was reviewed with no finding. |
| `tests/**` | Attack tests, grouped by package. `tests/targets.ts` is the one place imports live. |

```bash
npm test                         # from the root, with every package
npx vitest run --project security
```

## Conventions

- `it.fails('SEC-nnn: …')` — an **open finding**. It passes while the bug exists. When the
  owner fixes the bug the test fails; the fixer flips it to `it(...)` and marks the finding
  Fixed in `FINDINGS.md`.
- `it.todo('T-…')` — a threat whose defense has not landed; becomes a real test when it does
  (`tests/pending.test.ts` and inline todos).
- Tests run on Node with the package **sources** (`vitest.config.ts` aliases
  `@solobrand/<pkg>` → `packages/<pkg>/src/index.ts`), so no build is needed. Database attacks
  use real SQLite (`node:sqlite`) behind the `Database` contract (`tests/helpers/sqlite.ts`).
- No timing measurements in CI (flaky): constant time is proven structurally (no early exit,
  same work on every failure path).

## Status

- **Implemented**: threat model (10 areas, ~60 threats, ASVS L2 + API Top 10 maps); findings
  **SEC-001…SEC-010** (3 High: owner scope escapable via `orWhere`, login lockout race,
  generator code/path injection from model names); ~280 attack tests over http security (CSRF incl.
  same-site sibling tenants, CORS, secure headers, body limit, rate-limit bypass), the kernel
  (closed authorize, generic 500, `__proto__` bodies, headers on errors), auth (crypto/timing,
  passwords, API tokens, sessions: fixation/cookie/expiry/CSRF binding, accounts: brute force,
  enumeration, reset tokens, e-mail normalization), db (identifier and value injection,
  owner scope, hidden, fillable, pagination), the auth provider end to end (Bearer+cookie
  CSRF bypass, enumeration over HTTP, token minting), generator backend pieces (safe defaults,
  code/path injection), router spellings, DDL literals, CI/release supply chain, validation
  and core.
- **Tested**: everything above, on real SQLite; each open finding as `it.fails('SEC-nnn')`
  (verified to fail on its assertion, not on setup).
- **Left**: attacks for fronts not yet on main — gate, storage, platform, generator
  `parseSpec`/writer/guard, react; listed as `it.todo` in
  `tests/pending.test.ts`. Imports of sub-modules not yet re-exported live in
  `tests/targets.ts`.
