---
"@solobrand/generator": patch
---

The generator's `GENERATOR_VERSION` follows its package again (P24-66): 0.1.26 stamped manifests with 0.1.25 because that release ran `changeset version` by hand. `npm run build` now rewrites the constant from `package.json`, and the pre-publish gate refuses a generator whose built constant differs. Nothing to do in an app: `sb upgrade` to the next version stamps the right framework version.
