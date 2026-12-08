/**
 * 0.1.29 (P24-139): errors of the visitor's browser reach the app's logs.
 *
 *   - bootstrap/app.ts: `clientErrorsProvider()` (from @solobrand/http) joins the providers, just
 *     before `new AppServiceProvider()` (or as the last one);
 *   - web/src/main.tsx: `installErrorReporting()` (from @solobrand/react) right after
 *     `applyTheme();` (or after the imports).
 *
 * Each file it cannot place the call in is left alone with a log line; a file that already has it
 * is not touched.
 */
export const description = 'bootstrap/app.ts + web/src/main.tsx: browser errors reach the app’s logs (P24-139)';

function addNamed(src, from, names) {
  const re = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*'${from.replace(/[./]/g, (c) => `\\${c}`)}';`);
  const m = re.exec(src);
  if (m === null) return null;
  const have = m[1].split(',').map((s) => s.trim()).filter((s) => s !== '');
  const plain = have.map((h) => h.replace(/^type\s+/, ''));
  const add = names.filter((n) => !plain.includes(n));
  if (add.length === 0) return src;
  return src.replace(m[0], `import { ${[...have, ...add].join(', ')} } from '${from}';`);
}

function addImport(src, line, after) {
  if (src.includes(line)) return src;
  const sibling = after === undefined ? null : new RegExp(`^import [^\\n]*from '${after.replace(/[./]/g, (c) => `\\${c}`)}';\\n`, 'm').exec(src);
  if (sibling !== null) {
    const at = sibling.index + sibling[0].length;
    return `${src.slice(0, at)}${line}\n${src.slice(at)}`;
  }
  const imports = [...src.matchAll(/^import [^\n]*;\n/gm)];
  const last = imports[imports.length - 1];
  if (last === undefined) return `${line}\n${src}`;
  const at = (last.index ?? 0) + last[0].length;
  return `${src.slice(0, at)}${line}\n${src.slice(at)}`;
}

const PROVIDER_NOTE = [
  "// What breaks in the visitor's browser (installErrorReporting in web/src/main.tsx) lands in",
  "// the app's logs as client.error, and in the agency's Sentry when SENTRY_DSN is set.",
];

/** bootstrap/app.ts with clientErrorsProvider(), unchanged when it has it, null when no place. */
export function patchBootstrap(source) {
  if (/\bclientErrorsProvider\s*\(/.test(source)) return source;
  let src;
  const before = /^([ \t]*)new AppServiceProvider\(\),?[ \t]*$/m.exec(source);
  if (before !== null) {
    const i = before[1];
    src = source.slice(0, before.index) + PROVIDER_NOTE.map((l) => `${i}${l}\n`).join('') + `${i}clientErrorsProvider(),\n` + source.slice(before.index);
  } else {
    const end = /(export function providers\(\)[^{]*\{\s*return \[[\s\S]*?)(\n([ \t]*)\];)/.exec(source);
    if (end === null) return null;
    const body = end[1].replace(/,?\s*$/, ',');
    const indent = `${end[3]}  `;
    src = source.replace(end[0], `${body}\n${indent}clientErrorsProvider(),${end[2]}`);
  }
  return addNamed(src, '@solobrand/http', ['clientErrorsProvider']) ?? addImport(src, "import { clientErrorsProvider } from '@solobrand/http';", '@solobrand/db');
}

/** web/src/main.tsx with installErrorReporting(), unchanged when it has it, null when no place. */
export function patchMain(source) {
  if (/\binstallErrorReporting\s*\(/.test(source)) return source;
  const call = "// What breaks in the browser reaches the app's logs (POST /api/client-errors).\ninstallErrorReporting();\n";
  let src;
  const theme = /^applyTheme\(\);[ \t]*\n/m.exec(source);
  if (theme !== null) {
    const at = theme.index + theme[0].length;
    src = source.slice(0, at) + call + source.slice(at);
  } else {
    const imports = [...source.matchAll(/^import [^\n]*;\n/gm)];
    const last = imports[imports.length - 1];
    if (last === undefined) return null;
    const at = (last.index ?? 0) + last[0].length;
    src = `${source.slice(0, at)}\n${call}${source.slice(at)}`;
  }
  return addNamed(src, '@solobrand/react', ['installErrorReporting']) ?? addImport(src, "import { installErrorReporting } from '@solobrand/react';", 'react-dom/client');
}

async function patchFile(api, path, patch, hand) {
  let source;
  try {
    source = (await api.read(path)).replace(/\r\n/g, '\n');
  } catch {
    api.log(`${path}: not found, nothing to do`);
    return;
  }
  const next = patch(source);
  if (next === null) api.log(`${path}: no place found; add ${hand} by hand`);
  else if (next === source) api.log(`${path}: already has it`);
  else {
    await api.write(path, next);
    api.log(`${path}: ${hand}`);
  }
}

export default async function (api) {
  await patchFile(api, 'bootstrap/app.ts', patchBootstrap, "clientErrorsProvider() (from @solobrand/http) to providers()");
  await patchFile(api, 'web/src/main.tsx', patchMain, "installErrorReporting() (from @solobrand/react) once at start-up");
}
