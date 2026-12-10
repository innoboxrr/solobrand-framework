/**
 * 0.1.52 (P24-180): `sb verify --strict`, what SoloBrand runs before it deploys a push, refuses a
 * hand route outside `auth` that app.json `public.routes` does not list. The template's own
 * `GET /api/health` (app/routes/api.ts) is public on purpose, and `sb new` lists it since 0.1.50,
 * but an app made by an older `sb new` does not: this adds
 *
 *   "public": {
 *     "routes": ["GET /api/health"]
 *   },
 *
 * before `"models"`, only when app/routes/api.ts still has the template's health route and app.json
 * has no `public` yet. The rest of app.json keeps its bytes. An app.json that already has `public`
 * is left alone with a log line (add the route by hand if it lacks it).
 */
export const description = 'app.json: lists the template\'s GET /api/health in "public.routes" (sb verify --strict)';

const ROUTE = 'GET /api/health';

/** The app.json text with the health route declared, or null when it needs no change (or cannot be patched). */
export function declareHealth(text, routes) {
  let spec;
  try {
    spec = JSON.parse(text);
  } catch {
    return null;
  }
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec) || spec.public !== undefined) return null;
  if (!/prefix:\s*'\/api'[\s\S]*?\.get\(\s*'\/health'/.test(routes)) return null;
  const models = /^( {2}|\t)"models"\s*:/m.exec(text);
  if (models === null) return null;
  const indent = models[1];
  const block = `${indent}"public": {\n${indent}${indent}"routes": [${JSON.stringify(ROUTE)}]\n${indent}},\n`;
  return text.slice(0, models.index) + block + text.slice(models.index);
}

export default async function (api) {
  let text;
  let routes;
  try {
    text = (await api.read('app.json')).replace(/\r\n/g, '\n');
  } catch {
    api.log('app.json: not found, nothing to do');
    return;
  }
  try {
    routes = await api.read('app/routes/api.ts');
  } catch {
    routes = '';
  }
  const spec = (() => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  })();
  if (spec !== null && typeof spec === 'object' && spec.public !== undefined) {
    const listed = Array.isArray(spec.public?.routes) && spec.public.routes.includes(ROUTE);
    api.log(listed ? 'app.json: "public" already lists GET /api/health' : 'app.json: already has "public"; if app/routes/api.ts serves GET /api/health, add it to "public.routes" by hand');
    return;
  }
  const next = declareHealth(text, routes);
  if (next === null) {
    api.log('app.json: no template health route to declare (or app.json has no top-level "models"): left as it is');
    return;
  }
  await api.write('app.json', next);
  api.log('app.json: "public.routes" lists GET /api/health (sb verify --strict)');
}
