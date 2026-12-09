---
title: Desplegar en SoloBrand
outline: deep
---

# Desplegar en SoloBrand

Desplegar una app de SoloBrand son dos comandos: `sb build` arma el paquete y `sb deploy` lo
sube. SoloBrand crea (la primera vez) la D1 y el R2 de la app, los enlaza con los mismos
nombres que usas en local (`DB` y `FILES`), aplica las migraciones pendientes y publica el
Worker con sus archivos estáticos.

## Qué es un despliegue

Un despliegue es un **paquete inmutable** que `sb build` escribe en `.solobrand/build/`:

| Ruta | Qué |
|---|---|
| `bundle.json` | La descripción del paquete (el tipo `DeployBundle`) |
| `build-info.json` | `{ fingerprint, builtAt }`: el hash de las fuentes, para que `sb deploy` detecte un paquete viejo |
| `modules/*` | El Worker: módulos ES minificados (el principal es `index.js`), con *code splitting* |
| `assets/*` | El frontend de `web/`, construido con Vite |

`bundle.json` tiene esta forma (es un contrato congelado de `@solobrand/cli`):

```ts
interface DeployBundle {
  readonly framework: string;   // '@solobrand/core@<versión instalada>'
  readonly app: string;         // `app` de app.json
  readonly main: string;        // 'index.js'
  readonly modules: readonly { name: string; path: string; type: 'esm' | 'wasm' | 'text' | 'data' }[];
  readonly assets: { dir: string; manifest: Record<string, { hash: string; size: number }> } | null;
  readonly migrations: readonly { name: string; sql: readonly string[] }[];
  readonly assetsConfig?: {
    not_found_handling?: 'single-page-application' | '404-page' | 'none';
    run_worker_first?: readonly string[];
  };
}
```

El paquete lleva **todas** las migraciones ya convertidas a SQL (las de auth primero, en orden
de nombre). SoloBrand aplica sólo las que su registro `_migrations` todavía no tiene.

```bash
npm run build      # sb build
```

`assetsConfig.run_worker_first` sale de `assets.run_worker_first` del `wrangler.jsonc` de la app
(lo mismo que sirve `sb dev`). Puede agregar rutas (`/sitemap.xml`, `/robots.txt`) a
`['/api/*', '/auth/*', '!/auth/reset-password', '!/auth/verify-email']` o ampliarlas (`/*` cubre
`/api/*` y `/auth/*`), pero no dejar ninguna sin cubrir ni quitar las dos exclusiones: el build se
detiene y dice cuál falta. Una ruta que otra ya cubre se quita del paquete, porque wrangler 4.169+
rechaza las redundantes (`["/*", "/api/*"]`). Sin esa clave, el paquete lleva esa lista.

`sb build` borra `.solobrand/build/` antes de empezar, así que un build fallido nunca deja un
paquete desplegable. También aplica los límites de Cloudflare antes de escribir nada: como
máximo 100 000 archivos estáticos, 25 MiB por archivo y 64 MiB de código.

::: info La entrada del Worker
`sb build` usa `--entry <file>` si se lo das; si no, `"solobrand": { "main": … }` de
`package.json`; si no, el primero que exista de `src/worker.ts`, `app/worker.ts`, `worker.ts`
y `src/index.ts`.
:::

## `sb deploy`

```bash
npm run deploy     # sb deploy
```

`sb deploy` sube `.solobrand/build/` a SoloBrand:

```http
POST ${SOLOBRAND_API_URL}/api/v1/apps/{app}/bundles
Authorization: Bearer ${SOLOBRAND_DEPLOY_TOKEN}
Content-Type: multipart/form-data
```

Al terminar imprime la versión publicada y su URL. Antes de enviar un solo byte se niega si:

- falta el token o la URL (o está uno sin el otro);
- la URL no es `https:` (sólo `localhost`, `127.0.0.1` y `[::1]` pueden ir por `http:`) o
  lleva credenciales;
- no hay build, o el build es **viejo** (cambiaste las fuentes después de `sb build`);
- `bundle.json` no tiene la forma de `DeployBundle`, o alguna ruta sale de la carpeta del
  build, pasa por un enlace simbólico o un archivo ya no coincide con su hash.

`sb deploy` no sigue redirecciones (el token nunca se reenvía a otro sitio) y borra el token de
cualquier error que imprime.

### Sólo validar

Con `--dry-run`, o sin `SOLOBRAND_API_URL` ni `SOLOBRAND_DEPLOY_TOKEN`, `sb deploy` hace todas
las comprobaciones y no envía nada:

```bash
npx sb build && npx sb deploy --dry-run
```

::: warning El desplegador de SoloBrand
El receptor del lado de SoloBrand (`AppDeployer`) todavía no está en producción. Hasta que lo
esté, `sb deploy` sin credenciales sólo valida el paquete.
:::

### Desde GitHub Actions

El framework trae una plantilla de flujo de trabajo (`templates/github-actions/solobrand-deploy.yml`).
Cópiala a `.github/workflows/solobrand-deploy.yml` en el repositorio de tu app y configura:

| Tipo | Nombre | Valor |
|---|---|---|
| Secreto | `SOLOBRAND_DEPLOY_TOKEN` | El token de despliegue de la app (SoloBrand → app → Deploy) |
| Variable | `SOLOBRAND_API_URL` | p. ej. `https://solobrand.app` (sólo https) |

En cada pull request corre `sb verify`, `sb test` y `sb build`; en cada push a `main` además
despliega. Todas las acciones están fijadas a un SHA, las dependencias se instalan con
`npm ci --ignore-scripts` y el token sólo existe en el paso de despliegue.

```yaml
      - name: Deploy to SoloBrand
        if: github.event_name != 'pull_request' && github.ref == 'refs/heads/main'
        env:
          SOLOBRAND_API_URL: ${{ vars.SOLOBRAND_API_URL }}
          SOLOBRAND_DEPLOY_TOKEN: ${{ secrets.SOLOBRAND_DEPLOY_TOKEN }}
        run: npx sb deploy | tee -a "$GITHUB_STEP_SUMMARY"
```

## Entornos y secretos

En local, las variables están en `wrangler.jsonc` (`vars`) y los secretos en `.dev.vars`.
En SoloBrand, ambos se configuran en los ajustes de la app; **nunca** van en el paquete.

| Nombre | Tipo | Para qué |
|---|---|---|
| `APP_URL` | Variable | El origen de la app; los enlaces de los correos apuntan aquí. `https://` salvo en localhost |
| `APP_LOCALE` | Variable | `es` o `en` |
| `APP_DEBUG` | Variable | `true` sólo en local |
| `CORS_ORIGINS` | Variable | Orígenes exactos separados por comas, si otro sitio llama a tu API |
| `APP_KEY` | Secreto | 32 bytes aleatorios en base64url; firma las URLs de archivos. La regla (largo, alfabeto, 16 caracteres distintos y palabras prohibidas) vive en `@solobrand/core` y se publica como dato en `@solobrand/core/app-key-rules.json` (contrato `app-key-rules@1`, con vectores): quien genere una clave, también SoloBrand, vuelve a sortear hasta que `isStrongAppKey` la acepte (P24-172) |
| `SOLOBRAND_APP_TOKEN` | Secreto | El token con que la app pide servicios a SoloBrand ([Servicios](./services)) |
| `SOLOBRAND_EVENTS_KEY` | Secreto | Si usas `platformProvider()`: la clave que firma los eventos del CRM (16 o más caracteres) |
| `SOLOBRAND_EVENTS_URL` | Variable | Si usas `platformProvider()`: a dónde se envían los eventos (https) ([Eventos y el CRM](./events-crm)) |
| `SOLOBRAND_SERVICES_URL` | Variable | Si usas `platformProvider()`: la base de la capa de servicios (https) |
| `SENTRY_DSN` | Secreto | Opcional: el DSN del Sentry de la agencia. Con él, los errores del navegador (`client.error`) también llegan a Sentry ([Errores del navegador](./frontend#errores-del-navegador)) |

`SOLOBRAND_DEPLOY_TOKEN` y `SOLOBRAND_API_URL` **no** son secretos de la app: los usa `sb deploy`
en tu máquina o en CI.

Toda la configuración se valida al arrancar: si `APP_URL` no es `https` en producción, la app
no arranca y el error nombra la ruta `app.url`. Ver [Configuración](./configuration).

## Revertir <Badge type="warning" text="en construcción" />

Cada `sb deploy` crea una versión nueva y la imprime. Volver a una versión anterior se hará
desde SoloBrand; esa operación todavía no está disponible. Mientras tanto, revertir es
desplegar de nuevo el commit anterior:

```bash
git checkout <commit-bueno>
npx sb build && npx sb deploy
```

::: warning Las migraciones no se revierten solas
Desplegar un commit anterior no deshace las migraciones que ya se aplicaron. Escribe
migraciones que el código anterior tolere (añadir columnas, no renombrarlas ni borrarlas en el
mismo despliegue). Ver [Trampas conocidas](./pitfalls).
:::
