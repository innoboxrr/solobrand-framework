/**
 * 0.1.27: Tailwind scans the screens of plugins and themes (P24-131). `sb new` now writes
 * `'../plugins/*\/web/**\/*.{ts,tsx}'` and `'../themes/*\/web/**\/*.{ts,tsx}'` into the `content` of
 * web/tailwind.config.ts; before, a class used only by a plugin's screen was dropped from the CSS.
 *
 *   - a config that lists `'./src/**\/*.{ts,tsx}'` and mentions neither `plugins/` nor `themes/`
 *     gets both globs right after it;
 *   - anything else (no such entry, or the app already scans them) is left alone with a log line.
 *
 * Idempotent: once the globs are there, nothing changes.
 */
export const description = 'web/tailwind.config.ts: Tailwind also scans plugins/*/web and themes/*/web';

const SRC = /(['"])\.\/src\/\*\*\/\*\.\{ts,tsx\}\1,?/;
const GLOBS = ["'../plugins/*/web/**/*.{ts,tsx}'", "'../themes/*/web/**/*.{ts,tsx}'"];

/** The config with the plugin and theme globs added after the src glob, or null when it cannot (or need not) be. */
export function patchTailwindContent(source) {
  if (/plugins\//.test(source) || /themes\//.test(source)) return null;
  const m = SRC.exec(source);
  if (m === null) return null;
  const entry = m[0].endsWith(',') ? m[0] : `${m[0]},`;
  const rest = source.slice(m.index + m[0].length);
  // Last in its array (`'./src/**/*.{ts,tsx}']`): no comma after the added globs.
  const last = /^\s*\]/.test(rest);
  return source.slice(0, m.index) + `${entry} ${GLOBS.join(', ')}${last ? '' : ','}` + rest;
}

export default async function (api) {
  for (const path of ['web/tailwind.config.ts', 'web/tailwind.config.js', 'web/tailwind.config.mjs']) {
    let source;
    try {
      source = (await api.read(path)).replace(/\r\n/g, '\n');
    } catch {
      continue;
    }
    const patched = patchTailwindContent(source);
    if (patched === null) {
      api.log(`${path}: already scans plugins/themes, or has no './src/**/*.{ts,tsx}' entry: left as it is (add '../plugins/*/web/**/*.{ts,tsx}' to its content by hand if a plugin's classes are missing)`);
      return;
    }
    await api.write(path, patched);
    api.log(`${path}: content also scans plugins/*/web and themes/*/web`);
    return;
  }
  api.log('web/tailwind.config: not found, nothing to do');
}
