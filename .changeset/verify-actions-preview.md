---
'@solobrand/generator': patch
'@solobrand/cli': patch
---

`sb verify` and `sb generate` fail when `app.json` repeats a key (`generator.spec.duplicate_key`): a merge that left two `"actions"` blocks used to keep only the last one without a word. `sb verify` also fails while `.solobrand/orphans/app/actions/` holds the code of an action that is gone from `app.json` (`generator.finding.orphaned_action`). Every `review` or `confirm` action in `app.json` gets the `<id>.preview` hueco: what the person confirming it from the MCP or the assistant sees; left empty it shows `{ action, input }`, as before.
