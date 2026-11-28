/**
 * Like Laravel's `config/cors.php`. The frontend is served by this same
 * Worker, so it needs no CORS: the list is empty and cross-origin browsers
 * are refused. Add exact origins (`https://admin.example.com`) only if
 * another site must call this API. No patterns, no `*` with credentials.
 */
import { defineConfig } from '@solobrand/core';
import { z } from 'zod';

const origin = z
  .string()
  .url()
  .refine((o) => new URL(o).origin === o, { message: 'exact_origin' });

const schema = z.object({
  origins: z.array(origin),
  credentials: z.boolean(),
  maxAge: z.number().int().min(0).max(86_400),
});

export type CorsConfig = z.output<typeof schema>;

export const corsConfig = defineConfig('cors', schema, (env) => ({
  origins:
    typeof env['CORS_ORIGINS'] === 'string'
      ? env['CORS_ORIGINS']
          .split(',')
          .map((o) => o.trim())
          .filter((o) => o !== '')
      : [],
  credentials: true,
  maxAge: 600,
}));
