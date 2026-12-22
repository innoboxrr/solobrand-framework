---
'@solobrand/cli': patch
---

A new app comes with `.github/workflows/clean-merged-branches.yml`, and `sb upgrade` (codemod 0.2.15) adds it to an existing one. On every push to main, every night and by hand, it deletes the `claude/*` branches that have no commit main lacks and whose last commit is over a day old, with the repository's own `GITHUB_TOKEN` (`contents: write`) and no third-party action. It never touches main nor any other branch. A workflow of that name the app already changed is left alone.
