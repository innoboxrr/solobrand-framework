# CLAUDE.md

Read and follow **[AGENTS.md](./AGENTS.md)**: it is the full set of rules for this app.

The short version:

- Behavior changes go in `app.json`, then `npx sb generate`.
- Write code only between `// @hueco <name>` and `// @fin-hueco` in generated files.
- Never edit framework files (`node_modules/@solobrand/*`, `.solobrand/manifest.json`, `src/worker.ts`).
- Never loosen `authorize()`, a policy or a 404 to make something work.
- Every user-facing text: a key in both `lang/es.json` and `lang/en.json`.
- Before finishing: `npx sb verify && npx sb guard && npx sb audit && npm test`, all green.
