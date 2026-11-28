---
title: Huecos and generated files
tags: [huecos, generate, guard]
---
# Pitfalls: huecos and generated files

- **Editing outside a hueco.** It is overwritten on the next `generate` and `guard` fails. Move the code into a hueco or change app.json.
- **Deleting or renaming a marker.** The hueco's code becomes an orphan. Keep `// @hueco name` / `// @fin-hueco` intact.
- **Hand-writing a model, migration, request or policy.** `audit` flags it. Declare it in app.json and regenerate.
- **Editing `.solobrand/manifest.json`.** It holds the hashes `guard` trusts; only the generator writes it.
- **Forgetting to regenerate after changing app.json.** `verify` reports `stale`.
