---
"@solobrand/generator": patch
---

`sb verify` refuses Spanish identifiers in the app's final database schema (`spanish_identifier`, `generator.finding.spanish_identifier`). It replays the app's `database/migrations/*.ts` and each plugin's `plugins/<id>/migrations/*.ts` statically, in name order (create, table, drop, dropIfExists, rename, dropColumn, renameColumn and common raw DDL), and judges only the tables, columns and named indexes left at the end, so a later migration that drops or renames a Spanish table clears it. A proper noun is declared with `// sb-allow-identifier: <word>` in the migration file. The word list lives in `packages/generator/src/checks/spanish-words.ts`.
