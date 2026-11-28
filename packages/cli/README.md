# @solobrand/cli

The sb command line.

Part of the [SoloBrand framework](../../README.md). Public API: `src/contracts.ts` (frozen, see CONTRIBUTING.md).

## Status

<!-- Each CLI sub-front writes only its own subsection below. -->

### `sb build` + `sb deploy` (F5 build/deploy sub-front) — TERMINADO 2026-11-28

Implemented and tested; details in [`src/bundle/README.md`](src/bundle/README.md#status).
- `buildCommand` (`src/commands/build/`) and `deployCommand` (`src/commands/deploy/`), for the
  integrator to register in `src/registry.ts`.
- `sb build` writes the frozen `DeployBundle` to `.solobrand/build/`; proven over `templates/app`
  (modules, assets manifest with hashes, migrations SQL) and checked against the contract type.
- `sb deploy` uploads to SoloBrand; with no SoloBrand keys (or `--dry-run`) it only validates the build.
- `templates/github-actions/solobrand-deploy.yml`: test → build → deploy, hardened per SEC-010.
- Left: real `@solobrand/react` components (F6) in the template build; the template's Tailwind config
  path (see the bundle README).
