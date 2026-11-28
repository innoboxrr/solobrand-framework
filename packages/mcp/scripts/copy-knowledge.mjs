#!/usr/bin/env node
// Copies the repo's docs/**/*.md into knowledge/docs/ so the published package
// carries the same Markdown as the docs site. Run by `build` and `prepack`.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2] ?? join(root, '..', '..', 'docs');
const dest = process.argv[3] ?? join(root, 'knowledge', 'docs');

rmSync(dest, { recursive: true, force: true });
let copied = 0;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== '.vitepress' && name !== 'node_modules') walk(full);
    }
    else if (name.toLowerCase().endsWith('.md')) {
      const out = join(dest, relative(src, full));
      mkdirSync(dirname(out), { recursive: true });
      cpSync(full, out);
      copied++;
    }
  }
}
if (existsSync(src)) walk(src);
console.log(`copy-knowledge: ${copied} file(s) from ${src}`);
