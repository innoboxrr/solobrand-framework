---
"@solobrand/cli": patch
---

`sb deploy` uploads nothing: it posted to `/api/v1/apps/{app}/bundles`, which SoloBrand does not have. SoloBrand deploys an app itself, from a push to main (once its checks pass) or from the Studio, so the command says so and exits 1 (a script that still calls it never reads a deploy as a success). The upload code, `templates/github-actions/solobrand-deploy.yml` and the template's `deploy` script are gone; `sb build`, `verifyBuild` and `parseBundle` stay. Docs en/es.
