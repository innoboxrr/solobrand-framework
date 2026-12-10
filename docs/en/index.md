---
layout: home
title: SoloBrand Framework
hero:
  name: SoloBrand
  text: The full-stack framework for apps on the edge
  tagline: Laravel's ergonomics on Cloudflare Workers — one Worker, its assets, one D1 database and one R2 bucket per app.
  actions:
    - theme: brand
      text: Get started
      link: /en/introduction
    - theme: alt
      text: Installation
      link: /en/installation
    - theme: alt
      text: The generator
      link: /en/generator
features:
  - title: Laravel semantics
    details: A service container with providers, validated configuration, FormRequests with rules, authorize and handle, models and migrations on D1.
  - title: Authentication that comes done
    details: Cookie sessions, scoped API tokens, registration, e-mail verification and password reset — throttled, with no account enumeration.
  - title: Closed by default
    details: A FormRequest that forgets authorize() is refused, a policy that does not list an ability denies it, and another user's row is a 404.
  - title: app.json → code
    details: The generator writes every piece and leaves huecos for your logic. verify, guard and audit keep the skeleton honest.
  - title: Errors as values
    details: Result and AppError with stable codes, rendered as one envelope and translated into es and en.
  - title: Ships to SoloBrand
    details: sb build writes one deploy bundle; SoloBrand deploys it from a push to main or the Studio. Mail, AI and the CRM come from the platform.
---
