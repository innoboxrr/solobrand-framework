---
title: Huecos y archivos generados
tags: [huecos, generate, guard]
---
# Trampas: huecos y archivos generados

- **Editar fuera de un hueco.** Se sobrescribe en el siguiente `generate` y `guard` falla. Mueve el código a un hueco o cambia app.json.
- **Borrar o renombrar un marcador.** El código del hueco queda huérfano. Deja intactos `// @hueco nombre` / `// @fin-hueco`.
- **Escribir a mano un modelo, migración, request o política.** `audit` lo marca. Decláralo en app.json y regenera.
- **Editar `.solobrand/manifest.json`.** Guarda los hashes en que confía `guard`; sólo lo escribe el generador.
- **Olvidar regenerar tras cambiar app.json.** `verify` reporta `stale`.
