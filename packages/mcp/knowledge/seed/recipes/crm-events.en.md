---
title: Emit CRM events
tags: [events, crm, platform]
---
# Emit CRM events

Declare them per action in `app.json`; the generator emits them after the action succeeds:

```json
"Reservation": { "fields": { "name": "string" }, "events": { "store": "reservation.created", "destroy": "reservation.cancelled" } }
```

Regenerate. The event reaches SoloBrand's CRM through `@solobrand/platform`. Extra payload goes in the action's hueco; never send secrets or passwords in a payload.
