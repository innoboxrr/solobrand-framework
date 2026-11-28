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
  SEC-001…SEC-003; attack tests for http security (CSRF incl. same-site sibling tenants,
  CORS, secure headers, body limit, rate-limit bypass), auth (crypto/timing, passwords,
  API tokens), validation (mass assignment, prototype pollution, type confusion, SQL via
  identifiers, ReDoS, `exists` semantics) and core (prototype pollution, logging, closed
  FormRequest).
- **Tested**: everything above; open findings as `it.fails`.
- **Left**: attacks for fronts not yet on main — db, sessions/accounts/gate, kernel,
  storage, platform, generator, react (listed as `it.todo` in `tests/pending.test.ts`).
