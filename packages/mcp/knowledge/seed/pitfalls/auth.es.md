---
title: Auth y políticas
tags: [auth, politicas, seguridad, csrf]
---
# Trampas: auth y políticas

- **Responder 403 por la fila de otro.** Revela que existe. Las políticas con dueño responden 404.
- **Abrir una acción "por mientras".** Lo no concedido se niega; ponla en `policy.public` sólo si de verdad cualquiera puede llamarla.
- **Confiar en `user_id` del cuerpo de la petición.** La columna del dueño sale de la sesión, nunca de la entrada.
- **Quitar CSRF a una ruta con cookie.** Las sesiones con cookie necesitan CSRF; los tokens de API no usan cookies.
- **Registrar en logs tokens, contraseñas o enlaces de recuperación.**
