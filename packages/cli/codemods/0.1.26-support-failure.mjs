/**
 * 0.1.26: a failed request reads as what the server said, or clearly by status (P24-157).
 * Before, `useFailure` in `web/src/modules/support.ts` read every 403 and 409 as «No se pudo
 * completar»; now it shows the server's first field error or its message, and else «No tienes
 * permiso…» for a 403 and a conflict text for a 409 (es and en, in `web/src/modules/i18n.*.json`).
 *
 * An app with models gets both files from `sb generate`, which `sb upgrade` runs next: those listed
 * in `.solobrand/manifest.json` are left to it. An app with no model yet (as `sb new` leaves it)
 * keeps the template's copies, patched here:
 *   - support.ts: the old `useFailure`, exactly as generated, becomes the new one (+ `failureText`);
 *     edited by hand, it is left alone (a log line says so);
 *   - i18n.es.json / i18n.en.json: the web.crud keys it lacks are added; the app's own words stay.
 *
 * Idempotent: a file already patched is not touched.
 */
export const description = 'web/src/modules/support.ts: useFailure shows the server message and clear 403/409 texts (es, en)';

export const OLD_BLOCK = "/**\n * How a failed request reads. A 401 (the session ended) goes to the login, which brings the\n * user back here, and returns null; a 404 (missing, or someone else's) reads as not found.\n */\nexport function useFailure(): (e: unknown) => string | null {\n  const navigate = useNavigate();\n  const { pathname, search, hash } = useLocation();\n  return useCallback(\n    (e: unknown): string | null => {\n      if (isApiError(e) && e.status === 401) {\n        navigate('/login', { replace: true, state: { from: { pathname, search, hash } } });\n        return null;\n      }\n      return isApiError(e) && e.status === 404 ? t('web.crud.not_found') : t('web.crud.error');\n    },\n    [navigate, pathname, search, hash],\n  );\n}\n\n";

export const NEW_BLOCK = "/** What the server said, when this app can show it: its first field error, else its message. */\nfunction serverText(e: ApiError): string | null {\n  const first = Object.values(e.errors ?? {}).find((m) => m.length > 0)?.[0];\n  for (const said of [first, e.message]) {\n    if (said === undefined || said === '') continue;\n    const text = translate(said);\n    if (!KEY.test(text)) return text; // a key no catalog knows (e.g. errors.forbidden) says nothing\n  }\n  return null;\n}\n\n/**\n * A failed request as text. A 404 (missing, or someone else's) reads as not found; a 5xx or a\n * network failure as a retry. Otherwise what the server said, or a clear text by status:\n * 403 no permission, 409 a conflict with the current state.\n */\nexport function failureText(e: unknown): string {\n  if (!isApiError(e) || e.status === 0 || e.status >= 500) return t('web.crud.error');\n  if (e.status === 404) return t('web.crud.not_found');\n  const said = serverText(e);\n  if (said !== null) return said;\n  if (e.status === 403) return t('web.crud.forbidden');\n  if (e.status === 409) return t('web.crud.conflict');\n  return t('web.crud.error');\n}\n\n/**\n * How a failed request reads. A 401 (the session ended) goes to the login, which brings the\n * user back here, and returns null; anything else is `failureText`.\n */\nexport function useFailure(): (e: unknown) => string | null {\n  const navigate = useNavigate();\n  const { pathname, search, hash } = useLocation();\n  return useCallback(\n    (e: unknown): string | null => {\n      if (isApiError(e) && e.status === 401) {\n        navigate('/login', { replace: true, state: { from: { pathname, search, hash } } });\n        return null;\n      }\n      return failureText(e);\n    },\n    [navigate, pathname, search, hash],\n  );\n}\n\n";

/** web.crud keys a template catalog may lack (added in 0.1.26, or missing from it before). */
export const CRUD_ADDED = {
  es: {
    'web.crud.conflict': 'No se pudo guardar: choca con otro registro o con un cambio reciente. Recarga e inténtalo de nuevo.',
    'web.crud.forbidden': 'No tienes permiso para hacer esto.',
    'web.crud.search_options': 'Buscar en {field}',
  },
  en: {
    'web.crud.conflict': 'This could not be saved: it conflicts with another record or a recent change. Reload and try again.',
    'web.crud.forbidden': 'You do not have permission to do this.',
    'web.crud.search_options': 'Search {field}',
  },
};

/** support.ts with the new useFailure, or null when it has no old one exactly as generated. */
export function patchSupport(source) {
  if (source.includes('export function failureText(') || !source.includes(OLD_BLOCK)) return null;
  return source.replace(OLD_BLOCK, NEW_BLOCK);
}

/** A catalog with the keys it lacks (kept in key order when it was), or null when it lacks none. */
export function patchCatalog(source, added) {
  const catalog = JSON.parse(source);
  if (catalog === null || typeof catalog !== 'object' || Array.isArray(catalog)) return null;
  const missing = Object.keys(added).filter((k) => !(k in catalog));
  if (missing.length === 0) return null;
  const keys = Object.keys(catalog);
  const sorted = keys.every((k, i) => i === 0 || keys[i - 1] < k);
  const out = { ...catalog };
  for (const k of missing) out[k] = added[k];
  const order = sorted ? Object.keys(out).sort() : Object.keys(out);
  return JSON.stringify(Object.fromEntries(order.map((k) => [k, out[k]])), null, 2) + '\n';
}

async function tracked(api) {
  try {
    const manifest = JSON.parse(await api.read('.solobrand/manifest.json'));
    return new Set(Object.keys(manifest?.files ?? {}));
  } catch {
    return new Set();
  }
}

async function readText(api, path) {
  try {
    return (await api.read(path)).replace(/\r\n/g, '\n');
  } catch {
    return null;
  }
}

export default async function (api) {
  const generated = await tracked(api);
  const support = 'web/src/modules/support.ts';
  if (generated.has(support)) api.log(support + ': sb generate rewrites it');
  else {
    const source = await readText(api, support);
    const patched = source === null ? null : patchSupport(source);
    if (source === null) api.log(support + ': not found, nothing to do');
    else if (patched === null) api.log(support + (source.includes('export function failureText(') ? ': already up to date' : ': useFailure edited by hand, left as it is'));
    else {
      await api.write(support, patched);
      api.log(support + ': useFailure shows the server message and clear 403/409 texts');
    }
  }
  for (const locale of ['es', 'en']) {
    const path = 'web/src/modules/i18n.' + locale + '.json';
    if (generated.has(path)) continue;
    const source = await readText(api, path);
    if (source === null) continue;
    let patched;
    try {
      patched = patchCatalog(source, CRUD_ADDED[locale]);
    } catch {
      api.log(path + ': not valid JSON, left as it is');
      continue;
    }
    if (patched === null) continue;
    await api.write(path, patched);
    api.log(path + ': added the web.crud keys it lacked');
  }
}
