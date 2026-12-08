/** Translation keys of `sb build` / `sb deploy` (es + en). Errors carry the key, never the sentence. */
export const bundleMessages = {
  es: {
    'cli.build.no_entry': 'No encuentro la entrada del Worker (probé {tried}). Indícala con --entry o "solobrand.main" en package.json.',
    'cli.build.no_app_name': 'No sé cómo se llama la app: falta "app" en app.json y "name" en package.json.',
    'cli.build.worker_failed': 'esbuild no pudo empaquetar el Worker: {detail}',
    'cli.build.web_failed': 'Vite no pudo construir web/: {detail}',
    'cli.build.migrations_failed': 'No pude cargar las migraciones de {file}: {detail}',
    'cli.build.migrations_invalid': '{file} debe exportar `migrations` (o `allMigrations`): un arreglo de { name, up, down }.',
    'cli.build.migration_duplicate': 'Dos migraciones distintas se llaman «{name}».',
    'cli.build.migration_sql_failed': 'La migración «{name}» no produce SQL válido: {detail}',
    'cli.build.too_many_assets': 'web/ produce {count} archivos; Cloudflare admite como máximo {max}.',
    'cli.build.asset_too_large': '«{path}» pesa {size} bytes; el máximo por archivo en Cloudflare es {max} (25 MiB).',
    'cli.build.code_too_large': 'El código del Worker pesa {size} bytes; Cloudflare admite como máximo {max} (64 MiB).',
    'cli.build.unsafe_asset': '«{path}» es un enlace simbólico o un nombre no permitido; no se sube.',
    'cli.build.wrangler_invalid': 'wrangler.jsonc no es JSONC válido: {detail}',
    'cli.build.run_worker_first_invalid': '"assets.run_worker_first" de wrangler.jsonc debe ser una lista de rutas (texto); es {detail}.',
    'cli.build.run_worker_first_missing': '"assets.run_worker_first" de wrangler.jsonc debe cubrir las rutas del framework ("/*" cubre "/api/*"); le faltan: {missing}.',
    'cli.build.done': 'Bundle listo en {dir}: {modules} módulos, {assets} archivos, {migrations} migraciones.',
    'cli.deploy.no_token': 'Falta SOLOBRAND_DEPLOY_TOKEN.',
    'cli.deploy.no_api_url': 'Falta SOLOBRAND_API_URL.',
    'cli.deploy.insecure_url': 'SOLOBRAND_API_URL debe ser https:// (http sólo para localhost); el token no viaja en claro.',
    'cli.deploy.no_build': 'No hay build en {dir}. Corre `sb build` primero.',
    'cli.deploy.stale_build': 'El build es viejo: el código cambió desde `sb build`. Vuelve a construir.',
    'cli.deploy.bad_bundle': 'bundle.json no es válido: {detail}',
    'cli.deploy.unsafe_path': 'bundle.json apunta fuera del build («{path}»); no se sube.',
    'cli.deploy.rejected': 'SoloBrand rechazó el bundle ({status}): {detail}',
    'cli.deploy.network': 'No pude hablar con SoloBrand: {detail}',
    'cli.deploy.bad_response': 'SoloBrand respondió algo que no entiendo.',
    'cli.deploy.uploading': 'Subiendo el bundle a SoloBrand…',
    'cli.build.description': 'Construye el bundle de despliegue en .solobrand/build/.',
    'cli.deploy.description': 'Sube el bundle a SoloBrand y muestra la versión y la URL.',
    'cli.deploy.done': 'Versión {version} desplegada: {url}',
    'cli.deploy.validated': 'Bundle de {app} válido en {dir}; no se subió (sin SOLOBRAND_API_URL ni SOLOBRAND_DEPLOY_TOKEN, o --dry-run).',
  },
  en: {
    'cli.build.no_entry': 'Cannot find the Worker entry (tried {tried}). Pass --entry or set "solobrand.main" in package.json.',
    'cli.build.no_app_name': 'Unknown app name: "app" is missing in app.json and "name" in package.json.',
    'cli.build.worker_failed': 'esbuild could not bundle the Worker: {detail}',
    'cli.build.web_failed': 'Vite could not build web/: {detail}',
    'cli.build.migrations_failed': 'Could not load the migrations from {file}: {detail}',
    'cli.build.migrations_invalid': '{file} must export `migrations` (or `allMigrations`): an array of { name, up, down }.',
    'cli.build.migration_duplicate': 'Two different migrations are named "{name}".',
    'cli.build.migration_sql_failed': 'Migration "{name}" does not produce valid SQL: {detail}',
    'cli.build.too_many_assets': 'web/ produces {count} files; Cloudflare allows at most {max}.',
    'cli.build.asset_too_large': '"{path}" is {size} bytes; Cloudflare allows at most {max} per file (25 MiB).',
    'cli.build.code_too_large': 'The Worker code is {size} bytes; Cloudflare allows at most {max} (64 MiB).',
    'cli.build.unsafe_asset': '"{path}" is a symbolic link or a disallowed name; it is not uploaded.',
    'cli.build.wrangler_invalid': 'wrangler.jsonc is not valid JSONC: {detail}',
    'cli.build.run_worker_first_invalid': '"assets.run_worker_first" in wrangler.jsonc must be a list of route patterns (strings); it is {detail}.',
    'cli.build.run_worker_first_missing': '"assets.run_worker_first" in wrangler.jsonc must cover the framework routes ("/*" covers "/api/*"); it is missing: {missing}.',
    'cli.build.done': 'Bundle ready in {dir}: {modules} modules, {assets} files, {migrations} migrations.',
    'cli.deploy.no_token': 'SOLOBRAND_DEPLOY_TOKEN is missing.',
    'cli.deploy.no_api_url': 'SOLOBRAND_API_URL is missing.',
    'cli.deploy.insecure_url': 'SOLOBRAND_API_URL must be https:// (http only for localhost); the token never travels in clear text.',
    'cli.deploy.no_build': 'No build in {dir}. Run `sb build` first.',
    'cli.deploy.stale_build': 'The build is stale: the code changed since `sb build`. Build again.',
    'cli.deploy.bad_bundle': 'bundle.json is not valid: {detail}',
    'cli.deploy.unsafe_path': 'bundle.json points outside the build ("{path}"); not uploaded.',
    'cli.deploy.rejected': 'SoloBrand rejected the bundle ({status}): {detail}',
    'cli.deploy.network': 'Could not reach SoloBrand: {detail}',
    'cli.deploy.bad_response': 'SoloBrand answered something I do not understand.',
    'cli.deploy.uploading': 'Uploading the bundle to SoloBrand…',
    'cli.build.description': 'Builds the deploy bundle into .solobrand/build/.',
    'cli.deploy.description': 'Uploads the bundle to SoloBrand and prints the version and URL.',
    'cli.deploy.done': 'Version {version} deployed: {url}',
    'cli.deploy.validated': 'Bundle of {app} is valid in {dir}; not uploaded (no SOLOBRAND_API_URL nor SOLOBRAND_DEPLOY_TOKEN, or --dry-run).',
  },
} as const;

export type BundleMessageKey = keyof (typeof bundleMessages)['en'];
export type BundleLocale = keyof typeof bundleMessages;

/** The locale of the terminal: `es` when LANG/LC_ALL say so, `en` otherwise. */
export function terminalLocale(env: Readonly<Record<string, string | undefined>> = process.env): BundleLocale {
  const lang = env['SB_LOCALE'] ?? env['LC_ALL'] ?? env['LANG'] ?? '';
  return lang.toLowerCase().startsWith('es') ? 'es' : 'en';
}

export function translate(key: BundleMessageKey, params: Readonly<Record<string, string | number>> = {}, locale: BundleLocale = terminalLocale()): string {
  const template: string = bundleMessages[locale][key];
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

/** A failure of build/deploy: a translation key plus its parameters. */
export class BundleError extends Error {
  constructor(
    readonly key: BundleMessageKey,
    readonly params: Readonly<Record<string, string | number>> = {},
  ) {
    super(key);
    this.name = 'BundleError';
  }

  translated(locale?: BundleLocale): string {
    return translate(this.key, this.params, locale);
  }
}
