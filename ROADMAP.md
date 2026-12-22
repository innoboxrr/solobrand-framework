# Roadmap del framework

Lo que viene, con su porqué y de quién depende. Lo hecho va en los CHANGELOG de cada paquete y en
CONTRACT-CHANGES.md.

## 0.2.9 — los buckets se protegen solos (P26-22, tras la fuga del 2026-12-22)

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

**Qué (diseño en revisión de SB·6).**

1. `app.json` → `"storage": { "public": [prefijos] }`; la plantilla nace con la lista vacía.
2. `servePublic` responde 404 a una llave fuera de esa lista; `servePrivate` nuevo para descargas con sesión.
3. `sb verify --strict` falla con `servePublic` sin lista declarada, con el bucket usado directo fuera del
   proveedor, o con `new Response(objeto.body)` de un `storage.get(…)`.
4. La prueba de contrato generada comprueba la lista en tiempo de ejecución.
5. Codemod 0.2.9: escribe la lista vacía en una app que no sirve nada; si sirve, lo dice y no adivina.

**Depende de.** SB·6 (sí al diseño y al SHA). 7.22 (brandai): comprobar al aprovisionar y con un sweep que
ningún bucket de app tenga r2.dev ni dominio público.

## Pendientes anotados

- `ai.search` debería devolver los créditos que cobró.
- `parseLinkedServices` debería dejar pasar `ai_off`.
- Acciones con cuerpo crudo (binario): hoy `PUT /api/legal/documents/:kind/pdf` va exenta.
- Una invitación aceptada por una cuenta sin verificar queda bloqueada para la puerta A.
