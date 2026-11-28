---
title: Add a model (or a field)
tags: [model, field, app.json, generate, migration]
---
# Add a model (or a field)

Models are declared in `app.json`, never hand-written.

1. Read the contract: tool `spec_schema`.
2. Edit `app.json`. Model names are PascalCase singular; fields use the rule syntax:
   ```json
   "models": {
     "Reservation": {
       "fields": { "name": "string|max:120", "guests": "integer|min:1", "total": "money", "status": "enum:pending,confirmed", "date": "datetime" },
       "belongs_to": ["User"],
       "actions": ["index", "show", "store", "update", "destroy"],
       "policy": { "owner": "user_id" }
     }
   }
   ```
3. `spec_validate` until it is clean.
4. `generate` (dry run) to see what changes, then `generate` with `write: true`.
   This writes the model, the migration, the FormRequests, the policy, the routes, the tests and the React module.
5. Put the business logic in the huecos of the generated files (see recipe `huecos`).
6. `verify`, `guard`, `audit`, then `sb test`.

A new field is the same: add it to `fields`, regenerate. The generator writes a new migration; never edit an applied one.
