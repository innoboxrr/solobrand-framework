---
'@solobrand/cli': patch
---

`replayUpgrade({ files, from, to })`: what `sb upgrade` turns an app into, from its files alone, with no network or install: the `@solobrand/*` pins at `to` (local packages left alone), the codemods of the jump (those the ledger already lists skipped), app.json's `framework` and `sb generate` by this cli. It returns every changed, created or removed file but the ledger, and the ledger steps it added; it replays a jump to this cli's own version only, and the same files give the same result. SoloBrand's push guard runs it on an app's last trusted commit and accepts the protected files of an upgrade only when they match byte for byte.
