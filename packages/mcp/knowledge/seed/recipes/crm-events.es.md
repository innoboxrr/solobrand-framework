---
title: Emitir eventos al CRM
tags: [eventos, crm, platform]
---
# Emitir eventos al CRM

Decláralos por acción en `app.json`; el generador los emite cuando la acción sale bien:

```json
"Reserva": { "fields": { "nombre": "string" }, "events": { "store": "reserva.creada", "destroy": "reserva.cancelada" } }
```

Regenera. El evento llega al CRM de SoloBrand por `@solobrand/platform`. El payload extra va en el hueco de la acción; nunca mandes secretos ni contraseñas en un payload.
