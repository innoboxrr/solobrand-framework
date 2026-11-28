---
layout: home
title: SoloBrand Framework

hero:
  name: SoloBrand
  text: Apps full-stack en el edge, con la ergonomía de Laravel.
  tagline: Un Worker, sus archivos estáticos, una D1 y un bucket R2 por app. La autenticación viene hecha; el generador escribe el esqueleto y te deja huecos para tu lógica.
  image:
    src: /favicon.svg
    alt: SoloBrand
  actions:
    - theme: brand
      text: Empezar
      link: /es/introduction
    - theme: alt
      text: Instalación
      link: /es/installation
    - theme: alt
      text: GitHub
      link: https://github.com/innoboxrr/solobrand-framework

features:
  - icon: 🧩
    title: Contenedor y proveedores
    details: register/boot como en Laravel, configuración validada al arrancar y errores como valores (Result y AppError).
    link: /es/container
  - icon: 🛡️
    title: Autenticación que viene hecha
    details: Sesiones con cookie, tokens de API con alcances, registro, verificación y recuperación. Políticas cerradas por defecto.
    link: /es/auth/
  - icon: ✅
    title: FormRequests
    details: rules, authorize y handle. Las reglas de validación de Laravel, con mensajes traducibles en es y en.
    link: /es/validation
  - icon: 🗄️
    title: Modelos y migraciones sobre D1
    details: Model.query(db).where(...).paginate() y Schema.create('tabla', t => ...).
    link: /es/database/models
  - icon: ⚙️
    title: Generador desde app.json
    details: Describe tu app; sb generate escribe migraciones, modelos, peticiones, políticas, rutas, pruebas y React — con huecos para tu código.
    link: /es/generator
  - icon: 🤖
    title: Hecho para trabajar con IAs
    details: Un servidor MCP de desarrollo y sb verify / guard / audit para que nadie edite fuera de un hueco.
    link: /es/mcp
---
