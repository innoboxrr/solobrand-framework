---
"@solobrand/cli": patch
---

Codemod 0.1.52 (P24-180): an app made by an older `sb new` gets `"public": { "routes": ["GET /api/health"] }` in app.json, so its template health route passes `sb verify --strict` (SoloBrand's push check). Only when app/routes/api.ts still has the template's route and app.json has no `public` yet; otherwise it says what to add by hand.
