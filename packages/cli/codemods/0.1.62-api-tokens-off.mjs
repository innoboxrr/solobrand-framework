/**
 * 0.1.62 (P24-249): an app whose app.json says `auth.api_tokens: false` (or says nothing) has no API
 * tokens at all: @solobrand/auth reads `tokens.enabled` and, when false, mounts no `/auth/tokens`
 * routes and accepts no bearer token. config/auth.ts is the app's: this adds `enabled` to its
 * `tokens` schema and default, taken from app.json, as `sb new` writes it since 0.1.62. An app that
 * already sets `enabled`, or whose file no longer has the lines `sb new` wrote, is left alone (logged).
 */
export const description = 'config/auth.ts: API tokens only when app.json declares them (tokens.enabled)';

const SCHEMA = '  tokens: z.object({\n';
const SCHEMA_ADD = '    /** app.json `auth.api_tokens`: false (or absent) = no /auth/tokens and no bearer token signs in. */\n    enabled: z.boolean(),\n';
const DEFAULT = '  tokens: { scopes: declaredScopes,';
const DEFAULT_NEW = '  tokens: { enabled: declared.api_tokens !== undefined && declared.api_tokens !== false, scopes: declaredScopes,';

/** The patched file, or null when there is nothing to do (or nothing this can safely do). */
export function patchAuthConfig(source) {
  if (/\benabled\s*:/.test(source)) return null;
  if (source.split(SCHEMA).length !== 2 || source.split(DEFAULT).length !== 2) return null;
  return source.replace(SCHEMA, SCHEMA + SCHEMA_ADD).replace(DEFAULT, DEFAULT_NEW);
}

export default async function (api) {
  let source;
  try {
    source = await api.read('config/auth.ts');
  } catch {
    api.log('config/auth.ts: not found, nothing to do');
    return;
  }
  const normalized = source.replace(/\r\n/g, '\n');
  if (/\benabled\s*:/.test(normalized)) {
    api.log('config/auth.ts: tokens.enabled already set');
    return;
  }
  const patched = patchAuthConfig(normalized);
  if (patched === null) {
    api.log('config/auth.ts: not the shape sb new wrote; add `enabled` to `tokens` by hand (docs: upgrading, 0.1.62)');
    return;
  }
  await api.write('config/auth.ts', patched);
  api.log('config/auth.ts: tokens.enabled from app.json auth.api_tokens');
}
