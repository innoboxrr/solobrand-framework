/**
 * Like Laravel's `config/auth.php`. `authProvider()` reads this section
 * (defaults ← this ← its argument) and validates the result at boot.
 * Change what app.json says (`auth`) and run `sb generate` to keep both in sync.
 */
import { defineConfig } from '@solobrand/core';
import { z } from 'zod';

const schema = z.object({
  /** Where links in mails point (the app's own origin). */
  appUrl: z.string().url(),
  session: z.object({
    idleMinutes: z.number().int().positive(),
    absoluteDays: z.number().int().positive(),
    sameSite: z.enum(['Lax', 'Strict']),
  }),
  tokens: z.object({
    /** Scopes an API token may carry (app.json `auth.api_tokens.scopes`). */
    scopes: z.array(z.string().regex(/^[a-z][a-z0-9_.-]*:[a-z][a-z0-9_.-]*$/)),
    defaultTtlDays: z.number().int().positive().nullable(),
  }),
  passwords: z.object({
    minLength: z.number().int().min(8),
  }),
  verification: z.object({
    /** app.json `auth.verify_email`. */
    required: z.boolean(),
    ttlMinutes: z.number().int().positive(),
  }),
  reset: z.object({ ttlMinutes: z.number().int().positive().max(24 * 60) }),
  throttle: z.object({
    maxAttempts: z.number().int().positive(),
    decaySeconds: z.number().int().positive(),
  }),
});

export type AuthSettings = z.output<typeof schema>;

export const authConfig = defineConfig('auth', schema, (env) => ({
  appUrl: typeof env['APP_URL'] === 'string' ? env['APP_URL'] : 'http://localhost:8787',
  session: { idleMinutes: 120, absoluteDays: 30, sameSite: 'Lax' as const },
  tokens: { scopes: [], defaultTtlDays: 90 },
  passwords: { minLength: 12 },
  verification: { required: false, ttlMinutes: 24 * 60 },
  reset: { ttlMinutes: 60 },
  throttle: { maxAttempts: 5, decaySeconds: 15 * 60 },
}));
