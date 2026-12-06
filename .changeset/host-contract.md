---
'@solobrand/plugins': patch
'@solobrand/generator': patch
'@solobrand/cli': patch
---

A plugin is agnostic to the app (P24-141): the **host contract 1.x**. `@solobrand/plugins` exports
`HOST_VERSION`, `HOST_PARTS` (team, http, i18n, api, plugins, media, site) and the signatures
(`HostTeam`, `HostHttp`, …), and implements the `http` part (`bodyOf`, `dbOf`, `nowIso`, `idParam`,
`invalid`, `fieldError`, `parseJson`). A plugin imports `@solobrand/host/<module>` and declares the
parts it uses in `plugin.json` (`"host": { "team": "^1" }`); `"targets": { "*": "*" }` serves any app.
The app provides the host in `host/` (`"@solobrand/host": "file:./host"`, its `host/package.json`
says which parts); `sb generate` and the boot refuse a plugin that needs a part the app lacks.

`sb new` apps come with `@solobrand/plugins`, the composition wired (Worker, migrations, panel
routes and menu) and a host with team, http, i18n, api and plugins (managers: `APP_MANAGERS`).
`sb generate --plugins` works on a new app with no model yet. New: `sb verify --plugins` (manifest,
lang, imports, host, contracts, events, theme tokens, es/en texts).

Existing apps: nothing changes until they add `host/` (see docs/en/plugins.md, «The host contract»).
