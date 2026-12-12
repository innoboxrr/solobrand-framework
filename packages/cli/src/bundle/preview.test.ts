/** `sb build --preview` (P24-212): the Studio's Alt+click → file and line, only in a preview build. */
import { cp, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';
import { createSchema } from '@solobrand/db';
import { annotateJsx, buildApp, BUILD_DIR, PREVIEW_ATTRIBUTE, PREVIEW_MESSAGE, type SchemaFactory } from './index.js';

const FIXTURE = fileURLToPath(new URL('./__fixtures__/app', import.meta.url));
const schemaFactory = createSchema as unknown as SchemaFactory;
const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

// Classic JSX with a local `h`: the fixture has no react to resolve.
const APP_TSX = `/** @jsxRuntime classic */
/** @jsx h */
const h = (tag: unknown, props: unknown, ...children: unknown[]) => ({ tag, props, children });
const Card = (p: { title: string }) => <section className="card">{p.title}</section>;
export const view = (
  <div id="root-view">
    <Card title="x" />
    <img src="/a.png" alt="" />
  </div>
);
`;

async function appWithJsx(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sb-preview-'));
  dirs.push(dir);
  await cp(FIXTURE, dir, { recursive: true });
  await writeFile(join(dir, 'web/App.tsx'), APP_TSX);
  const main = await readFile(join(dir, 'web/main.ts'), 'utf8');
  await writeFile(join(dir, 'web/main.ts'), `import { view } from './App';\n(globalThis as Record<string, unknown>).view = view;\n${main}`);
  return dir;
}

async function builtText(app: string): Promise<string> {
  const root = join(app, BUILD_DIR, 'assets');
  const out: string[] = [];
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      if (e.isDirectory()) await walk(join(d, e.name));
      else out.push(await readFile(join(d, e.name), 'utf8'));
    }
  };
  await walk(root);
  return out.join('\n');
}

describe('annotateJsx', () => {
  it('marks native elements with path:line:column (1-based), never components, never twice', () => {
    const out = annotateJsx(ts, APP_TSX, 'web/App.tsx', 'App.tsx') ?? '';
    expect(out).toContain(`<section ${PREVIEW_ATTRIBUTE}={"web/App.tsx:4:40"}`);
    expect(out).toContain(`<div ${PREVIEW_ATTRIBUTE}={"web/App.tsx:6:3"}`);
    expect(out).toContain(`<img ${PREVIEW_ATTRIBUTE}={"web/App.tsx:8:5"}`);
    expect(out).not.toMatch(/<Card data-sb-src/);
    expect(annotateJsx(ts, out, 'web/App.tsx', 'App.tsx')).toBeNull();
    // A path with quotes or braces stays a plain string.
    expect(annotateJsx(ts, 'const a = <p />;', 'web/"x}.tsx', 'x.tsx')).toContain(`{"web/\\"x}.tsx:1:11"}`);
  });
});

describe('sb build --preview (real Vite)', () => {
  it('a normal build carries neither the attribute nor the runtime; a preview build carries both', async () => {
    const app = await appWithJsx();
    await buildApp({ cwd: app, createSchema: schemaFactory });
    const normal = await builtText(app);
    expect(normal).toContain('root-view');
    expect(normal).not.toContain(PREVIEW_ATTRIBUTE);
    expect(normal).not.toContain(PREVIEW_MESSAGE);

    // Built through a link to the app: its path is not its real path, as Windows' 8.3 temp dirs
    // (C:\\Users\\RUNNER~1\\…) are on GitHub's runners. The attribute still names web/App.tsx.
    const linked = `${app}-link`;
    dirs.push(linked);
    await symlink(app, linked, 'junction');
    await buildApp({ cwd: linked, createSchema: schemaFactory, preview: true });
    const preview = await builtText(app);
    expect(preview).toContain('web/App.tsx:6:3');
    expect(preview).toContain(PREVIEW_MESSAGE);
    expect(preview).toContain('document.referrer');
    // The runtime is bundled, never an inline script (the page's CSP allows scripts by nonce/file).
    const html = await readFile(join(app, BUILD_DIR, 'assets', 'index.html'), 'utf8');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>\s*\S/);
  }, 120_000);
});
