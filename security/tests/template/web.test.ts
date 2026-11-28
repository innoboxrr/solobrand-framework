/** The template's frontend (templates/app/web) as `sb new` leaves it: AUD-11, AUD-12, AUD-16. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (p: string): string => readFileSync(fileURLToPath(new URL(`../../../templates/app/${p}`, import.meta.url).href), 'utf8');

describe('sign-out in the app layout (AUD-12)', () => {
  const layout = read('web/src/layouts/AppLayout.tsx');

  it('never drops a failed logout on the floor: the error is handled and shown', () => {
    expect(layout).not.toMatch(/void\s+logout\(\)/);
    expect(layout).toMatch(/logout\(\)\s*\.catch\(/);
    expect(layout).toMatch(/web\.nav\.logout_failed/);
  });

  it('the failure text exists in es and en', () => {
    for (const locale of ['es', 'en']) {
      const catalog = JSON.parse(read(`lang/${locale}.json`)) as Record<string, string>;
      expect(catalog['web.nav.logout_failed'], locale).toBeTruthy();
    }
  });
});
