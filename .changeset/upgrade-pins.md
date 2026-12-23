---
'@solobrand/cli': patch
---

`sb upgrade` refuses, changing nothing, when `node_modules` does not hold the versions `package.json` pins (a branch checked out without `npm ci`): before, it said «Everything is already at x», bumped `framework` in app.json and skipped the pins and codemods. Run `npm ci` and upgrade again. The storage codemod (0.2.9) now gives `file:line` of each `servePublic` it does not recognize.
