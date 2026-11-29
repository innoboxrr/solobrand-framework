---
"@solobrand/generator": patch
"@solobrand/db": patch
"@solobrand/http": patch
"@solobrand/platform": patch
"@solobrand/storage": patch
"@solobrand/testing": patch
---

Lo que encontró la primera app real (inmobiliaria), todo aditivo:

- generator: `plural` por modelo (`Lead` → `leads` en una app en español), `on_delete: { Padre: "cascade" }` en una llave de `belongs_to`, el modificador de campo `readonly` (sólo lo escribe el servidor: no es fillable, ni entra en reglas, formularios o pruebas generadas) y `contact: { name, email, phone }`, que los eventos generados mandan al CRM con la entrega en el `waitUntil` de la petición.
- db: `Schema.raw(sql)` dentro de una migración.
- http: `rateLimitMigration` y `slidingRateLimitMigration`, las tablas de los limitadores como migraciones del framework.
- platform: `platformProvider()` ya no tumba el arranque sin `SOLOBRAND_*` (`strict: true` conserva la validación); un cliente por petición; `flushPlatformOutboxOf(app)` para el cron.
- storage: `servePublic(request, storage, key, { cache })` sirve un archivo cacheable en público con las mismas cabeceras seguras que `serveSigned`.
- testing: el schema falso tiene `raw()`.
