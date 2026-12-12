/**
 * zod 4 probes `new Function('')` on its first parse, to compile schemas faster. The page's CSP
 * (createPageSecurity: scripts by nonce, no 'unsafe-eval') refuses it, and every load sends a CSP
 * violation report even though zod catches the error. Off: zod validates without the probe. It is
 * main.tsx's first import, so it runs before any schema (a plugin's shared/ code may use zod).
 */
import { config } from 'zod';

config({ jitless: true });
