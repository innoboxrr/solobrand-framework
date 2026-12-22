---
title: CLI (sb)
outline: deep
---

# CLI (`sb`)

`sb` es la línea de comandos de SoloBrand, el equivalente de `artisan`: crea apps, genera
código desde `app.json`, revisa que nadie editó fuera de un hueco, corre las migraciones y las
pruebas, empaqueta y despliega. Vive en `@solobrand/cli`.

::: warning Estado
Hoy está hecho y probado **`sb build`**; el despliegue lo hace SoloBrand. El resto de los comandos de esta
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
npx @solobrand/cli new my-app
```

Los scripts de `package.json` de la plantilla ya llaman a `sb`:

| Script | Corre |
|---|---|
| `npm run dev` | `sb dev` |
| `npm test` | `sb test` |
| `npm run build` | `sb build` |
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
npx @solobrand/cli new <name>
```

Crea una app que funciona desde la plantilla: un Worker, su frontend con Vite y React, una D1,
un bucket R2 y la **autenticación incluida**. La app recién creada pasa sus propias pruebas.
Ver [Instalación](./installation) y [Estructura de una app](./structure).

### `sb make:*` <Badge type="warning" text="en construcción" /> {#sb-make}

```bash
npx sb make:model <Name>
npx sb make:request <Name>
npx sb make:policy <Name>
npx sb make:migration <Name>
npx sb make:provider <Name>
npx sb make:middleware <Name>
npx sb make:test <Name>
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

### `sb scopes` <Badge type="warning" text="en construcción" /> {#sb-scopes}

```bash
npx sb scopes
npx sb scopes --write
```

Las acciones que ningún asistente conectado a la app puede ver, porque no declaran un alcance, con el que les
tocaría. `--write` los declara en `app.json`; después corre `sb generate`. Ver
[Acciones](./actions#conectar-un-asistente-iniciando-sesion-oauth-2-1).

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

### `sb adopt <archivo…>` / `sb adopt --edited` {#sb-adopt}

Hace de la app un archivo generado que editaste fuera de sus huecos (ownership@1, desde 0.1.51): `sb guard` deja de marcarlo, las comprobaciones semánticas de `sb verify` lo juzgan como error y `sb upgrade` le fusionará los cambios del framework. Escribe el texto del framework en `.solobrand/base/<archivo>` y cambia su entrada del manifiesto a `adopted`; súbelos en el mismo commit que la edición. Rechaza, sin escribir nada, una ruta protegida (`.github/**`, el manifiesto, `src/worker.ts`, secretos), un archivo que el generador no escribe, o un app.json que cambió desde el último `sb generate`. `--edited` adopta todos los generados editados fuera de sus huecos. La misma función se exporta como `adopt(fs, root, paths)` de `@solobrand/generator` para el Estudio.

Desde 0.1.54, cuando el framework cambia lo que genera para un archivo adoptado, `sb generate` (y por tanto `sb upgrade`) fusiona ese cambio en el texto de la app por líneas, como diff3: lo que sólo cambió un lado se fusiona solo. Si los dos cambiaron las mismas líneas de forma distinta, el archivo se queda como está, la fusión con marcas de conflicto se escribe en `.solobrand/merges/<archivo>` y `sb verify` reporta `merge_pending` hasta que dejes el archivo como debe quedar (copiando de la fusión lo que quieras) y corras `sb resolve <archivo>` (desde 0.1.55; `resolve(fs, root, paths)` para el Estudio): el archivo tal como está pasa a ser la respuesta, su base avanza a lo que el framework genera ahora y la fusión se borra, así que el mismo cambio no se vuelve a fusionar. Rechaza un archivo que aún tiene marcas de conflicto, no está adoptado o no tiene fusión pendiente. Un archivo que quedó exactamente como la versión del framework también se cierra en el siguiente `sb generate`.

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
| `build-info.json` | `{ fingerprint, builtAt }`: sha256 de las fuentes, para detectar un build viejo. |
| `modules/*` | El Worker: ESM minificado, con división en chunks (`import()` dinámico). El principal es `index.js`. |
| `assets/*` | `web/` construido con Vite (sólo si existe `web/index.html`). |

| Opción | Qué hace |
|---|---|
| `--entry <file>` | El punto de entrada del Worker. Si no lo das: `"solobrand": { "main": … }` de `package.json`, o el primero que exista de `src/worker.ts`, `app/worker.ts`, `worker.ts`, `src/index.ts`. |
| `--worker-sha256 <hex>` | Desde 0.1.64 (P24-240). El sha256 del `src/worker.ts` aprobado (del archivo con fin de línea LF), que da quien no corre código de la app (el veredicto de SoloBrand, el job de build limpio). Entonces la entrada tiene que ser `src/worker.ts` y dar ese hash; si no, sale con 1 (`cli.build.worker_mismatch`) y no construye nada. Sin la opción, `sb build` construye como siempre. |
| `--preview` | Desde 0.1.65 (P24-212), el build de vista previa del Estudio, nunca producción: cada elemento nativo del JSX propio de la app lleva `data-sb-src="<ruta>:<línea>:<columna>"` (desde 1, relativa a la raíz de la app; nunca node_modules), y un runtime manda `{ type: 'solobrand:studio:reveal', path, line, column, tag }` al marco padre con Alt+clic, sólo al origen de `document.referrer`. Lee el JSX con el `typescript` de la app. Un build sin la opción no lleva ninguna de las dos cosas. |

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

Desde 0.1.49 no sube nada: SoloBrand despliega la app (push a main cuando pasan sus comprobaciones, o desde el Estudio). El comando lo dice y sale con 1. Ver [Desplegar en SoloBrand](./deployment).

### `sb add` <Badge type="warning" text="en construcción" /> {#sb-add}

```bash
npx sb add <package>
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
