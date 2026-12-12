/**
 * 0.1.59: zod 4. GHSA-mrhx-c7xc-m3w5 (memory exhaustion while validating oversized constrained
 * collections) affects every zod below 4.6.6 and no 3.x is patched, so @solobrand/* moved to
 * zod ^4.6.7. An app imports zod itself (config/*.ts, plugins) and its `ConfigSection` schemas are
 * zod's types, so its package.json moves with it: a `"zod"` range on 3.x (or lower) becomes
 * `"^4.6.7"`. Only that string changes; the rest of package.json keeps its bytes. The app's own zod
 * code keeps working unless it uses an API zod 4 removed (`z.record(value)` with one argument,
 * `errorMap`, issue codes like `invalid_enum_value`): `sb verify`/`tsc` names the file.
 */
export const description = 'package.json: zod ^4.6.7 (GHSA-mrhx-c7xc-m3w5; no zod 3 is patched)';

const TARGET = '^4.6.7';

/** The package.json text with zod moved to 4, or null when it needs no change. */
export function bumpZod(text) {
  let pkg;
  try {
    pkg = JSON.parse(text);
  } catch {
    return null;
  }
  let out = text;
  let changed = false;
  for (const section of ['dependencies', 'devDependencies']) {
    const range = pkg?.[section]?.zod;
    if (typeof range !== 'string') continue;
    const major = /(\d+)\./.exec(range)?.[1];
    if (major === undefined || Number(major) >= 4) continue;
    const quoted = JSON.stringify(range).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const at = new RegExp(`("zod"\\s*:\\s*)${quoted}`);
    if (!at.test(out)) continue;
    out = out.replace(at, (_, key) => `${key}"${TARGET}"`);
    changed = true;
  }
  return changed ? out : null;
}

export default async function (api) {
  let text;
  try {
    text = await api.read('package.json');
  } catch {
    api.log('package.json: not found, nothing to do');
    return;
  }
  const next = bumpZod(text);
  if (next === null) {
    api.log('package.json: zod already on 4 (or not a dependency): left as it is');
    return;
  }
  await api.write('package.json', next);
  api.log(`package.json: zod → ${TARGET}; run npm install`);
}
