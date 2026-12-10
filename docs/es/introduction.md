---
title: Introducción
---

# Introducción

SoloBrand es un framework full-stack en TypeScript para construir apps que corren en
**Cloudflare Workers for Platforms**. Si vienes de Laravel, te vas a sentir en casa: hay un
contenedor de servicios con proveedores, configuración validada, `FormRequest` con `rules`,
`authorize` y `handle`, modelos y migraciones, y una autenticación que ya viene hecha. La
diferencia es dónde corre: en el edge, sin servidores que administrar.

## Qué es

Una app de SoloBrand es exactamente esto:

| Pieza | Qué es | Binding |
|---|---|---|
| Un Worker | Tu backend: el kernel HTTP, tus rutas, tus FormRequests | — |
| Archivos estáticos | Tu frontend React, construido con Vite | `ASSETS` |
| Una base de datos D1 | SQLite en el edge, con modelos y migraciones | `DB` |
| Un bucket R2 | Los archivos que suben tus usuarios | `FILES` |

Nada más. No hay colas que configurar, ni Redis, ni una base de datos aparte. Lo que una app
necesita del mundo (correo, IA, imágenes, medición) se lo pide a SoloBrand con su propio token.

```bash
npx @solobrand/cli new my-app
cd my-app
npx sb dev
```

## Por qué Workers for Platforms

Workers for Platforms permite que **cada app sea su propio Worker**, aislado de las demás, con
su propia D1 y su propio R2. Eso trae tres cosas:

- **Aislamiento real.** Una app no puede leer la base de datos de otra: no comparte binding.
- **Sin operación.** No hay máquinas, ni parches, ni escalado manual. El Worker arranca en
  milisegundos cerca de quien lo usa.
- **Un despliegue es un paquete.** `sb build` produce un paquete (módulos del Worker,
  archivos estáticos y migraciones) y SoloBrand lo sube con su D1 y su R2 ya enlazados.
  Consulta [Desplegar en SoloBrand](./deployment).

El precio de correr en Workers es que **no hay Node**: nada de `fs`, `path`, `Buffer` ni
`process` en tu código de servidor. El framework usa WebCrypto y `fetch`, y tú también.

::: tip Si vienes de Laravel
La forma de trabajar es la misma: describes, generas y escribes la lógica de negocio en su
lugar. `bootstrap/app.ts` es tu `bootstrap/app.php`, `app/kernel.ts` es tu `Http/Kernel.php`,
`config/*.ts` es tu `config/*.php`. Lo verás en [Estructura de una app](./structure).
:::

## Qué viene hecho

- **Contenedor y proveedores** con `register()` y `boot()`, como en Laravel. → [Contenedor y proveedores](./container)
- **Configuración validada al arrancar** con zod: un valor malo detiene el arranque nombrando su ruta. → [Configuración](./configuration)
- **Errores como valores**: `Result<T>` y `AppError` con códigos estables (`validation_failed`, `forbidden`, …). → [Respuestas y errores](./responses)
- **Rutas y FormRequests** con validación al estilo Laravel y `authorize()` **cerrado por defecto**. → [Rutas](./routing), [FormRequests y validación](./validation)
- **Modelos, consultas y migraciones** sobre D1. → [Modelos](./database/models)
- **Autenticación completa**: sesiones con cookie, tokens de API con alcances, registro,
  verificación de correo y recuperación de contraseña. → [Autenticación](./auth/)
- **Autorización** con gates y políticas, cerradas por defecto. → [Autorización](./authorization)
- **Seguridad por defecto**: cabeceras seguras, CSRF, CORS cerrado, límites de cuerpo y de peticiones. → [Seguridad](./security)
- **Un generador** que convierte `app.json` en migraciones, modelos, peticiones, políticas,
  rutas, pruebas y pantallas React, dejando **huecos** para tu lógica. → [El generador y app.json](./generator)
- **Un CLI** (`sb`) y un **servidor MCP** para que una IA trabaje en tu app sin salirse de los huecos. → [CLI](./cli), [MCP para IAs](./mcp)

## Paquetes

Todo se publica en npm bajo `@solobrand/*` y se actualiza como cualquier dependencia
(`sb outdated`, `sb upgrade`; ver [Actualizar](./upgrading)).

| Paquete | Qué trae | Corre en |
|---|---|---|
| `@solobrand/core` | Contenedor, proveedores, configuración validada, errores como valores, eventos, i18n | Workers |
| `@solobrand/http` | Router, FormRequest, respuestas, cabeceras seguras, CORS, CSRF, límites | Workers |
| `@solobrand/validation` | Reglas al estilo Laravel | Workers |
| `@solobrand/db` | Modelos, constructor de consultas y migraciones sobre D1 | Workers |
| `@solobrand/auth` | Sesiones, tokens de API, cuentas, gates y políticas | Workers |
| `@solobrand/storage` | Archivos en R2 | Workers |
| `@solobrand/platform` | SoloBrand: eventos del CRM, servicios, medición | Workers |
| `@solobrand/react` | Kit de frontend y pantallas de cuenta | Navegador |
| `@solobrand/generator` | `app.json` → código, con manifiesto y huecos | Node |
| `@solobrand/cli` | El comando `sb` | Node |
| `@solobrand/mcp` | Servidor MCP para asistentes de IA | Node |
| `@solobrand/testing` | Pruebas sobre el runtime real de Workers | Node / Workers |

## Estado <Badge type="warning" text="en construcción" />

SoloBrand está en su primera versión. Los contratos públicos están congelados y la mayoría de
los paquetes de runtime (`core`, `validation`, `http`, `db`, `auth`, `platform`, `testing`,
`generator`) ya están implementados y probados. Algunas piezas todavía no:

- La medición de `@solobrand/platform` todavía no tiene API (eventos, servicios y correo sí).
- Del CLI, sólo `sb build` está implementado (el despliegue lo hace SoloBrand); el resto de los comandos
  (`sb new`, `sb dev`, `sb generate`, …) están en construcción.
- `@solobrand/storage` y `@solobrand/react` se están implementando; `@solobrand/mcp` ya funciona (ver [MCP para IAs](./mcp)).

Cada página marca con <Badge type="warning" text="en construcción" /> lo que aún no puedes usar.
