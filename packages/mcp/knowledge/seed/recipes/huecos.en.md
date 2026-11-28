---
title: Write business logic in huecos
tags: [huecos, hueco, logic, generated]
---
# Write business logic in huecos

Generated files are regenerated every time; only what is inside a hueco survives.

```ts
// @hueco store.handle
const reservation = await Reservation.create(this.db, this.validated());
await this.events.emit('reservation.created', { id: reservation.id });
return reservation;
// @fin-hueco
```

- Write between the `// @hueco <name>` line and its `// @fin-hueco`. Do not rename, move or delete the markers.
- Code outside huecos is the skeleton: `guard` reports any edit there as `edited_outside_hueco`.
- If the logic you need has no hueco, the shape is wrong: change `app.json` (a field, an action, a policy scope, an event) and regenerate.
- If a hueco disappears after a spec change, its code is kept in `.solobrand/orphans/`; move it by hand.
- Something truly hand-written (a route the generator does not make) goes in its own file marked `// @a-mano`, so `audit` accepts it.
