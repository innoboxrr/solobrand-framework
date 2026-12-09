/** page_unprotected (advisory): HTML from env.ASSETS served by the Worker without createPageSecurity. */
import { describe, expect, it } from 'vitest';
import { memoryFileSystem } from '../engine/fs.js';
import { checkPageSecurity } from './page-security.js';

const serving = "export async function servePage(req: Request, env: any) {\n  const res = await env.ASSETS.fetch(req);\n  if (!(res.headers.get('content-type') ?? '').includes('text/html')) return res;\n  return res;\n}\n";

describe('checkPageSecurity', () => {
  it('warns (advisory) where the Worker serves HTML from ASSETS and nothing uses createPageSecurity', async () => {
    const r = await checkPageSecurity(memoryFileSystem({ 'app/site/page.ts': serving }), '');
    expect(r).toMatchObject([{ kind: 'page_unprotected', path: 'app/site/page.ts', line: 2, advisory: true }]);
  });
  it('is quiet when the app uses createPageSecurity anywhere, or serves no HTML from ASSETS', async () => {
    const fs = memoryFileSystem({ 'app/site/page.ts': serving, 'app/site/security.ts': "export const pages = createPageSecurity({});\n" });
    expect(await checkPageSecurity(fs, '')).toEqual([]);
    expect(await checkPageSecurity(memoryFileSystem({ 'src/worker.ts': 'export default { fetch() { return new Response(); } };\n' }), '')).toEqual([]);
  });
});
