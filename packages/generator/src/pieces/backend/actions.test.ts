/** The screen routes app.json's actions get (M6), and the middleware they declare (0.2.3). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AppSpec } from '../../contracts.js';
import { actionRoutesFile, customActionFile } from './actions.js';

const spec = JSON.parse(readFileSync(join(fileURLToPath(new URL('.', import.meta.url)), '../../../fixtures/bookings.app.json'), 'utf8')) as AppSpec;

describe('actionRoutesFile', () => {
  it('an action route runs the middleware its declaration names; without it, none is added', () => {
    const plain = actionRoutesFile(spec)?.contents ?? '';
    expect(plain).toContain("r.post('/api/bookings/:id/confirm', screenAction(");
    expect(plain).not.toContain('.middleware(');
    const actions = { ...spec.actions, 'bookings.confirm_booking': { ...spec.actions?.['bookings.confirm_booking'], middleware: ['public-form'] } } as AppSpec['actions'];
    const limited = actionRoutesFile({ ...spec, actions })?.contents ?? '';
    expect(limited).toMatch(/r\.post\('\/api\/bookings\/:id\/confirm', screenAction\(\w+\)\)\.middleware\('public-form'\);/);
  });
});

describe('0.2.5: hooks of an app.json action, its buyers and its body cap', () => {
  const base = { label: { es: 'X', en: 'X' }, risk: 'confirm', undone_by: 'irreversible' } as const;
  it('a record of the app\'s own tables gets a load hueco that answers null (a 404) until filled; every action an authorize hueco', () => {
    const file = customActionFile(spec, 'site.restore_revision', { ...base, record: 'SitePage', input: { rev: 'integer' }, who: { user: true }, route: 'POST /api/site/pages/:id/revisions/:rev/restore' }).contents;
    expect(file).toContain('// @hueco site.restore_revision.load');
    expect(file).toMatch(/@hueco site\.restore_revision\.load\n[\s\S]*return null;\n\s*\/\/ @fin-hueco/);
    expect(file).toContain('// @hueco site.restore_revision.authorize');
    expect(file.indexOf('async load(')).toBeLessThan(file.indexOf('async authorize('));
  });

  it('a buyer action is mounted under the buyers\' session, asking who the buyer is; body_limit caps its route', () => {
    const actions = {
      ...spec.actions,
      'addresses.save_address': { ...base, input: { line1: 'string|max:120' }, who: { buyer: true }, route: 'POST /api/buyer/addresses', status: 201 },
      'templates.import_template': { ...base, who: { user: true }, route: 'POST /api/site/templates/import', body_limit: 4194304 },
    } as AppSpec['actions'];
    const file = actionRoutesFile({ ...spec, actions })?.contents ?? '';
    expect(file).toContain("import { buyerOrSession, requestRunnerOptions, screenAction } from '@solobrand/actions';");
    expect(file).toContain("import { currentBuyer } from '@solobrand/buyers';");
    expect(file).toMatch(/router\.group\(\{ middleware: \['buyer'\] \}, \(r\) => \{\n\s+r\.post\('\/api\/buyer\/addresses', screenAction\(\w+, requestRunnerOptions, buyerOrSession\(currentBuyer\)\)\);/);
    expect(file).toMatch(/r\.post\('\/api\/site\/templates\/import', screenAction\(\w+\)\)\.bodyLimit\(4194304\);/);
    // Without buyer actions, nothing of @solobrand/buyers is imported.
    expect(actionRoutesFile(spec)?.contents ?? '').not.toContain('@solobrand/buyers');
  });
});

