/**
 * Backend pieces of the generator (F4, backend sub-front).
 *
 * Each PieceGenerator is called once with `model = null` (app-level files) and
 * once per model; it returns [] for the calls it does not handle. Output is a
 * pure function of the spec: same app.json, same bytes.
 */
import type { AppSpec, GeneratedFile, ModelSpec, PieceGenerator } from '../../contracts.js';
import { actionRoutesFile, actionsContractTest, actionsFile, customActionFile } from './actions.js';
import { factoryFile } from './factory.js';
import { modelInfo, type ModelInfo } from './info.js';
import { migrationFile, migrationsIndex } from './migration.js';
import { modelFile } from './model.js';
import { policyFile } from './policy.js';
import { requestFile } from './requests.js';
import { routesFile } from './routes.js';
import { policiesIndex, routesIndex, supportFile, testSupportFile } from './support.js';
import { testFile } from './tests.js';

type ModelArg = { name: string; spec: ModelSpec } | null;

/** POSIX, relative, no `..`, no backslash, no absolute path: a file can only land inside the app. */
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9_][A-Za-z0-9_./-]*$/;

export class UnsafePathError extends Error {
  constructor(path: string) {
    super(`refusing to generate a file outside the app: ${JSON.stringify(path)}`);
    this.name = 'UnsafePathError';
  }
}

function checked(files: GeneratedFile[]): GeneratedFile[] {
  for (const f of files) if (!SAFE_PATH.test(f.path)) throw new UnsafePathError(f.path);
  return files;
}

function perModel(name: string, build: (app: AppSpec, m: ModelInfo) => GeneratedFile[]): PieceGenerator {
  return {
    name,
    generate(app: AppSpec, model: ModelArg): GeneratedFile[] {
      if (model === null) return [];
      return checked(build(app, modelInfo(app, model.name, model.spec)));
    },
  };
}

function perApp(name: string, build: (app: AppSpec) => GeneratedFile[]): PieceGenerator {
  return {
    name,
    generate(app: AppSpec, model: ModelArg): GeneratedFile[] {
      return model === null ? checked(build(app)) : [];
    },
  };
}

export const backendPieces: PieceGenerator[] = [
  perModel('migration', (app, m) => [migrationFile(app, m)]),
  perModel('model', (app, m) => [modelFile(app, m)]),
  perModel('request', (app, m) => m.actions.map((a) => requestFile(app, m, a))),
  perModel('policy', (app, m) => [policyFile(app, m)]),
  perModel('routes', (app, m) => [routesFile(app, m)]),
  perModel('factory', (app, m) => [factoryFile(app, m)]),
  perModel('test', (app, m) => [testFile(app, m)]),
  perApp('backend', (app) => [
    supportFile(),
    migrationsIndex(app),
    routesIndex(app),
    policiesIndex(app),
    testSupportFile(),
    actionsFile(app),
    actionsContractTest(app),
    ...Object.entries(app.actions ?? {}).map(([id, spec]) => customActionFile(app, id, spec)),
    ...[actionRoutesFile(app)].filter((f): f is GeneratedFile => f !== null),
  ]),
];

/** Every backend file for a spec, sorted by path (what the engine would collect). */
export function generateBackend(app: AppSpec): GeneratedFile[] {
  const files: GeneratedFile[] = [];
  for (const piece of backendPieces) {
    files.push(...piece.generate(app, null));
    for (const [name, spec] of Object.entries(app.models)) files.push(...piece.generate(app, { name, spec }));
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export { FieldSpecError, parseField } from './fields.js';
export { assertSafeModel, ModelSpecError } from './info.js';
