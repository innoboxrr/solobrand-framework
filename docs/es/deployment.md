---
title: Desplegar en SoloBrand
outline: deep
---

# Desplegar en SoloBrand

`sb build` arma y revisa el paquete; SoloBrand lo despliega (push a main o desde el Estudio).
SoloBrand crea (la primera vez) la D1 y el R2 de la app, los enlaza con los mismos
nombres que usas en local (`DB` y `FILES`), aplica las migraciones pendientes y publica el
Worker con sus archivos estáticos.

## Qué es un despliegue

Un despliegue es un **paquete inmutable** que `sb build` escribe en `.solobrand/build/`:

| Ruta | Qué |
|---|---|
| `bundle.json` | La descripción del paquete (el tipo `DeployBundle`) |
| `build-info.json` | `{ fingerprint, builtAt }`: el hash de las fuentes, para detectar un paquete viejo |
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

Los archivos construidos (desde 0.2.19): el build manda `/assets/*` al Worker y deja fuera, uno por uno, los que esta versión sí
tiene (`!/assets/index-abc.js`), así que servirlos no cuesta una invocación. Tu `!/assets/*` se quita. El build escribe hasta 90 reglas (Cloudflare admite 100): con más
archivos, los de la página y los más grandes van directo y el resto pasa por el Worker, con las mismas cabeceras. Con `!/assets/*`,
un archivo que esta versión no tiene sale como `index.html` con 200, y la página que lo pidió se queda en blanco: pasa mientras
se publica una versión, o en una pestaña abierta desde
antes. Ahora el kernel responde 404 sin caché. Además, toda página empieza con `/assets/sb-recover.js`, que el build agrega: si
un archivo de la página falla, la vuelve a cargar, hasta cinco veces en un minuto; después lo dice y da un botón. Si algo falla
con la app ya en pantalla, no la toca. Si tu `src/worker.ts` contesta páginas antes que el kernel, deja fuera `/assets/`.

`sb build` borra `.solobrand/build/` antes de empezar, así que un build fallido nunca deja un
paquete desplegable. También aplica los límites de Cloudflare antes de escribir nada: como
máximo 100 000 archivos estáticos, 25 MiB por archivo y 64 MiB de código.

::: info La entrada del Worker
`sb build` usa `--entry <file>` si se lo das; si no, `"solobrand": { "main": … }` de
`package.json`; si no, el primero que exista de `src/worker.ts`, `app/worker.ts`, `worker.ts`
y `src/index.ts`.
:::

## Quién despliega: SoloBrand

Desde 0.1.49 `sb deploy` no sube nada. SoloBrand despliega la app, de una de dos formas:

- **Push a main.** El flujo de la app (`solobrand-build.yml`, que pone SoloBrand) compila, prueba y reporta la corrida. Antes de desplegar, SoloBrand comprueba la corrida con GitHub, revisa que el push no toque archivos protegidos y corre `sb verify --strict` y `sb guard --strict` con su propia CLI fijada. Sólo despliega si todo pasa.
- **Desde el Estudio.** Alguien despliega desde la página de la app en SoloBrand.

`sb deploy` dice esto y sale con 1, para que un script que todavía lo llame nunca lea como éxito un despliegue que no ocurrió. `sb build` sigue armando y revisando el paquete en tu máquina.

El repositorio de la app no guarda ningún token de despliegue. La base, el bucket, las variables y los crons salen de la configuración de la app en SoloBrand, nunca de `wrangler.jsonc`.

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

Toda la configuración se valida al arrancar: si `APP_URL` no es `https` en producción, la app
no arranca y el error nombra la ruta `app.url`. Ver [Configuración](./configuration).

## Revertir <Badge type="warning" text="en construcción" />

SoloBrand muestra la versión que crea en cada despliegue. Volver a una versión anterior se hará
desde SoloBrand; esa operación todavía no está disponible. Mientras tanto, revertir es
desplegar de nuevo el código anterior: revierte el commit en main (o despliega desde el Estudio).

::: warning Las migraciones no se revierten solas
Desplegar un commit anterior no deshace las migraciones que ya se aplicaron. Escribe
migraciones que el código anterior tolere (añadir columnas, no renombrarlas ni borrarlas en el
mismo despliegue). Ver [Trampas conocidas](./pitfalls).
:::
