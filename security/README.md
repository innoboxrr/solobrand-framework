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

**TERMINADO 2026-11-28** — everything on `main` up to `427f3e0` reviewed and attacked.

- **Implemented**: threat model (11 areas, ~65 threats, ASVS 4.0.3 L2 + OWASP API Top 10 maps,
  supply chain T-SC); **14 findings** in `FINDINGS.md`, each with file:line, a failing test and a fix.
  - **Fixed and verified by the red team** (beyond the flipped test): SEC-001 (`exists`), SEC-006
    (login race), SEC-007 (per-account cap), SEC-008 (headers on global-middleware errors), SEC-009
    (generator names/paths), SEC-010 (release supply chain: SHAs checked against their tags).
  - **Open** (assigned to their owners by the integrator): SEC-004 **High** (owner scope escapable with
    `orWhere`), SEC-003, SEC-005, SEC-011 Medium (logger secrets, `hidden` on `Model.query`, account
    lockout DoS), SEC-002, SEC-012, SEC-013, SEC-014 Low (`deepMerge` `__proto__`, placeholder
    `APP_KEY`, `actingAs()` hook in production guards, `parseSpec` throws on `__proto__`).
- **Tested**: ~340 attack tests over core, validation, http (security, kernel, router, registry), db
  (builder, model, DDL), auth (crypto, passwords, tokens, sessions, accounts, gate, provider end to
  end, test hook), generator (pieces, parseSpec), cli (build/deploy reviewed), app template, CI.
  Every open finding is an `it.fails('SEC-nnn')`, checked to fail on its assertion.
- **Left** (not on `main` yet — `tests/pending.test.ts`, 17 `it.todo`): `@solobrand/storage`
  (key traversal — the router hands it decoded `../`, signed URLs, inline HTML/SVG), `@solobrand/platform`
  (SSRF in `services.call`, token only to the configured origin, event redaction), `@solobrand/react`
  (XSS, open redirect), generator `generate()` writer / `guard` / end-to-end 404 for other users.
  When a fix lands, its owner flips `it.fails` → `it` and marks the finding Fixed; the red team
  re-verifies it.
