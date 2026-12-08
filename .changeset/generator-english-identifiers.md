---
"@solobrand/generator": patch
"@solobrand/db": patch
"@solobrand/cli": patch
---

P24-135: identifiers in English, the interface in each language. `app.json` takes `"naming": "en"` (models pluralized in English whatever the locales: `Contact` → `contacts`; without it the first locale's rule stays, so existing tables never move; `sb new` now writes it) and, per model, `labels` per locale (`title`, `singular`, `fields`, `enum`) that the generated catalogs use instead of the humanized identifier. The schema builder gains `renameColumn(from, to)` in `Schema.table()` (`ALTER TABLE … RENAME COLUMN`), and the schema state follows it: type, default, indexes and other tables' REFERENCES move to the new name.
