---
"@solobrand/generator": patch
"@solobrand/cli": patch
---

`sb generate --plugins` (`composeAppPlugins`): writes only the plugin composition and its manifest entries after a plugin folder is copied in or taken out, with the same plugin checks as `sb generate`; every other generated file is left as it is.
