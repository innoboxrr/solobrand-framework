#!/usr/bin/env node
// AUD-44: copies the repo's templates/app into templates/app/ of this package, so the
// published @solobrand/cli carries the template `sb new` copies. `prepack` copies it and
// `postpack` (`--clean`) removes it again: left in the package, the template's own tests
// would run as part of the cli's suite.
//
// npm never publishes a file named `.gitignore` (it is always excluded), so it travels as
// `gitignore` and `sb new` names it back. Dependencies, tool state, build output and
// symlinks never travel.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
if (process.argv[2] === '--clean') {
  rmSync(join(root, 'templates'), { recursive: true, force: true });
  process.exit(0);
}
const src = process.argv[2] ?? join(root, '..', '..', 'templates', 'app');
const dest = process.argv[3] ?? join(root, 'templates', 'app');
const SKIP = new Set(['node_modules', '.wrangler', 'dist', 'coverage', '.git']);

rmSync(dest, { recursive: true, force: true });
let copied = 0;
function walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    const rel = relative(src, full).split(sep).join('/');
    if (rel === '.solobrand/build' || rel === '.solobrand/tmp' || rel === '.dev.vars') continue;
    const st = lstatSync(full);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      walk(full);
      continue;
    }
    const out = join(dest, dirname(rel), name === '.gitignore' ? 'gitignore' : name);
    mkdirSync(dirname(out), { recursive: true });
    copyFileSync(full, out);
    copied++;
  }
}
if (!existsSync(join(src, 'package.json'))) {
  console.error(`copy-template: no template at ${src}`);
  process.exit(1);
}
walk(src);
console.log(`copy-template: ${copied} file(s) from ${src}`);
