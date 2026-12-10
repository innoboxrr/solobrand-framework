---
title: Instalación
---

# Instalación

Crear una app de SoloBrand es un comando. La app que obtienes ya funciona: tiene
autenticación, su base de datos local, un frontend React y pruebas que pasan.

## Requisitos

| Herramienta | Versión | Para qué |
|---|---|---|
| Node.js | 22 o superior (las pruebas usan `node:sqlite`, que Node 20 no tiene) | El CLI `sb`, el generador, Vite y las pruebas |
| npm | el que trae Node | Instalar dependencias |
| Wrangler | 3.95 o superior (viene en las dependencias de la app) | Correr el Worker con D1 y R2 locales |

No necesitas una cuenta de Cloudflare para desarrollar: `sb dev` corre el Worker, la D1 y el
R2 en tu máquina. Para desplegar necesitas una app en SoloBrand (ver
[Desplegar en SoloBrand](./deployment)).

::: tip
`sb doctor` revisa tu entorno: versión de Node, Wrangler, versiones del framework, el
manifiesto y los secretos. <Badge type="warning" text="en construcción" />
:::

## Crear una app <Badge type="warning" text="en construcción" />

```bash
npx @solobrand/cli new my-app
```

`sb new` copia la plantilla de app, rellena el nombre y la versión del framework, instala las
dependencias y deja una app que pasa sus propias pruebas. El nombre va en *kebab-case*
(`my-app`, `bookings`), porque es también el nombre del Worker.

::: warning En construcción
El comando `sb new` todavía no está publicado: hoy el CLI implementa `sb build`; el despliegue lo hace SoloBrand.
Mientras tanto, la plantilla vive en `templates/app/` del repositorio del framework.
:::

## Correr en local

```bash
cd my-app
npm run dev        # sb dev: Worker + D1 local + Vite, en http://localhost:8787
```

`sb dev` levanta `wrangler dev` con los bindings que declara `wrangler.jsonc` (`DB` para la
D1, `FILES` para el R2, `ASSETS` para el frontend) y crea un `.dev.vars` con un `APP_KEY`
aleatorio si no existe. <Badge type="warning" text="en construcción" />

Las variables locales están en `wrangler.jsonc`:

```jsonc
"vars": {
  "APP_URL": "http://localhost:8787",
  "APP_LOCALE": "es",
  "APP_DEBUG": "true"
}
```

Y los secretos, en `.dev.vars` (nunca lo commitees):

```bash
# .dev.vars
APP_KEY=cambia-esto-por-32-o-mas-caracteres-aleatorios
```

Comprueba que el Worker responde:

```bash
curl http://localhost:8787/api/health
# {"data":{"status":"ok"}}
```

Y corre las pruebas:

```bash
npm test           # sb test
```

## Siguientes pasos

1. Lee [Estructura de una app](./structure) para saber dónde va cada cosa.
2. Describe tu primer modelo en `app.json` y genera con `npx sb generate`
   ([El generador y app.json](./generator)).
3. Escribe tu lógica dentro de los huecos y verifica con `npx sb verify && npx sb guard`.
4. Despliega con un push a main o desde el Estudio ([Desplegar en SoloBrand](./deployment)).
