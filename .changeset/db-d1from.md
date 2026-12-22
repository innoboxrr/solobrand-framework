---
'@solobrand/db': patch
---

`d1From(env, binding)`: the D1 the environment holds under that binding, or null for anything else (an R2 bucket never comes out of it). The template's DatabaseServiceProvider reads its database through it instead of `app.env[binding]`, which `sb verify --strict` now refuses (an environment read by a name it cannot tell from the bucket's); `sb upgrade` changes it in an app of the template's shape.
