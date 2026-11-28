# Cómo se trabaja en este repo (léelo entero antes de tocar nada)

Muchas consolas trabajan aquí a la vez. Estas reglas son las que evitan que se pisen.

## 1. Un frente = una carpeta

Cada consola es dueña de UN frente y toca **sólo sus carpetas**:

| Frente | Carpetas | Ítem |
|---|---|---|
| F1 core | `packages/core/` | P24-56 |
| F1 validation | `packages/validation/` | P24-56 |
| F1 http | `packages/http/` | P24-56 |
| F2 db | `packages/db/` | P24-57 |
| F2 testing | `packages/testing/` | P24-57 |
| F3 auth | `packages/auth/` | P24-58 |
| F4 generator | `packages/generator/` | P24-59 |
| F5 cli + plantilla + golden | `packages/cli/`, `templates/app/`, `golden/` | P24-60 |
| F6 react | `packages/react/` | P24-61 |
| F7 mcp | `packages/mcp/` | P24-62 |
| F7 docs | `docs/` | P24-62 |
| F8 storage / platform | `packages/storage/`, `packages/platform/` | P24-63 |

Los ítems viven en el roadmap de SoloBrand (`innoboxrr/brandai`, `roadmap/P24-apps.md`
§«Fase F»). El contrato es `docs/apps-framework.md` de ese repo.

Si tu frente está partido en sub-frentes (p. ej. F3 auth en sesiones / tokens / cuentas),
el brief de tu consola dice qué archivos de la carpeta son tuyos. **No edites archivos de
otro sub-frente**: si necesitas algo de él, impórtalo por su API pública.

## 2. Los contratos están CONGELADOS

`packages/*/src/contracts.ts` (y los tipos exportados en `index.ts` de `storage`, `platform`,
`testing`, `cli`, `mcp`, `react`) los escribió F0. Implementas contra ellos; no los cambias.
Si de verdad hace falta un cambio, NO lo hagas tú: escríbelo en `CONTRACT-CHANGES.md` (una
sección por propuesta: qué, por qué, quién lo necesita) y sigue con lo demás. Se decide uno
por uno.

Agregar algo NUEVO exportado (una función de ayuda, un tipo interno) sí puedes, dentro de
tu paquete, sin romper lo congelado.

Los `notImplemented('F…')` son los huecos que cada frente reemplaza.

## 3. Git

- Rama `main`. Trabaja en tu rama `fN-<algo>` y abre un PR a `main`, o empuja directo a
  `main` si tu brief lo dice. **Nunca `--force`**, nunca reescribas historia ajena.
- Antes de empujar: `git fetch && git rebase origin/main`, y que `npm run build` y
  `npm test` pasen. Un push rechazado se resuelve con rebase, ahí mismo.
- Commitea **con rutas nombradas** (`git commit -- packages/auth`), nunca `git add -A`.
- `package-lock.json` es compartido: si añades una dependencia, `npm install` desde la raíz
  y commitea el lock en un commit aparte que sólo tenga eso, rebaseando justo antes.

## 4. Calidad, sin excepción

- TypeScript estricto, sin `any` (usa `unknown` y estrecha).
- **Corre en Workers**: nada de `fs`, `path`, `Buffer`, `process` ni dependencias nativas en
  los paquetes de runtime (`core`, `validation`, `http`, `db`, `auth`, `storage`, `platform`).
  WebCrypto (`crypto.subtle`, `crypto.getRandomValues`), `fetch`, `Request`/`Response`.
  `cli`, `mcp` y `generator` corren en Node y sí pueden.
- Cada función pública con su prueba. Cada regla de seguridad con la prueba que la rompería.
- Los textos que lee una persona son claves de traducción (`es` y `en`), nunca frases sueltas.
- Una dependencia nueva sólo si es madura y pequeña, y se dice por qué en el commit.

## 5. Estilo de la API

Semántica de Laravel, en TypeScript idiomático: `FormRequest` con `rules` / `authorize` /
`handle`, proveedores con `register` / `boot`, `Model.query(db).where(...).paginate()`,
migraciones con `Schema.create('tabla', t => { t.id(); t.timestamps(); })`. Lo que la
aplicación escribe debe leerse como Laravel a quien venga de Laravel.
