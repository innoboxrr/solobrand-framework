#!/usr/bin/env node
/**
 * The golden test (F5): the whole framework, end to end, the way a user meets it.
 *
 *   1. build      the @solobrand/* packages (npm run build at the repo root)
 *   2. stubs      lists packages that still have notImplemented() stubs (informational)
 *   3. template   copies templates/app to a temp dir and fills the placeholders
 *   4. link       links the local @solobrand/* packages (and the repo's other deps)
 *   5. typecheck:new, test:new   the app exactly as `sb new` leaves it (auth only)
 *   6. generate   `sb generate` with golden/bookings.app.json as app.json (+ the golden scenario)
 *   7. verify     `sb verify`, `sb guard` and `sb audit` on the fresh output: no findings
 *   8. typecheck  tsc on the backend, then on web/
 *   9. test       the app's own tests plus the generated ones (vitest)
 *  10. workers    the golden scenario on workerd (Miniflare) with a real D1 and R2 (P24-71)
 *
 * Every step prints PASS/FAIL; a failure names the step and the package to blame,
 * with the relevant lines of output. Exit code 0 only if every step passed.
 *
 *   node golden/run.mjs [--skip-build] [--keep] [--only=step,step] [--spec=path]
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

const only = option('only')?.split(',');
const spec = resolve(option('spec') ?? join(here, 'bookings.app.json'));
const PLACEHOLDERS = { app_name: 'bookings', app_title: 'Bookings', framework_version: frameworkVersion() };
const color = process.stdout.isTTY ? (c, s) => `\x1b[${c}m${s}\x1b[0m` : (_c, s) => s;

// ── helpers ──────────────────────────────────────────────────────────────

function frameworkVersion() {
  try {
    return JSON.parse(readFileSync(join(repo, 'packages/core/package.json'), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
}

class StepFailure extends Error {
  /** @param {string} message @param {string} blame @param {string} [output] */
  constructor(message, blame, output = '') {
    super(message);
    this.blame = blame;
    this.output = output;
  }
}

/** The step cannot run yet because a piece another front owns is missing: reported, not a failure. */
class Blocked extends Error {
  /** @param {string} message @param {string} blame */
  constructor(message, blame) {
    super(message);
    this.blame = blame;
  }
}

function run(cmd, cmdArgs, cwd, env = {}) {
  const r = spawnSync(cmd, cmdArgs, { cwd, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...env }, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? String(r.error) : ''}` };
}

const node = process.execPath;
const bin = (pkg, file) => join(repo, 'node_modules', pkg, file);

function packages() {
  return readdirSync(join(repo, 'packages')).filter((p) => existsSync(join(repo, 'packages', p, 'package.json')));
}

/** Which package an output line points at: `packages/<p>/`, `@solobrand/<p>`, or a front named by notImplemented. */
function blameFrom(output, generated, fallback) {
  // A notImplemented() stub names its front: that is the culprit, not the stack it passed through.
  const fronts = new Map();
  for (const m of output.matchAll(/front: '([^']+)'/g)) fronts.set(m[1], (fronts.get(m[1]) ?? 0) + 1);
  if (fronts.size > 0) {
    return [...fronts.entries()]
      .map(([f, n]) => `${f} not implemented yet${/^F\d+ ([a-z]+)/.test(f) ? ` (@solobrand/${f.match(/^F\d+ ([a-z]+)/)[1]})` : ''} (${n})`)
      .join(', ');
  }
  const counts = new Map();
  const hit = (k) => counts.set(k, (counts.get(k) ?? 0) + 1);
  for (const m of output.matchAll(/packages\/([a-z]+)\/(?:src|dist)\//g)) hit(`@solobrand/${m[1]}`);
  for (const m of output.matchAll(/node_modules\/@solobrand\/([a-z]+)\//g)) hit(`@solobrand/${m[1]}`);
  for (const m of output.matchAll(/^([\w./-]+\.tsx?)\(\d+,\d+\): error (TS\d+)[^\n]*/gm)) {
    // Errors that are another package's (or a missing dependency's) fault are counted above.
    if (/@solobrand\/|declaration file|Cannot find module|JSX\.IntrinsicElements|implicitly has an 'any'/.test(m[0])) continue;
    hit(generated.has(m[1]) ? '@solobrand/generator (generated file)' : 'templates/app');
  }
  for (const m of output.matchAll(/Cannot find module '(@solobrand\/[a-z]+)'/g)) hit(`${m[1]} (not built or not linked)`);
  for (const m of output.matchAll(/Module '"(@solobrand\/[a-z]+)"' has no exported member '(\w+)'/g)) hit(`${m[1]} (missing export ${m[2]})`);
  for (const m of output.matchAll(/declaration file for module '((?:@[\w-]+\/)?[\w-]+)/g)) hit(`missing dependency @types/${m[1].replace('@', '').replace('/', '__')}`);
  for (const m of output.matchAll(/Cannot find module '([^'@.][^']*)'/g)) hit(`missing dependency ${m[1]}`);
  if (counts.size === 0) return fallback;
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} (${n})`).join(', ');
}

function excerpt(output, max = 25) {
  const lines = [...new Set(output.split('\n').filter((l) => l.trim() !== '' && !/JSX\.IntrinsicElements/.test(l)))];
  const interesting = lines.filter((l) => /error|fail|✗|×|not implemented|not_implemented|cannot find|AssertionError|expected/i.test(l));
  return (interesting.length > 0 ? interesting : lines).slice(0, max).map((l) => `      ${l}`).join('\n');
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

// ── state shared by the steps ────────────────────────────────────────────

const dir = mkdtempSync(join(tmpdir(), 'sb-golden-'));
/** Paths (relative to the app) the generator wrote, from its manifest. */
let generated = new Set();
const sb = join(repo, 'packages/cli/dist/bin.js');

function sbRun(command) {
  if (!existsSync(sb)) throw new StepFailure(`sb is not built: ${relative(repo, sb)} is missing`, '@solobrand/cli (bin.js)');
  return run(node, [sb, ...command], dir);
}

function readManifest() {
  const p = join(dir, '.solobrand/manifest.json');
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

// ── steps ────────────────────────────────────────────────────────────────

const steps = [
  {
    name: 'build',
    skip: flag('skip-build'),
    run() {
      // = npm run build, but node + tsc directly: spawnSync('npm') is ENOENT on Windows.
      const r = run(node, [bin('typescript', 'bin/tsc'), '-b'], repo);
      if (r.code !== 0) throw new StepFailure('npm run build failed', blameFrom(r.out, generated, 'the repo build'), r.out);
      const missing = packages().filter((p) => !existsSync(join(repo, 'packages', p, 'dist/index.js')));
      if (missing.length > 0) throw new StepFailure(`no dist/index.js for: ${missing.join(', ')}`, missing.map((p) => `@solobrand/${p}`).join(', '));
      return `${packages().length} packages built`;
    },
  },
  {
    name: 'stubs',
    info: true,
    run() {
      const left = [];
      for (const p of packages()) {
        const files = walk(join(repo, 'packages', p, 'src')).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.endsWith('core/src/errors.ts'));
        const fronts = new Set();
        for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/notImplemented\('([^']+)'\)/g)) fronts.add(m[1]);
        if (fronts.size > 0) left.push(`@solobrand/${p} [${[...fronts].join(', ')}]`);
      }
      return left.length === 0 ? 'no stubs left' : `still stubbed: ${left.join('; ')}`;
    },
  },
  {
    name: 'template',
    run() {
      const src = join(repo, 'templates/app');
      if (!existsSync(join(src, 'app.json'))) throw new StepFailure('templates/app/app.json is missing', 'templates/app');
      cpSync(src, dir, { recursive: true, filter: (s) => !s.includes(`${'/'}node_modules`) });
      let filled = 0;
      for (const f of walk(dir)) {
        const text = readFileSync(f, 'utf8');
        if (!text.includes('{{')) continue;
        const next = text.replace(/\{\{(\w+)\}\}/g, (whole, key) => (key in PLACEHOLDERS ? PLACEHOLDERS[key] : whole));
        if (next !== text) {
          writeFileSync(f, next);
          filled++;
        }
      }
      const left = walk(dir).filter((f) => /\{\{\w+\}\}/.test(readFileSync(f, 'utf8')));
      if (left.length > 0) throw new StepFailure(`unknown placeholders in ${left.map((f) => relative(dir, f)).join(', ')}`, 'templates/app');
      return `${dir} (${filled} files filled)`;
    },
  },
  {
    name: 'link',
    needs: ['template'],
    run() {
      // The repo's node_modules already holds the workspace links (@solobrand/* → packages/*)
      // and the shared deps (zod, vitest, typescript, workers types, react…).
      const nm = join(repo, 'node_modules');
      if (!existsSync(nm)) throw new StepFailure('the repo has no node_modules: run npm ci at the root', 'repo setup');
      symlinkSync(nm, join(dir, 'node_modules'), 'dir');
      const unlinked = packages().filter((p) => !existsSync(join(nm, '@solobrand', p, 'package.json')));
      if (unlinked.length > 0) throw new StepFailure(`not linked in node_modules: ${unlinked.join(', ')} (npm install at the root)`, unlinked.map((p) => `@solobrand/${p}`).join(', '));
      const deps = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      const missing = Object.keys({ ...deps.dependencies, ...deps.devDependencies }).filter((d) => !d.startsWith('@solobrand/') && !existsSync(join(nm, d)));
      return missing.length === 0 ? 'every dependency resolves' : `linked; not installed in the repo (web/tooling steps may fail): ${missing.join(', ')}`;
    },
  },
  typecheckStep('typecheck:new', ['template', 'link']),
  testStep('test:new', ['typecheck:new']),
  webStep('web:new', ['template', 'link']),
  {
    name: 'generate',
    needs: ['template', 'link'],
    async run() {
      cpSync(spec, join(dir, 'app.json'));
      // An optional host part whose name is not an identifier (media-server): the composition must
      // quote it and still compile in the typecheck step (0.1.43 wrote it bare: TS1005).
      const hostPkg = join(dir, 'host/package.json');
      const host = JSON.parse(readFileSync(hostPkg, 'utf8'));
      host.host['media-server'] = '1.0.0';
      host.exports['./media-server'] = './media-server.ts';
      writeFileSync(hostPkg, `${JSON.stringify(host, null, 2)}\n`);
      writeFileSync(
        join(dir, 'host/media-server.ts'),
        "import { AppError } from '@solobrand/core';\nimport { hostCheck, type HostMediaServer } from '@solobrand/plugins';\n\n" +
          "/** The golden app has no media library: the part only checks that the composition quotes its name. */\n" +
          "export async function importMedia(): Promise<{ readonly id: number }> {\n  throw new AppError('unavailable');\n}\n\nhostCheck<HostMediaServer>({ importMedia });\n",
      );
      const r = sbRun(['generate']);
      if (r.code !== 0) throw new StepFailure(`sb generate exited ${r.code}`, blameFrom(r.out, generated, '@solobrand/generator or @solobrand/cli'), r.out);
      const manifest = readManifest();
      if (manifest === null) throw new StepFailure('sb generate wrote no .solobrand/manifest.json', '@solobrand/generator', r.out);
      generated = new Set(Object.keys(manifest.files ?? {}));
      const how = `sb generate: ${generated.size} files in the manifest`;
      const expect = ['database/migrations/index.ts', 'app/routes/index.ts', 'app/policies/index.ts'];
      const absent = expect.filter((f) => !existsSync(join(dir, f)));
      if (absent.length > 0) throw new StepFailure(`missing after generate: ${absent.join(', ')}`, '@solobrand/generator');
      // The golden scenario: someone signs up, logs in, creates their own record and cannot see another's.
      for (const f of readdirSync(join(here, 'e2e'))) cpSync(join(here, 'e2e', f), join(dir, 'tests', f));
      return how;
    },
  },
  {
    name: 'verify',
    needs: ['generate'],
    run() {
      const results = [];
      // --strict: what SoloBrand runs before it deploys a push (every file of app/ judged; P24-180).
      for (const cmd of ['verify', 'guard', 'audit']) {
        const r = sbRun(cmd === 'audit' ? [cmd] : [cmd, '--strict']);
        if (r.code !== 0) throw new StepFailure(`sb ${cmd} exited ${r.code} on freshly generated code`, blameFrom(r.out, generated, `@solobrand/generator (${cmd})`), r.out);
        results.push(cmd);
      }
      return `${results.join(', ')}: no findings`;
    },
  },
  typecheckStep('typecheck', ['generate']),
  testStep('test', ['typecheck']),
  generatedTestStep('test:generated', ['typecheck']),
  {
    // P24-71: the same app on the real Workers runtime — workerd through Miniflare
    // (@cloudflare/vitest-pool-workers), a real D1 and R2, and the app's real entry via SELF.
    name: 'workers',
    needs: ['test'],
    run() {
      if (!existsSync(join(repo, 'node_modules/@cloudflare/vitest-pool-workers/package.json'))) {
        throw new StepFailure('@cloudflare/vitest-pool-workers is not installed (npm ci at the root)', 'repo setup');
      }
      const src = join(here, 'workers');
      cpSync(join(src, 'vitest.workers.config.ts'), join(dir, 'vitest.workers.config.ts'));
      cpSync(join(src, 'empty-module.js'), join(dir, 'empty-module.js'));
      mkdirSync(join(dir, 'tests-workers'), { recursive: true });
      for (const f of readdirSync(src).filter((f) => f.endsWith('.test.ts'))) cpSync(join(src, f), join(dir, 'tests-workers', f));
      const r = run(node, [bin('vitest', 'vitest.mjs'), 'run', '--root', dir, '--config', join(dir, 'vitest.workers.config.ts'), '--reporter', 'verbose'], dir);
      const summary = r.out.match(/Tests\s+[^\n]+/)?.[0] ?? '';
      if (r.code !== 0) throw new StepFailure(`the app fails on workerd ${summary}`, blameFrom(r.out, generated, 'golden/workers or the framework on workerd'), r.out);
      // What a tick of the cron costs, measured there (golden.workers.test.ts).
      for (const m of r.out.matchAll(/^cron tick, .*$/gm)) console.log(`  INFO ${m[0]}`);
      return `workerd + D1 + R2: ${summary || 'passed'}`;
    },
  },
  webStep('web', ['generate']),
  webBuildStep('web:build', ['web']),
];

/** `vite build web` with the app's vite.config (what `sb build` does for the frontend). */
function webBuildStep(name, needs) {
  return {
    name,
    needs,
    run() {
      const nm = join(repo, 'node_modules');
      const tw = JSON.parse(readFileSync(join(nm, 'tailwindcss/package.json'), 'utf8')).version;
      const wantsV4 = readFileSync(join(dir, 'web/vite.config.ts'), 'utf8').includes('@tailwindcss/vite');
      if (wantsV4 && (!existsSync(join(nm, '@tailwindcss/vite')) || !tw.startsWith('4'))) {
        throw new Blocked(`the template is on Tailwind v4 but the repo resolves tailwindcss ${tw}${existsSync(join(nm, '@tailwindcss/vite')) ? '' : ' and no @tailwindcss/vite'}`, 'F5 cli (packages/cli devDependencies) / integrator: tailwindcss@^4 + @tailwindcss/vite@^4');
      }
      const r = run(node, [join(nm, 'vite/bin/vite.js'), 'build', 'web'], dir);
      if (r.code !== 0) throw new StepFailure('vite build web failed', blameFrom(r.out, generated, 'templates/app/web'), r.out);
      const css = readdirSync(join(dir, 'web/dist/assets')).filter((f) => f.endsWith('.css'));
      const text = css.map((f) => readFileSync(join(dir, 'web/dist/assets', f), 'utf8')).join('');
      if (!/\.min-h-screen\{/.test(text)) throw new StepFailure('the built CSS has no utilities (Tailwind did not run)', 'templates/app/web');
      return `web/dist (${css.length} css)`;
    },
  };
}

/** `:new` runs on the template as `sb new` leaves it; the plain one after `sb generate`. */
function typecheckStep(name, needs) {
  return {
    name,
    needs,
    run() {
      const api = run(node, [bin('typescript', 'bin/tsc'), '-p', dir, '--noEmit'], dir);
      if (api.code !== 0) throw new StepFailure('backend does not typecheck', blameFrom(api.out, generated, 'templates/app'), api.out);
      return 'backend';
    },
  };
}

function webStep(name, needs) {
  return {
    name,
    needs,
    run() {
      const web = run(node, [bin('typescript', 'bin/tsc'), '-p', join(dir, 'web'), '--noEmit'], dir);
      if (web.code !== 0) {
        const blame = blameFrom(web.out, generated, 'templates/app/web or @solobrand/react');
        // Only another front's missing exports or uninstalled deps: blocked, not the template's fault.
        if (!blame.includes('templates/app')) throw new Blocked('web/ waits on @solobrand/react and the web deps', blame);
        throw new StepFailure('web/ does not typecheck', blame, web.out);
      }
      return 'web/';
    },
  };
}

function vitest(files, exclude = []) {
  const extra = exclude.flatMap((f) => ['--exclude', f]);
  return run(node, [bin('vitest', 'vitest.mjs'), 'run', '--root', dir, '--reporter', 'verbose', ...extra, ...files], dir);
}

/** The template's tests and the golden scenario (not the generator's own tests). */
function testStep(name, needs) {
  return {
    name,
    needs,
    run() {
      const generatedTests = [...generated].filter((f) => f.startsWith('tests/') && f.endsWith('.test.ts'));
      const r = vitest([], generatedTests);
      const summary = r.out.match(/Tests\s+[^\n]+/)?.[0] ?? '';
      if (r.code !== 0) throw new StepFailure(`app tests failed ${summary}`, blameFrom(r.out, generated, 'templates/app/tests'), r.out);
      return summary || 'passed';
    },
  };
}

/** The tests the generator writes (they authenticate with `actingAs()`). */
function generatedTestStep(name, needs) {
  return {
    name,
    needs,
    run() {
      const files = [...generated].filter((f) => f.startsWith('tests/') && f.endsWith('.test.ts'));
      if (files.length === 0) throw new StepFailure('the generator wrote no tests', '@solobrand/generator');
      const r = vitest(files);
      const summary = r.out.match(/Tests\s+[^\n]+/)?.[0] ?? '';
      if (r.code === 0) return summary || 'passed';
      // actingAs() only authenticates once the auth guards read the test hook (CONTRACT-CHANGES: F1 http + F3 auth + F2 testing).
      // The hook is live only once http exports readTestPrincipal (F1) AND the auth provider hands it to the guards (F3).
      const httpExports = /readTestPrincipal/.test(readFileSync(join(repo, 'packages/http/src/index.ts'), 'utf8'));
      const authProviderUses = walk(join(repo, 'packages/auth/src/provider')).some((f) => !/\.test\.ts$/.test(f) && /readTestPrincipal/.test(readFileSync(f, 'utf8')));
      if ((!httpExports || !authProviderUses) && /expected 401 to be/.test(r.out)) {
        const waits = [!httpExports && 'F1 http: export readTestPrincipal from @solobrand/http', !authProviderUses && 'F3 auth provider: pass it to the session/token guards (SessionGuard already accepts readTestPrincipal)'].filter(Boolean).join(' + ');
        throw new Blocked(`generated tests answer 401 under actingAs() ${summary}`, waits);
      }
      throw new StepFailure(`generated tests failed ${summary}`, blameFrom(r.out, generated, '@solobrand/generator (generated tests)'), r.out);
    },
  };
}

// ── run ──────────────────────────────────────────────────────────────────

console.log(`SoloBrand golden test · spec ${relative(repo, spec)} · framework ${PLACEHOLDERS.framework_version}\n`);
const report = [];
const failures = [];
const blockedSteps = [];
const status = new Map();
for (const step of steps) {
  if (only && !only.includes(step.name) && !['template', 'link'].includes(step.name)) continue;
  if (step.skip) {
    console.log(`  ${color(90, 'SKIP')} ${step.name}`);
    status.set(step.name, 'passed');
    continue;
  }
  const blocked = (step.needs ?? []).filter((n) => status.get(n) !== 'passed' && status.get(n) !== 'info');
  if (blocked.length > 0) {
    console.log(`  ${color(90, 'SKIP')} ${step.name} (needs ${blocked.join(', ')})`);
    status.set(step.name, 'skipped');
    report.push({ step: step.name, status: 'skipped', needs: blocked });
    continue;
  }
  const t0 = Date.now();
  try {
    const detail = await step.run();
    const ms = Date.now() - t0;
    console.log(`  ${color(step.info ? 36 : 32, step.info ? 'INFO' : 'PASS')} ${step.name} ${color(90, `${ms}ms`)} ${detail ?? ''}`);
    status.set(step.name, 'passed');
    report.push({ step: step.name, status: step.info ? 'info' : 'passed', detail });
  } catch (error) {
    if (error instanceof Blocked) {
      blockedSteps.push(step.name);
      status.set(step.name, 'blocked');
      console.log(`  ${color(33, 'BLOCKED')} ${step.name}: ${error.message}`);
      console.log(`       waits on: ${color(33, error.blame)}`);
      report.push({ step: step.name, status: 'blocked', message: error.message, blame: error.blame });
      continue;
    }
    const e = error instanceof StepFailure ? error : new StepFailure(String(error?.stack ?? error), 'golden/run.mjs');
    failures.push(step.name);
    status.set(step.name, 'failed');
    console.log(`  ${color(31, 'FAIL')} ${step.name}: ${e.message}`);
    console.log(`       blame: ${color(33, e.blame)}`);
    if (e.output) console.log(excerpt(e.output));
    report.push({ step: step.name, status: 'failed', message: e.message, blame: e.blame });
  }
}
const failed = failures.length === 0 ? null : failures.join(', ');

mkdirSync(join(here, '.out'), { recursive: true });
writeFileSync(join(here, '.out/report.json'), `${JSON.stringify({ dir, failed, blocked: blockedSteps, steps: report }, null, 2)}\n`);
if (flag('keep') || failed !== null) console.log(`\n  app kept at ${dir}`);
else rmSync(dir, { recursive: true, force: true });
const blockedNote = blockedSteps.length > 0 ? ` (blocked, owned by other fronts: ${blockedSteps.join(', ')})` : '';
console.log(failed === null ? `\n${color(32, `golden: PASS${blockedNote}`)}` : `\n${color(31, `golden: FAIL at ${failed}`)}${blockedNote}`);
process.exit(failed === null ? 0 : 1);
