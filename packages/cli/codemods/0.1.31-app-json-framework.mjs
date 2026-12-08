/**
 * 0.1.31 (P24-167, anexo C H-12): app.json's `"framework"` follows the upgrade.
 *
 * `sb upgrade` itself raises it since 0.1.28, but the sb that runs an upgrade is the one installed
 * BEFORE it: an app coming from 0.1.27 or older kept `"^0.1.3"` (seen in sb-app-1 going to 0.1.29).
 * Codemods load from the newly installed package, so this one does it for every upgrade that starts
 * below 0.1.31: a range whose floor (`^x.y.z`, `~x.y.z`, `>=x.y.z` or `x.y.z`) is older than the
 * target becomes `"^<target>"`. Only that string changes; the rest of app.json keeps its bytes.
 * An equal or newer range, an odd one, or no key at all is left alone.
 */
export const description = 'app.json: "framework" becomes "^<target>" when its range fell behind';

function parse(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
  return m === null ? null : [Number(m[1]), Number(m[2]), Number(m[3])];
}

function older(a, b) {
  const pa = parse(a);
  const pb = parse(b);
  if (pa === null || pb === null) return false;
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i];
  return false;
}

/** The app.json text with the range raised, or null when it needs no change. */
export function raiseFramework(text, target) {
  let spec;
  try {
    spec = JSON.parse(text);
  } catch {
    return null;
  }
  const range = spec !== null && typeof spec === 'object' && !Array.isArray(spec) ? spec.framework : undefined;
  if (typeof range !== 'string') return null;
  const floor = /^\s*(?:\^|~|>=)?\s*v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\s*$/.exec(range)?.[1];
  if (floor === undefined || !older(floor, target)) return null;
  const quoted = JSON.stringify(range).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const at = new RegExp(`("framework"\\s*:\\s*)${quoted}`);
  if (!at.test(text)) return null;
  return text.replace(at, (_, key) => `${key}"^${target}"`);
}

export default async function (api) {
  let text;
  try {
    text = await api.read('app.json');
  } catch {
    api.log('app.json: not found, nothing to do');
    return;
  }
  const next = raiseFramework(text, api.to);
  if (next === null) {
    api.log('app.json: "framework" already fits ' + api.to + ' (or is not a plain range): left as it is');
    return;
  }
  await api.write('app.json', next);
  api.log('app.json: "framework" → ^' + api.to);
}
