---
title: CLI (sb)
outline: deep
---

# CLI (`sb`)

`sb` es la línea de comandos de SoloBrand, el equivalente de `artisan`: crea apps, genera
código desde `app.json`, revisa que nadie editó fuera de un hueco, corre las migraciones y las
pruebas, empaqueta y despliega. Vive en `@solobrand/cli`.

::: warning Estado
Hoy están hechos y probados **`sb build`** y **`sb deploy`**. El resto de los comandos de esta
página están definidos en el contrato de la CLI y se marcan
<Badge type="warning" text="en construcción" />; su comportamiento aquí es el acordado, y los
detalles (opciones exactas, salida) pueden cambiar cuando aterricen.
:::

## Instalación

Una app creada con `sb new` ya trae `@solobrand/cli` como dependencia de desarrollo, así que
dentro de la app lo usas con `npx`:

```bash
npx sb --help
```

Para crear una app nueva no necesitas instalar nada:

```bash
npx @solobrand/cli new mi-app
```

Los scripts de `package.json` de la plantilla ya llaman a `sb`:

| Script | Corre |
|---|---|
| `npm run dev` | `sb dev` |
| `npm test` | `sb test` |
| `npm run build` | `sb build` |
| `npm run deploy` | `sb deploy` |
| `npm run generate` | `sb generate` |
| `npm run migrate` | `sb migrate` |
| `npm run verify` | `sb verify && sb guard` |

### Códigos de salida

Todos los comandos terminan con el mismo convenio, para que los uses en CI:

| Código | Significa |
|---|---|
| `0` | Todo bien. |
| `1` | Hallazgos o fallo (una revisión encontró algo, un build falló). |
| `2` | Mal uso (argumentos u opciones inválidos). |

Los mensajes que imprime son claves de traducción con versión en `es` y en `en`.

## Todos los comandos

### `sb new` <Badge type="warning" text="en construcción" /> {#sb-new}

```bash
npx @solobrand/cli new <nombre>
```

Crea una app que funciona desde la plantilla: un Worker, su frontend con Vite y React, una D1,
un bucket R2 y la **autenticación incluida**. La app recién creada pasa sus propias pruebas.
Ver [Instalación](./installation) y [Estructura de una app](./structure).

### `sb make:*` <Badge type="warning" text="en construcción" /> {#sb-make}

```bash
npx sb make:model <Nombre>
npx sb make:request <Nombre>
npx sb make:policy <Nombre>
npx sb make:migration <Nombre>
npx sb make:provider <Nombre>
npx sb make:middleware <Nombre>
npx sb make:test <Nombre>
```

Crea un archivo tuyo (no generado) con su esqueleto, como `php artisan make:*`. Lo que
describe tu dominio (modelos, campos, acciones, políticas) va mejor en `app.json` + `sb generate`;
`make:*` es para lo que escribes a mano. Una ruta, FormRequest o política escrita a mano lleva
`// @a-mano` en su primera línea para que [`sb audit`](#sb-audit) no la reporte.

### `sb generate` <Badge type="warning" text="en construcción" /> {#sb-generate}

```bash
npx sb generate
npx sb import      # alias
```

`app.json` → código: migraciones, modelos, FormRequests, políticas, rutas, factories y pruebas,
conservando tus huecos. Ver [El generador y app.json](./generator). El motor
(`generate()` de `@solobrand/generator`) ya está hecho y probado.

### `sb verify` <Badge type="warning" text="en construcción" /> {#sb-verify}

```bash
npx sb verify
```

Nada falta y nada está desactualizado: reporta archivos que faltan, un `app.json` inválido
(con ruta JSON y línea) y archivos `stale` cuando `app.json` cambió y no regeneraste. Sale con
`1` si encuentra algo.

### `sb guard` <Badge type="warning" text="en construcción" /> {#sb-guard}

```bash
npx sb guard
```

Nadie editó un archivo generado **fuera de un hueco**. Reporta la ruta y la primera línea
distinta, los huecos desconocidos y las marcas rotas.

### `sb audit` <Badge type="warning" text="en construcción" /> {#sb-audit}

```bash
npx sb audit
```

Reporta las rutas, FormRequests y políticas (`app/routes`, `app/http/requests`,
`app/policies`) que no vienen del manifiesto y no dicen `// @a-mano`.

### `sb fix` <Badge type="warning" text="en construcción" /> {#sb-fix}

```bash
npx sb fix
```

Rehace los esqueletos desde `app.json` conservando el código de los huecos, y dice qué
arregló y qué queda por arreglar a mano.

### `sb dev` <Badge type="warning" text="en construcción" /> {#sb-dev}

```bash
npx sb dev
```

Compila `web/` con el mismo build de Vite que `sb build` en la carpeta que sirve
`wrangler.jsonc` (`assets.directory`, `web/dist` en la plantilla) y levanta el Worker local con
su D1 local (sobre `wrangler dev`, versión 4 o posterior) en `http://localhost:8787`. El
frontend se compila una vez por corrida: vuelve a correr `sb dev` para ver cambios del frontend.
Rechaza un `assets.directory` que no sea una carpeta de compilación dentro de la app (Vite la
vacía primero). Si no existe `.dev.vars`, crea uno con un `APP_KEY` aleatorio.

### `sb migrate` <Badge type="warning" text="en construcción" /> {#sb-migrate}

```bash
npx sb migrate
npx sb migrate --rollback
npx sb migrate --pretend
```

| Opción | Qué hace |
|---|---|
| (ninguna) | Aplica las migraciones pendientes. |
| `--rollback` | Revierte el último lote. |
| `--pretend` | Muestra el SQL sin ejecutarlo. |

Ver [Migraciones](./database/migrations).

### `sb test` <Badge type="warning" text="en construcción" /> {#sb-test}

```bash
npx sb test
```

Corre las pruebas de la app (vitest), cada una con una D1 nueva. Ver [Pruebas](./testing).

### `sb build` {#sb-build}

```bash
npx sb build
npx sb build --entry src/worker.ts
```

Escribe el paquete de despliegue (`DeployBundle`) en `.solobrand/build/`:

| Ruta | Qué |
|---|---|
| `bundle.json` | La descripción del paquete (`framework`, `app`, `main`, `modules`, `assets`, `migrations`, `assetsConfig`). |
| `build-info.json` | `{ fingerprint, builtAt }`: sha256 de las fuentes, para que `sb deploy` detecte un build viejo. |
| `modules/*` | El Worker: ESM minificado, con división en chunks (`import()` dinámico). El principal es `index.js`. |
| `assets/*` | `web/` construido con Vite (sólo si existe `web/index.html`). |

| Opción | Qué hace |
|---|---|
| `--entry <archivo>` | El punto de entrada del Worker. Si no lo das: `"solobrand": { "main": … }` de `package.json`, o el primero que exista de `src/worker.ts`, `app/worker.ts`, `worker.ts`, `src/index.ts`. |

Más detalles:

- El nombre de la app sale de `app` en `app.json`, o del `name` de `package.json` sin scope.
- Las **migraciones** se convierten a SQL sin tocar ninguna base de datos: se importa
  `database/index.ts` (o `database/migrations/index.ts`), las de auth van primero, se ordenan
  por nombre y cada `up()` corre sobre un esquema en memoria. El paquete lleva **todas** las
  migraciones; al desplegar se aplican las que falten.
- `assetsConfig` por defecto: `not_found_handling: 'single-page-application'` y el Worker
  primero en `/api/*` y `/auth/*`.
- **Límites** (antes de escribir `bundle.json`): ≤ 100 000 archivos estáticos, ≤ 25 MiB cada
  uno, ≤ 64 MiB de código. El directorio se vacía antes de empezar, así un build fallido
  nunca deja un paquete desplegable.
- Enlaces simbólicos o nombres raros en la salida se rechazan: nada de fuera del build se
  publica.

### `sb deploy` {#sb-deploy}

```bash
SOLOBRAND_API_URL=https://solobrand.app SOLOBRAND_DEPLOY_TOKEN=… npx sb deploy
npx sb deploy --dry-run
```

Sube `.solobrand/build/` a SoloBrand y muestra la versión y la URL publicadas.

| Opción / variable | Qué hace |
|---|---|
| `--dry-run` | Corre todas las revisiones y no envía nada. |
| `SOLOBRAND_API_URL` | La API de SoloBrand. Sólo `https:` (`http:` únicamente para `localhost`, `127.0.0.1` y `[::1]`). |
| `SOLOBRAND_DEPLOY_TOKEN` | El token de despliegue de la app. Nunca se imprime: se borra de cada mensaje de error. |

- **Sólo validar**: sin `SOLOBRAND_API_URL` ni `SOLOBRAND_DEPLOY_TOKEN`, o con `--dry-run`,
  revisa el build (fresco, forma de `bundle.json`, rutas dentro del build, cada archivo con su
  hash y tamaño) y no envía nada. Una de las dos variables sin la otra es un error.
- **Rechaza**: no hay build; el build es **viejo** (cambiaste fuentes después de `sb build`);
  `bundle.json` con forma inválida o con rutas que salen del build; enlaces simbólicos en
  cualquier parte del camino; URLs con credenciales. No sigue redirecciones, así el token
  nunca viaja a otro sitio.

Ver [Desplegar en SoloBrand](./deployment).

### `sb add` <Badge type="warning" text="en construcción" /> {#sb-add}

```bash
npx sb add <paquete>
```

Instala un paquete `@solobrand/*` y corre su instalador (proveedores, configuración,
migraciones).

### `sb outdated` <Badge type="warning" text="en construcción" /> {#sb-outdated}

```bash
npx sb outdated
```

Como `composer outdated`: qué versión de SoloBrand tienes y cuál hay. Ver [Actualizar](./upgrading).

### `sb upgrade` <Badge type="warning" text="en construcción" /> {#sb-upgrade}

```bash
npx sb upgrade
```

Como `composer update`: instala la nueva versión y corre los codemods de cada versión
intermedia. Ver [Actualizar](./upgrading).

### `sb doctor` <Badge type="warning" text="en construcción" /> {#sb-doctor}

```bash
npx sb doctor
```

Revisa el entorno: versión de Node, `wrangler`, versiones de `@solobrand/*`, el manifiesto y
los secretos.
