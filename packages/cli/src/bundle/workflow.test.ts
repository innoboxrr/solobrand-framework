import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** templates/github-actions/solobrand-deploy.yml: the job that holds an app's deploy token. */
const FILE = fileURLToPath(new URL('../../../../templates/github-actions/solobrand-deploy.yml', import.meta.url));
const text = await readFile(FILE, 'utf8');
const lines = text.split('\n');

/** The step block (from its `- name:`/`- uses:` line to the next step) containing `needle`. */
function stepOf(needle: string): string {
  const at = lines.findIndex((l) => l.includes(needle));
  let start = at;
  while (start > 0 && !/^\s{6}- /.test(lines[start] ?? '')) start--;
  let end = at + 1;
  while (end < lines.length && !/^\s{6}- /.test(lines[end] ?? '')) end++;
  return lines.slice(start, end).join('\n');
}

describe('solobrand-deploy.yml (SEC-010 applied to the app deploy job)', () => {
  it('every action is pinned to a full commit SHA', () => {
    const uses = [...text.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)].map((m) => m[1] ?? '');
    expect(uses.length).toBeGreaterThanOrEqual(3);
    for (const u of uses) expect(u).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
  });

  it('installs without dependency scripts and checkout keeps no credentials', () => {
    const installs = [...text.matchAll(/npm (ci|install)\b.*/g)].map((m) => m[0]);
    expect(installs.length).toBeGreaterThan(0);
    for (const i of installs) expect(i).toContain('--ignore-scripts');
    expect(stepOf('actions/checkout@')).toMatch(/persist-credentials:\s*false/);
  });

  it('the token is read-only and the deploy secret lives only in the deploy step, on main pushes', () => {
    expect(text).toMatch(/^permissions:\s*\n\s+contents:\s*read\s*$/m);
    expect(text).not.toMatch(/:\s*write/);
    const uses = text.match(/secrets\.SOLOBRAND_DEPLOY_TOKEN/g) ?? [];
    expect(uses).toHaveLength(1);
    const deploy = stepOf('secrets.SOLOBRAND_DEPLOY_TOKEN');
    expect(deploy).toContain('sb deploy');
    expect(deploy).toMatch(/if:\s*github\.event_name != 'pull_request' && github\.ref == 'refs\/heads\/main'/);
    expect(text).not.toContain('pull_request_target');
  });

  it('tests and builds before deploying', () => {
    const order = ['npx sb test', 'npx sb build', 'npx sb deploy'].map((c) => text.indexOf(c));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
