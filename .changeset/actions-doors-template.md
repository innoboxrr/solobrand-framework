---
'@solobrand/cli': minor
'@solobrand/mcp': minor
'@solobrand/generator': minor
---

`sb new` is born with the two doors to the app's actions (M12): `app/routes/solobrand.ts` mounts the manifest `/.well-known/solobrand.json`, SoloBrand's signed door `POST /api/solobrand/actions` (it answers 503 until SoloBrand sets the app's own `SOLOBRAND_ACTIONS_KEY`) and the app's own MCP at `/mcp`, born off (its switch lives in the app's D1, so a clone is off too). app.json declares them public and exempt from the action lock. `capabilities.mcp` no longer publishes `enabled`: an off door is not announced, SoloBrand reads the switch through the signed channel. The generated `app/actions.generated.ts` imports `formRequestAction` only when the app has CRUD.
