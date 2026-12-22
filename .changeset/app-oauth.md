---
'@solobrand/auth': patch
'@solobrand/mcp': patch
'@solobrand/cli': patch
---

The app's own MCP (door B) can be connected by signing in: OAuth 2.1 with PKCE, dynamic client registration, a consent page that lists the actions each scope opens, one-hour access tokens, rotating refresh tokens and a page to end connections. New apps are born with it mounted, and still off until the owner turns the door on. In an existing app nothing changes until you add `oauth: true` to `appMcp` and mount its routes: copy them from a new app's `app/routes/solobrand.ts` and its `app.json`. `tokens.revokeAll(userId)` and any password change also end a person's OAuth connections.
