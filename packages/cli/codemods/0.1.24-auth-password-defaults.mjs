/**
 * 0.1.24: the framework's password default is 8 characters and any password
 * (`passwords: { minLength: 8, rejectCommon: false }`); an app raises it in `config/auth.ts`.
 *
 *   - `passwords: { minLength: 12, rejectCommon: true }` — exactly what `sb new` and the 0.1.20
 *     codemod wrote — becomes `passwords: { minLength: 8, rejectCommon: false }`;
 *   - any other value was the app's own choice: left as it is (a log line says so).
 *
 * It also says, when the app comes from 0.1.20 or older, that the sb running this upgrade
 * regenerates with its own (old) generator: `npx sb upgrade` once more brings the plugin
 * composition and the manifest to the new version (P24-144).
 *
 * Idempotent: a config already at 8/false (or anything else) is not touched.
 */
export const description = 'config/auth.ts: the old password defaults (12, common list) become the new ones (8, any password)';

const OLD = /passwords:[ \t]*\{[ \t]*minLength:[ \t]*12,[ \t]*rejectCommon:[ \t]*true[ \t]*,?[ \t]*\}/;
const NEW = 'passwords: { minLength: 8, rejectCommon: false }';
const COMMENT = "// The framework's default: 8 characters, any password. Raise it here (e.g. 12 + rejectCommon: true).";

/** The config with the old defaults replaced, or null when it does not have them exactly. */
export function patchPasswordDefaults(source) {
  if (!OLD.test(source)) return null;
  // On its own line (as sb new writes it), the comment the template has now goes above it.
  const line = new RegExp(`^([ \\t]*)${OLD.source}`, 'm');
  if (!source.includes(COMMENT) && line.test(source)) return source.replace(line, (_, indent) => `${indent}${COMMENT}\n${indent}${NEW}`);
  return source.replace(OLD, NEW);
}

/** a < b for x.y.z (null = unknown = not older). */
function older(a, b) {
  if (typeof a !== 'string') return false;
  const pa = a.split('-')[0].split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== pb[i]) return (pa[i] ?? 0) < pb[i];
  return false;
}

export default async function (api) {
  if (older(api.from, '0.1.21')) {
    api.log('this upgrade started from sb ' + api.from + ', which regenerates with its own generator: run `npx sb upgrade` once more to bring app/plugins.generated.ts and .solobrand/manifest.json to ' + api.to);
  }
  const path = 'config/auth.ts';
  let source;
  try {
    source = (await api.read(path)).replace(/\r\n/g, '\n');
  } catch {
    api.log('config/auth.ts: not found, nothing to do');
    return;
  }
  const patched = patchPasswordDefaults(source);
  if (patched === null) {
    api.log('config/auth.ts: passwords is the app’s own choice, left as it is');
    return;
  }
  await api.write(path, patched);
  api.log('config/auth.ts: passwords → minLength 8, rejectCommon false (the new default; raise it there if you want)');
}
