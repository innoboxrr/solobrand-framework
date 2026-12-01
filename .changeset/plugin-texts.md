---
"@solobrand/core": patch
"@solobrand/plugins": patch
"@solobrand/generator": patch
---

A plugin's `lang/es.json` and `lang/en.json` are composed by `sb generate` (Worker: `plugins.messages`, registered by `pluginsProvider`; browser: `messages` on each `webPlugins` entry). Keys must start with the plugin's module and exist in both languages. A text the app already has in its own `lang/` wins. `Translator.has(locale, key)` is new (optional in the contract). Apps that listed plugin texts by hand can drop that wiring after `sb generate`.
