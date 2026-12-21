/**
 * `app/actions.generated.ts` (M5): every CRUD action of app.json as a declared action of
 * @solobrand/actions, run by its own FormRequest (`formRequestAction`). The screen keeps calling
 * the same routes with the same answers; the app's MCP and SoloBrand call the same code through the
 * runner. Nothing for the app to write: the declaration comes from the model (design §3.2).
 *
 *   index   → <module>.list_<plural>    read    safe
 *   show    → <module>.show_<singular>  read    safe
 *   store   → <module>.create_<singular> change safe     undone by delete (or irreversible + confirm)
 *   update  → <module>.update_<singular> change review   undone by itself
 *   destroy → <module>.delete_<singular> change confirm  irreversible
 *
 * `destroy` is `confirm` even with soft deletes until the framework generates a restore action.
 */
import type { ActionName, AppSpec, GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, key, q, render, type Lines } from './code.js';
import { stringLength, type Field } from './fields.js';
import { allModels, isPublic, ROW_ACTIONS, type ModelInfo } from './info.js';
import { snake, words } from './naming.js';
import { requestClass } from './requests.js';

export const ACTIONS_PATH = 'app/actions.generated.ts';

const VERB: Readonly<Record<ActionName, string>> = { index: 'list', show: 'show', store: 'create', update: 'update', destroy: 'delete' };
const METHOD: Readonly<Record<ActionName, string>> = { index: 'GET', show: 'GET', store: 'POST', update: 'PUT', destroy: 'DELETE' };

const LABEL: Readonly<Record<'es' | 'en', Readonly<Record<ActionName, string>>>> = {
  es: { index: 'Listar', show: 'Ver', store: 'Crear', update: 'Editar', destroy: 'Eliminar' },
  en: { index: 'List', show: 'View', store: 'Create', update: 'Edit', destroy: 'Delete' },
};

/** `bookings`, `line_items`: the module of a model's actions (its table, which is snake_case). */
export const actionModule = (m: ModelInfo): string => m.table;

/** The id of one CRUD action of a model: `bookings.create_booking`. */
export function crudActionId(m: ModelInfo, action: ActionName): string {
  const noun = action === 'index' ? m.table : snake(m.name);
  return `${actionModule(m)}.${VERB[action]}_${noun}`;
}

const humanize = (name: string): string => words(name).join(' ').replace(/^./, (c) => c.toUpperCase());

function label(m: ModelInfo, action: ActionName, locale: 'es' | 'en'): string {
  const labels = m.spec.labels?.[locale];
  const noun = action === 'index' ? (labels?.title ?? humanize(m.table)) : (labels?.singular ?? humanize(m.name));
  return `${LABEL[locale][action]} ${noun}`;
}

/** A model field as an action input field (the schema a client sees; the FormRequest still validates). */
function inputSpec(f: Field, optional: boolean): string {
  const head = f.type === 'enum' ? `enum:${f.values.join(',')}` : f.type;
  const parts = [head];
  if (optional) parts.push('sometimes');
  if (f.nullable) parts.push('nullable');
  if (f.min !== null) parts.push(`min:${f.min}`);
  const max = stringLength(f) ?? f.max;
  if (max !== null) parts.push(`max:${max}`);
  return parts.join('|');
}

function inputOf(m: ModelInfo, action: ActionName): Record<string, string> {
  const out: Record<string, string> = {};
  if (action === 'index') {
    out['page'] = 'integer|sometimes|nullable|min:1';
    out['per_page'] = 'integer|sometimes|nullable|min:1|max:100';
    if (m.searchable.length > 0) out['q'] = 'string|sometimes|nullable|max:100';
    return out;
  }
  if (action !== 'store' && action !== 'update') return out;
  for (const b of m.belongsTo) if (b.foreignKey !== m.owner) out[b.foreignKey] = action === 'update' ? 'id|sometimes' : 'id';
  for (const f of m.fields) {
    if (f.readonly) continue;
    out[f.name] = inputSpec(f, action === 'update' || (f.default !== undefined && !f.nullable));
  }
  return out;
}

function whoOf(m: ModelInfo, action: ActionName): string {
  if (isPublic(m, action)) return '{ public: true }';
  const parts = [m.owner !== null && ROW_ACTIONS.includes(action) ? 'owner: true' : 'user: true'];
  const scope = m.scopes[action];
  if (scope !== undefined) parts.push(`scope: ${q(scope)}`);
  return `{ ${parts.join(', ')} }`;
}

function riskOf(m: ModelInfo, action: ActionName): { risk: string; undone: string } {
  switch (action) {
    case 'index':
    case 'show':
      return { risk: 'safe', undone: 'nothing' };
    case 'store':
      return m.actions.includes('destroy') ? { risk: 'safe', undone: crudActionId(m, 'destroy') } : { risk: 'confirm', undone: 'irreversible' };
    case 'update':
      return { risk: 'review', undone: crudActionId(m, 'update') };
    case 'destroy':
      return { risk: 'confirm', undone: 'irreversible' };
  }
}

function entry(m: ModelInfo, action: ActionName): Lines {
  const { risk, undone } = riskOf(m, action);
  const input = inputOf(m, action);
  const isRow = ROW_ACTIONS.includes(action);
  const event = m.events[action];
  const decl: string[] = [
    `label: { es: ${q(label(m, action, 'es'))}, en: ${q(label(m, action, 'en'))} },`,
    `kind: ${q(action === 'index' || action === 'show' ? 'read' : 'change')},`,
    isRow ? `record: ${q(m.name)},` : '',
    Object.keys(input).length > 0 ? `input: { ${Object.entries(input).map(([k, v]) => `${key(k)}: ${q(v)}`).join(', ')} },` : '',
    `who: ${whoOf(m, action)},`,
    `risk: ${q(risk)},`,
    `undone_by: ${q(undone)},`,
    `route: ${q(`${METHOD[action]} /api/${m.resource}${isRow ? '/:id' : ''}`)},`,
    event !== undefined ? `events: ${q(event)},` : '',
  ].filter((l) => l !== '');
  const options = [`method: ${q(METHOD[action])}`, isRow ? 'record: true' : '', action === 'index' ? "query: ['page', 'per_page', 'q']" : ''].filter((o) => o !== '');
  return [`formRequestAction(${q(crudActionId(m, action))}, {`, ...decl.map((l) => `  ${l}`), `}, ${requestClass(m, action)}, { ${options.join(', ')} }),`];
}

export function actionsFile(app: AppSpec): GeneratedFile {
  const models = allModels(app);
  const imports: string[] = [];
  const body: (string | Lines)[] = [];
  for (const m of models) {
    for (const action of m.actions) {
      const cls = requestClass(m, action);
      imports.push(`import { ${cls} } from ${q(`./http/requests/${m.kebab}/${cls}.js`)};`);
      body.push(entry(m, action).map((l) => `  ${l}`));
    }
  }
  const lines: Lines = [
    GENERATED_HEADER,
    "import { formRequestAction, type RegisteredAction } from '@solobrand/actions';",
    "import type { HttpContext } from '@solobrand/http';",
    ...imports,
    '',
    '/**',
    ' * Every action of the app (the CRUD of app.json), for the action runner: the app\'s MCP and',
    ' * SoloBrand call them through it; the screen keeps calling their routes.',
    ' */',
    'export const actions: readonly RegisteredAction<HttpContext>[] = [',
    ...body,
    '];',
  ];
  return { path: ACTIONS_PATH, contents: render(lines), kind: 'generated', generator: 'actions' };
}
