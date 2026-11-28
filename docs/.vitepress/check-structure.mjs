// Checks docs/es and docs/en against .vitepress/structure.ts (the data of STRUCTURE.md):
// - every page exists in es (error) and in en (warning until the en console lands it);
// - no page outside the structure (error);
// - both locales have the same number of `##` headings per page (warning: the language
//   switch should land on the same section).
// Run: npm run check (exit 1 on errors).
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, '.vitepress/structure.ts'), 'utf8');
const paths = [...src.matchAll(/path: '([^']+)'/g)].map((m) => m[1]);

const errors = [];
const warnings = [];

function h2(file) {
  let inFence = false;
  const out = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    else if (!inFence && /^## /.test(line)) out.push(line.slice(3).trim());
  }
  return out;
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : name.endsWith('.md') ? [full] : [];
  });
}

for (const p of paths) {
  const es = join(root, 'es', `${p}.md`);
  const en = join(root, 'en', `${p}.md`);
  if (!existsSync(es)) errors.push(`missing es/${p}.md`);
  if (!existsSync(en)) warnings.push(`missing en/${p}.md`);
  if (existsSync(es) && existsSync(en)) {
    const a = h2(es).length;
    const b = h2(en).length;
    if (a !== b) warnings.push(`${p}: es has ${a} "##" headings, en has ${b}`);
  }
}

for (const lang of ['es', 'en']) {
  for (const file of walk(join(root, lang))) {
    const rel = relative(join(root, lang), file).replace(/\\/g, '/').replace(/\.md$/, '');
    if (rel !== 'index' && !rel.endsWith('README') && !paths.includes(rel)) errors.push(`${lang}/${rel}.md is not in STRUCTURE.md`);
  }
}

for (const w of warnings) console.warn(`warn  ${w}`);
for (const e of errors) console.error(`error ${e}`);
console.log(`${paths.length} pages · ${errors.length} errors · ${warnings.length} warnings`);
process.exit(errors.length ? 1 : 0);
