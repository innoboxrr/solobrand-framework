/**
 * 0.1.61: zod 4 (0.1.59) probes `new Function('')` on its first parse; under the page's CSP (no
 * 'unsafe-eval') that is a CSP violation report on every load in the browser. `sb new` turns it off
 * since 0.1.61 with web/src/zod-config.ts (`config({ jitless: true })`) imported first by
 * web/src/main.tsx; this does the same in an existing app. An app that already sets `jitless`
 * anywhere in main.tsx (seen in sb-app-1) is left alone, and so is an app without web/src/main.tsx.
 */
export const description = 'web/src: zod without its eval probe (CSP violation reports in the browser)';

const IMPORT = "// First: zod without its eval probe, which the page's CSP refuses (zod-config.ts).\nimport './zod-config.js';\n";

export const ZOD_CONFIG = `/**
 * zod 4 probes \`new Function('')\` on its first parse, to compile schemas faster. The page's CSP
 * (createPageSecurity: scripts by nonce, no 'unsafe-eval') refuses it, and every load sends a CSP
 * violation report even though zod catches the error. Off: zod validates without the probe. It is
 * main.tsx's first import, so it runs before any schema (a plugin's shared/ code may use zod).
 */
import { config } from 'zod';

config({ jitless: true });
`;

/** main.tsx with the import first, or null when it already turns the probe off. */
export function patchMain(source) {
  if (/\bjitless\b/.test(source) || /['"]\.\/zod-config(\.js)?['"]/.test(source)) return null;
  return IMPORT + source;
}

export default async function (api) {
  let main;
  try {
    main = await api.read('web/src/main.tsx');
  } catch {
    api.log('web/src/main.tsx: not found, nothing to do');
    return;
  }
  const patched = patchMain(main.replace(/\r\n/g, '\n'));
  if (patched === null) {
    api.log('web/src/main.tsx: zod already runs without its eval probe');
    return;
  }
  let existing = null;
  try {
    existing = await api.read('web/src/zod-config.ts');
  } catch {
    existing = null;
  }
  if (existing === null) await api.write('web/src/zod-config.ts', ZOD_CONFIG);
  await api.write('web/src/main.tsx', patched);
  api.log('web/src/main.tsx: imports zod-config.ts first (zod without its eval probe, CSP)');
}
