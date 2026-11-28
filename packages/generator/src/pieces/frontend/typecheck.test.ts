/**
 * The generated frontend must compile with the template's strict web config
 * (plus noUnusedLocals), against the real React and react-router-dom types,
 * the template's real `web/src/i18n.ts` and `modules/types.ts`, and F6's real
 * `createApiClient` / `RequireAuth`. The kit components (Button, Input, Card,
 * Table, Modal, EmptyState, Badge) are not exported by @solobrand/react yet,
 * so they are declared here: those declarations ARE the props the generated
 * code relies on (README, "Kit props the modules use").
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

// Forward slashes: it is pasted into a TS string literal, where Windows backslashes would be escapes.
const REACT_SRC = join(repo, 'packages/react/src/index.ts').replace(/\\/g, '/');

// F6's real client, RequireAuth and types; the kit components it does not export yet are declared here.
const KIT = `import type { ChangeEvent, ReactNode } from 'react';
export { createApiClient, RequireAuth } from '${REACT_SRC}';
export type { ApiClient, ApiError } from '${REACT_SRC}';
export function Button(props: {
  readonly children?: ReactNode;
  readonly type?: 'button' | 'submit' | 'reset';
  readonly variant?: 'primary' | 'secondary' | 'danger';
  readonly disabled?: boolean;
  readonly onClick?: () => void;
}): ReactNode;
export function Input(props: {
  readonly label: string;
  readonly name: string;
  readonly type?: string;
  readonly value: string;
  readonly onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  readonly error?: string | undefined;
  readonly required?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number | string;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly inputMode?: 'numeric' | 'decimal' | 'text';
}): ReactNode;
export function Card(props: { readonly children?: ReactNode }): ReactNode;
export function Table(props: { readonly children?: ReactNode }): ReactNode;
export function Badge(props: { readonly children?: ReactNode }): ReactNode;
export function Modal(props: { readonly open: boolean; readonly title: string; readonly onClose: () => void; readonly children?: ReactNode }): ReactNode;
export function EmptyState(props: { readonly title: string; readonly description?: string; readonly action?: ReactNode }): ReactNode;
`;

// Proves the stubs resolved (against \`any\` these expectations would be unused and fail).
const SENTINEL = `import { Button } from '@solobrand/react';
import { reservaApi } from './modules/reservas/api.js';
import { toInput } from './modules/reservas/ReservaForm.js';
// @ts-expect-error variant is a closed set
export const b = <Button variant="nope" />;
// @ts-expect-error show takes a numeric id
void reservaApi.show('1');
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
  put('stubs/kit.d.ts', KIT);
  if (sentinel) put('web/src/sentinel.tsx', SENTINEL);
  const web = JSON.parse(readFileSync(join(repo, 'templates/app/web/tsconfig.json'), 'utf8')) as { compilerOptions: Record<string, unknown> };
  const tsconfig = {
    compilerOptions: {
      ...web.compilerOptions,
      types: [],
      noUnusedLocals: true,
      paths: { '@solobrand/react': ['./stubs/kit.d.ts'] },
    },
    include: ['web/src', 'stubs'],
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
  it('fixtures/reservas.app.json (with sentinels)', () => {
    const spec = JSON.parse(readFileSync(join(here, '../../../fixtures/reservas.app.json'), 'utf8')) as AppSpec;
    expect(typecheck(spec, true)).toBe('');
  }, 120_000);

  it('a spec with every field type, hidden fields, partial actions and one locale', () => {
    expect(typecheck(KITCHEN_SINK, false)).toBe('');
  }, 120_000);

  it('an app with no UI models', () => {
    expect(typecheck({ app: 'empty', models: { Mesa: { fields: { n: 'integer' }, ui: false } } }, false)).toBe('');
  }, 120_000);
});
