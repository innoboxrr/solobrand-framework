# @solobrand/generator

## 0.1.3

### Patch Changes

- @solobrand/core@0.1.3

## 0.1.2

### Patch Changes

- @solobrand/core@0.1.2

## 0.1.1

### Patch Changes

- app.json: `plural` per model (`Lead` in a Spanish app → `leads`, not `leades`), `on_delete: { "<Parent>": "cascade" }` on a belongs_to key, the field modifier `readonly` (written only by the server: not fillable, not in the rules, the form or the generated payloads; with a `store` action it must be nullable or have a default) and `contact: { name, email, phone }`, sent with the model's CRM events, delivered in the request's `waitUntil`.
- @solobrand/core@0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
