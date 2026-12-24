import { staticHeaders } from '../security/pages.js';

/**
 * The frontend's built files (`/assets/<name>-<hash>.js`), when they reach the Worker (P24-310).
 *
 * Cloudflare serves the ones of this version by itself. What gets here is a file it does not have
 * (while a version is being published, the HTML of one asks for files only the other one has), or one
 * that did not fit in `run_worker_first` (`rulesForFiles`, @solobrand/cli). The first is a 404 nobody may
 * cache, never `index.html` with a 200, which for a script is a blank page; the page's own
 * `sb-recover.js` then loads it again. The second goes out with the headers `web/public/_headers`
 * gives it when the Worker is not in between.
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
  const headers = new Headers(res.headers);
  for (const [name, value] of staticHeaders()) if (!headers.has(name)) headers.set(name, value);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
