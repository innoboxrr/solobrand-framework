---
title: Scoped API tokens
tags: [auth, api, tokens, scopes]
---
# Scoped API tokens

1. In `app.json`: `"auth": { "api_tokens": { "scopes": ["reservations:read", "reservations:write"] } }`.
2. Optionally tie an action to a scope: `"policy": { "owner": "user_id", "scopes": { "index": "reservations:read", "store": "reservations:write" } }`.
3. `generate` with `write: true`. Token routes and screens come with `@solobrand/auth` and the React kit.
4. Clients send `Authorization: Bearer <token>`. A token without the scope gets 403; a row that is not the owner's is 404.
5. Tokens are shown once and stored hashed. Never log them, never put them in app.json.
