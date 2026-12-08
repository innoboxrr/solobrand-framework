---
"@solobrand/http": patch
"@solobrand/react": patch
"@solobrand/cli": patch
---

P24-139 (framework part): errors of the visitor's browser reach the app's logs. `@solobrand/react` gains `installErrorReporting()` / `reportError()` (window `error` and `unhandledrejection`, each distinct error once, at most 10 per page load, no cookies, never the page's query); `@solobrand/http` gains `clientErrorsProvider()` with `POST /api/client-errors`, which logs `client.error` (query strings stripped from every URL, sizes cut, limited per address and in total, always 204) and, when the app has the secret `SENTRY_DSN`, forwards the report to Sentry inside `waitUntil`. `sb new` wires both; codemod 0.1.29 adds them to `bootstrap/app.ts` and `web/src/main.tsx` of an older app (and the plugins' tasks to `src/worker.ts`).
