---
'@solobrand/actions': patch
'@solobrand/plugins': patch
'@solobrand/generator': patch
'@solobrand/cli': patch
---

What migrating a real store to actions showed (P6). An action's route may carry named params besides the record's `:id` (`/variants/:variant`), each one an input field the action declares; `screenAction` passes them as input over the body's. `ActionSpec.status` (200 by default, 201 or 202) is what its screen route answers on success, so a route that answered 201 still does. A plugin written for 0.1 (`"framework": "^0.1.13"`) fits an app on 0.2 (`frameworkFits`: the plugin contract of 0.2 is 0.1.71's), and a plugin that declares `actions` must not admit 0.1. `sb verify --plugins` translates the `actions.spec.*` keys.
