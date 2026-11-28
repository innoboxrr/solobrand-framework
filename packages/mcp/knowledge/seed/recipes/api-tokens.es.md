---
title: Tokens de API con scopes
tags: [auth, api, tokens, scopes]
---
# Tokens de API con scopes

1. En `app.json`: `"auth": { "api_tokens": { "scopes": ["reservas:leer", "reservas:escribir"] } }`.
2. Opcional, liga una acción a un scope: `"policy": { "owner": "user_id", "scopes": { "index": "reservas:leer", "store": "reservas:escribir" } }`.
3. `generate` con `write: true`. Las rutas y pantallas de tokens vienen con `@solobrand/auth` y el kit React.
4. El cliente manda `Authorization: Bearer <token>`. Un token sin el scope recibe 403; una fila que no es del dueño es 404.
5. Los tokens se muestran una vez y se guardan hasheados. Nunca los registres en logs ni los pongas en app.json.
