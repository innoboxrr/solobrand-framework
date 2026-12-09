/**
 * page_unprotected (verify, advisory): the app serves HTML from `env.ASSETS` through its Worker but
 * never uses `createPageSecurity` of @solobrand/http, so those pages may go out without CSP,
 * X-Frame-Options or nosniff (web/public/_headers does not apply to what the Worker serves).
 * Advisory: it reads the source, it does not run it.
 */
import type { FileSystem } from '../contracts.js';
import { joinPath, listFiles } from '../engine/fs.js';
import { finding, type CheckFinding } from './support.js';

const ASSETS_FETCH = /\bASSETS\b[\s\S]{0,200}?\.fetch\s*\(|\bassets\s*\.\s*fetch\s*\(/;

export async function checkPageSecurity(fs: FileSystem, root: string): Promise<CheckFinding[]> {
  const files = [...(await listFiles(fs, root, 'src')), ...(await listFiles(fs, root, 'app'))].filter((p) => /\.(ts|tsx|js|mjs)$/.test(p) && !/\.test\.(ts|tsx|js)$/.test(p) && !p.endsWith('.generated.ts'));
  const serving: { path: string; line: number }[] = [];
  let protectedSomewhere = false;
  for (const path of files) {
    const text = await fs.read(joinPath(root, path));
    if (text === null) continue;
    if (/\bcreatePageSecurity\s*\(/.test(text)) protectedSomewhere = true;
    const m = ASSETS_FETCH.exec(text);
    if (m !== null && /text\/html/.test(text)) serving.push({ path, line: text.slice(0, m.index).split('\n').length });
  }
  if (protectedSomewhere) return [];
  return serving.map((s) => ({ ...finding('page_unprotected', s.path, 'generator.finding.page_unprotected', {}, s.line), advisory: true }));
}
