---
"@solobrand/plugins": patch
"@solobrand/generator": patch
"@solobrand/cli": patch
---

P24-129 (framework part): host `team` 1.1 adds `requirePermission(ctx, permission)` (401 without a session, 403 when the member's role lacks it) and `can(ctx, permission)`, so a plugin guards its routes with the `permissions` its manifest declares and the app maps roles to permissions. Host parts can now add names in a later minor (`HostModule.since`): an app that declares `team` 1.1.0 must export them, one on 1.0.0 does not change, and a plugin asking `team ^1.1` does not install in it. `HOST_VERSION` is 1.2.0; `hostModuleExports` and the `HostTeam11` type are exported. `sb new`'s template declares `team` 1.1.0 (managers hold every permission; anyone else when the gate allows that name).
