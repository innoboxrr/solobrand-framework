---
'@solobrand/mcp': patch
'@solobrand/react': patch
'@solobrand/cli': patch
---

An assistant inside the app: `<Assistant />` (`@solobrand/react`) talks to `appAssistant` (`@solobrand/mcp/assistant`), which uses the app's actions with the session of whoever is signed in. Reads run by themselves; every change is shown first and waits for a click. The owner pays each answer in credits, with the same daily cap per person, and turns it on apart from the MCP. New apps are born with it mounted and off. In an existing app, copy its two routes and `assistantSettingsOperations()` from a new app's `app/routes/solobrand.ts`, their lines in `app.json`, and put `<Assistant client={client} />` in your layout.
