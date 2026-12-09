/**
 * 0.1.42 (P24-114): the plugins registry asks SoloBrand which services are linked to the app, so a
 * plugin whose services are not linked is not turned on and «Módulos» shows each service's quota.
 * `bootstrap/app.ts` belongs to the app, so `sb upgrade` patches its `pluginsProvider({ … })`:
 *
 *   - `linkedServices: platformLinkedServices` joins the options of its single-line call;
 *   - `platformLinkedServices` gets its import from `@solobrand/plugins/services` (beside the
 *     `@solobrand/plugins` one);
 *   - an app without the platform provider, or whose call does not fit, is left alone with a log line.
 *
 * Idempotent: a call that already passes `linkedServices` is not touched.
 */
export const description = 'bootstrap/app.ts: a plugin whose SoloBrand services are not linked is not turned on (P24-114)';

const IMPORT = "import { platformLinkedServices } from '@solobrand/plugins/services';";
const BY_HAND = 'add `linkedServices: platformLinkedServices` to pluginsProvider({ … }) by hand (platformLinkedServices from @solobrand/plugins/services)';

function addImport(src) {
  if (src.includes(IMPORT)) return src;
  const named = /import\s*\{([^}]*)\}\s*from\s*'@solobrand\/plugins\/services';/.exec(src);
  if (named !== null) {
    const have = named[1].split(',').map((s) => s.trim()).filter((s) => s !== '');
    if (have.includes('platformLinkedServices')) return src;
    return src.replace(named[0], `import { ${[...have, 'platformLinkedServices'].join(', ')} } from '@solobrand/plugins/services';`);
  }
  const sibling = /^import [^\n]*from '@solobrand\/plugins';\n/m.exec(src);
  if (sibling === null) return null;
  const at = sibling.index + sibling[0].length;
  return `${src.slice(0, at)}${IMPORT}\n${src.slice(at)}`;
}

/** The patched bootstrap, the same text when it already passes linkedServices, or null when it does not fit. */
export function patchBootstrap(source) {
  if (/\blinkedServices\s*:/.test(source)) return source;
  if (!/\bplatformProvider\s*\(/.test(source)) return null;
  const calls = [...source.matchAll(/^([ \t]*)pluginsProvider\(\{ ([^\n]*) \}\),\n/gm)];
  if (calls.length !== 1) return null;
  const [line, indent, args] = calls[0];
  const at = calls[0].index;
  const comment = `${indent}// A plugin whose SoloBrand services are not linked to the app is not turned on (P24-114).\n`;
  const src = `${source.slice(0, at)}${comment}${indent}pluginsProvider({ ${args}, linkedServices: platformLinkedServices }),\n${source.slice(at + line.length)}`;
  return addImport(src);
}

export default async function (api) {
  const path = 'bootstrap/app.ts';
  let source;
  try {
    source = (await api.read(path)).replace(/\r\n/g, '\n');
  } catch {
    api.log('bootstrap/app.ts: not found, nothing to do');
    return;
  }
  if (!/\bpluginsProvider\s*\(/.test(source)) {
    api.log('bootstrap/app.ts: no pluginsProvider, nothing to do');
    return;
  }
  const patched = patchBootstrap(source);
  if (patched === null) {
    api.log(`bootstrap/app.ts: ${BY_HAND}`);
    return;
  }
  if (patched === source) {
    api.log('bootstrap/app.ts: pluginsProvider already checks the linked services');
    return;
  }
  await api.write(path, patched);
  api.log('bootstrap/app.ts: pluginsProvider checks the SoloBrand services linked to the app');
}
