/**
 * The generated frontend must compile with the template's strict web config
 * (plus noUnusedLocals) against the real React and react-router-dom types,
 * the template's real `web/src/i18n.ts` and `modules/types.ts`, and the real
 * @solobrand/react (client, RequireAuth and the component kit, from source).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { AppSpec } from '../../contracts.js';
import { generateFrontend } from './index.js';

const here = dirname(fileURLToPath(import.meta.url));
/** Every field type, relations to User and to models without an index, hidden fields, partial actions, one locale. */
const KITCHEN_SINK = JSON.parse(readFileSync(join(here, '__fixtures__/kitchen-sink.app.json'), 'utf8')) as AppSpec;
const repo = resolve(here, '../../../../..');
const dir = join(repo, 'node_modules', '.cache', `sb-frontend-typecheck-${process.pid}`);

// Forward slashes: it is pasted into a tsconfig path, where Windows backslashes are fine, and kept POSIX for symmetry.
const REACT_SRC = join(repo, 'packages/react/src/index.ts').replace(/\\/g, '/');

// Proves the kit resolved (against \`any\` these expectations would be unused and fail).
const SENTINEL = `import { Button } from '@solobrand/react';
import { bookingApi } from './modules/bookings/api.js';
import { toInput } from './modules/bookings/BookingForm.js';
// @ts-expect-error variant is a closed set
export const b = <Button variant="nope" />;
// @ts-expect-error show takes a numeric id
void bookingApi.show('1');
// @ts-expect-error money is integer cents
export const total: string = toInput({}).input.total;
`;

function typecheck(spec: AppSpec, sentinel: boolean): string {
  rmSync(dir, { recursive: true, force: true });
  const put = (path: string, contents: string): void => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), contents);
  };
  for (const f of generateFrontend(spec)) put(f.path, f.contents);
  for (const f of ['web/src/i18n.ts', 'web/src/modules/types.ts']) put(f, readFileSync(join(repo, 'templates/app', f), 'utf8'));
  put('lang/es.json', '{ "app.name": "x" }\n');
  put('lang/en.json', '{ "app.name": "x" }\n');
  if (sentinel) put('web/src/sentinel.tsx', SENTINEL);
  const web = JSON.parse(readFileSync(join(repo, 'templates/app/web/tsconfig.json'), 'utf8')) as { compilerOptions: Record<string, unknown> };
  const tsconfig = {
    compilerOptions: {
      ...web.compilerOptions,
      types: [],
      noUnusedLocals: true,
      paths: { '@solobrand/react': [REACT_SRC] },
    },
    include: ['web/src'],
  };
  put('tsconfig.json', JSON.stringify(tsconfig, null, 2));
  try {
    execFileSync(process.execPath, [join(repo, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', dir], { encoding: 'utf8', stdio: 'pipe' });
    return '';
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return `${e.stdout ?? ''}${e.stderr ?? ''}` || String(error);
  }
}

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('generated frontend type-checks with the template web config', () => {
  it('fixtures/bookings.app.json (with sentinels)', () => {
    const spec = JSON.parse(readFileSync(join(here, '../../../fixtures/bookings.app.json'), 'utf8')) as AppSpec;
    expect(typecheck(spec, true)).toBe('');
  }, 120_000);

  it('a spec with every field type, hidden fields, partial actions and one locale', () => {
    expect(typecheck(KITCHEN_SINK, false)).toBe('');
  }, 120_000);

  it('an app with no UI models', () => {
    expect(typecheck({ app: 'empty', models: { DiningTable: { fields: { n: 'integer' }, ui: false } } }, false)).toBe('');
  }, 120_000);
});
