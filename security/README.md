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

**TERMINADO 2026-11-28** — every front on `main` reviewed and attacked; no `it.todo` left.

- **Implemented**: threat model (11 areas, ~65 threats, ASVS 4.0.3 L2 + OWASP API Top 10 maps, every
  row with a proof); **19 findings** in `FINDINGS.md`, each with file:line, a failing test and a fix.
  - **Fixed and verified by the red team** (attacks beyond the flipped test): SEC-001 … SEC-014.
    SEC-013 is partly closed (see SEC-016).
  - **Open** (for the integrator to assign): SEC-015 Medium (secret-key pattern misses
    `current_password` & co. — logs and CRM), SEC-019 Medium (`sb generate` / MCP `generate` write
    through symlinks outside the app), SEC-016 Low (test hook: `CHANGE_ME_` key, non-local origins),
    SEC-017 Low (storage `isStrongSecret`), SEC-018 Low (API client: TAB/CR/LF in a path).
- **Tested**: ~570 attack tests over core, validation, http (security, kernel, router, registry,
  isolation), db (builder, model, relations, DDL, owner scope, hidden), auth (crypto, passwords, tokens,
  sessions, accounts + known devices, gate, provider end to end, test hook), storage, platform, react
  (client, guards, kit, generated frontend), generator (pieces, parseSpec, generate/guard on disk), mcp,
  cli (`add`, `make`, hooks), app template, CI/release. Every open finding is an `it.fails('SEC-nnn')`,
  checked to fail on its assertion.
- **Not type-checked here**: `tests/react`, `tests/cli`, `tests/generator/fs-and-guard.test.ts` import
  sources typed for Node/DOM (see `tsconfig.json`); vitest runs them.
- **Left**: nothing pending on `main`. When a fix lands, its owner flips `it.fails` → `it` and marks
  the finding Fixed; the red team re-verifies it.
