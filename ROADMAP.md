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

- sb-app-1/7, al subir a la versión con `purpose`: ponerlo en el enlace «mi-cuenta/acceso»
  (app/realestate/http/buyers.ts:146) y en las invitaciones (app/http/handlers/team/invitations.ts:76); los avisos de
  comments.ts y referrals.ts van sin él (P26-22-F2).
- `ai.search` debería devolver los créditos que cobró.
- `parseLinkedServices` debería dejar pasar `ai_off`.
- Acciones con cuerpo crudo (binario): hoy `PUT /api/legal/documents/:kind/pdf` va exenta.
- Una invitación aceptada por una cuenta sin verificar queda bloqueada para la puerta A.
- OAuth de la app con VS Code (0.2.18): probado con el escritorio 1.151.1 hasta leer las herramientas. Falta, con una sesión
  de Copilot: su vía nueva («agent host») y correr una herramienta desde el chat.

## Relevo: 0.2.18 lista, sin publicar (2026-12-23)

- **Qué es:** VS Code de escritorio se conecta al OAuth de la app. Nada más.
- **Commit exacto que va a main:** `75e23824cdba57fa7d674db6977c874cab5a0681` (rama `claude/p26-22-f2-vscode`). Tiene el sí
  de SB·6 a ese SHA y la CI en verde. No es la punta de esta rama de relevo, que sólo añade esta nota.
- **Qué falta:** el permiso del dueño. El control automático de la sesión 7.32 negó el empuje a main; no se rodeó.
- **Pasos, cuando lo dé:**
  1. Comprobar que main sigue en `35cf7013`; si se movió, integrar, CI y otra vez el sí de SB·6.
  2. `git push origin 75e23824cdba57fa7d674db6977c874cab5a0681:refs/heads/main` (avance directo, nunca `--force`).
  3. Actions → release → Run workflow en main, escribiendo `publish`. Comprobar `npm view @solobrand/auth version` = 0.2.18.
  4. Banco 0.2.18 (7.22, o quien lo haga; sí de SB·6 y a 7.z).
  5. Con el banco en producción, subir sb-app-1 y sb-app-7. sb-app-9, sólo cuando lo acuerde A.z de P24.
