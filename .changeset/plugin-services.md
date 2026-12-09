---
"@solobrand/plugins": patch
"@solobrand/platform": patch
"@solobrand/cli": patch
---

P24-113 (framework part): a plugin's SoloBrand services. `@solobrand/plugins/services` exports `pluginServices(container, id)`, which calls only the services the plugin declares in `plugin.json` `services` and only while it is active (else `plugins.errors.service_undeclared` / `service_inactive`, without reaching SoloBrand), tagging each call `X-SoloBrand-Caller: plugin:<id>` through the platform client's new `caller` option so SoloBrand can attribute the spend. `sb verify --plugins` gains the `services` rule: no `platformToken` / `createPlatformClient` in a plugin, and every literal service it calls is declared. App-side enforcement only: the spending boundary stays SoloBrand's token and CreditService.
