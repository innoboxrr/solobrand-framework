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
    expect(release).toMatch(/if: github\.repository == 'innoboxrr\/solobrand-framework'/);
  });
});

describe('release job runs nothing mutable with write + publish credentials (T-SC-1)', () => {
  // SEC-010: `changesets/action@v1`, `actions/checkout@v4`, `actions/setup-node@v4` are moving
  // tags; whoever controls the tag runs code with NPM_TOKEN and a write GITHUB_TOKEN.
  it.fails('SEC-010: every action in release.yml is pinned to a full commit SHA', () => {
    for (const u of uses(release)) expect(u, u).toMatch(/@[0-9a-f]{40}$/);
  });

  // SEC-010: `npm ci` runs every dependency's install scripts in the job that holds the
  // credentials; checkout leaves the write token in .git/config for them to read.
  it.fails('SEC-010: npm ci runs with --ignore-scripts and checkout does not persist credentials', () => {
    expect(release).toMatch(/npm ci --ignore-scripts/);
    expect(release).toMatch(/persist-credentials: false/);
  });
});
