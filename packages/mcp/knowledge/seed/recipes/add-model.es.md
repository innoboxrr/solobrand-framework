---
title: Agregar un modelo (o un campo)
tags: [modelo, campo, app.json, generate, migracion]
---
# Agregar un modelo (o un campo)

Los modelos se declaran en `app.json`, nunca se escriben a mano.

1. Lee el contrato: herramienta `spec_schema`.
2. Edita `app.json`. Los modelos van en PascalCase singular; los campos con la sintaxis de reglas:
   ```json
   "models": {
     "Booking": {
       "fields": { "name": "string|max:120", "party_size": "integer|min:1", "total": "money", "status": "enum:pending,confirmed", "date": "datetime" },
       "belongs_to": ["User"],
       "actions": ["index", "show", "store", "update", "destroy"],
       "policy": { "owner": "user_id" }
     }
   }
   ```
3. `spec_validate` hasta que salga limpio.
4. `generate` (simulación) para ver qué cambia, luego `generate` con `write: true`.
   Escribe el modelo, la migración, los FormRequest, la política, las rutas, las pruebas y el módulo React.
5. Pon la lógica de negocio en los huecos de los archivos generados (receta `huecos`).
6. `verify`, `guard`, `audit` y luego `sb test`.

Un campo nuevo es igual: agrégalo a `fields` y regenera. El generador escribe una migración nueva; nunca edites una ya aplicada.
