---
"@solobrand/actions": patch
---

Conectar un asistente («Allow») y `tools/list` ya no preguntan a la base por cada acción y cada alcance: en una tienda con 20 módulos la página de permisos hacía unas 1 390 lecturas seguidas y tardaba muchos segundos. Ahora se pregunta una vez por módulo. No hay nada que cambiar en la app. / Connecting an assistant (“Allow”) and `tools/list` no longer ask the database once per action and scope: in a store with 20 modules the consent page made about 1,390 reads one after another and took many seconds. Each module is now asked about once. Nothing to change in the app.
