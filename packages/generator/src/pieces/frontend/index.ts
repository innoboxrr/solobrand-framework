/**
 * Frontend pieces of the generator (F4, frontend sub-front).
 *
 * For each model with `ui !== false`, the React module the app's Vite
 * frontend mounts under `/app/<resource>`: typed API calls, list, detail and
 * form pages, routes behind RequireAuth, and es/en catalogs. App level: the
 * module list, the merged catalogs and the shared helpers. Every piece is pure:
 * same app.json, same bytes.
 */
import type { AppSpec, GeneratedFile, ModelSpec, PieceGenerator } from '../../contracts.js';
import { UnsafePathError } from '../backend/index.js';
import { apiFile } from './api.js';
import { crudCatalogs, formatFile, messagesFile, modulesIndex, supportFile } from './app.js';
import { formFile, hasForm } from './form.js';
import { moduleCatalogs } from './i18n.js';
import { listFile } from './list.js';
import { routesFile } from './routes.js';
import { showFile } from './show.js';
import { hasUi, uiModel, type UiModel } from './ui.js';

type ModelArg = { name: string; spec: ModelSpec } | null;

/** POSIX, relative, no `..`, no backslash: a file can only land inside `web/src/modules/`. */
const SAFE_PATH = /^web\/src\/modules\/(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9_][A-Za-z0-9_./-]*$/;

function checked(files: GeneratedFile[]): GeneratedFile[] {
  for (const f of files) if (!SAFE_PATH.test(f.path)) throw new UnsafePathError(f.path);
  return files;
}

function perModel(name: string, build: (m: UiModel) => GeneratedFile[]): PieceGenerator {
  return {
    name,
    generate(app: AppSpec, model: ModelArg): GeneratedFile[] {
      if (model === null || !hasUi(model.spec)) return [];
      return checked(build(uiModel(app, model.name, model.spec)));
    },
  };
}

export const frontendPieces: PieceGenerator[] = [
  perModel('react-api', (m) => [apiFile(m)]),
  perModel('react-list', (m) => (m.has('index') ? [listFile(m)] : [])),
  perModel('react-show', (m) => (m.has('show') ? [showFile(m)] : [])),
  perModel('react-form', (m) => (hasForm(m) ? [formFile(m)] : [])),
  perModel('react-routes', (m) => [routesFile(m)]),
  perModel('react-i18n', (m) => moduleCatalogs(m)),
  {
    name: 'react',
    generate(app: AppSpec, model: ModelArg): GeneratedFile[] {
      if (model !== null) return [];
      return checked([modulesIndex(app), messagesFile(app), supportFile(app), formatFile(), ...crudCatalogs(app)]);
    },
  },
];

/** Every frontend file for a spec, sorted by path (what the engine would collect). */
export function generateFrontend(app: AppSpec): GeneratedFile[] {
  const files: GeneratedFile[] = [];
  for (const piece of frontendPieces) {
    files.push(...piece.generate(app, null));
    for (const [name, spec] of Object.entries(app.models)) files.push(...piece.generate(app, { name, spec }));
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export { CRUD_KEYS, crudMessages, moduleMessages } from './i18n.js';
export { FORMAT_SOURCE } from './app.js';
export { uiModel, uiModels, type UiModel, type UiField } from './ui.js';
