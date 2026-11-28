/**
 * Like Laravel's `config/app.php`. Values come from Worker vars
 * (`wrangler.jsonc` → `vars`, or the deploy's environment).
 */
import { defineConfig } from '@solobrand/core';
import { z } from 'zod';

const schema = z.object({
  /** kebab-case, from app.json. */
  name: z.string().regex(/^[a-z][a-z0-9-]*$/),
  title: z.string().min(1),
  /** The app's own origin: links in mails point here. https except localhost. */
  url: z
    .string()
    .url()
    .refine((u) => u.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.replace(/\/$/, '')), { message: 'https_required' }),
  locale: z.enum(['es', 'en']),
  debug: z.boolean(),
});

export type AppConfig = z.output<typeof schema>;

export const appConfig = defineConfig('app', schema, (env) => ({
  name: '{{app_name}}',
  title: '{{app_title}}',
  url: typeof env['APP_URL'] === 'string' ? env['APP_URL'] : 'http://localhost:8787',
  locale: env['APP_LOCALE'] === 'en' ? ('en' as const) : ('es' as const),
  debug: env['APP_DEBUG'] === 'true',
}));
