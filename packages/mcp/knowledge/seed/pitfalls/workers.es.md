---
title: Runtime de Workers y D1
tags: [workers, d1, runtime, node]
---
# Trampas: runtime de Workers y D1

- **APIs de Node en el código de la app.** En Workers no hay `fs`, `path`, `Buffer` ni `process`; usa WebCrypto, `fetch`, `Request`/`Response`.
- **Dependencias nativas.** No corren en Workers.
- **SQL a mano concatenando strings.** Usa el query builder o parámetros enlazados.
- **Editar una migración ya aplicada.** Agrega una nueva; D1 guarda la historia.
- **Secretos en app.json o en la config de wrangler.** Los secretos van al almacén de secretos de SoloBrand.
