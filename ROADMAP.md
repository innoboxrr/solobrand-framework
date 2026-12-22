# Roadmap del framework

Lo que viene, con su porqué y de quién depende. Lo hecho va en los CHANGELOG de cada paquete y en
CONTRACT-CHANGES.md.

## Hecho en 0.2.9 — los buckets se protegen solos (P26-22, tras la fuga del 2026-12-22)

**Por qué.** Cada app tiene su bucket R2 (`FILES`) y su D1. Lo que el bucket guarda no siempre es público
(sb-app-1 guarda expedientes de tratos en `dossiers/`), y hoy nada en el framework impide que una ruta
sirva una llave cualquiera o que el código use el bucket directo.

**Medición (main del 2026-12-22).**

| App | Sirve en público (`servePublic`) | Privado |
|---|---|---|
| plantilla `sb new` | nada | nada |
| sb-app-9 | `site/`, `variants/media/` (mediateca), `legal/` (PDF legales) | nada |
| sb-app-1 = sb-app-7 | `site/`, `variants/`, `listings/` (fotos publicadas), `social-images/`, `legal/` | `dossiers/` por `GET /api/documents/:id/file`, con sesión |

La salida pública del bucket (r2.dev o un dominio propio) es una opción del bucket en Cloudflare, no del
repositorio: el framework no la ve.

**Qué (publicado en 0.2.9; las apps 1, 7 y 9 tienen su rama).**

1. `app.json` → `"storage": { "public": [prefijos] }`; la plantilla nace con la lista vacía.
2. `servePublic` responde 404 a una llave fuera de esa lista; `servePrivate` nuevo para descargas con sesión.
3. `sb verify --strict` falla con `servePublic` sin lista declarada, con el bucket usado directo fuera del
   proveedor, o con `new Response(objeto.body)` de un `storage.get(…)`.
4. La prueba de contrato generada comprueba la lista en tiempo de ejecución.
5. Codemod 0.2.9: escribe la lista vacía en una app que no sirve nada; si sirve, lo dice y no adivina.

**Depende de.** SB·6 (sí al diseño y al SHA). 7.22 (brandai): comprobar al aprovisionar y con un sweep que
ningún bucket de app tenga r2.dev ni dominio público.

## 0.2.10 — el replay de `sb upgrade` para la frontera

La frontera de SoloBrand acepta los archivos protegidos de un salto de versión sólo si coinciden con
`replayUpgrade` (CLI del banco) sobre la base de confianza. Depende de 7.22 (la frontera y el banco en la
versión de destino) y de SB·6.

## Pendientes anotados

- Un campo `json` de `output` se vuelve `required` y rechaza `[]`: hoy hay que declararlo `json|nullable`.
- sb-app-1/7: las fotos de borradores viven en `listings/`, prefijo público; moverlas a `listings-draft/`.

- `sb upgrade` lee la versión instalada de `node_modules`, no de `package.json`: con `node_modules` por delante
  (p. ej. al cambiar de rama sin `npm ci`) dice «Everything is already at x», sube `framework` en app.json y no
  fija versiones ni corre codemods. Debería comparar contra los pines de `package.json` o negarse si no cuadran.
- Codemod de storage: el aviso de archivo no reconocido debería dar archivo:línea de cada `servePublic` (SB·6).
- sb-app-1/7, al subir a la versión con `purpose`: ponerlo en el enlace «mi-cuenta/acceso»
  (app/realestate/http/buyers.ts:146) y en las invitaciones (app/http/handlers/team/invitations.ts:76); los avisos de
  comments.ts y referrals.ts van sin él (P26-22-F2).
- `ai.search` debería devolver los créditos que cobró.
- `parseLinkedServices` debería dejar pasar `ai_off`.
- Acciones con cuerpo crudo (binario): hoy `PUT /api/legal/documents/:kind/pdf` va exenta.
- Una invitación aceptada por una cuenta sin verificar queda bloqueada para la puerta A.
