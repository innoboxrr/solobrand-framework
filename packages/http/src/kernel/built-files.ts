/**
 * The frontend's built files (`/assets/<name>-<hash>.js`), served through the Worker (P24-310).
 *
 * Cloudflare's own answer for a file that is not there is `index.html` with a 200 (the app is a
 * single page). For a page that is right; for a script it is a blank page: while a version is being
 * published, the HTML of one version asks for files only the other one has. So `sb build` sends
 * `/assets/*` to the Worker, and here a missing file is a 404 nobody may cache. The page's own
 * `sb-recover.js` (@solobrand/cli) then loads the page again.
 *
 * It answers before the app boots: a file costs no database and no provider.
 */
export const BUILT_FILES = '/assets/';

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

const missing = (status: 404 | 503): Response => new Response(null, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

/** The answer for a built file, or null when the request is not for one (or the app has no built frontend). */
export async function builtFile(request: Request, env: Readonly<Record<string, unknown>>): Promise<Response | null> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const path = new URL(request.url).pathname;
  if (!path.startsWith(BUILT_FILES)) return null;
  const assets = env['ASSETS'] as Partial<AssetsBinding> | undefined;
  if (typeof assets?.fetch !== 'function') return null;
  let res: Response;
  try {
    res = await assets.fetch(request);
  } catch {
    return missing(503);
  }
  // `index.html` in its place: the file is not in this version.
  const html = (res.headers.get('Content-Type') ?? '').toLowerCase().includes('text/html');
  if (res.status === 404 || (html && !/\.html?$/i.test(path))) return missing(404);
  return res;
}
