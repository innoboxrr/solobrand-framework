# Propuestas de cambio a los contratos congelados

Una sección por propuesta: qué, por qué, quién lo necesita. Ver CONTRIBUTING.md §2.

## auth: `passwords.iterations` por defecto 100 000, no 210 000 (F3 passwords+sessions)

- **Qué**: en `packages/auth/src/contracts.ts`, el comentario de `AuthConfig.passwords.iterations`
  dice `default 210_000`. Proponer `default 100_000`.
- **Por qué**: Cloudflare Workers rechaza PBKDF2 por encima de 100 000 iteraciones
  (`deriveBits` lanza). Con 210 000 todo login fallaría en producción. `Pbkdf2PasswordHasher`
  ya lo hace explícito: rechaza en el constructor (al boot) un valor por encima de
  `maxIterations` (100 000 por defecto). El formato `pbkdf2_sha256$it$salt$hash` y
  `needsRehash` permiten subirlo el día que la plataforma lo permita.
- **Quién lo necesita**: quien escriba los defaults de la sección de config de auth
  (provider) y F3 accounts.
