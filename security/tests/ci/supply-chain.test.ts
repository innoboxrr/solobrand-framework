/**
 * T-SC-1 — the release job holds `contents: write`, `id-token: write` (npm provenance) and
 * NPM_TOKEN. Everything that runs in it can publish @solobrand/* or push to main, so nothing
 * mutable may run there. (Node-only test: it reads the workflow file.)
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../../${p}`, import.meta.url).href), 'utf8');
const release = read('.github/workflows/release.yml');
const ci = read('.github/workflows/ci.yml');
const uses = (yml: string) => [...yml.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map((m) => m[1] ?? '');

describe('workflow hygiene (T-SC-1)', () => {
  it('no pull_request_target / workflow_run (untrusted code with secrets)', () => {
    for (const y of [ci, release]) expect(y).not.toMatch(/pull_request_target|workflow_run/);
  });

  it('top-level permissions are read-only', () => {
    for (const y of [ci, release]) expect(y).toMatch(/^permissions:\s*\n\s+contents: read/m);
  });

  it('no ${{ github.event.* }} interpolated into a run: script', () => {
    for (const y of [ci, release]) expect(y).not.toMatch(/run:[^\n]*\$\{\{\s*github\.event\./);
  });

  it('the release job only runs in the canonical repository', () => {
    expect(release).toMatch(/if: >-\s*\n\s*github\.repository == 'innoboxrr\/solobrand-framework' &&/);
  });
});

describe('release job runs nothing mutable with write + publish credentials (T-SC-1)', () => {
  // SEC-010 (Fixed): every action is pinned to a 40-hex commit SHA; a moved tag runs nothing.
  it('SEC-010: every action in release.yml is pinned to a full commit SHA', () => {
    for (const u of uses(release)) expect(u, u).toMatch(/@[0-9a-f]{40}$/);
  });

  // SEC-010 (Fixed): install scripts never run in release.yml and checkout keeps no token in
  // .git/config; the job holding NPM_TOKEN installs nothing at all.
  it('SEC-010: npm ci runs with --ignore-scripts and checkout does not persist credentials', () => {
    expect(release).toMatch(/npm ci --ignore-scripts/);
    expect(release).toMatch(/persist-credentials: false/);
  });
});

describe('ci.yml runs pull-request code without mutable actions or install scripts (AUD-46)', () => {
  it('AUD-46: every action in ci.yml is pinned to a full commit SHA', () => {
    expect(uses(ci).length).toBeGreaterThan(0);
    for (const u of uses(ci)) expect(u, u).toMatch(/@[0-9a-f]{40}$/);
  });

  it('AUD-46: every npm ci in ci.yml runs with --ignore-scripts', () => {
    const installs = [...ci.matchAll(/run: npm ci[^\n]*/g)].map((m) => m[0]);
    expect(installs.length).toBeGreaterThan(0);
    for (const i of installs) expect(i, i).toMatch(/--ignore-scripts/);
  });

  it('AUD-46: the npm cache key of ci.yml is not the one the release jobs restore', () => {
    const cached = ci.match(/cache: npm/g)?.length ?? 0;
    expect(ci.match(/cache-dependency-path: \$\{\{ env\.CI_CACHE_FILES \}\}/g)?.length ?? 0).toBe(cached);
    expect(ci).toMatch(/CI_CACHE_FILES: \|\n\s+package-lock\.json\n\s+\.github\/workflows\/ci\.yml/);
    expect(release).not.toMatch(/CI_CACHE_FILES/);
  });

  it('AUD-46: a windows-latest leg builds and runs the suite', () => {
    const leg = /runs-on: windows-latest[\s\S]*?(?=\n {2}\S|$)/.exec(ci)?.[0] ?? '';
    expect(leg).toMatch(/npm run build/);
    expect(leg).toMatch(/npm test/);
  });
});
