---
"@solobrand/plugins": patch
---

P24-141.1 at runtime: turning plugins on and off respects contracts. `activate` is refused (`plugins.errors.contract_inactive`) when a required (not optional) consumed contract has no active provider in range, and `deactivate` (`plugins.errors.provides_required`) when the plugin is the last active provider an active consumer needs; a contract the app provides always counts. Every activation error names the plugins by their manifest `name` in the request's language (params also carry the ids and `*_es` / `*_en` names; anexo C H-02), and `states()` exposes `consumes` and `provides`.
