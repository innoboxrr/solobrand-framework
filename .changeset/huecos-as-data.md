---
"@solobrand/generator": patch
"@solobrand/cli": patch
---

P24-121/122 (framework part): huecos as data. `sb huecos [--json]` prints contract `huecos@1` (every manifest file, its owner, its huecos with lines and body sha256, broken markers, unknown or missing huecos, edited skeletons); `sb edit --from edits.json [--dry-run]` applies `{file, hueco, body}` / `{file, contents}` edits all or nothing, only inside huecos of generated files or whole files the app owns, and refuses with stable codes when an edit is invalid or `guard` finds anything on the result — the build Action's tool. `@solobrand/generator/conformance/huecos.json` publishes conformance vectors of the markers for other readers. The template's `solobrand-deploy.yml` now runs `sb guard` as its own step (`sb verify` never ran it).
