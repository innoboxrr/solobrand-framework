---
title: Escribir la lógica de negocio en huecos
tags: [huecos, hueco, logica, generado]
---
# Escribir la lógica de negocio en huecos

Los archivos generados se regeneran siempre; sólo sobrevive lo que está dentro de un hueco.

```ts
// @hueco store.handle
const booking = await Booking.create(this.db, this.validated());
await this.events.emit('booking.created', { id: booking.id });
return booking;
// @fin-hueco
```

- Escribe entre la línea `// @hueco <nombre>` y su `// @fin-hueco`. No renombres, muevas ni borres los marcadores.
- Lo de fuera de los huecos es el esqueleto: `guard` reporta cualquier edición ahí como `edited_outside_hueco`.
- Si la lógica que necesitas no tiene hueco, la forma está mal: cambia `app.json` (un campo, una acción, un scope de política, un evento) y regenera.
- Si un hueco desaparece tras cambiar la spec, su código queda en `.solobrand/orphans/`; muévelo a mano.
- Algo de verdad a mano (una ruta que el generador no hace) va en su propio archivo marcado `// @a-mano`, para que `audit` lo acepte.
