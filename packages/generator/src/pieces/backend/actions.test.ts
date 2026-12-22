/** The screen routes app.json's actions get (M6), and the middleware they declare (0.2.3). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AppSpec } from '../../contracts.js';
import { actionRoutesFile } from './actions.js';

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
